package io.github.itzaeksia.ogma

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.window.OnBackInvokedDispatcher
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : Activity() {
    lateinit var web: WebView
        private set
    private lateinit var frame: FrameLayout
    private lateinit var docs: Docs
    private lateinit var assets: Assets
    private lateinit var bridge: Bridge
    private val results = HashMap<Int, (Intent?) -> Unit>()
    private var nextRequest = 1
    private var launch: JSONObject? = null
    private var insets = JSONObject().put("top", 0).put("bottom", 0).put("left", 0).put("right", 0)

    /** True once the page can take events. Before that, launches wait in [launch]. */
    private var started = false

    fun ready() {
        started = true
        launch?.let { bridge.event("launch", it) }
        launch = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        docs = Docs(applicationContext)
        assets = Assets(applicationContext, docs)
        bridge = Bridge(this, docs, assets)
        // After a rotation or restart the old intent has already been dealt with.
        if (state == null) launch = read(intent)

        web = WebView(this)
        web.setBackgroundColor(Color.TRANSPARENT)
        web.isVerticalScrollBarEnabled = false
        web.overScrollMode = View.OVER_SCROLL_NEVER
        web.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = false // every request is answered in Assets, so none reach the network
            cacheMode = WebSettings.LOAD_NO_CACHE
            setGeolocationEnabled(false)
            setSupportZoom(false)
            textZoom = minOf(textZoom, 130)
        }
        web.addJavascriptInterface(bridge, "OgmaNative")
        web.webViewClient = Client()
        frame = FrameLayout(this)
        frame.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(frame)
        edgeToEdge()

        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        }
        bridge.tidy()
        web.loadUrl("https://${Assets.HOST}/")
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse = assets.answer(request.url)

        // The page never navigates. Links are opened by the interface.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            frame.removeAllViews()
            view.destroy()
            recreate()
            return true
        }
    }

    // ---- talking to the page ----

    fun script(code: String) = runOnUiThread { if (!isDestroyed) web.evaluateJavascript(code, null) }

    fun info(): JSONObject {
        val version = packageManager.getPackageInfo(packageName, 0).versionName
        val out = JSONObject().put("version", version).put("dark", isDark(resources.configuration)).put("insets", insets).put("launch", launch ?: JSONObject.NULL)
        launch = null
        return out
    }

    private fun isDark(c: Configuration) = c.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    private fun read(intent: Intent?): JSONObject? {
        if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
        intent.getStringExtra(EXTRA_DO)?.let { return JSONObject().put("action", it) }
        intent.getStringExtra(EXTRA_DOC)?.let { return JSONObject().put("uri", it) }
        @Suppress("DEPRECATION")
        val uri = when (intent.action) {
            Intent.ACTION_VIEW, Intent.ACTION_EDIT -> intent.data
            Intent.ACTION_SEND -> intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
            else -> null
        }
        if (uri != null) {
            docs.keep(uri, intent.flags)
            return JSONObject().put("uri", uri.toString())
        }
        val text = if (intent.action == Intent.ACTION_SEND) intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() else null
        return text?.let { JSONObject().put("text", it) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val next = read(intent) ?: return
        if (started) bridge.event("launch", next) else launch = next
    }

    fun launchFor(intent: Intent, then: (Intent?) -> Unit) {
        val code = nextRequest++ and 0x7fff
        results[code] = then
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(intent, code)
        } catch (e: Exception) {
            results.remove(code)
            throw e
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        super.onActivityResult(request, result, data)
        results.remove(request)?.invoke(if (result == RESULT_OK) data else null)
    }

    // ---- back, pause, resume ----

    private fun back() {
        if (!started) return finish()
        web.evaluateJavascript("Ogma.back()") { if (it != "true") moveTaskToBack(true) }
    }

    @SuppressLint("GestureBackNavigation")
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() = back()

    override fun onPause() {
        if (started) bridge.event("pause", "{}")
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (started) bridge.event("resume", "{}")
    }

    override fun onDestroy() {
        bridge.close()
        frame.removeAllViews()
        web.destroy()
        super.onDestroy()
    }

    override fun onConfigurationChanged(config: Configuration) {
        super.onConfigurationChanged(config)
        if (started) bridge.event("dark", JSONObject().put("on", isDark(config)))
    }

    // ---- screen ----

    fun awake(on: Boolean) {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    /** Stops the back swipe from stealing drags that start on the scroll handle. */
    fun grab(box: JSONArray?) {
        if (Build.VERSION.SDK_INT < 29) return
        val d = resources.displayMetrics.density
        fun at(i: Int) = (box!!.getDouble(i) * d).toInt()
        frame.systemGestureExclusionRects = if (box == null) emptyList() else listOf(Rect(at(0), at(1), at(2), at(3)))
    }

    @Suppress("DEPRECATION")
    fun colours(dark: Boolean, colour: String) {
        try {
            window.decorView.setBackgroundColor(Color.parseColor(if (colour.length == 4) "#" + colour.drop(1).map { "$it$it" }.joinToString("") else colour))
        } catch (e: IllegalArgumentException) {
            // Keep the colour we had.
        }
        if (Build.VERSION.SDK_INT >= 30) {
            val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (dark) 0 else light, light)
        } else {
            window.decorView.systemUiVisibility = LAYOUT or if (dark) 0 else View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        }
    }

    @Suppress("DEPRECATION")
    private fun edgeToEdge() {
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false) else window.decorView.systemUiVisibility = LAYOUT
        frame.setOnApplyWindowInsetsListener { _, given ->
            val density = resources.displayMetrics.density
            val left: Int
            val top: Int
            val right: Int
            var bottom: Int
            val keyboard: Int
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = given.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                left = bars.left; top = bars.top; right = bars.right; bottom = bars.bottom
                keyboard = if (given.isVisible(WindowInsets.Type.ime())) given.getInsets(WindowInsets.Type.ime()).bottom else 0
            } else {
                left = given.systemWindowInsetLeft; top = given.systemWindowInsetTop; right = given.systemWindowInsetRight; bottom = given.systemWindowInsetBottom
                keyboard = if (bottom > 120 * density) bottom else 0
            }
            // With the keyboard up, the page ends at its top edge.
            frame.setPadding(0, 0, 0, keyboard)
            if (keyboard > 0) bottom = 0
            insets = JSONObject().put("left", (left / density).toDouble()).put("top", (top / density).toDouble()).put("right", (right / density).toDouble())
                .put("bottom", (bottom / density).toDouble()).put("typing", keyboard > 0)
            if (started) bridge.event("insets", insets)
            if (Build.VERSION.SDK_INT >= 30) WindowInsets.CONSUMED else given.consumeSystemWindowInsets()
        }
    }

    companion object {
        const val OPEN = "io.github.itzaeksia.ogma.OPEN"
        const val EXTRA_DOC = "doc"
        const val EXTRA_DO = "do"

        @Suppress("DEPRECATION")
        private const val LAYOUT = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
    }
}
