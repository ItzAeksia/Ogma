package io.github.itzaeksia.ogma

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/**
 * Answers every request the page makes. Nothing is passed on to the network,
 * apart from web pictures, and only once the person has allowed them.
 */
class Assets(private val context: Context, private val docs: Docs) {
    @Volatile var webImages = false
    private val replies = ConcurrentHashMap<String, String>()
    private var nextReply = 0
    private val cache = File(context.cacheDir, "web").apply { mkdirs() }

    @Synchronized
    fun hold(reply: String): String {
        val id = (nextReply++).toString()
        replies[id] = reply
        return id
    }

    fun answer(uri: Uri): WebResourceResponse {
        if (uri.scheme != "https" || uri.host != HOST) return refuse()
        return try {
            when (val path = uri.path ?: "/") {
                "/reply" -> replies.remove(uri.getQueryParameter("id") ?: "")?.let { ok("application/json", it.toByteArray().inputStream()) }
                "/local" -> {
                    val p = uri.getQueryParameter("p") ?: ""
                    docs.picture(uri.getQueryParameter("doc") ?: "", p, uri.getQueryParameter("wiki") != null)?.let { ok(Docs.imageType(p.substringBefore('#')), it) }
                }
                "/web" -> if (webImages) webImage(uri.getQueryParameter("u") ?: "") else null
                else -> asset(if (path == "/") "/index.html" else path)
            } ?: refuse()
        } catch (e: Exception) {
            refuse()
        }
    }

    private fun asset(path: String): WebResourceResponse? {
        if (path.contains("..")) return null
        val type = when (path.substringAfterLast('.')) {
            "html" -> "text/html"
            "js" -> "text/javascript"
            "css" -> "text/css"
            "woff2" -> "font/woff2"
            "txt" -> "text/plain"
            else -> return null
        }
        return ok(type, context.assets.open("www$path"))
    }

    private fun webImage(address: String): WebResourceResponse? {
        val key = Docs.hash(address.toByteArray())
        val body = File(cache, key)
        val kind = File(cache, "$key.type")
        if (!body.exists() || !kind.exists()) {
            val (type, bytes) = download(address) ?: return null
            body.writeBytes(bytes)
            kind.writeText(type)
        }
        return ok(kind.readText(), body.inputStream())
    }

    /** HTTPS only, pictures only, with no cookies and no word of which file asked. */
    private fun download(address: String): Pair<String, ByteArray>? {
        var url = URL(address)
        repeat(6) {
            if (url.protocol != "https") return null
            val link = url.openConnection() as HttpURLConnection
            try {
                link.instanceFollowRedirects = false
                link.connectTimeout = 15_000
                link.readTimeout = 20_000
                link.setRequestProperty("Accept", "image/*")
                link.setRequestProperty("User-Agent", "Ogma")
                val code = link.responseCode
                if (code in 300..399) {
                    url = URL(url, link.getHeaderField("Location") ?: return null)
                    return@repeat
                }
                val type = link.contentType?.substringBefore(';')?.trim()?.lowercase() ?: ""
                if (code != 200 || !type.startsWith("image/")) return null
                return type to link.inputStream.use { Docs.readAll(it, 25 * Docs.MB) }
            } finally {
                link.disconnect()
            }
        }
        return null
    }

    fun tidy() {
        val files = cache.listFiles()?.sortedByDescending { it.lastModified() } ?: return
        var total = 0L
        for (f in files) {
            total += f.length()
            if (total > 60L * Docs.MB) f.delete()
        }
    }

    private fun ok(type: String, body: InputStream) =
        WebResourceResponse(type, if (type.startsWith("text/") || type == "application/json") "utf-8" else null, 200, "OK", mapOf("Cache-Control" to "no-store"), body)

    private fun refuse() =
        WebResourceResponse("text/plain", "utf-8", 404, "Not Found", mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)))

    companion object {
        // ".invalid" is reserved and can never be a real website.
        const val HOST = "ogma.invalid"
    }
}
