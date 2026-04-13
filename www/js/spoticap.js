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
  version: '2.0.0',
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
    // Layer 1: SPA history — we have tracked pushState calls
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

  /** Nav bar children: search area, user area */
  _tagNav() {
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
    desc.textContent = 'Mobile Spotify customization framework. Settings coming soon.';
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
