package io.github.itzaeksia.ogma

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder

/** Keeps reading aloud going with the screen off, and puts its controls on the lock screen. */
class ReadingService : Service() {
    private lateinit var media: MediaSession
    private var shown = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = this
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.reading_aloud), NotificationManager.IMPORTANCE_LOW))
        media = MediaSession(this, "Ogma")
        media.setCallback(object : MediaSession.Callback() {
            override fun onPlay() = Reading.resume()
            override fun onPause() = Reading.pause()
            override fun onStop() = Reading.stop()
            override fun onSkipToNext() = Reading.move(1)
            override fun onSkipToPrevious() = Reading.move(-1)
        })
        media.isActive = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, id: Int): Int {
        when (intent?.action) {
            "toggle" -> Reading.toggle()
            "next" -> Reading.move(1)
            "previous" -> Reading.move(-1)
            "stop" -> Reading.stop()
        }
        show()
        return START_NOT_STICKY
    }

    private fun button(icon: Int, label: Int, action: String): Notification.Action {
        val tap = PendingIntent.getService(this, 0, Intent(this, ReadingService::class.java).setAction(action), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return Notification.Action.Builder(Icon.createWithResource(this, icon), getString(label), tap).build()
    }

    private fun show() {
        if (!Reading.active) {
            running = null // a new session may start before this one is torn down
            @Suppress("DEPRECATION")
            stopForeground(true)
            stopSelf()
            return
        }
        val playing = Reading.playing
        media.setMetadata(MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, Reading.title).putString(MediaMetadata.METADATA_KEY_ARTIST, getString(R.string.app_name)).build())
        media.setPlaybackState(
            PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS)
                .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f)
                .build(),
        )
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).setAction(Intent.ACTION_MAIN), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val note = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_reading)
            .setContentTitle(Reading.title)
            .setContentText(getString(R.string.reading_aloud))
            .setContentIntent(open)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(playing)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .addAction(button(R.drawable.ic_previous, R.string.previous, "previous"))
            .addAction(if (playing) button(R.drawable.ic_pause, R.string.pause, "toggle") else button(R.drawable.ic_play, R.string.play, "toggle"))
            .addAction(button(R.drawable.ic_next, R.string.next, "next"))
            .addAction(button(R.drawable.ic_stop, R.string.stop, "stop"))
            .setStyle(Notification.MediaStyle().setMediaSession(media.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .build()
        try {
            if (shown) getSystemService(NotificationManager::class.java).notify(NOTE, note)
            else if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            else startForeground(NOTE, note)
            shown = true
        } catch (e: RuntimeException) {
            // Without the notification it still reads while Ogma is on screen.
        }
    }

    /** Swiping Ogma away stops it too. */
    override fun onTaskRemoved(root: Intent?) = Reading.stop()

    override fun onDestroy() {
        if (running === this) {
            running = null
            Reading.stop()
        }
        media.isActive = false
        media.release()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "reading"
        private const val NOTE = 1
        private var running: ReadingService? = null

        fun start(context: Context) {
            try {
                context.startService(Intent(context, ReadingService::class.java))
            } catch (e: IllegalStateException) {
                // Only allowed while Ogma is on screen.
            }
        }

        fun changed() {
            running?.show()
        }
    }
}
