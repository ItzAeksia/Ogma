package io.github.itzaeksia.ogma

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONArray
import org.json.JSONObject

/** Reads text aloud with the phone's own voice. */
class Speech(private val context: Context, private val event: (JSONObject) -> Unit) {
    private var voice: TextToSpeech? = null
    private var ready = false
    private var waiting: (() -> Unit)? = null

    fun speak(session: Int, rate: Float, items: JSONArray, done: (Fail?) -> Unit) {
        val start = {
            val tts = voice
            if (tts == null || !ready) done(Fail("voice", "Your phone has no voice set up for reading aloud."))
            else {
                tts.setSpeechRate(rate)
                var result = TextToSpeech.SUCCESS
                for (i in 0 until items.length()) {
                    val item = items.getJSONObject(i)
                    val end = if (i == items.length() - 1) "end" else "more"
                    val queue = if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
                    val r = tts.speak(item.getString("text"), queue, null, "$session|${item.getInt("block")}|$end")
                    if (r != TextToSpeech.SUCCESS) result = r
                }
                done(if (result == TextToSpeech.SUCCESS) null else Fail("voice", "Your phone’s voice isn’t responding."))
            }
        }
        if (voice != null && ready) return start()
        waiting = start
        if (voice != null) return
        voice = TextToSpeech(context) { status ->
            ready = status == TextToSpeech.SUCCESS
            if (ready) voice?.setOnUtteranceProgressListener(listener)
            waiting?.invoke()
            waiting = null
            if (!ready) voice = null
        }
    }

    fun stop() {
        waiting = null
        if (ready) voice?.stop()
    }

    fun close() {
        waiting = null
        voice?.shutdown()
        voice = null
        ready = false
    }

    private fun tell(type: String, id: String?) {
        val parts = id?.split('|') ?: return
        event(JSONObject().put("type", type).put("session", parts[0].toInt()).put("block", parts[1].toInt()))
    }

    private val listener = object : UtteranceProgressListener() {
        override fun onStart(id: String?) = tell("start", id)
        override fun onDone(id: String?) {
            if (id?.endsWith("|end") == true) tell("end", id)
        }

        @Deprecated("Needed by the base class")
        override fun onError(id: String?) = tell("error", id)
    }
}
