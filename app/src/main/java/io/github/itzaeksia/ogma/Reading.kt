package io.github.itzaeksia.ogma

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Reads a document aloud with the phone's own voice. It keeps its own place in
 * the text, so it carries on with the screen off. Used from the main thread only.
 */
object Reading {
    private class Piece(val block: Int, val text: String)

    private const val AHEAD = 6
    private const val PAUSE_LIMIT = 15 * 60 * 1000L
    private val main = Handler(Looper.getMainLooper())
    private lateinit var app: Context
    private var voice: TextToSpeech? = null
    private var ready = false
    private val waiting = ArrayList<(Boolean) -> Unit>()

    private var pieces = emptyList<Piece>()
    private var session = 0
    private var at = 0
    private var queued = 0
    private var run = 0 // goes up whenever the queue is thrown away, so late callbacks can be ignored
    private var rate = 1f
    private var pitch = 1f
    private var voiceName = ""
    private var resumeOnFocus = false
    private var awake: PowerManager.WakeLock? = null

    var title = ""
        private set
    var active = false
        private set
    var playing = false
        private set

    /** Told about every change, while the app is on screen. */
    var listener: ((JSONObject) -> Unit)? = null

    fun start(context: Context, args: JSONObject, done: (Fail?) -> Unit) = withVoice(context) { ok ->
        if (!ok) return@withVoice done(Fail("voice", "Your phone has no voice set up for reading aloud."))
        val items = args.getJSONArray("items")
        pieces = (0 until items.length()).map { i -> items.getJSONObject(i).let { Piece(it.getInt("block"), it.getString("text")) } }
        session = args.getInt("session")
        title = args.optString("title")
        remember(args)
        if (pieces.isEmpty()) return@withVoice done(Fail("voice", "There’s nothing here to read aloud."))
        active = true
        val from = args.optInt("at")
        play(pieces.indexOfFirst { it.block >= from }.coerceAtLeast(0))
        ReadingService.start(app)
        done(null)
    }

    private fun remember(args: JSONObject) {
        rate = args.optDouble("rate", 1.0).toFloat()
        pitch = args.optDouble("pitch", 1.0).toFloat()
        voiceName = args.optString("voice")
    }

    /** Changes speed, pitch or voice, picking up from the start of the current paragraph. */
    fun tune(args: JSONObject) {
        remember(args)
        if (active && playing) play(firstOf(pieces[at].block))
    }

    fun toggle() = if (playing) pause() else resume()

    fun pause() {
        if (!active || !playing) return
        halt()
        resumeOnFocus = false
        changed()
        main.postDelayed(giveUp, PAUSE_LIMIT)
    }

    fun resume() {
        if (active && !playing) play(firstOf(pieces[at].block))
    }

    fun move(by: Int) {
        if (!active) return
        val blocks = pieces.map { it.block }.distinct()
        val next = (blocks.indexOf(pieces[at].block) + by).coerceIn(0, blocks.size - 1)
        play(firstOf(blocks[next]))
    }

    fun stop(error: String? = null) {
        if (!active) return
        halt()
        active = false
        resumeOnFocus = false
        main.removeCallbacks(giveUp)
        audio().abandonAudioFocusRequest(focus)
        try {
            app.unregisterReceiver(unplugged)
        } catch (e: IllegalArgumentException) {
            // Wasn't listening yet.
        }
        listening = false
        pieces = emptyList()
        listener?.invoke(JSONObject().put("type", "stopped").put("session", session).put("error", error ?: JSONObject.NULL))
        ReadingService.changed()
    }

    private val giveUp = Runnable { stop() }
    private fun firstOf(block: Int) = pieces.indexOfFirst { it.block == block }.coerceAtLeast(0)
    private fun audio() = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    private fun halt() {
        run++
        playing = false
        voice?.stop()
        awake?.let { if (it.isHeld) it.release() }
    }

    private fun play(from: Int) {
        val tts = voice ?: return
        main.removeCallbacks(giveUp)
        if (audio().requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            at = from
            if (playing) halt()
            return changed()
        }
        if (!listening) {
            app.registerReceiver(unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
            listening = true
        }
        run++
        dress(tts, voiceName, rate, pitch)
        at = from
        queued = from
        playing = true
        val lock = awake ?: (app.getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ogma:reading").apply { setReferenceCounted(false) }
        awake = lock
        lock.acquire(PAUSE_LIMIT)
        fill(TextToSpeech.QUEUE_FLUSH)
        changed()
    }

    /** Keeps a few pieces lined up, so there are no gaps between paragraphs. */
    private fun fill(first: Int) {
        var how = first
        while (queued < pieces.size && queued < at + AHEAD) {
            if (voice?.speak(pieces[queued].text, how, null, "$run|$queued") != TextToSpeech.SUCCESS) return stop("Your phone’s voice isn’t responding.")
            how = TextToSpeech.QUEUE_ADD
            queued++
        }
    }

    private fun changed() {
        listener?.invoke(JSONObject().put("type", "at").put("session", session).put("block", pieces.getOrNull(at)?.block ?: 0).put("playing", playing))
        ReadingService.changed()
    }

    private fun heard(id: String?, then: (Int) -> Unit) {
        val parts = id?.split('|') ?: return
        main.post { if (active && playing && parts[0] == run.toString()) then(parts[1].toInt()) }
    }

    private val progress = object : UtteranceProgressListener() {
        override fun onStart(id: String?) = heard(id) {
            val moved = pieces[it].block != pieces[at].block
            at = it
            awake?.acquire(PAUSE_LIMIT)
            fill(TextToSpeech.QUEUE_ADD)
            if (moved) changed()
        }

        override fun onDone(id: String?) = heard(id) { if (it == pieces.size - 1) stop() }

        @Deprecated("Needed by the base class")
        override fun onError(id: String?) = heard(id) {
            val online = voice?.voice?.isNetworkConnectionRequired == true
            stop(if (online) "That voice needs the internet. Pick an offline one in Settings, or reconnect." else "Your phone’s voice stopped working. Check Text-to-speech in your phone’s settings.")
        }
    }

    // ---- sharing the speaker with other apps ----

    private val sound = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focus by lazy {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(sound).setWillPauseWhenDucked(true).setOnAudioFocusChangeListener({ change ->
            when (change) {
                AudioManager.AUDIOFOCUS_GAIN -> if (resumeOnFocus) {
                    resumeOnFocus = false
                    resume()
                }
                AudioManager.AUDIOFOCUS_LOSS -> pause()
                else -> if (playing) {
                    pause()
                    resumeOnFocus = true
                }
            }
        }, main).build()
    }
    private var listening = false
    private val unplugged = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = pause()
    }

    // ---- voices ----

    private fun withVoice(context: Context, then: (Boolean) -> Unit) {
        app = context.applicationContext
        if (ready) return then(true)
        waiting.add(then)
        if (voice != null) return
        voice = TextToSpeech(app) { status ->
            // Posted, because this can arrive before the line above has finished.
            main.post {
                ready = status == TextToSpeech.SUCCESS
                if (ready) voice?.apply {
                    setOnUtteranceProgressListener(progress)
                    setAudioAttributes(sound)
                } else voice = null
                val all = waiting.toList()
                waiting.clear()
                all.forEach { it(ready) }
            }
        }
    }

    private fun usable(tts: TextToSpeech): List<Voice> = try {
        (tts.voices ?: emptySet<Voice>()).filter { it.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) != true }
    } catch (e: Exception) {
        emptyList() // some voice engines fail when asked for a list
    }

    private fun dress(tts: TextToSpeech, name: String, rate: Float, pitch: Float) {
        val wanted = if (name.isEmpty()) null else usable(tts).firstOrNull { it.name == name }
        try {
            (wanted ?: tts.defaultVoice)?.let { tts.voice = it }
        } catch (e: Exception) {
            // Keep whichever voice the engine is using.
        }
        tts.setSpeechRate(rate)
        tts.setPitch(pitch)
    }

    fun voices(context: Context, done: (JSONObject) -> Unit) = withVoice(context) { ok ->
        val out = JSONArray()
        val tts = voice
        if (ok && tts != null) for (v in usable(tts).sortedWith(compareBy({ it.isNetworkConnectionRequired }, { -it.quality }, { it.name }))) {
            out.put(JSONObject().put("id", v.name).put("lang", v.locale.toLanguageTag()).put("label", v.locale.getDisplayName(Locale.getDefault())).put("online", v.isNetworkConnectionRequired))
        }
        val usual = try {
            tts?.defaultVoice
        } catch (e: Exception) {
            null
        }
        done(JSONObject().put("voices", out).put("lang", (usual?.locale ?: Locale.getDefault()).toLanguageTag()).put("usualOnline", usual?.isNetworkConnectionRequired == true))
    }

    fun preview(context: Context, args: JSONObject) = withVoice(context) { ok ->
        val tts = voice
        if (!ok || tts == null) return@withVoice
        pause()
        dress(tts, args.optString("voice"), args.optDouble("rate", 1.0).toFloat(), args.optDouble("pitch", 1.0).toFloat())
        tts.speak(args.getString("text"), TextToSpeech.QUEUE_FLUSH, null, "0|preview")
    }

    fun hush() {
        if (!playing) voice?.stop()
    }
}
