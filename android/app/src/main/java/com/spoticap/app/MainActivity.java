package com.spoticap.app;

import android.os.Bundle;
import android.util.Log;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "SpotiCap";

    // Set to true to enable Chrome DevTools remote debugging
    private static final boolean DEV_DEBUG = true;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SpotiCapPlugin.class);
        super.onCreate(savedInstanceState);

        if (DEV_DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
           
        }

        /**
         * Back button — 3-layer fallback, never closes the app:
         *
         *   1. JS SPA history.back() — SpotiCap tracks pushState calls
         *      and navigates Spotify's internal router.
         *
         *   2. WebView native canGoBack()/goBack() — catches any real
         *      page navigations the JS layer missed.
         *
         *   3. Refresh to open.spotify.com — if there's nowhere to go
         *      back to, reload the home page instead of closing.
         */
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge().getWebView();
                if (webView == null) {
                    moveTaskToBack(true);
                    return;
                }

                // Layer 1: Ask JS to navigate SPA history
                String js = "(function() {"
                    + "  try { return window.SpotiCap && window.SpotiCap.goBack(); }"
                    + "  catch(e) { return 'error'; }"
                    + "})()";

                webView.evaluateJavascript(js, value -> {
                    Log.d(TAG, "goBack JS returned: " + value);

                    if (value != null && value.contains("spa-back")) {
                        // JS handled it — Spotify router navigated back
                        return;
                    }

                    // Layer 2: WebView native back (real page navigations)
                    webView.post(() -> {
                        if (webView.canGoBack()) {
                            Log.d(TAG, "goBack → WebView native back");
                            webView.goBack();
                        } else {
                            // Layer 3: Refresh to Spotify home
                            Log.d(TAG, "goBack → refreshing to home");
                            webView.loadUrl("https://open.spotify.com");
                        }
                    });
                });
            }
        });
    }
}
