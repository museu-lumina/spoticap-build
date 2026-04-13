package com.spoticap.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Handles media notification button clicks (prev, play/pause, next).
 * Forwards actions to SpotiCapPlugin which evaluates JS to click
 * the corresponding Spotify web player buttons.
 */
public class MediaActionReceiver extends BroadcastReceiver {
    static final String ACTION_PLAY_PAUSE = "com.spoticap.ACTION_PLAY_PAUSE";
    static final String ACTION_NEXT = "com.spoticap.ACTION_NEXT";
    static final String ACTION_PREV = "com.spoticap.ACTION_PREV";

    @Override
    public void onReceive(Context context, Intent intent) {
        SpotiCapPlugin plugin = SpotiCapPlugin.instance;
        if (plugin == null) return;

        String action = intent.getAction();
        if (ACTION_PLAY_PAUSE.equals(action)) {
            plugin.clickPlayerButton("control-button-playpause");
        } else if (ACTION_NEXT.equals(action)) {
            plugin.clickPlayerButton("control-button-skip-forward");
        } else if (ACTION_PREV.equals(action)) {
            plugin.clickPlayerButton("control-button-skip-back");
        }
    }
}
