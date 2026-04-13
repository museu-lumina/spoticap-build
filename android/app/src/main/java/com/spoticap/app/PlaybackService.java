package com.spoticap.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.media.app.NotificationCompat.MediaStyle;

import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Foreground service that keeps audio alive when the app is backgrounded.
 *
 * Holds the MediaSession, posts the media notification, and acquires
 * WakeLock + WifiLock so the WebView's audio stream doesn't get killed.
 */
public class PlaybackService extends Service {

    private static final String TAG = "SpotiCap";
    private static final String CHANNEL_ID = "spoticap_playback";
    private static final int NOTIFICATION_ID = 1;

    // Actions from SpotiCapPlugin
    static final String ACTION_START = "com.spoticap.SERVICE_START";
    static final String ACTION_UPDATE = "com.spoticap.SERVICE_UPDATE";
    static final String ACTION_STOP = "com.spoticap.SERVICE_STOP";

    // Extras
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_ARTIST = "artist";
    static final String EXTRA_ART_URL = "artUrl";
    static final String EXTRA_IS_PLAYING = "isPlaying";

    private MediaSessionCompat mediaSession;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private String lastTitle = "";
    private String lastArtist = "";
    private String lastArtUrl = "";
    private boolean lastIsPlaying = false;
    private Bitmap currentArt = null;

    @Override
    public void onCreate() {
        super.onCreate();
        Log.i(TAG, "PlaybackService created");

        createNotificationChannel();
        setupMediaSession();
        acquireLocks();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_STICKY;

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            Log.i(TAG, "PlaybackService stopping");
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }

        String title = intent.getStringExtra(EXTRA_TITLE);
        String artist = intent.getStringExtra(EXTRA_ARTIST);
        String artUrl = intent.getStringExtra(EXTRA_ART_URL);
        boolean isPlaying = intent.getBooleanExtra(EXTRA_IS_PLAYING, false);

        if (title == null || title.isEmpty()) {
            title = "SpotiCap";
            artist = "Waiting for playback...";
        }

        boolean trackChanged = !title.equals(lastTitle) || !artist.equals(lastArtist);
        boolean artChanged = artUrl != null && !artUrl.equals(lastArtUrl);

        lastTitle = title;
        lastArtist = artist != null ? artist : "";
        lastIsPlaying = isPlaying;

        // Update playback state
        int state = isPlaying
            ? PlaybackStateCompat.STATE_PLAYING
            : PlaybackStateCompat.STATE_PAUSED;

        mediaSession.setPlaybackState(new PlaybackStateCompat.Builder()
            .setActions(
                PlaybackStateCompat.ACTION_PLAY |
                PlaybackStateCompat.ACTION_PAUSE |
                PlaybackStateCompat.ACTION_PLAY_PAUSE |
                PlaybackStateCompat.ACTION_SKIP_TO_NEXT |
                PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS)
            .setState(state, PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN, 1f)
            .build());

        updateMetadata(title, lastArtist);

        // Download new album art if track changed
        if (artChanged && artUrl != null && !artUrl.isEmpty()) {
            lastArtUrl = artUrl;
            loadAlbumArt(artUrl);
        }

        // Post/update notification — startForeground on first call
        Notification notification = buildNotification(lastTitle, lastArtist, isPlaying);
        if (ACTION_START.equals(action)) {
            startForeground(NOTIFICATION_ID, notification);
        } else {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            nm.notify(NOTIFICATION_ID, notification);
        }

        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        Log.i(TAG, "PlaybackService destroyed");
        releaseLocks();
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ─── MediaSession ──────────────────────────────────────

    private void setupMediaSession() {
        mediaSession = new MediaSessionCompat(this, "SpotiCap");

        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                SpotiCapPlugin plugin = SpotiCapPlugin.instance;
                if (plugin != null) plugin.clickPlayerButton("control-button-playpause");
            }
            @Override
            public void onPause() {
                SpotiCapPlugin plugin = SpotiCapPlugin.instance;
                if (plugin != null) plugin.clickPlayerButton("control-button-playpause");
            }
            @Override
            public void onSkipToNext() {
                SpotiCapPlugin plugin = SpotiCapPlugin.instance;
                if (plugin != null) plugin.clickPlayerButton("control-button-skip-forward");
            }
            @Override
            public void onSkipToPrevious() {
                SpotiCapPlugin plugin = SpotiCapPlugin.instance;
                if (plugin != null) plugin.clickPlayerButton("control-button-skip-back");
            }
        });

        mediaSession.setActive(true);
    }

    // ─── Notification ──────────────────────────────────────

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "Playback Controls", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("SpotiCap media playback controls");
            channel.setShowBadge(false);
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            nm.createNotificationChannel(channel);
        }
    }

    private Notification buildNotification(String title, String artist, boolean isPlaying) {
        Intent contentIntent = new Intent(this, MainActivity.class);
        contentIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentPI = PendingIntent.getActivity(
            this, 0, contentIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title)
            .setContentText(artist)
            .setContentIntent(contentPI)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(isPlaying)
            .setStyle(new MediaStyle()
                .setMediaSession(mediaSession.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2))
            .addAction(android.R.drawable.ic_media_previous, "Previous",
                createActionIntent(MediaActionReceiver.ACTION_PREV))
            .addAction(
                isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                isPlaying ? "Pause" : "Play",
                createActionIntent(MediaActionReceiver.ACTION_PLAY_PAUSE))
            .addAction(android.R.drawable.ic_media_next, "Next",
                createActionIntent(MediaActionReceiver.ACTION_NEXT));

        if (currentArt != null) {
            builder.setLargeIcon(currentArt);
        }

        return builder.build();
    }

    private PendingIntent createActionIntent(String action) {
        Intent intent = new Intent(this, MediaActionReceiver.class);
        intent.setAction(action);
        return PendingIntent.getBroadcast(
            this, action.hashCode(), intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ─── Metadata / Album Art ──────────────────────────────

    private void updateMetadata(String title, String artist) {
        MediaMetadataCompat.Builder builder = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist);

        if (currentArt != null) {
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, currentArt);
        }

        mediaSession.setMetadata(builder.build());
    }

    private void loadAlbumArt(String artUrl) {
        new Thread(() -> {
            try {
                URL url = new URL(artUrl);
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setDoInput(true);
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                conn.connect();
                Bitmap bitmap = BitmapFactory.decodeStream(conn.getInputStream());
                conn.disconnect();

                if (bitmap != null) {
                    currentArt = bitmap;
                    mainHandler.post(() -> {
                        updateMetadata(lastTitle, lastArtist);
                        // Update the foreground notification with art
                        Notification notification = buildNotification(lastTitle, lastArtist, lastIsPlaying);
                        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                        nm.notify(NOTIFICATION_ID, notification);
                    });
                }
            } catch (Exception e) {
                Log.e(TAG, "Failed to load album art: " + e.getMessage());
            }
        }).start();
    }

    // ─── Wake / Wifi Locks ─────────────────────────────────

    private void acquireLocks() {
        // Partial wake lock — keeps CPU alive for audio decoding
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SpotiCap::Playback");
        wakeLock.acquire();

        // Wifi lock — keeps network alive for streaming
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "SpotiCap::Wifi");
        wifiLock.acquire();

        Log.i(TAG, "WakeLock + WifiLock acquired");
    }

    private void releaseLocks() {
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        if (wifiLock != null && wifiLock.isHeld()) {
            wifiLock.release();
        }
        Log.i(TAG, "WakeLock + WifiLock released");
    }
}
