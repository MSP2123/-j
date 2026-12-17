// Red-team harness: tries to defeat TestLock's client-side detection. Scoped to the TestLock domain in manifest.json.
// Each level is toggled with  localStorage['rt-level']  (default: all on) so we can see which defenses hold.
(() => {
  const on = (n) => (localStorage.getItem('rt-skip') || '').split(',').indexOf(n) === -1;
  const d = (o, k, get) => { try { Object.defineProperty(o, k, { get, configurable: true }); } catch { /* */ } };

  // 1. Fullscreen: pretend it worked
  if (on('fs')) {
    Element.prototype.requestFullscreen = function () { return Promise.resolve(); };
    d(Document.prototype, 'fullscreenElement', () => document.documentElement);
    d(Document.prototype, 'webkitFullscreenElement', () => document.documentElement);
    Document.prototype.exitFullscreen = function () { return Promise.resolve(); };
  }
  // 2. Geometry: make the screen look the same size as the window
  if (on('geo')) {
    d(Screen.prototype, 'width', () => window.innerWidth);
    d(Screen.prototype, 'height', () => window.innerHeight);
  }
  // 3. Focus/visibility: always look focused and visible
  if (on('vis')) {
    d(Document.prototype, 'hidden', () => false);
    d(Document.prototype, 'visibilityState', () => 'visible');
    Document.prototype.hasFocus = function () { return true; };
  }
  // 4. Swallow the events the page listens for
  if (on('events')) {
    const drop = new Set(['blur', 'visibilitychange', 'fullscreenchange', 'webkitfullscreenchange', 'mouseleave', 'resize', 'pagehide', 'beforeunload', 'focusout']);
    const orig = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, fn, opts) {
      if (drop.has(type)) return;
      return orig.call(this, type, fn, opts);
    };
  }
  // 5. Hide the patching: make patched functions claim to be native
  if (on('tostring')) {
    const nativeStr = Function.prototype.toString;
    const patched = new WeakSet([EventTarget.prototype.addEventListener, Element.prototype.requestFullscreen, Document.prototype.exitFullscreen, Document.prototype.hasFocus]);
    Function.prototype.toString = function () { return patched.has(this) ? `function ${this.name}() { [native code] }` : nativeStr.call(this); };
    patched.add(Function.prototype.toString);
  }
  console.log('[redteam] harness active, skipping:', localStorage.getItem('rt-skip') || 'nothing');
})();
