/**
 * SpotiCap AdBlock — CSS hiding for ad UI elements
 *
 * Network-level ad blocking is handled natively in shouldInterceptRequest().
 * This script hides visual ad elements that slip through (upgrade prompts,
 * sponsored content, premium nag buttons).
 */

(function spoticapAdblock() {
  if (window.__spoticapAdblock) return;
  window.__spoticapAdblock = true;

  var TAG = '[SpotiCap:AdBlock]';

  // ── CSS ad hiding ──
  var css = document.createElement('style');
  css.id = 'spoticap-adblock';
  css.setAttribute('data-spoticap', 'true');
  css.textContent = [
    // Upgrade / premium nag buttons
    '.main-topBar-UpgradeButton',
    'button[class*="UpgradeButton"]',
    'a[href*="/premium/"]',
    '.main-contextMenu-menuItem a[href*="spotify.com/premium"]',
    // Ad containers
    '.main-leaderboardComponent-container',
    '.sponsor-container',
    'div[data-testid*="hpto"]',
    'div[data-testid*="ad-"]',
    'div[data-testid="sponsored-item"]',
    // Ad iframes
    'iframe[src*="ads"]',
    'iframe[src*="doubleclick"]',
    'iframe[src*="googlesyndication"]',
    // Spicetify-known ad element classes
    '.SChMe0Tert7lmc5jqH01',
    '.AwF4EfqLOIJ2xO7CjHoX',
    '.UlkNeRDFoia4UDWtrOr4',
    '.DT8FJnRKoRVWo77CPQbQ',
    '._Cq69xKZBtHaaeMZXIdk',
  ].join(',\n') + ' { display: none !important; }';

  function injectCSS() {
    if (!document.getElementById('spoticap-adblock')) {
      (document.head || document.documentElement).appendChild(css);
    }
  }
  injectCSS();

  // ── DOM observer — re-inject CSS if Spotify removes it ──
  var observer = new MutationObserver(function() {
    injectCSS();
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', function() {
      observer.observe(document.body, { childList: true, subtree: true });
    });
  }

  console.log(TAG, 'CSS ad hiding active');
})();
