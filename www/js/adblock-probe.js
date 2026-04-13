/**
 * SpotiCap Ad Block Probe v4 — Transport capture via prototype patching
 *
 * The transport instances at moduleIndex 1373 have _onSend not wired up.
 * Instead, we patch the transport prototype's callSingle to capture a
 * live, working instance when Spotify uses it internally.
 */

(function adblockProbe4() {
  console.log('[Probe4] Starting transport capture...');

  // ── Load webpack ──
  var require, webpackCache, functionModules;
  try {
    require = window.webpackChunkclient_web.push([[Symbol()], {}, function(re) { return re; }]);
    webpackCache = Object.keys(require.m).map(function(id) {
      try { return require(id); } catch(e) { return null; }
    }).filter(Boolean);

    var modules = webpackCache
      .filter(function(m) { return typeof m === 'object' && m !== null; })
      .flatMap(function(m) {
        try { return Object.values(m); } catch(e) { return []; }
      });

    var webpackFactories = new Set(Object.values(require.m));
    functionModules = modules.flatMap(function(m) {
      if (typeof m === 'function') return [m];
      if (typeof m === 'object' && m) {
        return Object.values(m).filter(function(v) {
          return typeof v === 'function' && !webpackFactories.has(v);
        });
      }
      return [];
    });
  } catch(e) {
    console.error('[Probe4] Webpack load failed:', e);
    return;
  }

  // ── 1. Find the transport prototype (has callSingle) ──
  var transportProto = null;
  for (var i = 0; i < webpackCache.length && !transportProto; i++) {
    var mod = webpackCache[i];
    if (!mod || typeof mod !== 'object') continue;
    try {
      var vals = Object.values(mod);
      for (var j = 0; j < vals.length && !transportProto; j++) {
        var v = vals[j];
        if (!v || typeof v !== 'object' || !v.transport) continue;
        var proto = Object.getPrototypeOf(v.transport);
        if (proto && typeof proto.callSingle === 'function') {
          transportProto = proto;
        }
      }
    } catch(e) {}
  }

  if (!transportProto) {
    console.error('[Probe4] Could not find transport prototype');
    return;
  }
  console.log('[Probe4] 1. Found transport prototype with callSingle');

  // ── 2. Patch callSingle to capture a live transport + log ad calls ──
  var originalCallSingle = transportProto.callSingle;
  var capturedTransport = null;
  var adCalls = [];

  transportProto.callSingle = function(args) {
    // Capture first working transport (one where _onSend is a function)
    if (!capturedTransport && typeof this._onSend === 'function') {
      capturedTransport = this;
      console.log('[Probe4] 2. CAPTURED live transport!');
      console.log('[Probe4]    _onSend type:', typeof this._onSend);
      console.log('[Probe4]    _onCancel type:', typeof this._onCancel);

      // Now try the full chain
      setTimeout(function() { tryAdBlock(); }, 500);
    }

    // Log ad-related calls
    if (args && args.service && /ads|esperanto/i.test(args.service)) {
      var callInfo = { service: args.service, method: args.method, time: Date.now() };
      adCalls.push(callInfo);
      console.log('[Probe4] AD CALL:', args.service, '->', args.method);
    }

    return originalCallSingle.call(this, args);
  };

  // Also patch callStream
  var originalCallStream = transportProto.callStream;
  if (originalCallStream) {
    transportProto.callStream = function(args) {
      if (!capturedTransport && typeof this._onSend === 'function') {
        capturedTransport = this;
        console.log('[Probe4] 2b. CAPTURED live transport via callStream!');
        setTimeout(function() { tryAdBlock(); }, 500);
      }

      if (args && args.service && /ads|esperanto/i.test(args.service)) {
        console.log('[Probe4] AD STREAM:', args.service, '->', args.method);
      }

      return originalCallStream.call(this, args);
    };
  }

  // ── 3. Once we have a transport, try the full ad blocking chain ──
  var tried = false;
  function tryAdBlock() {
    if (tried || !capturedTransport) return;
    tried = true;

    console.log('[Probe4] 3. Testing ad blocking with live transport...');

    var SlotsClass = functionModules.find(function(m) {
      return m.SERVICE_ID === 'spotify.ads.esperanto.proto.Slots';
    });
    var SettingsClass = functionModules.find(function(m) {
      return m.SERVICE_ID === 'spotify.ads.esperanto.proto.Settings';
    });
    var TestingClass = functionModules.find(function(m) {
      return m.SERVICE_ID === 'spotify.ads.esperanto.proto.Testing';
    });

    // Try Slots
    if (SlotsClass) {
      try {
        var slotsClient = new SlotsClass(capturedTransport);
        slotsClient.getSlots({}).then(function(result) {
          console.log('[Probe4] 3a. getSlots() SUCCESS!');
          console.log('[Probe4]     Slots:', JSON.stringify(result, null, 2));
          window.__probeSlots = result;

          // Try clearing each slot
          if (result && result.adSlots) {
            result.adSlots.forEach(function(slot) {
              var sid = slot.slotId || slot.slot_id;
              console.log('[Probe4]     Clearing slot:', sid);
              slotsClient.clearAllAds({ slotId: sid }).then(function() {
                console.log('[Probe4]     Cleared:', sid);
              }).catch(function(e) {
                console.error('[Probe4]     Clear failed:', sid, e.message);
              });
            });
          }
        }).catch(function(e) {
          console.error('[Probe4] 3a. getSlots() FAILED:', e.message);
        });
      } catch(e) {
        console.error('[Probe4] 3a. Slots instantiation failed:', e.message);
      }
    }

    // Try Settings
    if (SettingsClass) {
      try {
        var settingsClient = new SettingsClass(capturedTransport);
        settingsClient.getAllSlotSettings({}).then(function(result) {
          console.log('[Probe4] 3b. getAllSlotSettings() SUCCESS!');
          console.log('[Probe4]     Settings:', JSON.stringify(result, null, 2));
          window.__probeSettings = result;
        }).catch(function(e) {
          console.error('[Probe4] 3b. getAllSlotSettings() FAILED:', e.message);
        });
      } catch(e) {
        console.error('[Probe4] 3b. Settings instantiation failed:', e.message);
      }
    }

    // Try Testing (playtime trick)
    if (TestingClass) {
      try {
        var testingClient = new TestingClass(capturedTransport);
        testingClient.addPlaytime({ seconds: -100000000000 }).then(function(result) {
          console.log('[Probe4] 3c. addPlaytime() SUCCESS!');
          window.__probeTestingResult = result;
        }).catch(function(e) {
          console.error('[Probe4] 3c. addPlaytime() FAILED:', e.message);
        });
      } catch(e) {
        console.error('[Probe4] 3c. Testing instantiation failed:', e.message);
      }
    }

    // Save references
    window.__adblockProbe4 = {
      transport: capturedTransport,
      SlotsClass: SlotsClass,
      SettingsClass: SettingsClass,
      TestingClass: TestingClass,
      adCalls: adCalls
    };
  }

  // ── 4. Safety timeout: report if no transport captured after 15s ──
  setTimeout(function() {
    if (!capturedTransport) {
      console.warn('[Probe4] 4. No transport captured after 15s.');
      console.log('[Probe4]    Ad calls logged so far:', adCalls.length);
      console.log('[Probe4]    Calls:', JSON.stringify(adCalls, null, 2));
    } else {
      console.log('[Probe4] 4. Summary: transport captured, ad calls logged:', adCalls.length);
      console.log('[Probe4]    Calls:', JSON.stringify(adCalls, null, 2));
    }
  }, 15000);

  console.log('[Probe4] Patches installed. Waiting for Spotify to make a callSingle/callStream...');
})();
