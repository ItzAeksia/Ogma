package io.github.itzaeksia.ogma

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/** Everything the interface can ask the phone to do. */
class Bridge(private val activity: MainActivity, private val docs: Docs, private val assets: Assets) {
    private val store = Store(activity)
    private val inOrder = Executors.newSingleThreadExecutor()  // saves must not overtake each other
    private val anyTime = Executors.newFixedThreadPool(3)
    private val searching = AtomicInteger()
    private val hearing: (JSONObject) -> Unit = { event("speak", it) }

    init {
        Reading.listener = hearing
    }

    private class Reply(val send: (Boolean, Any?) -> Unit) {
        fun ok(value: Any? = null) = send(true, value)
        fun fail(e: Throwable) = send(false, JSONObject().put("code", (e as? Fail)?.code ?: "error").put("message", (e as? Fail)?.message ?: "Something went wrong (${e.javaClass.simpleName})."))
    }

    @JavascriptInterface
    fun call(id: Int, method: String, args: String) {
        val reply = Reply { ok, value ->
            val body = when (value) {
                null, Unit -> "null"
                is String -> JSONObject.quote(value)
                else -> value.toString()
            }
            // Very long answers are fetched by the page instead of being pushed into it.
            val safe = if (ok && body.length > 200_000) "{\"\$big\":\"${assets.hold(body)}\"}" else body
            activity.script("Ogma.reply($id,$ok,$safe)")
        }
        val work = Runnable {
            try {
                run(method, JSONObject(args), reply)
            } catch (e: OutOfMemoryError) {
                reply.fail(Fail("big"))
            } catch (e: Exception) {
                reply.fail(e)
            }
        }
        when {
            method.startsWith("store.") || method.startsWith("blob.") || method == "doc.write" -> inOrder.execute(work)
            method in ON_SCREEN -> activity.runOnUiThread(work)
            else -> anyTime.execute(work)
        }
    }

    fun event(name: String, value: Any) = activity.script("Ogma.event(${JSONObject.quote(name)},$value)")

    private fun run(method: String, a: JSONObject, reply: Reply) {
        when (method) {
            "app.info" -> reply.ok(activity.info())
            "app.ready" -> { reply.ok(); activity.ready() }

            "store.get" -> reply.ok(store.get(a.getString("key")))
            "store.put" -> reply.ok(store.put(a.getString("key"), a.getString("value")))
            "store.personal" -> reply.ok(store.personal())
            "store.del" -> reply.ok(store.delete(a.getString("key")))

            "doc.read" -> reply.ok(docs.read(a.getString("uri")))
            "doc.stat" -> reply.ok(docs.stat(a.getString("uri")))
            "doc.write" -> reply.ok(docs.write(a))
            "doc.pick" -> pick(reply)
            "doc.create" -> create(a.getString("name"), "text/markdown", reply) { uri, _ ->
                val bytes = a.getString("text").toByteArray()
                if (!docs.replace(uri, bytes, ByteArray(0))) throw Fail("write", "That place wouldn’t accept the file. Try saving somewhere else.")
                docs.read(uri.toString()).apply { remove("text") }
            }

            "tree.pick" -> pickFolder(a.optString("near"), reply)
            "tree.create" -> reply.ok(docs.create(Uri.parse(a.getString("tree")), a.optString("dir"), a.getString("name"), a.getString("text")))
            "tree.rename" -> reply.ok(docs.rename(a.getString("uri"), a.getString("name")))
            "tree.delete" -> reply.ok(docs.delete(a.getString("uri")))
            "tree.picture" -> pickPicture(Uri.parse(a.getString("tree")), a.optString("dir"), reply)
            "tree.list" -> reply.ok(docs.list(Uri.parse(a.getString("tree"))))
            "tree.release" -> reply.ok(docs.release(Uri.parse(a.getString("tree"))))
            "tree.cancel" -> { searching.set(-1); reply.ok() }
            "tree.search" -> {
                val id = a.getInt("id")
                searching.set(id)
                reply.ok()
                val trees = a.getJSONArray("trees").let { t -> (0 until t.length()).map { Uri.parse(t.getString(it)) } }
                val more = docs.search(trees, a.getString("query"), { searching.get() != id }) { event("hit", it.put("id", id)) }
                event("hits-done", JSONObject().put("id", id).put("more", more))
            }
            "zip.list" -> reply.ok(docs.zipList(Uri.parse(a.getString("uri"))))

            "blob.open" -> {
                val id = UUID.randomUUID().toString()
                blob(id).writeBytes(ByteArray(0))
                reply.ok(id)
            }
            "blob.add" -> {
                FileOutputStream(blob(a.getString("id")), true).use { it.write(Base64.decode(a.getString("data"), Base64.DEFAULT)) }
                reply.ok()
            }
            "blob.save" -> {
                val file = blob(a.getString("id"))
                activity.runOnUiThread {
                    create(a.getString("name"), a.getString("mime"), reply) { uri, _ ->
                        val out = activity.contentResolver.openOutputStream(uri, "wt") ?: throw Fail("write", "That place wouldn’t accept the file.")
                        out.use { o -> file.inputStream().use { it.copyTo(o) } }
                        file.delete()
                        true
                    }
                }
            }
            "blob.share" -> {
                val name = a.getString("name").replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim('.', ' ').ifEmpty { "file" }
                val uri = ShareProvider.lend(activity, blob(a.getString("id")), name)
                activity.runOnUiThread {
                    val send = Intent(Intent.ACTION_SEND).setType(a.getString("mime")).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    send.clipData = ClipData.newRawUri(name, uri)
                    activity.startActivity(Intent.createChooser(send, name))
                    reply.ok(true)
                }
            }

            "net.allow" -> { assets.webImages = a.getBoolean("on"); reply.ok() }
            "link.open" -> openLink(a.getString("url"), reply)
            "clip.get" -> {
                val clip = activity.getSystemService(ClipboardManager::class.java).primaryClip
                reply.ok(if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(activity)?.toString() else null)
            }
            "clip.set" -> {
                try {
                    activity.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Ogma", a.getString("text")))
                } catch (e: RuntimeException) {
                    throw Fail("clip", "That’s too much text to copy at once. Share the file instead.")
                }
                reply.ok()
            }
            "print" -> {
                val title = a.getString("title")
                (activity.getSystemService(Context.PRINT_SERVICE) as PrintManager).print(title, activity.web.createPrintDocumentAdapter(title), PrintAttributes.Builder().build())
                reply.ok()
            }

            "ui.bars" -> { activity.colours(a.getBoolean("dark"), a.optString("colour")); reply.ok() }
            "ui.awake" -> { activity.awake(a.getBoolean("on")); reply.ok() }
            "ui.grab" -> { activity.grab(a.optJSONArray("box")); reply.ok() }
            "tts.start" -> Reading.start(activity, a) { if (it == null) reply.ok() else reply.fail(it) }
            "tts.tune" -> { Reading.tune(a); reply.ok() }
            "tts.pause" -> { Reading.pause(); reply.ok() }
            "tts.resume" -> { Reading.resume(); reply.ok() }
            "tts.move" -> { Reading.move(a.getInt("by")); reply.ok() }
            "tts.stop" -> { Reading.stop(); reply.ok() }
            "tts.voices" -> Reading.voices(activity) { reply.ok(it) }
            "tts.preview" -> { Reading.preview(activity, a); reply.ok() }
            "tts.hush" -> { Reading.hush(); reply.ok() }
            "widget.refresh" -> { FavouritesWidget.refresh(activity); reply.ok() }
            else -> throw Fail("nomethod", "Unknown request: $method")
        }
    }

    private fun blob(id: String): File {
        require(Regex("[0-9a-f-]{36}").matches(id))
        return File(File(activity.cacheDir, "blob").apply { mkdirs() }, id)
    }

    /** Runs a system screen, then finishes the job away from the main thread. */
    private fun ask(intent: Intent, reply: Reply, keep: Boolean = true, then: (Uri, Int) -> Any?) {
        try {
            activity.launchFor(intent) { data ->
                val uri = data?.data
                if (uri == null) reply.ok(null)
                else anyTime.execute {
                    try {
                        if (keep) docs.keep(uri, data.flags)
                        reply.ok(then(uri, data.flags))
                    } catch (e: Exception) {
                        reply.fail(e)
                    }
                }
            }
        } catch (e: ActivityNotFoundException) {
            reply.fail(Fail("picker", "Your phone’s file picker is missing or turned off."))
        }
    }

    // Many phones don't know what type .md is, so every file has to be offered.
    private fun pick(reply: Reply) =
        ask(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), reply) { uri, _ -> uri.toString() }

    private fun pickPicture(tree: Uri, dir: String, reply: Reply) {
        val intent = if (Build.VERSION.SDK_INT >= 33) Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
        else Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
        ask(intent, reply, keep = false) { uri, _ -> docs.addPicture(uri, tree, dir) }
    }

    private fun pickFolder(near: String, reply: Reply) =
        ask(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            // Opens the picker at a folder we used to have, after a restore.
            if (near.isNotEmpty()) Uri.parse(near).let { putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUriUsingTree(it, DocumentsContract.getTreeDocumentId(it))) }
        }, reply) { uri, _ -> JSONObject().put("tree", uri.toString()).put("name", docs.name(uri)) }

    private fun create(name: String, type: String, reply: Reply, then: (Uri, Int) -> Any?) =
        ask(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name), reply, then = then)

    private fun openLink(address: String, reply: Reply) {
        val uri = Uri.parse(address)
        if (uri.scheme?.lowercase() !in setOf("http", "https", "mailto", "tel", "sms", "geo")) throw Fail("link", "Ogma doesn’t open that kind of link.")
        try {
            activity.startActivity(Intent(if (uri.scheme.equals("tel", true)) Intent.ACTION_DIAL else Intent.ACTION_VIEW, uri))
            reply.ok()
        } catch (e: ActivityNotFoundException) {
            throw Fail("link", "No app on your phone can open that link.")
        }
    }

    fun close() {
        searching.set(-1)
        if (Reading.listener === hearing) {
            Reading.stop()
            Reading.listener = null
        }
        inOrder.shutdown()
        anyTime.shutdown()
    }

    fun tidy() = anyTime.execute {
        assets.tidy()
        ShareProvider.tidy(activity)
        File(activity.cacheDir, "blob").listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 3_600_000 }?.forEach { it.delete() }
    }

    private companion object {
        val ON_SCREEN = setOf(
            "app.info", "app.ready", "doc.pick", "doc.create", "tree.pick", "tree.picture", "link.open", "clip.get", "clip.set", "print",
            "ui.bars", "ui.awake", "ui.grab", "tts.start", "tts.tune", "tts.pause", "tts.resume", "tts.move", "tts.stop", "tts.voices", "tts.preview", "tts.hush",
        )
    }
}
