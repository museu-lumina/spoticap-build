package com.spoticap.app;

import android.content.Context;
import android.content.Intent;
import android.content.res.AssetManager;
import android.os.Build;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Map;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import org.json.JSONObject;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * SpotiCapPlugin — Injects theming JS/CSS into Spotify and bridges
 * playback state to the PlaybackService foreground service.
 */
@CapacitorPlugin(name = "SpotiCap")
public class SpotiCapPlugin extends Plugin {

    private static final String TAG = "SpotiCap";
    static SpotiCapPlugin instance;

    private String cachedBootstrapJS = null;
    private boolean serviceStarted = false;

    // Dedup — only send to service when something actually changed
    private String lastTitle = "";
    private String lastArtist = "";
    private boolean lastIsPlaying = false;

    // ─── Lifecycle ─────────────────────────────────────────

    @Override
    public void load() {
        instance = this;
        Log.i(TAG, "SpotiCap plugin loading...");

        cachedBootstrapJS = buildBootstrapJS();

        // Request notification permission on Android 13+
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (getContext().checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                    != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                getActivity().requestPermissions(
                    new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 1001);
            }
        }

        // Hook WebView: inject SpotiCap JS + add playback bridge
        WebView webView = getBridge().getWebView();
        webView.post(() -> {
            webView.addJavascriptInterface(new PlaybackBridge(), "SpotiCapBridge");

            WebViewClient originalClient = webView.getWebViewClient();
            webView.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView view, String url) {
                    if (originalClient != null) {
                        originalClient.onPageFinished(view, url);
                    }
                    if (url != null && url.contains("spotify.com")) {
                        Log.i(TAG, "Injecting into: " + url);
                        view.evaluateJavascript(cachedBootstrapJS, null);
                    }
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view,
                        android.webkit.WebResourceRequest request) {
                    if (originalClient != null) {
                        return originalClient.shouldOverrideUrlLoading(view, request);
                    }
                    return false;
                }

                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view,
                        WebResourceRequest request) {
                    return handleAdBlock(request);
                }
            });
        });

        Log.i(TAG, "SpotiCap plugin loaded");
    }

    /**
     * Click a Spotify web player button by data-testid.
     * Called from MediaActionReceiver and PlaybackService callbacks.
     */
    void clickPlayerButton(String testId) {
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        webView.post(() -> webView.evaluateJavascript(
            "document.querySelector('button[data-testid=\"" + testId + "\"]').click()",
            null));
    }

    // ─── Ad Blocking ───────────────────────────────────────
    // Intercepts network requests at the WebView level.
    // Analytics domains → empty response.
    // Audio ad domains → silent.mp3 replacement.
    // Based on Spotifuck's proven shouldInterceptRequest pattern.

    private static final String[] ANALYTICS_DOMAINS = {
        "doubleclick.net",
        "googlesyndication.com",
        "fastly-insights.com",
        "sentry.io",
        "googleadservices.com",
    };

    private static final String[] AUDIO_AD_DOMAINS = {
        "akamaized.net/audio/",
        "scdn.co/audio/",
        "scdn.co/mp3-ad/",
        "spotifycdn.com/audio/",
        "amillionads.com",
        "2mdn.net",
        "adxcel.com",
        "adstudio-assets.scdn.co",
    };

    private static final String[] AUDIO_AD_WHITELIST = {
        "podz-content",
        "gew4-spclient",
    };

    private WebResourceResponse handleAdBlock(WebResourceRequest request) {
        String url = request.getUrl().toString();

        // Tier 1: Block analytics domains immediately (no connection needed)
        for (String domain : ANALYTICS_DOMAINS) {
            if (url.contains(domain)) {
                Log.d(TAG, "AdBlock: blocked analytics → " + domain);
                HashMap<String, String> headers = new HashMap<>();
                headers.put("Access-Control-Allow-Origin", "*");
                return new WebResourceResponse("text/plain", "utf-8", 200, "OK",
                    headers, new ByteArrayInputStream(new byte[0]));
            }
        }

        // Tier 2: Check audio ad domains — need to verify Content-Type
        boolean matchesAdDomain = false;
        for (String pattern : AUDIO_AD_DOMAINS) {
            if (url.contains(pattern)) {
                matchesAdDomain = true;
                break;
            }
        }

        if (matchesAdDomain) {
            // Check whitelist first
            for (String safe : AUDIO_AD_WHITELIST) {
                if (url.contains(safe)) return null; // pass through
            }

            // Open connection to check Content-Type
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setRequestMethod(request.getMethod());
                for (Map.Entry<String, String> entry : request.getRequestHeaders().entrySet()) {
                    conn.setRequestProperty(entry.getKey(), entry.getValue());
                }
                conn.connect();

                String contentType = conn.getContentType();
                if (contentType != null && contentType.contains("audio/mpeg")) {
                    Log.i(TAG, "AdBlock: replaced audio ad → " + url.substring(0, Math.min(url.length(), 80)));
                    try {
                        InputStream silentStream = getContext().getAssets().open("silent.mp3");
                        conn.disconnect();
                        return new WebResourceResponse("audio/mpeg", null, silentStream);
                    } catch (IOException e) {
                        Log.e(TAG, "AdBlock: failed to load silent.mp3", e);
                    }
                }
            } catch (Exception e) {
                Log.e(TAG, "AdBlock: error checking request", e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        // Everything else: pass through to default handler
        return null;
    }

    // ─── JS → Java Bridge ──────────────────────────────────

    /**
     * JavaScript interface exposed as window.SpotiCapBridge.
     * spoticap.js polls the DOM and calls updatePlayback() which
     * forwards to PlaybackService (foreground service with MediaSession).
     */
    class PlaybackBridge {
        /** Read an asset file and return as a data: URL for use in img.src */
        @JavascriptInterface
        public String getAssetDataUrl(String path) {
            try {
                java.io.InputStream is = getContext().getAssets().open("public/" + path);
                java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
                byte[] tmp = new byte[8192];
                int len;
                while ((len = is.read(tmp)) != -1) buf.write(tmp, 0, len);
                is.close();
                String base64 = android.util.Base64.encodeToString(buf.toByteArray(), android.util.Base64.NO_WRAP);
                String mime = path.endsWith(".png") ? "image/png" : "image/jpeg";
                return "data:" + mime + ";base64," + base64;
            } catch (Exception e) {
                Log.e(TAG, "getAssetDataUrl failed: " + e.getMessage());
                return "";
            }
        }

        @JavascriptInterface
        public void updatePlayback(String title, String artist, String artUrl, boolean isPlaying) {
            if (title == null || title.isEmpty()) return;

            boolean stateChanged = isPlaying != lastIsPlaying;
            boolean trackChanged = !title.equals(lastTitle) ||
                (artist != null && !artist.equals(lastArtist));

            if (!trackChanged && !stateChanged) return;

            lastTitle = title;
            lastArtist = artist != null ? artist : "";
            lastIsPlaying = isPlaying;

            // Forward to PlaybackService
            Context context = getContext();
            Intent intent = new Intent(context, PlaybackService.class);
            intent.setAction(serviceStarted
                ? PlaybackService.ACTION_UPDATE
                : PlaybackService.ACTION_START);
            intent.putExtra(PlaybackService.EXTRA_TITLE, title);
            intent.putExtra(PlaybackService.EXTRA_ARTIST, lastArtist);
            intent.putExtra(PlaybackService.EXTRA_ART_URL, artUrl != null ? artUrl : "");
            intent.putExtra(PlaybackService.EXTRA_IS_PLAYING, isPlaying);

            try {
                if (!serviceStarted) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        context.startForegroundService(intent);
                    } else {
                        context.startService(intent);
                    }
                    serviceStarted = true;
                    Log.i(TAG, "PlaybackService started");
                } else {
                    context.startService(intent);
                }
            } catch (Exception e) {
                Log.e(TAG, "Failed to start PlaybackService: " + e.getMessage());
            }
        }

        @JavascriptInterface
        public void playbackStopped() {
            if (serviceStarted) {
                try {
                    Context context = getContext();
                    Intent intent = new Intent(context, PlaybackService.class);
                    intent.setAction(PlaybackService.ACTION_STOP);
                    context.startService(intent);
                    serviceStarted = false;
                    Log.i(TAG, "PlaybackService stopped");
                } catch (Exception e) {
                    Log.e(TAG, "Failed to stop PlaybackService: " + e.getMessage());
                }
            }
        }
    }

    // ─── Theme Injection ───────────────────────────────────

    private String buildBootstrapJS() {
        StringBuilder sb = new StringBuilder();
        String runtimeJS = readAsset("public/js/spoticap.js");
        String adblockJS = readAsset("public/js/adblock.js");
        String manifestJSON = readAsset("public/themes/manifest.json");

        StringBuilder themeData = new StringBuilder("{\"default\":\"default\",\"themes\":{");
        try {
            JSONObject manifest = new JSONObject(manifestJSON);
            JSONArray themes = manifest.getJSONArray("themes");
            String defaultTheme = manifest.optString("default", "default");
            themeData = new StringBuilder("{\"default\":\"")
                .append(defaultTheme).append("\",\"themes\":{");

            for (int i = 0; i < themes.length(); i++) {
                JSONObject theme = themes.getJSONObject(i);
                String name = theme.getString("name");
                String file = theme.getString("file");
                String css = readAsset("public/themes/" + file);
                if (i > 0) themeData.append(",");
                themeData.append("\"").append(escapeJS(name))
                    .append("\":\"").append(escapeJS(css)).append("\"");
            }
        } catch (JSONException e) {
            Log.e(TAG, "Error parsing theme manifest", e);
        }
        themeData.append("}}");

        sb.append("(function() {\n");
        sb.append("  if (window.SpotiCap && window.SpotiCap._loaded) return;\n");
        sb.append("  ").append(runtimeJS).append("\n");
        sb.append("  window.SpotiCap._loaded = true;\n");
        sb.append("  window.SpotiCap.init(").append(themeData).append(");\n");
        // Ad blocker — fetch/XHR interception + CSS hiding
        sb.append("  try { ").append(adblockJS).append(" } catch(e) { console.error('[SpotiCap] Adblock error:', e); }\n");
        sb.append("})();");

        return sb.toString();
    }

    private String readAsset(String path) {
        AssetManager am = getContext().getAssets();
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(am.open(path)))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append("\n");
            }
        } catch (IOException e) {
            Log.e(TAG, "Failed to read asset: " + path, e);
        }
        return sb.toString();
    }

    private String escapeJS(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\")
            .replace("\"", "\\\"")
            .replace("'", "\\'")
            .replace("\n", "\\n")
            .replace("\r", "\\r")
            .replace("\t", "\\t");
    }

    // ─── JS-callable methods ───────────────────────────────

    @PluginMethod
    public void applyTheme(PluginCall call) {
        String name = call.getString("name", "default");
        WebView webView = getBridge().getWebView();
        webView.post(() -> webView.evaluateJavascript(
            "window.SpotiCap && window.SpotiCap.applyTheme('" + escapeJS(name) + "');", null));
        call.resolve();
    }

    @PluginMethod
    public void nextTheme(PluginCall call) {
        WebView webView = getBridge().getWebView();
        webView.post(() -> webView.evaluateJavascript(
            "window.SpotiCap && window.SpotiCap.nextTheme();", null));
        call.resolve();
    }

    @PluginMethod
    public void clearTheme(PluginCall call) {
        WebView webView = getBridge().getWebView();
        webView.post(() -> webView.evaluateJavascript(
            "window.SpotiCap && window.SpotiCap.clearTheme();", null));
        call.resolve();
    }

    @PluginMethod
    public void injectCSS(PluginCall call) {
        String id = call.getString("id", "custom");
        String css = call.getString("css", "");
        WebView webView = getBridge().getWebView();
        webView.post(() -> webView.evaluateJavascript(
            "window.SpotiCap && window.SpotiCap.injectCSS('" + escapeJS(id) + "','"
                + escapeJS(css) + "');", null));
        call.resolve();
    }
}
