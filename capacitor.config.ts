import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.spoticap.app',
  appName: 'SpotiCap',
  webDir: 'www',

  // Load Spotify's web player directly in the WebView
  server: {
    url: 'https://open.spotify.com',
    // Allow navigation within Spotify's domain
    allowNavigation: [
      'open.spotify.com',
      '*.spotify.com',
      'accounts.spotify.com',
      '*.scdn.co',
      '*.spotifycdn.com',
    ],
  },

  // Android-specific settings
  android: {
    // Desktop user-agent so Spotify serves the full web player, not the
    // stripped-down mobile browse experience
    overrideUserAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    // Allow mixed content for any Spotify CDN resources
    allowMixedContent: true,
    backgroundColor: '#000000',
  },

  // iOS-specific settings
  ios: {
    overrideUserAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    backgroundColor: '#000000',
  },
};

export default config;
