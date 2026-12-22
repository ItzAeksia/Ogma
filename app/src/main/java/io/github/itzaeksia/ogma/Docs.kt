package io.github.itzaeksia.ogma

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Process
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.OpenableColumns
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.ZipInputStream

/** An error the interface knows how to explain. */
class Fail(val code: String, message: String = code) : Exception(message)

/** Reads and writes files through Android's document picker permissions. */
class Docs(private val context: Context) {
    private val resolver get() = context.contentResolver

    class Text(val text: String, val charset: String)
    private class Info(val name: String?, val size: Long?, val modified: Long?, val flags: Int?, val mime: String?)
    class Entry(val uri: Uri, val rel: String, val name: String, val size: Long, val modified: Long)
    class Place(val tree: Uri, val rel: String)

    private class Listing(val at: Long, val files: List<Entry>)
    private val listings = ConcurrentHashMap<Uri, Listing>()

    // ---- reading ----

    fun read(address: String): JSONObject {
        if (address.startsWith("zip|")) return readZip(address)
        val given = contentUri(address)
        val uri = insideTree(given) ?: given
        val info = info(uri)
        val name = info.name ?: uri.lastPathSegment?.substringAfterLast('/') ?: "file.md"
        val bytes = bytes(uri, MAX)
        if (isZip(bytes) && (name.endsWith(".zip", true) || info.mime?.contains("zip") == true)) {
            return JSONObject().put("isZip", true).put("name", name).put("uri", uri.toString())
        }
        val text = decode(bytes)
        val out = JSONObject()
            .put("uri", uri.toString()).put("name", name).put("text", text.text).put("charset", text.charset)
            .put("hash", hash(bytes)).put("size", info.size ?: bytes.size).put("mtime", info.modified ?: 0)
            .put("writable", canWrite(uri, info)).put("persisted", isKept(uri))
        place(uri)?.let { out.put("tree", it.tree.toString()).put("rel", it.rel) }
        return out
    }

    fun stat(address: String): JSONObject {
        val info = info(contentUri(address))
        return JSONObject().put("mtime", info.modified ?: 0).put("size", info.size ?: 0)
    }

    private fun contentUri(address: String): Uri {
        val uri = Uri.parse(address)
        if (uri.scheme != "content") throw Fail("missing")
        return uri
    }

    fun bytes(uri: Uri, max: Int): ByteArray = guard {
        (resolver.openInputStream(uri) ?: throw Fail("missing")).use { readAll(it, max) }
    }

    private fun <T> guard(work: () -> T): T = try {
        work()
    } catch (e: SecurityException) {
        throw Fail("denied")
    } catch (e: FileNotFoundException) {
        throw Fail("missing")
    } catch (e: IllegalArgumentException) {
        // Providers throw this for files that no longer exist.
        throw Fail("missing")
    }

    private fun info(uri: Uri): Info = guard {
        val cursor = try {
            resolver.query(uri, null, null, null, null)
        } catch (e: UnsupportedOperationException) {
            null
        }
        cursor?.use { c ->
            if (!c.moveToFirst()) null
            else Info(
                c.text(OpenableColumns.DISPLAY_NAME), c.number(OpenableColumns.SIZE),
                c.number(Document.COLUMN_LAST_MODIFIED), c.number(Document.COLUMN_FLAGS)?.toInt(), c.text(Document.COLUMN_MIME_TYPE),
            )
        } ?: Info(null, null, null, null, null)
    }

    private fun Cursor.text(column: String): String? {
        val i = getColumnIndex(column)
        return if (i < 0 || isNull(i)) null else getString(i)
    }

    private fun Cursor.number(column: String): Long? {
        val i = getColumnIndex(column)
        return if (i < 0 || isNull(i)) null else getLong(i)
    }

    // ---- writing ----

    fun write(args: JSONObject): JSONObject {
        val uri = contentUri(args.getString("uri"))
        val before = bytes(uri, MAX)
        if (!args.optBoolean("force") && hash(before) != args.optString("hash")) return JSONObject().put("conflict", true)

        val wanted = args.optString("charset", UTF8)
        val exact = encode(args.getString("text"), wanted)
        val charset = if (exact == null) UTF8 else wanted
        val after = exact ?: args.getString("text").toByteArray()
        if (!replace(uri, after, before)) {
            replace(uri, before, before)
            throw Fail("write", "The file could not be saved properly. Your text is still here in Ogma, so try saving a copy.")
        }
        return saved(uri, after, charset)
    }

    fun saved(uri: Uri, bytes: ByteArray, charset: String): JSONObject {
        val info = info(uri)
        return JSONObject().put("hash", hash(bytes)).put("mtime", info.modified ?: 0)
            .put("size", info.size ?: bytes.size).put("charset", charset)
    }

    /**
     * Writes, then reads the file back to be certain. Storage apps differ in which modes they support.
     * Cloud apps may upload in the background and hand back the old copy for a while, so for them
     * the old copy isn't treated as a failure. Anything else unexpected is.
     */
    fun replace(uri: Uri, bytes: ByteArray, before: ByteArray): Boolean {
        var denied: SecurityException? = null
        for (mode in listOf("wt", "rwt", "rw")) {
            try {
                val file = resolver.openFileDescriptor(uri, mode) ?: continue
                file.use {
                    FileOutputStream(it.fileDescriptor).use { out ->
                        out.write(bytes)
                        try {
                            out.channel.truncate(bytes.size.toLong())
                        } catch (e: java.io.IOException) {
                            // Pipes can't be shortened, and don't need it.
                        }
                        out.flush()
                    }
                }
                val tries = if (uri.authority == STORAGE) 1 else 5
                for (n in 1..tries) {
                    val now = bytes(uri, MAX)
                    if (now.contentEquals(bytes)) return true
                    if (n < tries) Thread.sleep(300)
                    else if (uri.authority != STORAGE && now.contentEquals(before)) return true
                }
            } catch (e: SecurityException) {
                denied = e
            } catch (e: Exception) {
                // Try the next mode.
            }
        }
        if (denied != null) throw Fail("denied")
        return false
    }

    private fun canWrite(uri: Uri, info: Info): Boolean {
        val may = context.checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        if (may != PackageManager.PERMISSION_GRANTED) return false
        return info.flags == null || info.flags and Document.FLAG_SUPPORTS_WRITE != 0
    }

    private fun isKept(uri: Uri): Boolean {
        val tree = treeOf(uri)
        return resolver.persistedUriPermissions.any { it.isReadPermission && (it.uri == uri || (tree != null && it.uri == tree)) }
    }

    fun keep(uri: Uri, flags: Int) {
        for (mode in listOf(flags and READ_WRITE, Intent.FLAG_GRANT_READ_URI_PERMISSION)) {
            try {
                if (mode != 0) resolver.takePersistableUriPermission(uri, mode)
                return
            } catch (e: SecurityException) {
                // Many apps only lend a file for now. The interface keeps its own copy.
            }
        }
    }

    // ---- folders ----

    fun name(tree: Uri): String =
        info(DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))).name
            ?: DocumentsContract.getTreeDocumentId(tree).substringAfterLast(':').substringAfterLast('/').ifEmpty { "Storage" }

    fun release(tree: Uri) {
        listings.remove(tree)
        for (flags in listOf(READ_WRITE, Intent.FLAG_GRANT_READ_URI_PERMISSION)) {
            try {
                resolver.releasePersistableUriPermission(tree, flags)
                return
            } catch (e: SecurityException) {
                // Wasn't held in that form.
            }
        }
    }

    private fun treeOf(uri: Uri): Uri? {
        val parts = uri.pathSegments
        if (parts.size < 4 || parts[0] != "tree") return null
        return DocumentsContract.buildTreeDocumentUri(uri.authority, parts[1])
    }

    private fun below(root: String, id: String): String? = when {
        root.endsWith(":") && id.startsWith(root) -> id.substring(root.length)
        id.startsWith("$root/") -> id.substring(root.length + 1)
        else -> null
    }?.takeIf { it.isNotEmpty() }

    /** A file picked on its own may sit in a folder we can already see. */
    private fun insideTree(uri: Uri): Uri? {
        if (uri.authority != STORAGE || treeOf(uri) != null) return null
        val id = try {
            DocumentsContract.getDocumentId(uri)
        } catch (e: IllegalArgumentException) {
            return null
        }
        for (kept in resolver.persistedUriPermissions) {
            if (!kept.isReadPermission || kept.uri.authority != STORAGE || kept.uri.pathSegments.firstOrNull() != "tree") continue
            if (below(DocumentsContract.getTreeDocumentId(kept.uri), id) != null) return DocumentsContract.buildDocumentUriUsingTree(kept.uri, id)
        }
        return null
    }

    fun place(uri: Uri): Place? {
        val tree = treeOf(uri) ?: return null
        if (uri.authority == STORAGE) {
            val rel = below(DocumentsContract.getTreeDocumentId(uri), DocumentsContract.getDocumentId(uri))
            if (rel != null) return Place(tree, rel)
        }
        return files(tree).firstOrNull { it.uri == uri }?.let { Place(tree, it.rel) }
    }

    /** Every file in a folder, remembered for a little while. */
    fun files(tree: Uri, fresh: Boolean = false): List<Entry> {
        val old = listings[tree]
        if (!fresh && old != null && System.currentTimeMillis() - old.at < 60_000) return old.files
        val out = ArrayList<Entry>()
        val queue = ArrayDeque<Triple<String, String, Int>>()
        queue.add(Triple(DocumentsContract.getTreeDocumentId(tree), "", 0))
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED)
        while (queue.isNotEmpty() && out.size < 20_000) {
            val (folder, path, depth) = queue.removeFirst()
            guard {
                resolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, folder), columns, null, null, null)?.use { c ->
                    while (c.moveToNext()) {
                        val id = c.getString(0) ?: continue
                        val name = c.getString(1) ?: continue
                        if (c.getString(2) == Document.MIME_TYPE_DIR) {
                            if (depth < 16 && !name.startsWith(".") && name != "node_modules") queue.add(Triple(id, "$path$name/", depth + 1))
                        } else {
                            out.add(Entry(DocumentsContract.buildDocumentUriUsingTree(tree, id), path + name, name, c.getLong(3), c.getLong(4)))
                        }
                    }
                }
            }
        }
        listings[tree] = Listing(System.currentTimeMillis(), out)
        return out
    }

    fun list(tree: Uri): JSONArray {
        val out = JSONArray()
        for (f in files(tree, fresh = true)) if (isText(f.name)) {
            out.put(JSONObject().put("uri", f.uri.toString()).put("rel", f.rel).put("name", f.name).put("size", f.size).put("mtime", f.modified))
        }
        return out
    }

    /** Opens a picture a document points at. Only looks inside the same folder or ZIP. */
    fun picture(address: String, path: String, anywhere: Boolean): InputStream? {
        val clean = Uri.decode(path.substringBefore('#').substringBefore('?'))
        if (!IMAGE.containsMatchIn(clean)) return null
        if (address.startsWith("zip|")) {
            val (zip, from) = zipParts(address)
            val want = join(from, clean) ?: return null
            return zipEntry(zip, MAX) { it == want || (anywhere && it.endsWith("/" + clean.trimStart('/'))) }?.second?.inputStream()
        }
        val here = place(contentUri(address)) ?: return null
        val want = join(here.rel, clean) ?: return null
        val all = files(here.tree)
        val hit = all.firstOrNull { it.rel == want }
            ?: (if (anywhere) all.firstOrNull { it.rel.endsWith("/$clean", true) || it.rel.equals(clean, true) } else null)
            ?: files(here.tree, fresh = System.currentTimeMillis() - (listings[here.tree]?.at ?: 0) > 3_000).firstOrNull { it.rel == want }
            ?: return null
        return bytes(hit.uri, 40 * MB).inputStream()
    }

    private fun join(from: String, path: String): String? {
        val out = ArrayList<String>()
        if (!path.startsWith("/")) out.addAll(from.split('/').dropLast(1))
        for (part in path.split('/')) when (part) {
            "", "." -> Unit
            ".." -> if (out.isEmpty()) return null else out.removeAt(out.size - 1)
            else -> out.add(part)
        }
        return out.joinToString("/")
    }

    /** Looks through every text file, handing results over as they turn up. Returns true if it stopped early. */
    fun search(trees: List<Uri>, query: String, cancelled: () -> Boolean, found: (JSONObject) -> Unit): Boolean {
        var count = 0
        for (tree in trees) {
            val files = try {
                files(tree)
            } catch (e: Fail) {
                continue
            }
            for (f in files) {
                if (cancelled()) return false
                if (!isText(f.name) || f.size > 5 * MB) continue
                val lines = JSONArray()
                try {
                    decode(bytes(f.uri, 5 * MB)).text.lineSequence().forEachIndexed { n, line ->
                        val at = if (lines.length() < 5) line.indexOf(query, ignoreCase = true) else -1
                        if (at >= 0) {
                            val from = maxOf(0, at - 50)
                            val cut = line.substring(from, minOf(line.length, at + query.length + 110)).trim()
                            lines.put(JSONObject().put("line", n).put("text", (if (from > 0) "…" else "") + cut))
                        }
                    }
                } catch (e: Fail) {
                    continue
                }
                if (lines.length() == 0 && !f.rel.contains(query, ignoreCase = true)) continue
                found(JSONObject().put("uri", f.uri.toString()).put("rel", f.rel).put("lines", lines))
                if (++count >= 200) return true
            }
        }
        return false
    }

    // ---- changing what's in a folder ----

    private fun <T> change(tree: Uri?, work: () -> T): T = try {
        work()
    } catch (e: Fail) {
        throw e
    } catch (e: Exception) {
        throw Fail("change", "Android wouldn’t let Ogma change that folder. Try removing the folder from Ogma and adding it again.")
    } finally {
        if (tree != null) listings.remove(tree)
    }

    private fun childFolder(tree: Uri, parent: String, name: String): String? {
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
        resolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent), columns, null, null, null)?.use { c ->
            while (c.moveToNext()) if (c.getString(1) == name && c.getString(2) == Document.MIME_TYPE_DIR) return c.getString(0)
        }
        return null
    }

    private fun folder(tree: Uri, path: String): Uri {
        var id = DocumentsContract.getTreeDocumentId(tree)
        for (part in path.split('/')) if (part.isNotEmpty()) {
            id = childFolder(tree, id, part) ?: DocumentsContract.getDocumentId(
                DocumentsContract.createDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, id), Document.MIME_TYPE_DIR, part) ?: throw FileNotFoundException(),
            )
        }
        return DocumentsContract.buildDocumentUriUsingTree(tree, id)
    }

    fun create(tree: Uri, dir: String, name: String, text: String): JSONObject = change(tree) {
        val uri = DocumentsContract.createDocument(resolver, folder(tree, dir), "text/markdown", name) ?: throw FileNotFoundException()
        if (!replace(uri, text.toByteArray(), ByteArray(0))) throw FileNotFoundException()
        listings.remove(tree)
        read(uri.toString()).apply { remove("text") }
    }

    fun rename(address: String, name: String): JSONObject {
        val uri = contentUri(address)
        val tree = treeOf(uri)
        return change(tree) {
            val now = DocumentsContract.renameDocument(resolver, uri, name) ?: uri
            if (tree != null) listings.remove(tree)
            read(now.toString()).apply { remove("text") }
        }
    }

    fun delete(address: String) {
        val uri = contentUri(address)
        change(treeOf(uri)) { if (!DocumentsContract.deleteDocument(resolver, uri)) throw FileNotFoundException() }
    }

    /** Copies a picture into an "images" folder beside the document. Returns the path to link to. */
    fun addPicture(from: Uri, tree: Uri, dir: String): String = change(tree) {
        var type = resolver.getType(from) ?: "image/jpeg"
        var bytes = bytes(from, 40 * MB)
        if (type !in SHOWN) {
            // Pages can't show HEIC and similar, so those become JPEGs.
            val picture = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: throw Fail("picture", "Ogma can’t read that kind of picture.")
            bytes = ByteArrayOutputStream().also { picture.compress(Bitmap.CompressFormat.JPEG, 92, it) }.toByteArray()
            type = "image/jpeg"
        }
        val ext = when (type) { "image/jpeg" -> "jpg"; "image/svg+xml" -> "svg"; else -> type.substringAfter('/') }
        val base = (info(from).name ?: "picture").substringBeforeLast('.').replace(Regex("[^\\p{L}\\p{N}_-]+"), "-").trim('-').take(60).ifEmpty { "picture" }
        val target = DocumentsContract.createDocument(resolver, folder(tree, "$dir/images"), type, "$base.$ext") ?: throw FileNotFoundException()
        (resolver.openOutputStream(target) ?: throw FileNotFoundException()).use { it.write(bytes) }
        "images/" + (info(target).name ?: "$base.$ext")
    }

    // ---- ZIP files ----

    private fun zipParts(address: String): Pair<Uri, String> {
        val parts = address.split("|", limit = 3)
        if (parts.size < 3) throw Fail("missing")
        return contentUri(parts[1]) to parts[2]
    }

    private fun <T> zip(uri: Uri, work: (ZipInputStream) -> T): T = guard {
        fun run(names: Charset) = ZipInputStream((resolver.openInputStream(uri) ?: throw Fail("missing")).buffered(), names).use(work)
        try {
            run(Charsets.UTF_8)
        } catch (e: java.util.zip.ZipException) {
            throw Fail("zip", "That ZIP is damaged or uses a format Ogma can’t read.")
        } catch (e: IllegalArgumentException) {
            run(Charsets.ISO_8859_1) // old ZIPs with odd characters in names
        }
    }

    fun zipList(uri: Uri): JSONArray = zip(uri) { z ->
        val out = JSONArray()
        while (out.length() < 5000) {
            val e = z.nextEntry ?: break
            if (e.isDirectory || e.name.startsWith("__MACOSX/")) continue
            val name = e.name.substringAfterLast('/')
            out.put(JSONObject().put("entry", e.name).put("name", name).put("text", isText(name) && !name.startsWith(".")))
        }
        out
    }

    private fun zipEntry(uri: Uri, max: Int, match: (String) -> Boolean): Pair<String, ByteArray>? = zip(uri) { z ->
        var hit: Pair<String, ByteArray>? = null
        while (hit == null) {
            val e = z.nextEntry ?: break
            if (!e.isDirectory && match(e.name)) hit = e.name to readAll(z, max)
        }
        hit
    }

    private fun readZip(address: String): JSONObject {
        val (uri, entry) = zipParts(address)
        val bytes = zipEntry(uri, MAX) { it == entry }?.second ?: throw Fail("missing")
        val text = decode(bytes)
        return JSONObject().put("uri", address).put("name", entry.substringAfterLast('/')).put("text", text.text).put("charset", text.charset)
            .put("hash", hash(bytes)).put("size", bytes.size).put("mtime", 0).put("writable", false).put("persisted", isKept(uri))
    }

    companion object {
        const val MB = 1024 * 1024
        const val MAX = 20 * MB
        const val UTF8 = "UTF-8"
        private const val UTF8_BOM = "UTF-8 with BOM"
        private const val STORAGE = "com.android.externalstorage.documents"
        private const val READ_WRITE = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        private val SHOWN = setOf("image/jpeg", "image/png", "image/gif", "image/webp", "image/svg+xml", "image/avif", "image/bmp")
        private val TEXT = Regex("\\.(md|markdown|mdown|mkdn?|mdx|rmd|qmd|txt)$", RegexOption.IGNORE_CASE)
        private val IMAGE = Regex("\\.(png|jpe?g|gif|webp|svg|bmp|avif|heic|ico)$", RegexOption.IGNORE_CASE)

        fun isText(name: String) = TEXT.containsMatchIn(name)

        fun imageType(name: String) = when (val ext = name.substringBefore('?').substringAfterLast('.').lowercase()) {
            "svg" -> "image/svg+xml"
            "jpg", "jpeg" -> "image/jpeg"
            "ico" -> "image/x-icon"
            else -> "image/$ext"
        }

        fun readAll(input: InputStream, max: Int): ByteArray {
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) return out.toByteArray()
                out.write(buffer, 0, n)
                if (out.size() > max) throw Fail("big")
            }
        }

        fun hash(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

        private fun isZip(b: ByteArray) = b.size > 3 && b[0] == 'P'.code.toByte() && b[1] == 'K'.code.toByte() && b[2].toInt() == 3 && b[3].toInt() == 4

        private fun starts(b: ByteArray, vararg head: Int) = b.size >= head.size && head.indices.all { b[it] == head[it].toByte() }

        fun decode(b: ByteArray): Text {
            if (starts(b, 0xEF, 0xBB, 0xBF)) return Text(String(b, 3, b.size - 3, Charsets.UTF_8), UTF8_BOM)
            if (starts(b, 0xFF, 0xFE)) return Text(String(b, 2, b.size - 2, Charsets.UTF_16LE), "UTF-16LE")
            if (starts(b, 0xFE, 0xFF)) return Text(String(b, 2, b.size - 2, Charsets.UTF_16BE), "UTF-16BE")
            for (i in 0 until minOf(b.size, 8000)) if (b[i].toInt() == 0) throw Fail("binary")
            return try {
                val strict = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                Text(strict.decode(ByteBuffer.wrap(b)).toString(), UTF8)
            } catch (e: CharacterCodingException) {
                Text(String(b, Charset.forName("windows-1252")), "windows-1252")
            }
        }

        /** Null when the text has characters this encoding can't hold. */
        fun encode(text: String, charset: String): ByteArray? = when (charset) {
            UTF8 -> text.toByteArray()
            UTF8_BOM -> byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) + text.toByteArray()
            "UTF-16LE" -> byteArrayOf(0xFF.toByte(), 0xFE.toByte()) + text.toByteArray(Charsets.UTF_16LE)
            "UTF-16BE" -> byteArrayOf(0xFE.toByte(), 0xFF.toByte()) + text.toByteArray(Charsets.UTF_16BE)
            else -> Charset.forName("windows-1252").let { if (it.newEncoder().canEncode(text)) text.toByteArray(it) else null }
        }
    }
}

/** Settings, recents, drafts and highlights, as small files in private storage. */
class Store(context: Context) {
    private val dir = File(context.filesDir, "store").apply { mkdirs() }

    private fun file(key: String): File {
        require(Regex("[a-z]+(-[a-z0-9]+)?").matches(key)) { "Bad key" }
        return File(dir, "$key.json")
    }

    fun get(key: String): String? = file(key).takeIf { it.exists() }?.readText()

    /** Written to one side first, so a crash can't leave half a file. */
    fun put(key: String, value: String) {
        val target = file(key)
        val temp = File(dir, "$key.tmp")
        FileOutputStream(temp).use {
            it.write(value.toByteArray())
            it.fd.sync()
        }
        if (!temp.renameTo(target)) throw Fail("store", "Your phone is out of space.")
    }

    /** Highlights and unsaved text, for backups. */
    fun personal(): JSONObject {
        val out = JSONObject()
        dir.listFiles()?.filter { Regex("(notes|draft)-[a-z0-9]+\\.json").matches(it.name) }?.forEach { out.put(it.name.removeSuffix(".json"), it.readText()) }
        return out
    }

    fun delete(key: String) {
        file(key).delete()
    }
}
