/**
 * SpotiCap v2 — DOM Tagger, Theme Engine & Plugin Framework
 *
 * Injected into the Spotify web player via Capacitor plugin.
 *
 * The DOM Tagger finds elements using stable attributes (data-testid,
 * aria-label, IDs, structural position) and adds sc-* classes.
 * CSS themes target sc-* classes instead of Spotify's hashed names
 * which change on every deploy.
 */

const SpotiCap = {
  version: '2.1.0',
  activeTheme: null,
  themes: {},
  plugins: [],
  _observer: null,
  _tagTimer: null,
  _historyStack: [],
  _currentUrl: '',

  // ─── Core ────────────────────────────────────────────────

  init(themeData) {
    console.log('[SpotiCap] Initializing v' + this.version);
    if (themeData) {
      this.themes = themeData.themes || {};
      this.activeTheme = themeData.default || Object.keys(this.themes)[0];
    }
    // Hook history ASAP so we catch all SPA navigations
    this._hookHistory();
    if (document.readyState === 'complete') {
      this._onReady();
    } else {
      window.addEventListener('load', () => this._onReady());
    }
  },

  _onReady() {
    this.tagDOM();
    this.applyTheme(this.activeTheme);
    this._watchDOM();
    this._watchPlayback();
    this._setupTrackRowTap();
    this._setupConnectPanel();
    this._setupSettingsMenu();
    this._setupFullscreenPlayer();
    // Second pass for lazily-loaded Spotify content
    setTimeout(() => this.tagDOM(), 2000);
    console.log('[SpotiCap] Ready');
  },

  // ─── Navigation / Back Button ────────────────────────────
  // Intercepts History API to track SPA navigation.
  // goBack() is called from Java when Android back button is pressed.
  //
  // Fallback chain:
  //   1. SPA history.back() (our tracked stack)
  //   2. Return "no-history" → Java tries WebView.canGoBack()/goBack()
  //   3. Java refreshes to open.spotify.com as final fallback

  _hookHistory() {
    this._currentUrl = location.href;

    // Monkey-patch pushState to track forward navigation
    var origPush = history.pushState.bind(history);
    var self = this;
    history.pushState = function(state, title, url) {
      self._historyStack.push(self._currentUrl);
      origPush(state, title, url);
      self._currentUrl = location.href;
      console.log('[SpotiCap] pushState → depth ' + self._historyStack.length);
    };

    // replaceState swaps current entry, doesn't add to stack
    var origReplace = history.replaceState.bind(history);
    history.replaceState = function(state, title, url) {
      origReplace(state, title, url);
      self._currentUrl = location.href;
    };

    // popstate fires on browser back/forward
    window.addEventListener('popstate', function() {
      if (self._historyStack.length > 0) {
        self._historyStack.pop();
      }
      self._currentUrl = location.href;
      console.log('[SpotiCap] popstate → depth ' + self._historyStack.length);
    });

    console.log('[SpotiCap] History tracking hooked');
  },

  /**
   * Called from Java when Android back button is pressed.
   * Returns 'spa-back' if JS handled it, 'no-history' to let Java try.
   */
  goBack() {
    // Layer 0: close any open modal/overlay first, top-most wins
    // Priority: panel overlay (queue/lib rows) > fullscreen > connect > settings > library sidebar

    var panelOverlay = document.getElementById('sc-panel-overlay');
    if (panelOverlay) {
      console.log('[SpotiCap] goBack → closing panel overlay');
      var pb = document.getElementById('sc-panel-backdrop');
      if (pb) pb.click();
      return 'spa-back';
    }

    var fs = document.getElementById('sc-fullscreen-player');
    if (fs) {
      console.log('[SpotiCap] goBack → closing fullscreen player');
      fs.remove();
      if (this._fsUpdateTimer) clearInterval(this._fsUpdateTimer);
      return 'spa-back';
    }

    var connectBackdrop = document.getElementById('sc-connect-backdrop');
    if (connectBackdrop) {
      console.log('[SpotiCap] goBack → closing connect overlay');
      connectBackdrop.click();
      return 'spa-back';
    }

    var settingsBackdrop = document.getElementById('sc-settings-backdrop');
    if (settingsBackdrop) {
      console.log('[SpotiCap] goBack → closing settings modal');
      settingsBackdrop.click();
      return 'spa-back';
    }

    if (this._libraryOpen) {
      console.log('[SpotiCap] goBack → closing library overlay');
      this._closeLibraryOverlay();
      return 'spa-back';
    }

    // Layer 1: SPA history
    if (this._historyStack.length > 0) {
      console.log('[SpotiCap] goBack → SPA history.back()');
      history.back();
      return 'spa-back';
    }

    // Layer 2+3: hand off to Java (WebView back, then refresh)
    console.log('[SpotiCap] goBack → no SPA history, deferring to Java');
    return 'no-history';
  },

  // ─── DOM Tagger ──────────────────────────────────────────
  // Finds elements via stable anchors and tags them with sc-*
  // classes so CSS never depends on Spotify's hashed names.

  _tag(el, cls) {
    if (el && !el.classList.contains(cls)) el.classList.add(cls);
  },

  tagDOM() {
    this._tagRoot();
    this._tagPlayer();
    this._tagNav();
    this._tagShortcuts();
  },

  /** Root layout wrapper */
  _tagRoot() {
    var root = document.querySelector('[data-testid="root"]');
    if (!root) return;
    for (var i = 0; i < root.children.length; i++) {
      if (root.children[i].tagName === 'DIV') {
        this._tag(root.children[i], 'sc-root-inner');
        break;
      }
    }
  },

  /** Now-playing bar and all its inner sections */
  _tagPlayer() {
    var aside = document.querySelector('aside[data-testid="now-playing-bar"]');
    if (!aside) return;

    // Wrapper div that holds the aside
    this._tag(aside.parentElement, 'sc-player-wrapper');

    // Inner layout grid (first div child of aside)
    var inner = aside.querySelector(':scope > div');
    if (!inner) return;
    this._tag(inner, 'sc-player-inner');

    // First pass: identify track and controls sections
    var trackEl = null, controlsEl = null;
    for (var i = 0; i < inner.children.length; i++) {
      var child = inner.children[i];
      if (!trackEl && child.querySelector('[data-testid="now-playing-widget"]')) {
        trackEl = child;
      } else if (!controlsEl && child.querySelector('[data-testid="control-button-playpause"]')) {
        controlsEl = child;
      }
    }

    // Second pass: tag everything — track and controls get their tags,
    // everything else gets sc-player-right (hidden)
    for (var i = 0; i < inner.children.length; i++) {
      var child = inner.children[i];
      if (child === trackEl) {
        child.classList.remove('sc-player-right');
        this._tag(child, 'sc-player-track');
      } else if (child === controlsEl) {
        child.classList.remove('sc-player-right');
        this._tag(child, 'sc-player-controls');

        var cInner = child.querySelector(':scope > div');
        if (cInner) {
          this._tag(cInner, 'sc-controls-inner');
          for (var j = 0; j < cInner.children.length; j++) {
            var sub = cInner.children[j];
            if (sub.querySelector('[data-testid="control-button-playpause"]')) {
              this._tag(sub, 'sc-button-row');
            } else if (sub.querySelector('[data-testid="playback-position"]')) {
              this._tag(sub, 'sc-progress-row');
            }
          }
        }
      } else {
        this._tag(child, 'sc-player-right');
      }
    }

    // Track info: the child of now-playing-widget that has links (not cover art)
    var widget = aside.querySelector('[data-testid="now-playing-widget"]');
    if (widget) {
      for (var i = 0; i < widget.children.length; i++) {
        var ch = widget.children[i];
        if (!ch.querySelector('[data-testid="CoverSlotCollapsed__container"]') &&
            ch.querySelector('a')) {
          this._tag(ch, 'sc-track-info');
          break;
        }
      }

      // Create our own connect button inside the widget (don't move the original)
      if (!widget.querySelector('.sc-connect-btn')) {
        var wrap = document.createElement('div');
        wrap.className = 'sc-connect-btn';
        wrap.style.cssText = 'flex-shrink:0;margin-left:auto;padding:6px;cursor:pointer;';
        wrap.innerHTML =
          '<svg viewBox="0 0 16 16" width="20" height="20" fill="#b3b3b3">' +
          '<path d="M6 2.75C6 1.784 6.784 1 7.75 1h6.5c.966 0 1.75.784 1.75 1.75v10.5A1.75 1.75 0 0114.25 15h-6.5A1.75 1.75 0 016 13.25zm1.75-.25a.25.25 0 00-.25.25v10.5c0 .138.112.25.25.25h6.5a.25.25 0 00.25-.25V2.75a.25.25 0 00-.25-.25zm-6 0a.25.25 0 00-.25.25v6.5c0 .138.112.25.25.25H4V11H1.75A1.75 1.75 0 010 9.25v-6.5C0 1.784.784 1 1.75 1H4v1.5zM4 15H2v-1.5h2z"/>' +
          '<path d="M13 10a2 2 0 11-4 0 2 2 0 014 0m-1-5a1 1 0 11-2 0 1 1 0 012 0"/>' +
          '</svg>';
        wrap.addEventListener('click', function() {
          // Click Spotify's hidden original button to trigger the panel
          var origBtn = document.querySelector(
            'button[aria-label="Connect to a device"],' +
            'button[aria-label*="connect" i][aria-label*="device" i]'
          );
          if (origBtn) origBtn.click();
        });
        widget.appendChild(wrap);
      }
    }
  },

  /** Nav bar children: search area, user area, + inject library button */
  _tagNav() {
    var self = this;
    var nav = document.querySelector('[data-testid="global-nav-bar"]');
    if (!nav) return;
    var items = nav.querySelectorAll(':scope > *');
    for (var i = 0; i < items.length; i++) {
      if (items[i].querySelector('input, form, [role="search"]')) {
        this._tag(items[i], 'sc-nav-search');
      }
      if (items[i].querySelector('[data-testid="user-widget-link"]')) {
        this._tag(items[i], 'sc-nav-user');
      }
    }

    // Inject library button to the LEFT of the user account avatar
    if (!nav.querySelector('.sc-library-btn')) {
      var libBtn = document.createElement('button');
      libBtn.className = 'sc-library-btn';
      libBtn.setAttribute('aria-label', 'Your Library');
      libBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">' +
        '<path d="M14.5 2.134a1 1 0 0 1 1 0l6 3.464a1 1 0 0 1 .5.866V21a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1V3a1 1 0 0 1 .5-.866M16 4.732V20h4V7.041zM3 22a1 1 0 0 1-1-1V3a1 1 0 0 1 2 0v18a1 1 0 0 1-1 1m6 0a1 1 0 0 1-1-1V3a1 1 0 0 1 2 0v18a1 1 0 0 1-1 1"></path>' +
        '</svg>';

      libBtn.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        self._showLibraryOverlay();
      });

      // Insert before the user avatar (sc-nav-user)
      var navUser = nav.querySelector('.sc-nav-user');
      if (navUser) {
        nav.insertBefore(libBtn, navUser);
      } else {
        nav.appendChild(libBtn);
      }
    }
  },

  /** Good morning/afternoon/evening shortcut cards */
  _tagShortcuts() {
    var home = document.querySelector('[data-testid="home-page"]');
    if (!home) return;

    var sections = home.querySelectorAll('section');
    for (var s = 0; s < sections.length; s++) {
      var section = sections[s];
      if (!section.querySelector('[data-testid="shortcut-image"]')) continue;

      this._tag(section, 'sc-shortcuts-section');

      // Find the grid container (has multiple children + shortcut images)
      var grids = section.querySelectorAll(':scope > div > div');
      for (var g = 0; g < grids.length; g++) {
        var grid = grids[g];
        if (grid.children.length < 2 ||
            !grid.querySelector('[data-testid="shortcut-image"]')) continue;

        this._tag(grid, 'sc-shortcut-grid');

        // Tag each card
        for (var c = 0; c < grid.children.length; c++) {
          var item = grid.children[c];
          this._tag(item, 'sc-shortcut-item');

          // Drill through single-child wrapper divs to the actual card
          var card = item;
          while (card && card.children.length === 1 &&
                 card.firstElementChild &&
                 card.firstElementChild.tagName === 'DIV') {
            card = card.firstElementChild;
          }
          if (card && card.children.length >= 2) {
            this._tag(card, 'sc-shortcut-card');
            var kids = card.children;
            if (kids[0]) this._tag(kids[0], 'sc-shortcut-img');
            if (kids[1]) this._tag(kids[1], 'sc-shortcut-text');
            if (kids[2]) this._tag(kids[2], 'sc-shortcut-play');
          }
        }
        break; // first grid only
      }
      break; // first shortcuts section only
    }
  },

  _scheduleRetag() {
    if (this._tagTimer) clearTimeout(this._tagTimer);
    this._tagTimer = setTimeout(() => this.tagDOM(), 500);
  },

  // ─── Theme Engine ────────────────────────────────────────

  /**
   * Apply a named theme. CSS is appended to <body> so it loads
   * after all of Spotify's own stylesheets.
   */
  applyTheme(name) {
    if (!name || !this.themes[name]) {
      console.warn('[SpotiCap] Theme not found:', name);
      return;
    }
    var el = document.getElementById('spoticap-theme');
    if (!el) {
      el = document.createElement('style');
      el.id = 'spoticap-theme';
      el.setAttribute('data-spoticap', 'true');
    }
    el.textContent = this.themes[name];
    document.body.appendChild(el);
    this.activeTheme = name;
    console.log('[SpotiCap] Theme applied:', name);
  },

  clearTheme() {
    var el = document.getElementById('spoticap-theme');
    if (el) el.remove();
    this.activeTheme = null;
  },

  nextTheme() {
    var names = Object.keys(this.themes);
    if (names.length === 0) return;
    var idx = names.indexOf(this.activeTheme);
    var next = names[(idx + 1) % names.length];
    this.applyTheme(next);
  },

  /**
   * Watch for DOM changes: re-inject theme if removed by SPA navigation,
   * and re-tag elements as Spotify lazily loads content.
   */
  _watchDOM() {
    if (this._observer) this._observer.disconnect();

    this._observer = new MutationObserver(() => {
      if (!document.getElementById('spoticap-theme') && this.activeTheme) {
        this.applyTheme(this.activeTheme);
      }
      this._scheduleRetag();
    });

    this._observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('popstate', () => this._scheduleRetag());
  },

  // ─── Track Row Tap-to-Play ────────────────────────────
  // On desktop, clicking a track row plays it. But Spotify only
  // triggers play on the tiny column-1 button. We add a delegated
  // click handler so tapping anywhere on the row (except artist
  // links) triggers the play button.

  _setupTrackRowTap() {
    document.addEventListener('click', function(e) {
      // Find the closest tracklist-row
      var row = e.target.closest('[data-testid="tracklist-row"]');
      if (!row) return;

      // Allow: artist links (href starts with /artist)
      var clickedLink = e.target.closest('a[href]');
      if (clickedLink && clickedLink.getAttribute('href').startsWith('/artist')) return;

      // Allow: existing buttons (like/more/etc) EXCEPT the song title link
      var clickedButton = e.target.closest('button');
      if (clickedButton) return;

      // Everything else (song title, album art, row background, album link)
      // → play the track instead of navigating
      var playBtn = row.querySelector('[aria-colindex="1"] button');
      if (playBtn) {
        e.preventDefault();
        e.stopPropagation();
        playBtn.click();
      }
    }, true); // capture phase so we get it before Spotify
    console.log('[SpotiCap] Track row tap-to-play enabled');
  },

  // ─── Connect Panel ───────────────────────────────────
  // Spotify renders the device picker in a trapped side panel.
  // We clone its content into our own overlay on <body>, then
  // proxy device clicks back to the original hidden panel.
  // This avoids touching any ancestors (which broke main view).

  _connectOpen: false,

  _setupConnectPanel() {
    var self = this;

    document.addEventListener('click', function(e) {
      var btn = e.target.closest('button[aria-label*="Connect to a device"]') ||
                e.target.closest('button[aria-label*="connect" i][aria-label*="device" i]');
      if (!btn) return;
      if (self._connectOpen) return;

      console.log('[SpotiCap] Connect button clicked');

      // Ensure Spotify's panel is triggered
      var spotifyBtn = document.querySelector('button[aria-label="Connect to a device"]');
      if (spotifyBtn) spotifyBtn.click();

      // Poll for the panel to render device rows
      var attempts = 0;
      var check = setInterval(function() {
        attempts++;
        var panel = document.getElementById('Desktop_PanelContainer_Id');
        var hasDevices = panel &&
          panel.getAttribute('aria-label') === 'Connect to a device' &&
          panel.querySelector('[data-testid="device-picker-row-sidepanel"]');

        if (hasDevices) {
          clearInterval(check);
          self._showConnectOverlay(panel);
        } else if (attempts > 40) {
          clearInterval(check);
          console.log('[SpotiCap] Connect panel not found after 4s');
        }
      }, 100);
    });
  },

  _showConnectOverlay(srcPanel) {
    if (this._connectOpen) return;
    this._connectOpen = true;
    var self = this;

    console.log('[SpotiCap] Building connect overlay from panel clone');

    // Create backdrop + overlay on body (no ancestor issues)
    var backdrop = document.createElement('div');
    backdrop.id = 'sc-connect-backdrop';
    backdrop.style.cssText =
      'position:fixed;top:0;left:0;right:0;bottom:0;' +
      'background:rgba(0,0,0,0.6);z-index:19999;';

    var overlay = document.createElement('div');
    overlay.id = 'sc-connect-overlay';
    overlay.style.cssText =
      'position:fixed;top:60px;left:12px;right:12px;bottom:170px;' +
      'z-index:20000;background:#242629;border-radius:12px;' +
      'overflow-y:auto;padding:16px;color:#fff;' +
      'box-shadow:0 8px 32px rgba(0,0,0,0.7);';

    // Build device list from the original panel
    var title = document.createElement('div');
    title.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;';
    title.innerHTML = '<h2 style="margin:0;font-size:18px;font-weight:700;">Connect to a device</h2>';

    var closeBtn = document.createElement('button');
    closeBtn.textContent = '\u2715';
    closeBtn.style.cssText =
      'background:none;border:none;color:#fff;font-size:20px;' +
      'padding:8px;cursor:pointer;min-width:44px;min-height:44px;';
    title.appendChild(closeBtn);
    overlay.appendChild(title);

    // Find all device rows in original panel and create clickable copies
    var origRows = srcPanel.querySelectorAll('[data-testid="device-picker-row-sidepanel"]');
    origRows.forEach(function(origRow) {
      var titleEl = origRow.querySelector('[data-encore-id="listRowTitle"]');
      var deviceName = titleEl ? titleEl.textContent.trim() : 'Unknown';
      var isActive = origRow.querySelector('[style*="--text-bright-accent"]') !== null;

      var row = document.createElement('div');
      row.style.cssText =
        'display:flex;align-items:center;gap:12px;padding:14px 12px;' +
        'border-radius:8px;cursor:pointer;margin-bottom:4px;' +
        'background:' + (isActive ? 'rgba(239,132,80,0.15)' : 'rgba(255,255,255,0.05)') + ';';

      // Device icon
      var icon = document.createElement('div');
      icon.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="' +
        (isActive ? '#ef8450' : '#b3b3b3') + '">' +
        '<path d="M0 21a1 1 0 011-1h22a1 1 0 110 2H1a1 1 0 01-1-1M3 5a3 3 0 013-3h12a3 3 0 013 3v9a3 3 0 01-3 3H6a3 3 0 01-3-3zm3-1a1 1 0 00-1 1v9a1 1 0 001 1h12a1 1 0 001-1V5a1 1 0 00-1-1z"/></svg>';
      row.appendChild(icon);

      // Device name
      var label = document.createElement('span');
      label.textContent = deviceName;
      label.style.cssText = 'font-size:15px;font-weight:' + (isActive ? '700' : '400') + ';' +
        'color:' + (isActive ? '#ef8450' : '#fff') + ';';
      row.appendChild(label);

      if (isActive) {
        var badge = document.createElement('span');
        badge.textContent = 'Current';
        badge.style.cssText = 'margin-left:auto;font-size:11px;color:#ef8450;font-weight:600;';
        row.appendChild(badge);
      }

      // Click → trigger the original row's button in the hidden panel
      row.addEventListener('click', function() {
        console.log('[SpotiCap] Device selected: ' + deviceName);
        var origButton = origRow.querySelector('[role="button"]');
        if (origButton) origButton.click();
        setTimeout(closeOverlay, 300);
      });

      overlay.appendChild(row);
    });

    document.body.appendChild(backdrop);
    document.body.appendChild(overlay);
    console.log('[SpotiCap] Connect overlay shown with ' + origRows.length + ' devices');

    // ── Close logic ──
    var closeOverlay = function() {
      if (!self._connectOpen) return;
      self._connectOpen = false;
      console.log('[SpotiCap] Closing connect overlay');
      if (backdrop.parentElement) backdrop.remove();
      if (overlay.parentElement) overlay.remove();
      // Close Spotify's hidden panel too
      var panelClose = srcPanel.querySelector('[data-testid="PanelHeader_CloseButton"] button');
      if (panelClose) panelClose.click();
    };

    closeBtn.addEventListener('click', closeOverlay);
    backdrop.addEventListener('click', closeOverlay);
  },

  // ─── SpotiCap Settings Menu ───────────────────────────
  // Injects a "SpotiCap" item at the top of Spotify's user menu.
  // When clicked, opens a settings modal.

  _setupSettingsMenu() {
    var self = this;

    // Watch for the user menu appearing
    var observer = new MutationObserver(function() {
      var menu = document.querySelector('[data-testid="user-widget-menu"] ul[role="menu"]');
      if (!menu || menu.querySelector('.sc-settings-item')) return;

      // Create our menu item
      var li = document.createElement('li');
      li.setAttribute('role', 'presentation');
      li.className = 'sc-settings-item';

      var btn = document.createElement('button');
      btn.setAttribute('role', 'menuitem');
      btn.setAttribute('tabindex', '-1');
      btn.style.cssText =
        'display:flex;align-items:center;gap:8px;width:100%;padding:8px 12px;' +
        'background:none;border:none;color:#ef8450;cursor:pointer;font-size:14px;' +
        'font-weight:600;font-family:Montserrat,sans-serif;';
      btn.innerHTML =
        '<svg viewBox="0 0 16 16" width="16" height="16" fill="#ef8450">' +
        '<path d="M8 1a7 7 0 100 14A7 7 0 008 1zm0 1.5a5.5 5.5 0 110 11 5.5 5.5 0 010-11zM8 5a1 1 0 100 2 1 1 0 000-2zm-1 3.5a.5.5 0 01.5-.5h1a.5.5 0 01.5.5v3a.5.5 0 01-.5.5h-1a.5.5 0 01-.5-.5v-3z"/>' +
        '</svg>' +
        '<span>SpotiCap Settings</span>';

      btn.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        self._openSettingsModal();
        // Close Spotify's menu
        document.body.click();
      });

      li.appendChild(btn);

      // Insert as first item
      menu.insertBefore(li, menu.firstChild);

      // Add separator after our item
      var sep = document.createElement('li');
      sep.setAttribute('role', 'presentation');
      sep.style.cssText = 'border-bottom:1px solid rgba(255,255,255,0.1);margin:4px 12px;';
      menu.insertBefore(sep, li.nextSibling);
    });

    observer.observe(document.body, { childList: true, subtree: true });
  },

  _openSettingsModal() {
    // Don't open twice
    if (document.getElementById('sc-settings-modal')) return;

    var backdrop = document.createElement('div');
    backdrop.id = 'sc-settings-backdrop';
    backdrop.style.cssText =
      'position:fixed;top:0;left:0;right:0;bottom:0;' +
      'background:rgba(0,0,0,0.7);z-index:30000;';

    var modal = document.createElement('div');
    modal.id = 'sc-settings-modal';
    modal.style.cssText =
      'position:fixed;top:40px;left:12px;right:12px;bottom:40px;' +
      'z-index:30001;background:#242629;border-radius:16px;' +
      'overflow-y:auto;padding:20px;color:#fff;' +
      'box-shadow:0 12px 40px rgba(0,0,0,0.8);' +
      'font-family:Montserrat,sans-serif;';

    // Header
    var header = document.createElement('div');
    header.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;';
    header.innerHTML =
      '<h2 style="margin:0;font-size:22px;font-weight:700;color:#ef8450;">' +
      'SpotiCap v' + this.version + '</h2>';

    var closeBtn = document.createElement('button');
    closeBtn.textContent = '\u2715';
    closeBtn.style.cssText =
      'background:none;border:none;color:#fff;font-size:22px;' +
      'padding:8px;cursor:pointer;min-width:44px;min-height:44px;';
    header.appendChild(closeBtn);
    modal.appendChild(header);

    // Description
    var desc = document.createElement('p');
    desc.style.cssText = 'color:#b3b3b3;font-size:13px;margin-bottom:20px;';
    desc.textContent = 'put a cap on spotify`s tirany.';
    modal.appendChild(desc);

    // The image — load via Java bridge since we're on spotify.com domain
    var img = document.createElement('img');
    img.style.cssText =
      'width:100%;border-radius:10px;margin-bottom:16px;';
    img.alt = 'SpotiCap';
    if (typeof SpotiCapBridge !== 'undefined' && SpotiCapBridge.getAssetDataUrl) {
      img.src = SpotiCapBridge.getAssetDataUrl('img/spMeme.png');
    }
    modal.appendChild(img);

    // Links section
    var linksDiv = document.createElement('div');
    linksDiv.style.cssText = 'display:flex;flex-direction:column;gap:10px;margin-bottom:20px;';

    var linkStyle = 'display:flex;align-items:center;gap:10px;padding:12px 16px;' +
      'background:#333;border-radius:10px;color:#fff;text-decoration:none;font-size:14px;';

    var sourceLink = document.createElement('a');
    sourceLink.href = 'https://gitlab.com/spotihater/spoticap';
    sourceLink.target = '_blank';
    sourceLink.style.cssText = linkStyle;
    sourceLink.innerHTML =
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="#ef8450"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.3 3.44 9.8 8.2 11.39.6.11.82-.26.82-.58v-2.03c-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.09-.75.08-.73.08-.73 1.2.08 1.84 1.24 1.84 1.24 1.07 1.84 2.81 1.31 3.5 1 .1-.78.42-1.31.76-1.61-2.66-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 016.02 0c2.3-1.55 3.3-1.23 3.3-1.23.66 1.66.25 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.81 5.63-5.48 5.92.43.37.81 1.1.81 2.22v3.29c0 .32.22.7.82.58C20.56 21.8 24 17.3 24 12c0-6.63-5.37-12-12-12z"/></svg>' +
      'Source Code';
    linksDiv.appendChild(sourceLink);

    var telegramLink = document.createElement('a');
    telegramLink.href = 'https://t.me/spoticap';
    telegramLink.target = '_blank';
    telegramLink.style.cssText = linkStyle;
    telegramLink.innerHTML =
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="#ef8450"><path d="M12 0C5.37 0 0 5.37 0 12s5.37 12 12 12 12-5.37 12-12S18.63 0 12 0zm5.53 8.15l-1.83 8.63c-.14.62-.5.77-1.01.48l-2.8-2.06-1.35 1.3c-.15.15-.28.28-.57.28l.2-2.85 5.18-4.68c.23-.2-.05-.31-.35-.12L8.7 13.4l-2.76-.86c-.6-.19-.61-.6.13-.89l10.8-4.16c.5-.18.93.12.77.89l-.11-.23z"/></svg>' +
      'Official Download Channel';
    linksDiv.appendChild(telegramLink);

    modal.appendChild(linksDiv);

    document.body.appendChild(backdrop);
    document.body.appendChild(modal);

    var closeModal = function() {
      if (backdrop.parentElement) backdrop.remove();
      if (modal.parentElement) modal.remove();
    };

    closeBtn.addEventListener('click', closeModal);
    backdrop.addEventListener('click', closeModal);
  },

  // ─── Library Overlay ──────────────────────────────────
  // Spotify virtualizes the library (~26 rows in DOM at a time). Cloning
  // only gives us visible rows. Instead: un-hide Spotify's sidebar, style
  // it as a fullscreen overlay, let Spotify's scroll/virtualization work
  // natively. Restore styles on close.

  _libraryOpen: false,
  _libraryOrig: null,

  _showLibraryOverlay() {
    if (this._libraryOpen) return;
    var self = this;

    console.log('[SpotiCap] === Library open requested ===');

    var lib = document.querySelector('.YourLibraryX');
    if (!lib) {
      console.log('[SpotiCap] .YourLibraryX not in DOM');
      return;
    }

    // If library is collapsed, click "Open Your Library" to expand it first,
    // then retry after React re-renders
    var expandBtn = lib.querySelector('button[aria-label="Open Your Library"]');
    if (expandBtn) {
      console.log('[SpotiCap] Library is collapsed — expanding and retrying');
      expandBtn.click();
      setTimeout(function() { self._showLibraryOverlay(); }, 400);
      return;
    }

    console.log('[SpotiCap] Moving .YourLibraryX to <body> as fullscreen overlay');
    this._libraryOpen = true;

    // Save DOM position so we can put it back
    this._libraryOrig = {
      parent: lib.parentElement,
      nextSibling: lib.nextSibling,
      cssText: lib.style.cssText
    };

    // Move library to body — no ancestor CSS can interfere anymore
    document.body.appendChild(lib);

    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var headerPx = 60;
    var bottomPx = 60;
    var innerH = vh - headerPx - bottomPx;

    // Style library as fullscreen overlay
    var overlayStyles = {
      position: 'fixed',
      top: '0', left: '0', right: '0', bottom: '0',
      width: vw + 'px', height: vh + 'px',
      'z-index': '60000',
      background: '#303336',
      'padding-top': headerPx + 'px',
      'padding-bottom': bottomPx + 'px',
      'padding-left': '8px', 'padding-right': '8px',
      'box-sizing': 'border-box',
      display: 'flex', 'flex-direction': 'column',
      overflow: 'hidden',
      opacity: '1', visibility: 'visible',
      'pointer-events': 'auto', transform: 'none',
      margin: '0', flex: 'none'
    };
    Object.keys(overlayStyles).forEach(function(k) {
      lib.style.setProperty(k, overlayStyles[k], 'important');
    });

    var forceHeights = function() {
      var scrollHost = lib.querySelector('[data-overlayscrollbars="host"]');
      var padding = lib.querySelector('[data-overlayscrollbars-padding]');
      var viewport = lib.querySelector('[data-overlayscrollbars-viewport]');

      if (scrollHost) {
        scrollHost.style.setProperty('height', innerH + 'px', 'important');
        scrollHost.style.setProperty('width', '100%', 'important');
        scrollHost.style.setProperty('min-height', '0', 'important');
        scrollHost.style.setProperty('flex', 'none', 'important');
        scrollHost.style.setProperty('position', 'relative', 'important');
      }
      if (padding) {
        padding.style.setProperty('position', 'absolute', 'important');
        padding.style.setProperty('inset', '0', 'important');
        padding.style.setProperty('height', '100%', 'important');
        padding.style.setProperty('width', '100%', 'important');
      }
      if (viewport) {
        viewport.style.setProperty('position', 'absolute', 'important');
        viewport.style.setProperty('inset', '0', 'important');
        viewport.style.setProperty('height', innerH + 'px', 'important');
        viewport.style.setProperty('width', '100%', 'important');
        viewport.style.setProperty('overflow-y', 'auto', 'important');
        viewport.style.setProperty('overflow-x', 'hidden', 'important');
        viewport.style.setProperty('display', 'block', 'important');
      }
    };
    forceHeights();

    var pokeVirtualization = function() {
      window.dispatchEvent(new Event('resize'));
      var viewport = lib.querySelector('[data-overlayscrollbars-viewport]');
      if (viewport) {
        viewport.scrollTop = 2000;
        viewport.dispatchEvent(new Event('scroll', { bubbles: true }));
        setTimeout(function() {
          viewport.scrollTop = 0;
          viewport.dispatchEvent(new Event('scroll', { bubbles: true }));
        }, 80);
      }
    };

    // Single pass after 150ms — ResizeObserver fires by then
    setTimeout(function() {
      forceHeights();
      pokeVirtualization();
      var viewport = lib.querySelector('[data-overlayscrollbars-viewport]');
      console.log('[SpotiCap] Library ready. Rows: ' + lib.querySelectorAll('[role="row"]').length +
        (viewport ? ' viewport=' + viewport.clientHeight + 'h' : ''));
    }, 150);

    // Hide library's own header — we have our own close button
    var libHeader = lib.querySelector('header');
    if (libHeader) {
      libHeader.style.setProperty('display', 'none', 'important');
    }

    // Also hide any direct-child div wrappers of the header
    var headerWrap = libHeader && libHeader.parentElement;
    if (headerWrap && headerWrap !== lib) {
      headerWrap.style.setProperty('display', 'none', 'important');
    }

    // Hide the search-bar + sort-dropdown row (we don't need it in mobile overlay)
    var searchEl = lib.querySelector('[role="search"]');
    if (searchEl) {
      var searchContainer = searchEl.parentElement;
      if (searchContainer) {
        searchContainer.style.setProperty('display', 'none', 'important');
        // Also hide its parent wrapper if it only contained the search row
        var searchOuter = searchContainer.parentElement;
        if (searchOuter && searchOuter !== lib && searchOuter.children.length <= 2) {
          searchOuter.style.setProperty('display', 'none', 'important');
        }
      }
    }

    // Click proxy — moving the library out of React's root broke event
    // delegation, so navigate ourselves based on aria-labelledby URIs
    if (!lib._scClickHandlerAttached) {
      lib.addEventListener('click', function(e) {
        var row = e.target.closest('[role="row"] [aria-labelledby*="listrow-title-spotify"]') ||
                  e.target.closest('[aria-labelledby*="listrow-title-spotify"]');
        if (!row) return;
        var ll = row.getAttribute('aria-labelledby') || '';
        var m = ll.match(/spotify:(\w+):([\w]+)/);
        if (!m) {
          // collection:tracks special case
          if (ll.indexOf('spotify:collection:tracks') !== -1) {
            e.preventDefault(); e.stopPropagation();
            history.pushState({}, '', '/collection/tracks');
            window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
            self._closeLibraryOverlay();
          }
          return;
        }
        var type = m[1], id = m[2];
        var url = type === 'collection' ? '/collection/tracks' : '/' + type + '/' + id;
        console.log('[SpotiCap] Library → ' + url);
        e.preventDefault(); e.stopPropagation();
        history.pushState({}, '', url);
        window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
        self._closeLibraryOverlay();
      }, true);
      lib._scClickHandlerAttached = true;
    }

    // "My Library" title on top
    var title = document.createElement('div');
    title.id = 'sc-library-title';
    title.textContent = 'My Library';
    title.style.cssText =
      'position:fixed;top:14px;left:16px;z-index:60001;' +
      'color:#fff;font-size:22px;font-weight:700;' +
      'font-family:Montserrat,sans-serif;pointer-events:none;';
    document.body.appendChild(title);

    // Floating close button — plain white X, no background
    var closeBtn = document.createElement('button');
    closeBtn.id = 'sc-library-close';
    closeBtn.textContent = '\u2715';
    closeBtn.style.cssText =
      'position:fixed;top:10px;right:12px;z-index:60001;' +
      'background:none;border:none;color:#fff;' +
      'font-size:28px;font-weight:400;cursor:pointer;' +
      'width:44px;height:44px;padding:0;line-height:1;';
    closeBtn.addEventListener('click', function() { self._closeLibraryOverlay(); });
    document.body.appendChild(closeBtn);
  },

  _closeLibraryOverlay() {
    if (!this._libraryOpen) return;
    this._libraryOpen = false;
    console.log('[SpotiCap] Closing library overlay');

    var lib = document.querySelector('.YourLibraryX');
    if (lib && this._libraryOrig) {
      // Remove inline styles we set
      lib.style.cssText = this._libraryOrig.cssText;

      // Clear inline styles on scroll host/padding/viewport we modified
      var scrollHost = lib.querySelector('[data-overlayscrollbars="host"]');
      var padding = lib.querySelector('[data-overlayscrollbars-padding]');
      var viewport = lib.querySelector('[data-overlayscrollbars-viewport]');
      [scrollHost, padding, viewport].forEach(function(el) {
        if (!el) return;
        ['height','width','min-height','flex','position','top','left','right','bottom','inset','overflow-y','overflow-x','display'].forEach(function(p) {
          el.style.removeProperty(p);
        });
      });

      // Move back to original parent position
      try {
        if (this._libraryOrig.nextSibling && this._libraryOrig.parent.contains(this._libraryOrig.nextSibling)) {
          this._libraryOrig.parent.insertBefore(lib, this._libraryOrig.nextSibling);
        } else {
          this._libraryOrig.parent.appendChild(lib);
        }
      } catch (e) {
        console.log('[SpotiCap] Could not restore library DOM: ' + e.message);
      }
      this._libraryOrig = null;
    }

    var closeBtn = document.getElementById('sc-library-close');
    if (closeBtn) closeBtn.remove();
    var title = document.getElementById('sc-library-title');
    if (title) title.remove();
  },

  // ─── Queue Overlay ───────────────────────────────────
  // Clicks Spotify's queue button, waits for the panel to render,
  // then clones the queue list into our own overlay.

  _showQueueOverlay() {
    var self = this;
    var queueBtn = document.querySelector('button[data-testid="control-button-queue"]');
    if (queueBtn) queueBtn.click();

    var attempts = 0;
    var check = setInterval(function() {
      attempts++;
      var panel = document.getElementById('Desktop_PanelContainer_Id');
      var isQueue = panel && panel.getAttribute('aria-label') === 'Queue';
      var hasItems = isQueue && panel.querySelectorAll('[role="row"]').length > 0;

      if (hasItems) {
        clearInterval(check);
        self._buildQueueOverlay(panel);
      } else if (attempts > 40) {
        clearInterval(check);
        console.log('[SpotiCap] Queue panel not found');
      }
    }, 100);
  },

  _buildQueueOverlay(panel) {
    var self = this;
    var rows = panel.querySelectorAll('[role="row"]');
    if (rows.length === 0) return;

    this._buildPanelOverlay('Queue', rows, function(origRow) {
      // Click the play button inside the queue row
      var btn = origRow.querySelector('button[data-testid="play-button"]') ||
                origRow.querySelector('[role="button"]');
      if (btn) btn.click();
    }, function() {
      // On close, also close Spotify's queue panel
      var closeBtn = panel.querySelector('[data-testid="PanelHeader_CloseButton"] button');
      if (closeBtn) closeBtn.click();
    });
  },

  // ─── Generic Panel Overlay Builder ───────────────────
  // Clones row elements from a Spotify panel into our own fullscreen
  // overlay with touch-friendly styling and click proxying.

  _buildPanelOverlay(title, origRows, onItemClick, onClose) {
    if (document.getElementById('sc-panel-overlay')) return;
    var self = this;

    var backdrop = document.createElement('div');
    backdrop.id = 'sc-panel-backdrop';
    backdrop.style.cssText =
      'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:55999;';

    var overlay = document.createElement('div');
    overlay.id = 'sc-panel-overlay';
    overlay.style.cssText =
      'position:fixed;top:40px;left:12px;right:12px;bottom:40px;' +
      'z-index:56000;background:#242629;border-radius:12px;' +
      'overflow-y:auto;padding:14px;color:#fff;' +
      'font-family:Montserrat,sans-serif;' +
      'box-shadow:0 12px 40px rgba(0,0,0,0.7);';

    // Header
    var header = document.createElement('div');
    header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;position:sticky;top:-14px;background:#242629;padding:8px 0;';
    header.innerHTML = '<h2 style="margin:0;font-size:20px;font-weight:700;color:#ef8450;">' + title + '</h2>';

    var closeBtn = document.createElement('button');
    closeBtn.textContent = '\u2715';
    closeBtn.style.cssText =
      'background:none;border:none;color:#fff;font-size:22px;' +
      'padding:8px;cursor:pointer;min-width:44px;min-height:44px;';
    header.appendChild(closeBtn);
    overlay.appendChild(header);

    // Build rows
    origRows.forEach(function(origRow) {
      // Skip if the row has no visible content
      var titleEl = origRow.querySelector('[data-encore-id="listRowTitle"]') ||
                    origRow.querySelector('[data-encore-id="text"]');
      var name = titleEl ? titleEl.textContent.trim() : '';
      if (!name) return;

      var subtitleEl = origRow.querySelector('[data-encore-id="listRowSubtitle"]');
      var subtitle = subtitleEl ? subtitleEl.textContent.trim() : '';

      var img = origRow.querySelector('img');
      var imgSrc = img ? img.src : '';

      var row = document.createElement('div');
      row.style.cssText =
        'display:flex;align-items:center;gap:12px;padding:10px 8px;' +
        'border-radius:8px;cursor:pointer;margin-bottom:4px;' +
        'background:rgba(255,255,255,0.04);';

      var rowHTML = '';
      if (imgSrc) {
        rowHTML += '<img src="' + imgSrc + '" style="width:44px;height:44px;border-radius:4px;flex-shrink:0;object-fit:cover;" />';
      }
      rowHTML += '<div style="flex:1;min-width:0;overflow:hidden;">' +
                 '<div style="font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + name + '</div>';
      if (subtitle) {
        rowHTML += '<div style="font-size:12px;color:#b3b3b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + subtitle + '</div>';
      }
      rowHTML += '</div>';
      row.innerHTML = rowHTML;

      row.addEventListener('click', function(e) {
        if (onItemClick) onItemClick(origRow, e.target);
        closeOverlay();
      });

      overlay.appendChild(row);
    });

    document.body.appendChild(backdrop);
    document.body.appendChild(overlay);

    var closeOverlay = function() {
      if (backdrop.parentElement) backdrop.remove();
      if (overlay.parentElement) overlay.remove();
      if (onClose) onClose();
    };

    closeBtn.addEventListener('click', closeOverlay);
    backdrop.addEventListener('click', closeOverlay);
  },

  // ─── Fullscreen Now Playing ──────────────────────────
  // Tap album art in bottom player → opens fullscreen view with
  // large art, swipe-to-skip, playback controls, queue button.

  _fsUpdateTimer: null,

  _setupFullscreenPlayer() {
    var self = this;

    document.addEventListener('click', function(e) {
      if (e.target.closest('#sc-fullscreen-player')) return;
      if (e.target.closest('#sc-panel-overlay')) return;
      if (document.getElementById('sc-connect-backdrop')) return;

      var bar = e.target.closest('aside[data-testid="now-playing-bar"]');
      if (!bar) return;

      // HIGHEST priority: album art cover → always open fullscreen
      // (wins over any button/link wrappers Spotify might add)
      var cover = e.target.closest('[data-testid="CoverSlotCollapsed__container"]');
      if (cover) {
        e.preventDefault();
        e.stopPropagation();
        self._openFullscreenPlayer();
        return;
      }

      // Artist link → allow navigation
      var artistLink = e.target.closest('a[href^="/artist"]');
      if (artistLink) return;

      // Any other links (track/album titles) → open fullscreen instead of navigating
      var otherLink = e.target.closest('a[href]');
      if (otherLink) {
        e.preventDefault();
        e.stopPropagation();
        self._openFullscreenPlayer();
        return;
      }

      // Skip interactive elements
      if (e.target.closest('button, [role="button"], [role="slider"], input, .sc-connect-btn')) return;

      e.preventDefault();
      e.stopPropagation();
      self._openFullscreenPlayer();
    }, true);
  },

  _openFullscreenPlayer() {
    if (document.getElementById('sc-fullscreen-player')) return;
    var self = this;

    var overlay = document.createElement('div');
    overlay.id = 'sc-fullscreen-player';
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:50000;' +
      'background:linear-gradient(180deg,#2a2a2e 0%,#1a1b1e 100%);' +
      'display:flex;flex-direction:column;padding:20px;' +
      'color:#fff;font-family:Montserrat,sans-serif;' +
      'padding-top:max(20px, env(safe-area-inset-top));';

    // ── Top bar: minimize + queue ──
    var topBar = document.createElement('div');
    topBar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';

    var minBtn = document.createElement('button');
    minBtn.style.cssText = 'background:none;border:none;color:#fff;padding:8px;cursor:pointer;min-width:44px;min-height:44px;';
    minBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="24" height="24" fill="#fff">' +
      '<path d="M7 10l5 5 5-5z"/></svg>';
    minBtn.addEventListener('click', function() { overlay.remove(); clearInterval(self._fsUpdateTimer); });

    var queueBtn = document.createElement('button');
    queueBtn.style.cssText = 'background:none;border:none;color:#fff;padding:8px;cursor:pointer;min-width:44px;min-height:44px;';
    queueBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="22" height="22" fill="#fff">' +
      '<path d="M15 15H1v-1.5h14zm0-4.5H1V9h14zm-14-7A2.5 2.5 0 013.5 1h9a2.5 2.5 0 010 5h-9A2.5 2.5 0 011 3.5zm2.5-1a1 1 0 100 2h9a1 1 0 100-2z"/>' +
      '</svg>';
    queueBtn.addEventListener('click', function() {
      self._showQueueOverlay();
    });

    var connectFsBtn = document.createElement('button');
    connectFsBtn.style.cssText = 'background:none;border:none;color:#fff;padding:8px;cursor:pointer;min-width:44px;min-height:44px;';
    connectFsBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="22" height="22" fill="#fff">' +
      '<path d="M6 2.75C6 1.784 6.784 1 7.75 1h6.5c.966 0 1.75.784 1.75 1.75v10.5A1.75 1.75 0 0114.25 15h-6.5A1.75 1.75 0 016 13.25zm1.75-.25a.25.25 0 00-.25.25v10.5c0 .138.112.25.25.25h6.5a.25.25 0 00.25-.25V2.75a.25.25 0 00-.25-.25zm-6 0a.25.25 0 00-.25.25v6.5c0 .138.112.25.25.25H4V11H1.75A1.75 1.75 0 010 9.25v-6.5C0 1.784.784 1 1.75 1H4v1.5zM4 15H2v-1.5h2z"/>' +
      '<path d="M13 10a2 2 0 11-4 0 2 2 0 014 0m-1-5a1 1 0 11-2 0 1 1 0 012 0"/>' +
      '</svg>';
    connectFsBtn.addEventListener('click', function() {
      // Closing fullscreen to trigger connect is fine per user
      overlay.remove();
      clearInterval(self._fsUpdateTimer);
      var origBtn = document.querySelector('button[aria-label="Connect to a device"]');
      if (origBtn) origBtn.click();
    });

    var rightGroup = document.createElement('div');
    rightGroup.style.cssText = 'display:flex;align-items:center;gap:4px;';
    rightGroup.appendChild(connectFsBtn);
    rightGroup.appendChild(queueBtn);

    topBar.appendChild(minBtn);
    topBar.appendChild(rightGroup);
    overlay.appendChild(topBar);

    // ── Album art (swipeable, with prev/next cards flanking) ──
    var artWrap = document.createElement('div');
    artWrap.style.cssText =
      'flex:1;display:flex;align-items:center;justify-content:center;' +
      'margin:10px 0;touch-action:pan-y;user-select:none;' +
      'position:relative;overflow:hidden;';

    var cardStyle =
      'position:absolute;top:50%;width:85vw;aspect-ratio:1;max-height:60vh;' +
      'border-radius:14px;background:#2a2a2e;display:flex;align-items:center;' +
      'justify-content:center;color:#666;font-size:16px;font-weight:600;' +
      'pointer-events:none;will-change:transform;';

    // Previous card — just left of current (centered at -100vw from center)
    var artPrev = document.createElement('div');
    artPrev.style.cssText = cardStyle +
      'left:50%;transform:translate(calc(-50% - 100vw), -50%);';
    artPrev.textContent = '\u266A';

    // Next card — just right of current
    var artNext = document.createElement('div');
    artNext.style.cssText = cardStyle +
      'left:50%;transform:translate(calc(-50% + 100vw), -50%);';
    artNext.textContent = '\u266A';

    // Current art (center)
    var artImg = document.createElement('img');
    artImg.id = 'sc-fs-art';
    artImg.style.cssText =
      'max-width:85vw;max-height:60vh;border-radius:14px;' +
      'box-shadow:0 16px 48px rgba(0,0,0,0.7);' +
      'position:relative;z-index:2;will-change:transform;';
    artImg.draggable = false;

    artWrap.appendChild(artPrev);
    artWrap.appendChild(artImg);
    artWrap.appendChild(artNext);
    overlay.appendChild(artWrap);

    // Swipe — all 3 cards translate together, like an iOS-style gallery
    var startX = null, startY = null;

    var setTransforms = function(dx, useTransition) {
      var t = useTransition ? 'transform 0.25s ease-out' : 'none';
      artImg.style.transition = t;
      artPrev.style.transition = t;
      artNext.style.transition = t;
      artImg.style.transform = 'translateX(' + dx + 'px)';
      artPrev.style.transform = 'translate(calc(-50% - 100vw + ' + dx + 'px), -50%)';
      artNext.style.transform = 'translate(calc(-50% + 100vw + ' + dx + 'px), -50%)';
    };

    artWrap.addEventListener('touchstart', function(e) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    }, { passive: true });

    artWrap.addEventListener('touchmove', function(e) {
      if (startX === null) return;
      var dx = e.touches[0].clientX - startX;
      setTransforms(dx, false);
    }, { passive: true });

    artWrap.addEventListener('touchend', function(e) {
      if (startX === null) return;
      var dx = e.changedTouches[0].clientX - startX;
      var dy = e.changedTouches[0].clientY - startY;
      startX = null;

      // Not enough horizontal swipe → snap back
      if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx)) {
        setTransforms(0, true);
        return;
      }

      var direction = dx > 0 ? 1 : -1;
      var width = window.innerWidth;

      // Animate all three by full viewport width (so prev/next becomes center)
      setTransforms(direction * width, true);

      // Capture old title BEFORE click so we know when Spotify has updated
      var bar = document.querySelector('aside[data-testid="now-playing-bar"]');
      var titleEl = bar && bar.querySelector('[data-testid="context-item-info-title"]');
      var oldTitle = titleEl ? titleEl.textContent.trim() : '';

      // Trigger track change
      var btnSel = dx > 0
        ? 'button[data-testid="control-button-skip-back"]'
        : 'button[data-testid="control-button-skip-forward"]';
      var btn = document.querySelector(btnSel);
      if (btn) btn.click();

      // After the slide animation, reset cards position and show loading
      // state. Only update art/info once Spotify reports a new title.
      setTimeout(function() {
        setTransforms(0, false);

        // Loading state on the center card
        self._fsLoading = true;
        artImg.style.opacity = '0.2';
        artImg.style.filter = 'blur(8px)';
        var info = document.getElementById('sc-fs-info');
        if (info) info.innerHTML =
          '<h2 style="margin:0;font-size:22px;font-weight:700;color:#b3b3b3;">Loading\u2026</h2>' +
          '<p style="margin:6px 0 0;color:#666;font-size:14px;">&nbsp;</p>';

        // Poll for title change (up to 3s)
        var attempts = 0;
        var poll = setInterval(function() {
          attempts++;
          var bar2 = document.querySelector('aside[data-testid="now-playing-bar"]');
          var te2 = bar2 && bar2.querySelector('[data-testid="context-item-info-title"]');
          var newTitle = te2 ? te2.textContent.trim() : '';

          if (newTitle && newTitle !== oldTitle) {
            clearInterval(poll);
            self._fsLoading = false;
            artImg.style.opacity = '1';
            artImg.style.filter = '';
            self._updateFullscreenInfo();
          } else if (attempts > 30) {
            clearInterval(poll);
            self._fsLoading = false;
            artImg.style.opacity = '1';
            artImg.style.filter = '';
            self._updateFullscreenInfo();
          }
        }, 100);
      }, 270);
    });

    // ── Track info ──
    var info = document.createElement('div');
    info.id = 'sc-fs-info';
    info.style.cssText = 'text-align:center;margin:10px 0 20px;';
    overlay.appendChild(info);

    // ── Controls ──
    var controls = document.createElement('div');
    controls.style.cssText = 'display:flex;justify-content:center;align-items:center;gap:30px;margin-bottom:20px;';

    var prevBtn = self._makeFsCtlBtn(
      '<svg viewBox="0 0 16 16" width="28" height="28" fill="#fff"><path d="M3.3 1a.7.7 0 01.7.7v5.15l9.95-5.744a.7.7 0 011.05.606v12.575a.7.7 0 01-1.05.607L4 8.949V14.3a.7.7 0 01-.7.7H1.7a.7.7 0 01-.7-.7V1.7a.7.7 0 01.7-.7z"/></svg>',
      'control-button-skip-back'
    );

    var playBtn = document.createElement('button');
    playBtn.style.cssText =
      'background:#ef8450;border:none;color:#000;border-radius:50%;' +
      'width:72px;height:72px;display:flex;align-items:center;justify-content:center;' +
      'cursor:pointer;box-shadow:0 4px 16px rgba(239,132,80,0.4);';
    playBtn.id = 'sc-fs-playbtn';
    playBtn.addEventListener('click', function() {
      var b = document.querySelector('button[data-testid="control-button-playpause"]');
      if (b) b.click();
      setTimeout(function() { self._updateFullscreenInfo(); }, 200);
    });

    var nextBtn = self._makeFsCtlBtn(
      '<svg viewBox="0 0 16 16" width="28" height="28" fill="#fff"><path d="M12.7 1a.7.7 0 00-.7.7v5.15L2.05 1.107A.7.7 0 001 1.712v12.575a.7.7 0 001.05.607L12 9.149V14.3a.7.7 0 00.7.7h1.6a.7.7 0 00.7-.7V1.7a.7.7 0 00-.7-.7z"/></svg>',
      'control-button-skip-forward'
    );

    controls.appendChild(prevBtn);
    controls.appendChild(playBtn);
    controls.appendChild(nextBtn);
    overlay.appendChild(controls);

    // Secondary controls row: shuffle, like, repeat
    var extras = document.createElement('div');
    extras.style.cssText = 'display:flex;justify-content:center;align-items:center;gap:36px;margin-bottom:18px;';

    var makeExtraBtn = function(svg, id) {
      var b = document.createElement('button');
      b.id = id;
      b.style.cssText = 'background:none;border:none;cursor:pointer;padding:8px;' +
        'color:#b3b3b3;min-width:44px;min-height:44px;' +
        'display:flex;align-items:center;justify-content:center;';
      b.innerHTML = svg;
      return b;
    };

    // Shuffle
    var shuffleBtn = makeExtraBtn(
      '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor">' +
      '<path d="M13.151.922a.75.75 0 1 0-1.06 1.06L13.109 3H11.16a3.75 3.75 0 0 0-2.873 1.34l-6.173 7.356A2.25 2.25 0 0 1 .39 12.5H0V14h.391a3.75 3.75 0 0 0 2.873-1.34l6.173-7.356a2.25 2.25 0 0 1 1.724-.804h1.947l-1.017 1.018a.75.75 0 0 0 1.06 1.06L15.98 3.75zm-.06 9.097a.75.75 0 0 1 1.06 0l2.829 2.828-2.829 2.828a.75.75 0 1 1-1.06-1.06L14.11 13.5h-2.952a3.75 3.75 0 0 1-2.873-1.34l-.266-.317a.75.75 0 0 1 1.15-.964l.266.317a2.25 2.25 0 0 0 1.724.804h2.952l-1.018-1.018a.75.75 0 0 1 0-1.06z"/>' +
      '<path d="M.391 3.5h.391a3.75 3.75 0 0 1 2.873 1.34l.516.615a.75.75 0 0 1-1.15.964l-.516-.615a2.25 2.25 0 0 0-1.724-.804H0V3.5z"/>' +
      '</svg>',
      'sc-fs-shuffle'
    );
    shuffleBtn.addEventListener('click', function() {
      var b = document.querySelector(
        '[data-testid="now-playing-bar"] button[aria-label*="huffle" i]'
      );
      if (b) b.click();
      setTimeout(function() { self._updateFullscreenInfo(); }, 200);
    });

    // Like — heart icon (outline when not liked, filled orange when liked)
    var likeBtn = makeExtraBtn(
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">' +
      '<path d="M12 21s-6.716-4.35-9.243-8.49C1.07 9.64 2.39 5.5 6.072 4.6c2.2-.54 4.31.34 5.928 2.2 1.618-1.86 3.728-2.74 5.928-2.2 3.683.9 5.002 5.04 3.315 7.91C18.716 16.65 12 21 12 21z"/>' +
      '</svg>',
      'sc-fs-like'
    );
    likeBtn.addEventListener('click', function() {
      // Prefer the Liked Songs toggle (heart); fall back to add-to-playlist
      var b = document.querySelector(
        '[data-testid="now-playing-bar"] button[aria-label*="Liked Songs" i],' +
        '[data-testid="now-playing-bar"] button[aria-label*="Your Library" i]'
      ) || document.querySelector(
        '[data-testid="now-playing-bar"] button[aria-label*="Remove from" i],' +
        '[data-testid="now-playing-bar"] button[aria-label*="Save to" i],' +
        '[data-testid="now-playing-bar"] button[aria-label*="Add to" i],' +
        '[data-testid="now-playing-bar"] button[data-testid*="add-to"]'
      );
      if (!b) return;
      var label = (b.getAttribute('aria-label') || '').toLowerCase();
      // "Remove from..." or aria-checked=true = currently liked
      var wasLiked = label.indexOf('remove') !== -1 ||
                     b.getAttribute('aria-checked') === 'true' ||
                     b.getAttribute('data-active') === 'true';
      console.log('[SpotiCap] Like click — wasLiked=' + wasLiked + ' label="' + label + '"');
      b.click();
      if (wasLiked) {
        // Unlike is instant; close fullscreen
        overlay.remove();
        clearInterval(self._fsUpdateTimer);
      }
      // Not liked → Spotify opens "Add to playlist" modal on top; keep fullscreen
    });

    // Repeat
    var repeatBtn = makeExtraBtn(
      '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor">' +
      '<path d="M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5A3.75 3.75 0 0 1 16 4.75v5a3.75 3.75 0 0 1-3.75 3.75H9.81l1.018 1.018a.75.75 0 1 1-1.06 1.06L6.939 12.75l2.829-2.828a.75.75 0 1 1 1.06 1.06L9.811 12h2.439a2.25 2.25 0 0 0 2.25-2.25v-5a2.25 2.25 0 0 0-2.25-2.25h-8.5A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75z"/>' +
      '</svg>',
      'sc-fs-repeat'
    );
    repeatBtn.addEventListener('click', function() {
      var b = document.querySelector('button[aria-label*="Repeat" i], button[aria-label*="repeat" i]');
      if (b) b.click();
      setTimeout(function() { self._updateFullscreenInfo(); }, 150);
    });

    extras.appendChild(shuffleBtn);
    extras.appendChild(likeBtn);
    extras.appendChild(repeatBtn);
    overlay.appendChild(extras);

    document.body.appendChild(overlay);
    this._updateFullscreenInfo();

    // Auto-update every second (progress, track changes)
    this._fsUpdateTimer = setInterval(function() {
      if (!document.getElementById('sc-fullscreen-player')) {
        clearInterval(self._fsUpdateTimer);
        return;
      }
      self._updateFullscreenInfo();
    }, 1000);
  },

  _makeFsCtlBtn(svg, testId) {
    var btn = document.createElement('button');
    btn.style.cssText = 'background:none;border:none;color:#fff;cursor:pointer;padding:8px;';
    btn.innerHTML = svg;
    var self = this;
    btn.addEventListener('click', function() {
      var b = document.querySelector('button[data-testid="' + testId + '"]');
      if (b) b.click();
      setTimeout(function() { self._updateFullscreenInfo(); }, 400);
    });
    return btn;
  },

  _updateFullscreenInfo() {
    var overlay = document.getElementById('sc-fullscreen-player');
    if (!overlay) return;
    // Skip updates while waiting for a track change — prevents flicker
    if (this._fsLoading) return;
    var bar = document.querySelector('aside[data-testid="now-playing-bar"]');
    if (!bar) return;

    var titleEl = bar.querySelector('[data-testid="context-item-info-title"]');
    var title = titleEl ? titleEl.textContent.trim() : '';

    var artist = '';
    var trackInfo = bar.querySelector('.sc-track-info');
    if (trackInfo) {
      var clone = trackInfo.cloneNode(true);
      var t = clone.querySelector('[data-testid="context-item-info-title"]');
      if (t) t.remove();
      artist = clone.textContent.trim().replace(/\s+/g, ' ');
    }

    var info = document.getElementById('sc-fs-info');
    if (info) {
      info.innerHTML =
        '<h2 style="margin:0;font-size:22px;font-weight:700;">' +
          (title || '') + '</h2>' +
        '<p style="margin:6px 0 0;color:#b3b3b3;font-size:14px;">' +
          (artist || '') + '</p>';
    }

    // Album art — upgrade small URL to large
    var art = document.getElementById('sc-fs-art');
    var origArt = bar.querySelector('[data-testid="CoverSlotCollapsed__container"] img');
    if (art && origArt) {
      var url = origArt.src;
      // Spotify CDN: 00004851=64px, 00001e02=300px, 0000b273=640px
      var bigUrl = url.replace('00004851', '0000b273');
      if (art.src !== bigUrl) art.src = bigUrl;
    }

    // Update play/pause icon
    var playBtn = document.getElementById('sc-fs-playbtn');
    var origPlay = document.querySelector('button[data-testid="control-button-playpause"]');
    if (playBtn && origPlay) {
      var isPlaying = origPlay.getAttribute('aria-label') === 'Pause';
      playBtn.innerHTML = isPlaying
        ? '<svg viewBox="0 0 16 16" width="28" height="28" fill="#000"><path d="M2.7 1a.7.7 0 00-.7.7v12.6a.7.7 0 00.7.7h2.6a.7.7 0 00.7-.7V1.7a.7.7 0 00-.7-.7zm8 0a.7.7 0 00-.7.7v12.6a.7.7 0 00.7.7h2.6a.7.7 0 00.7-.7V1.7a.7.7 0 00-.7-.7z"/></svg>'
        : '<svg viewBox="0 0 16 16" width="28" height="28" fill="#000"><path d="M3 1.713a.7.7 0 011.05-.607l10.89 6.288a.7.7 0 010 1.212L4.05 14.894A.7.7 0 013 14.287z"/></svg>';
    }

    // Reflect shuffle/like/repeat state from Spotify's originals
    var shuffleFs = document.getElementById('sc-fs-shuffle');
    var origShuffle = document.querySelector(
      '[data-testid="now-playing-bar"] button[aria-label*="huffle" i]'
    );
    if (shuffleFs && origShuffle) {
      // Shuffle aria-label cycle:
      //   "Enable shuffle"       → off
      //   "Enable smart shuffle" → regular shuffle on (next click enables smart)
      //   "Disable shuffle"      → smart shuffle on (next click turns off)
      var label = (origShuffle.getAttribute('aria-label') || '').toLowerCase();
      var checked = origShuffle.getAttribute('aria-checked');
      var dataActive = origShuffle.getAttribute('data-active');

      // Only aria-checked="mixed" reliably signals SMART shuffle.
      // Other states (regular shuffle on, or smart-unavailable users) may
      // also show "Disable shuffle" in the label — don't assume smart from label.
      var mode;
      if (checked === 'mixed') {
        mode = 'smart';
      } else if (checked === 'true' || dataActive === 'true' ||
                 label.indexOf('disable') !== -1 ||
                 label.indexOf('smart') !== -1) {
        mode = 'regular';
      } else {
        mode = 'off';
      }

      shuffleFs.style.color = mode === 'off' ? '#b3b3b3' : '#ef8450';

      var shuffleArrows =
        '<path d="M13.151.922a.75.75 0 1 0-1.06 1.06L13.109 3H11.16a3.75 3.75 0 0 0-2.873 1.34l-6.173 7.356A2.25 2.25 0 0 1 .39 12.5H0V14h.391a3.75 3.75 0 0 0 2.873-1.34l6.173-7.356a2.25 2.25 0 0 1 1.724-.804h1.947l-1.017 1.018a.75.75 0 0 0 1.06 1.06L15.98 3.75zm-.06 9.097a.75.75 0 0 1 1.06 0l2.829 2.828-2.829 2.828a.75.75 0 1 1-1.06-1.06L14.11 13.5h-2.952a3.75 3.75 0 0 1-2.873-1.34l-.266-.317a.75.75 0 0 1 1.15-.964l.266.317a2.25 2.25 0 0 0 1.724.804h2.952l-1.018-1.018a.75.75 0 0 1 0-1.06z"/>' +
        '<path d="M.391 3.5h.391a3.75 3.75 0 0 1 2.873 1.34l.516.615a.75.75 0 0 1-1.15.964l-.516-.615a2.25 2.25 0 0 0-1.724-.804H0V3.5z"/>';
      var regularShuffle =
        '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor">' +
        shuffleArrows + '</svg>';
      // Star in top-right corner for smart mode
      var smartShuffle =
        '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor">' +
        shuffleArrows +
        '<path d="M13 0l.55 1.27L15 1.4l-1 .95.26 1.4L13 3.1l-1.26.65.26-1.4-1-.95 1.45-.13z"/>' +
        '</svg>';
      shuffleFs.innerHTML = mode === 'smart' ? smartShuffle : regularShuffle;
    }

    var likeFs = document.getElementById('sc-fs-like');
    var origLike = document.querySelector(
      '[data-testid="now-playing-bar"] button[aria-label*="Remove from" i],' +
      '[data-testid="now-playing-bar"] button[aria-label*="Add to" i],' +
      '[data-testid="now-playing-bar"] button[aria-label*="Save to" i]'
    );
    if (likeFs && origLike) {
      var isLiked = (origLike.getAttribute('aria-label') || '').toLowerCase().indexOf('remove') !== -1 ||
                    origLike.getAttribute('aria-checked') === 'true';
      likeFs.style.color = isLiked ? '#ef8450' : '#b3b3b3';
      likeFs.innerHTML = isLiked
        ? '<svg viewBox="0 0 16 16" width="22" height="22" fill="currentColor">' +
          '<path d="M15.724 4.22A4.313 4.313 0 0 0 12.192.814a4.269 4.269 0 0 0-3.622 1.13.837.837 0 0 1-1.14 0 4.272 4.272 0 0 0-3.62-1.13A4.313 4.313 0 0 0 .274 4.22a5.1 5.1 0 0 0 .403 2.989l.035.068a5.984 5.984 0 0 0 1.977 2.28l5.35 4.918c.076.071.212.071.289 0l5.349-4.917a5.99 5.99 0 0 0 1.978-2.282l.035-.067a5.1 5.1 0 0 0 .403-2.99z"/>' +
          '</svg>'
        : '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">' +
          '<path d="M12 21s-6.716-4.35-9.243-8.49C1.07 9.64 2.39 5.5 6.072 4.6c2.2-.54 4.31.34 5.928 2.2 1.618-1.86 3.728-2.74 5.928-2.2 3.683.9 5.002 5.04 3.315 7.91C18.716 16.65 12 21 12 21z"/>' +
          '</svg>';
    }

    var repeatFs = document.getElementById('sc-fs-repeat');
    var origRepeat = document.querySelector('button[aria-label*="Repeat" i], button[aria-label*="repeat" i]');
    if (repeatFs && origRepeat) {
      // Spotify repeat aria-label cycle:
      //   "Enable repeat"     → currently OFF    (clicking turns on repeat-all)
      //   "Enable repeat one" → currently ALL    (clicking goes to repeat-one)
      //   "Disable repeat"    → currently ONE    (clicking turns off)
      var repeatLabel = (origRepeat.getAttribute('aria-label') || '').toLowerCase();
      var mode;
      if (repeatLabel.indexOf('enable repeat one') !== -1) mode = 'all';
      else if (repeatLabel.indexOf('disable') !== -1) mode = 'one';
      else mode = 'off';

      repeatFs.style.color = mode === 'off' ? '#b3b3b3' : '#ef8450';

      // Always set the icon so it refreshes correctly on any state transition
      var regularRepeat =
        '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor">' +
        '<path d="M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5A3.75 3.75 0 0 1 16 4.75v5a3.75 3.75 0 0 1-3.75 3.75H9.81l1.018 1.018a.75.75 0 1 1-1.06 1.06L6.939 12.75l2.829-2.828a.75.75 0 1 1 1.06 1.06L9.811 12h2.439a2.25 2.25 0 0 0 2.25-2.25v-5a2.25 2.25 0 0 0-2.25-2.25h-8.5A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75z"/>' +
        '</svg>';
      var repeatOne =
        '<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor">' +
        '<path d="M0 4.75A3.75 3.75 0 0 1 3.75 1h8.5A3.75 3.75 0 0 1 16 4.75v5a3.75 3.75 0 0 1-3.75 3.75H9.81l1.018 1.018a.75.75 0 1 1-1.06 1.06L6.939 12.75l2.829-2.828a.75.75 0 1 1 1.06 1.06L9.811 12h2.439a2.25 2.25 0 0 0 2.25-2.25v-5a2.25 2.25 0 0 0-2.25-2.25h-8.5A2.25 2.25 0 0 0 1.5 4.75v5A2.25 2.25 0 0 0 3.75 12H5v1.5H3.75A3.75 3.75 0 0 1 0 9.75z"/>' +
        '<path d="M9.26 4.01L7 5.77v1.9l2-1.55v4.43h1V4.01z"/>' +
        '</svg>';
      repeatFs.innerHTML = mode === 'one' ? repeatOne : regularRepeat;
    }
  },

  // ─── Playback Monitor (for Android notification) ──────
  // Polls the now-playing bar and sends state to Java via
  // window.SpotiCapBridge so Android can show media controls.

  _watchPlayback() {
    // Poll every 2 seconds
    setInterval(() => this._reportPlayback(), 2000);
    // Initial report after a short delay
    setTimeout(() => this._reportPlayback(), 3000);
  },

  _reportPlayback() {
    if (typeof SpotiCapBridge === 'undefined') return;

    var bar = document.querySelector('[data-testid="now-playing-bar"]');
    if (!bar) return;

    // Title
    var titleEl = bar.querySelector('[data-testid="context-item-info-title"]');
    var title = titleEl ? titleEl.textContent.trim() : '';
    if (!title) return;

    // Artist — extract text that isn't the title from track info area
    var artist = '';
    var trackInfo = bar.querySelector('.sc-track-info');
    if (trackInfo) {
      var clone = trackInfo.cloneNode(true);
      var titleInClone = clone.querySelector('[data-testid="context-item-info-title"]');
      if (titleInClone) titleInClone.remove();
      artist = clone.textContent.trim().replace(/\s+/g, ' ');
    }

    // Album art URL
    var artImg = bar.querySelector('[data-testid="CoverSlotCollapsed__container"] img');
    var artUrl = artImg ? artImg.src : '';

    // Playing state — "Pause" label means music IS playing
    var playBtn = bar.querySelector('button[data-testid="control-button-playpause"]');
    var isPlaying = playBtn ? (playBtn.getAttribute('aria-label') === 'Pause') : false;

    SpotiCapBridge.updatePlayback(title, artist, artUrl, isPlaying);
  },

  // ─── Plugin System ───────────────────────────────────────

  registerPlugin(plugin) {
    if (!plugin || !plugin.name) return;
    this.plugins.push(plugin);
    if (typeof plugin.init === 'function') plugin.init(this);
    console.log('[SpotiCap] Plugin loaded:', plugin.name);
  },

  unregisterPlugin(name) {
    var idx = this.plugins.findIndex(function (p) { return p.name === name; });
    if (idx === -1) return;
    var plugin = this.plugins[idx];
    if (typeof plugin.destroy === 'function') plugin.destroy();
    this.plugins.splice(idx, 1);
  },

  // ─── Utilities ───────────────────────────────────────────

  injectCSS(id, css) {
    var el = document.getElementById('spoticap-' + id);
    if (!el) {
      el = document.createElement('style');
      el.id = 'spoticap-' + id;
      el.setAttribute('data-spoticap', 'true');
      document.body.appendChild(el);
    }
    el.textContent = css;
  },

  removeCSS(id) {
    var el = document.getElementById('spoticap-' + id);
    if (el) el.remove();
  },
};

window.SpotiCap = SpotiCap;
