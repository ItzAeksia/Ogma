package io.github.itzaeksia.ogma

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException
import java.util.UUID

/** Lends one exported file at a time to the app picked in the share menu. */
class ShareProvider : ContentProvider() {
    override fun onCreate() = true

    private fun file(uri: Uri): File {
        val parts = uri.pathSegments
        val ok = parts.size == 2 && Regex("[0-9a-f-]{36}").matches(parts[0]) && parts[1] != ".." && !parts[1].contains('/')
        val file = if (ok) File(File(folder(context!!), parts[0]), parts[1]) else null
        if (file == null || !file.isFile) throw FileNotFoundException()
        return file
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r") throw FileNotFoundException("Read only")
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
        val f = file(uri)
        val columns = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val out = MatrixCursor(columns, 1)
        out.addRow(columns.map { if (it == OpenableColumns.DISPLAY_NAME) f.name else if (it == OpenableColumns.SIZE) f.length() else null })
        return out
    }

    override fun getType(uri: Uri): String = when (uri.lastPathSegment?.substringAfterLast('.')?.lowercase()) {
        "md" -> "text/markdown"
        "html" -> "text/html"
        "png" -> "image/png"
        else -> "text/plain"
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0

    companion object {
        fun folder(context: Context) = File(context.cacheDir, "share").apply { mkdirs() }

        fun lend(context: Context, source: File, name: String): Uri {
            val box = File(folder(context), UUID.randomUUID().toString()).apply { mkdirs() }
            val target = File(box, name)
            if (!source.renameTo(target)) source.copyTo(target)
            return Uri.Builder().scheme("content").authority("${context.packageName}.share").appendPath(box.name).appendPath(name).build()
        }

        /** Clears out exports from earlier days. */
        fun tidy(context: Context) {
            val old = System.currentTimeMillis() - 24 * 3600 * 1000L
            folder(context).listFiles()?.filter { it.lastModified() < old }?.forEach { it.deleteRecursively() }
        }
    }
}
