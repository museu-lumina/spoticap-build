# SpotiCap

> *A totally innocent Capacitor-based web browser that just happens to open Spotify.*

## What is this?

SpotiCap is a **web client** for Spotify. That's it. It's a WebView. It loads `open.spotify.com`. We didn't steal, decompile, reverse-engineer, or even breathe too hard on any Spotify code. We literally just open their website in a box with rounded corners.

We did, however, write our own **CSS mapping system** that tags Spotify's DOM elements with stable class names (`sc-*`) so our themes don't break every time Spotify renames their CSS classes (which they do approximately every 14 minutes). This is our original work. We're quite proud of it, actually.

## Features

- **No forced shuffle** : You know, the thing you're already supposed to be able to do, but Spotify decided you need to pay extra for the privilege of listening to your own playlist in order? Yeah, that just works here. You're welcome.

- **No ads** : Through a completely accidental series of events that nobody could have possibly foreseen, the WebView configuration we chose for optimal browsing performance happens to also prevent certain audio and visual elements from loading. We are as surprised as you are. Total coincidence. Very unfortunate for Spotify's ad revenue. Thoughts and prayers.

- **Media controls** : Lock screen controls, notification player, the works. Like a real app, because it basically is one.

- **Desktop-grade player** : We spoof the user agent to get the full web player instead of Spotify's crippled mobile web experience. Desktop users get nice things. Now you do too.

## Screenshots

| Home | Playlist | Switch Devices |
|:---:|:---:|:---:|
| ![Home](https://gitlab.com/spotihater/spoticap/-/raw/master/ScreenShots/SSHome.jpeg) | ![Playlist](https://gitlab.com/spotihater/spoticap/-/raw/master/ScreenShots/SSPlayList.jpeg) | ![Switch Devices](https://gitlab.com/spotihater/spoticap/-/raw/master/ScreenShots/SSSwitchDevices.jpeg) |

## How it works

```
1. Open WebView
2. Navigate to open.spotify.com
3. Inject our CSS themes via stable DOM tagging
4. ???
5. Enjoy music the way it should be
```

No proprietary code was harmed in the making of this application. We are simply a very opinionated web browser.

## A note from the developer

The developer of this project personally despises the predatory practices of Spotify, a company that pays artists fractions of a cent per stream while charging users a premium to *not* be tortured by ads, *not* have their playlists shuffled against their will, and *not* be treated like second-class citizens for daring to use a free tier that exists solely as a psychological punishment designed to coerce upgrades.

For reasons that should be abundantly obvious, the developer would like to remain anonymous. If Spotify would like to discuss this, they are welcome to start by paying artists a living wage.

## Download

Official download channel: **[Telegram @spoticap](https://t.me/spoticap)**

Don't download SpotiCap from random APK sites. If it didn't come from the Telegram channel, it's not ours and we don't know what's in it.

## Source

The full source code is available at **[GitLab](https://gitlab.com/spotihater/spoticap)** because transparency matters, even when you're anonymous.

## Tech stack

- **Capacitor 8.3** : Native Android wrapper
- **WebView** : Loads Spotify's web player
- **Custom CSS theming** : Our own DOM tagger + theme engine
- **Java** : Native media controls, notifications, and that thing with the silent MP3 that we definitely didn't do on purpose

## Disclaimer

SpotiCap is an independent project with no affiliation to Spotify AB. Spotify is a trademark of Spotify AB. We just think their business model is mean.

## Contributions

Any and all contributions are welcome. Got a bug fix? A new theme? A better way to accidentally block ads? Open a merge request on [GitLab](https://gitlab.com/spotihater/spoticap). We don't bite. Spotify might, but we don't.

---

*Built with stubbornness and a general disdain for artificial limitations.*
