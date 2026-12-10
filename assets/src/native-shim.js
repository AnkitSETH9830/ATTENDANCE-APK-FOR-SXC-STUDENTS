/**
 * Native Android APK shim implementing window.AntiGem + CORS-free fetch for online.sxccal.edu.
 */
(function () {
  if (window.AntiGem) return;
  const B = window.__NATIVE_BRIDGE__;
  if (!B) return;

  // Apply dark theme attribute to match CSS rules
  const applyThemeAttr = () => {
    const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  };
  applyThemeAttr();
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyThemeAttr);
  }

  const listeners = new Map();
  const backHandlers = [];
  const pendingCallbacks = new Map();
  let cbCounter = 1;

  function emit(event, data) {
    const list = listeners.get(event) || [];
    for (const fn of list) {
      try { fn(data); } catch (e) { console.error(e); }
    }
  }

  window.__NATIVE_CALLBACK__ = function (id, payloadJson) {
    const entry = pendingCallbacks.get(id);
    if (!entry) return;
    pendingCallbacks.delete(id);
    try {
      const val = payloadJson === undefined || payloadJson === '' ? null : JSON.parse(payloadJson);
      entry.resolve(val);
    } catch (e) {
      entry.reject(e);
    }
  };

  window.__NATIVE_EVENT__ = function (event, payloadJson) {
    let data = null;
    try { data = payloadJson ? JSON.parse(payloadJson) : null; } catch (_) {}
    emit(event, data);
  };

  window.__NATIVE_ON_BACK__ = function () {
    for (let i = backHandlers.length - 1; i >= 0; i -= 1) {
      try {
        if (backHandlers[i]() === true) return true;
      } catch (_) {}
    }
    return false;
  };

  function callAsync(fn) {
    const id = String(cbCounter++);
    return new Promise((resolve, reject) => {
      pendingCallbacks.set(id, { resolve, reject });
      fn(id);
    });
  }

  // Intercept fetch() for online.sxccal.edu through Java HttpURLConnection + CookieManager
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init = {}) {
    const url = typeof input === 'string' ? input : input.url;
    if (url && /^https:\/\/online\.sxccal\.edu\//i.test(url)) {
      const method = (init.method || 'GET').toUpperCase();
      const headers = init.headers || {};
      const ct = headers['Content-Type'] || headers['content-type'] || 'application/x-www-form-urlencoded';
      const bodyStr = init.body ? String(init.body) : '';
      const raw = B.nativeFetch(url, method, ct, bodyStr);
      const res = JSON.parse(raw);
      if (res.error) throw new TypeError(res.error);
      const bytes = Uint8Array.from(atob(res.base64 || ''), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: res.status || 200,
        headers: { 'Content-Type': res.contentType || 'text/html; charset=utf-8' },
      });
    }
    return origFetch(input, init);
  };

  window.AntiGem = {
    sdk: 1,
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    off(ev, fn) {
      const arr = listeners.get(ev);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    onBack(fn) {
      backHandlers.push(fn);
      return () => {
        const idx = backHandlers.indexOf(fn);
        if (idx >= 0) backHandlers.splice(idx, 1);
      };
    },
    storage: {
      get(key, fallback) {
        const raw = B.storageGet(String(key));
        if (raw === null || raw === undefined || raw === '') return fallback;
        try { return JSON.parse(raw); } catch (_) { return fallback; }
      },
      set(key, value) {
        B.storageSet(String(key), JSON.stringify(value));
      },
      remove(key) {
        B.storageRemove(String(key));
      },
    },
    permissions: {
      query(name) {
        return B.queryPermission(String(name));
      },
      async request(name) {
        return callAsync((id) => B.requestPermission(id, String(name)));
      },
    },
    ui: {
      toast(text) {
        B.toast(String(text || ''));
      },
      async confirm(opts) {
        const o = typeof opts === 'string' ? { message: opts } : (opts || {});
        return Boolean(await callAsync((id) => B.showConfirm(id, o.title || 'Confirm', o.message || '', o.ok || 'OK', o.cancel || 'Cancel')));
      },
      async prompt(opts) {
        const o = typeof opts === 'string' ? { message: opts } : (opts || {});
        return callAsync((id) => B.showPrompt(id, o.title || 'Input', o.message || '', o.value || '', o.placeholder || ''));
      },
      async pickTime(opts) {
        const o = opts || {};
        return callAsync((id) => B.pickTime(id, o.value || '08:15'));
      },
    },
    device: {
      haptic(kind) {
        B.haptic(String(kind || 'light'));
      },
    },
    fs: {
      async pick(opts) {
        const dataUrl = await callAsync((id) => B.pickImage(id));
        if (!dataUrl) return [];
        return [{ name: 'screenshot.png', path: dataUrl, type: 'image/png' }];
      },
      url(path) {
        return path;
      },
    },
    notify: {
      async channel() { return { id: 'attendance-reminders', importance: 'high' }; },
      async cancel(id) { B.cancelReminder(String(id || '')); },
      async schedule(opts) {
        const days = Array.isArray(opts?.repeat?.days) ? opts.repeat.days.join(',') : 'mon,tue,wed,thu,fri,sat';
        B.scheduleMorningReminder(opts?.at || '08:15', days);
        return { id: opts?.id || 'sxc-morning-attendance', at: Date.now(), repeat: days };
      },
      async show(opts) {
        B.showReminderNow(opts?.title || 'Did you attend college today?', opts?.body || '');
        return { id: opts?.id || 'sxc-test' };
      },
      async dismiss(id) { B.dismissNotification(String(id || '')); },
      async list() { return []; },
    },
    background: {
      async cancel() { B.cancelFollowUp(); },
      async register(name, opts) {
        const days = Array.isArray(opts?.repeat?.days) ? opts.repeat.days.join(',') : 'mon,tue,wed,thu,fri,sat';
        B.scheduleFollowUp(opts?.at || '10:05', days);
        return { name, schedule: days, next: Date.now() };
      },
      async list() { return []; },
    },
  };
})();
