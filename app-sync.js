/* Bank Posting Analyzer - Offline IndexedDB & Google Drive Cloud Sync */
(function (global) {
  'use strict';

  const DB_NAME = 'bpa_offline_db_v1';
  const DB_VERSION = 1;
  const STORE_STATE = 'state';
  const STORE_ATT = 'attachments';

  const LIB_URLS = {
    xlsx: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
    pdf: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    pdfWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
    jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
    exceljs: 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js'
  };

  let dbPromise = null;
  let syncTimer = null;
  let isSyncing = false;
  const loadedScripts = new Map();

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in global)) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_STATE)) db.createObjectStore(STORE_STATE);
        if (!db.objectStoreNames.contains(STORE_ATT)) db.createObjectStore(STORE_ATT, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('DB open failed'));
    });
    return dbPromise;
  }

  async function dbGet(key, fallback = null) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_STATE, 'readonly');
        const req = tx.objectStore(STORE_STATE).get(key);
        req.onsuccess = () => resolve(req.result !== undefined ? req.result : fallback);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      try {
        const raw = localStorage.getItem('bpa_fb_' + key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (__) {
        return fallback;
      }
    }
  }

  async function dbSet(key, val) {
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_STATE, 'readwrite');
        tx.objectStore(STORE_STATE).put(val, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch (_) {
      try {
        localStorage.setItem('bpa_fb_' + key, JSON.stringify(val));
      } catch (__) {}
      return false;
    }
  }

  async function dbDel(key) {
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_STATE, 'readwrite');
        tx.objectStore(STORE_STATE).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {}
  }

  async function listAttachments() {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_ATT, 'readonly');
        const req = tx.objectStore(STORE_ATT).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return [];
    }
  }

  async function saveAttachment(file) {
    const buf = await file.arrayBuffer();
    const rec = {
      id: 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      name: file.name,
      type: file.type || 'application/octet-stream',
      size: file.size || 0,
      date: new Date().toISOString(),
      blob: new Blob([buf], { type: file.type || 'application/octet-stream' })
    };
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ATT, 'readwrite');
      tx.objectStore(STORE_ATT).put(rec);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
    return rec;
  }

  async function deleteAttachment(id) {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ATT, 'readwrite');
      tx.objectStore(STORE_ATT).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  function loadScript(src) {
    if (loadedScripts.has(src)) return loadedScripts.get(src);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve(true);
      s.onerror = () => {
        loadedScripts.delete(src);
        reject(new Error('Library offline/unavailable: ' + src.split('/').pop()));
      };
      document.head.appendChild(s);
    });
    loadedScripts.set(src, p);
    return p;
  }

  async function ensureXLSX() {
    if (global.XLSX) return global.XLSX;
    await loadScript(LIB_URLS.xlsx);
    return global.XLSX;
  }

  async function ensurePDF() {
    if (global.pdfjsLib) return global.pdfjsLib;
    await loadScript(LIB_URLS.pdf);
    if (global.pdfjsLib && global.pdfjsLib.GlobalWorkerOptions) {
      global.pdfjsLib.GlobalWorkerOptions.workerSrc = LIB_URLS.pdfWorker;
    }
    return global.pdfjsLib;
  }

  async function ensureExcelJS() {
    if (global.ExcelJS) return global.ExcelJS;
    await loadScript(LIB_URLS.exceljs);
    return global.ExcelJS;
  }

  async function ensureJSZip() {
    if (global.JSZip) return global.JSZip;
    await loadScript(LIB_URLS.jszip);
    return global.JSZip;
  }

  function updateBadge(text, state) {
    const b = document.getElementById('backupBadge');
    if (!b) return;
    b.textContent = text;
    if (state === 'err') {
      b.style.background = 'rgba(217,45,32,.15)';
      b.style.color = '#b42318';
    } else if (state === 'ok') {
      b.style.background = 'rgba(21,128,61,.15)';
      b.style.color = '#15803d';
    } else if (state === 'warn') {
      b.style.background = 'rgba(180,83,9,.15)';
      b.style.color = '#b45309';
    } else {
      b.style.background = '';
      b.style.color = '';
    }
  }

  async function callAppsScript(cfg, body) {
    if (!cfg || !cfg.url) throw new Error('Drive Script URL not configured');
    if (!navigator.onLine) throw new Error('Device is offline');
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    // Apps Script can run up to ~6 min; a big org (thousands of rows) needs more than 25 s
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 120000) : null;
    try {
      const res = await fetch(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined
      });
      const txt = await res.text();
      try {
        return JSON.parse(txt);
      } catch (_) {
        return { ok: res.ok, raw: txt };
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Server reply pawa jay ni (2 minute+). Net ba server dhimey cholche "" abar Sync Now dien.');
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function pushToDrive(cfg, snapshot) {
    if (isSyncing) return { ok: false, skipped: true };
    if (!cfg || !cfg.url) return { ok: false, error: 'No URL' };
    if (!navigator.onLine) {
      updateBadge('Offline Saved', 'warn');
      return { ok: false, offline: true };
    }
    isSyncing = true;
    updateBadge('Syncing...', '');
    try {
      const out = await callAppsScript(cfg, {
        action: 'push',
        key: cfg.key || '',
        orgId: (snapshot.orgs && snapshot.orgs[0] && snapshot.orgs[0].id) || '00-00-0001',
        updatedAt: new Date().toISOString(),
        payload: snapshot
      });
      if (out && out.error) throw new Error(out.error);
      const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      updateBadge('Synced ' + t, 'ok');
      return { ok: true, res: out };
    } catch (err) {
      updateBadge(navigator.onLine ? 'Sync Pending' : 'Offline Saved', 'err');
      return { ok: false, error: err.message || String(err) };
    } finally {
      isSyncing = false;
    }
  }

  async function pullFromDrive(cfg, orgId) {
    if (!cfg || !cfg.url) throw new Error('Drive Script URL missing');
    if (!navigator.onLine) throw new Error('Device is offline');
    updateBadge('Pulling...', '');
    try {
      const out = await callAppsScript(cfg, {
        action: 'pull',
        key: cfg.key || '',
        orgId: orgId || '00-00-0001'
      });
      if (out && out.error) throw new Error(out.error);
      updateBadge('Drive Ready', 'ok');
      return out && out.payload ? out.payload : out;
    } catch (err) {
      updateBadge('Pull Failed', 'err');
      throw err;
    }
  }

  function scheduleAutoSync(cfgGetter, snapshotGetter, delayMs) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(async () => {
      const cfg = cfgGetter();
      if (!cfg || !cfg.autoSync || !cfg.url) return;
      await pushToDrive(cfg, snapshotGetter());
    }, delayMs || 200);
  }

  /* ---------- Central server (Apps Script): remote call + change diff ---------- */
  async function remoteCall(cfg, token, action, body) {
    const out = await callAppsScript(cfg, Object.assign({ action, token: token || '' }, body || {}));
    if (out && out.error) {
      const e = new Error(out.error);
      e.remote = true;
      throw e;
    }
    return out;
  }

  /* Turn "what changed since the last sync" into server operations.
     base = snapshot at last pull/push, cur = current local state.
     Non-admin users never send admin-only changes (server would reject them anyway). */
  function diffToOps(base, cur, isAdmin) {
    const b = base || {};
    const c = cur || {};
    const ops = [];
    // Fast shallow compare - only checks primitives and 1-level objects (no deep recursion)
    const same = (x, y) => {
      if (x === y) return true;
      if (!x || !y || typeof x !== "object" || typeof y !== "object") return false;
      const kx = Object.keys(x), ky = Object.keys(y);
      if (kx.length !== ky.length) return false;
      return kx.every(k => x[k] === y[k] || (typeof x[k] === "object" && typeof y[k] === "object" && JSON.stringify(x[k]) === JSON.stringify(y[k])));
    };

    const bMap = new Map((b.entries || []).map((r) => [r.id, r]));
    const cMap = new Map((c.entries || []).map((r) => [r.id, r]));
    for (const [id, r] of cMap) {
      const old = bMap.get(id);
      if (!old) { ops.push({ type: 'entry.add', entry: r }); continue; }
      if (same(old, r)) continue;
      const patch = {};
      const keys = new Set(Object.keys(old).concat(Object.keys(r)));
      keys.forEach((k) => { if (k !== 'id' && !same(old[k], r[k])) patch[k] = r[k] === undefined ? null : r[k]; });
      if (Object.keys(patch).length) ops.push({ type: 'entry.update', id, patch });
    }
    if (isAdmin) {
      const gone = [...bMap.keys()].filter((id) => !cMap.has(id));
      if (gone.length) ops.push({ type: 'entry.delete', ids: gone });
    }

    const bankKey = (x) => String(x.ledger || '').trim().toUpperCase();
    const bb = new Map((b.banks || []).map((x) => [bankKey(x), x]));
    const bc = new Map((c.banks || []).map((x) => [bankKey(x), x]));
    for (const [k, x] of bc) if (!same(bb.get(k), x)) ops.push({ type: 'bank.upsert', bank: x });
    if (isAdmin) {
      for (const [k, x] of bb) if (!bc.has(k)) ops.push({ type: 'bank.delete', ledger: x.ledger });
    }

    const ukey = (u) => u.id || JSON.stringify(u);
    const ub = new Map((b.uploads || []).map((u) => [ukey(u), u]));
    const uc = new Map((c.uploads || []).map((u) => [ukey(u), u]));
    for (const [k, u] of uc) if (!ub.has(k)) ops.push({ type: 'upload.add', record: u });
    if (isAdmin) {
      for (const [k, u] of ub) if (!uc.has(k)) ops.push({ type: 'upload.remove', id: u.id });
      if (!same(b.concerns, c.concerns)) ops.push({ type: 'concerns.set', concerns: c.concerns || [] });
      if (!same(b.heads, c.heads)) ops.push({ type: 'heads.set', heads: c.heads || [] });
      if (!same(b.specialRules, c.specialRules)) ops.push({ type: 'rules.set', specialRules: c.specialRules || [] });
      if (!same(b.reconCorr, c.reconCorr)) ops.push({ type: 'reconCorr.set', reconCorr: c.reconCorr || [] });
      if (!same(b.settings, c.settings)) ops.push({ type: 'settings.set', settings: c.settings || {} });
    }
    return ops;
  }

  global.BPASync = {
    openDB,
    dbGet,
    dbSet,
    dbDel,
    listAttachments,
    saveAttachment,
    deleteAttachment,
    ensureXLSX,
    ensurePDF,
    ensureJSZip,
    ensureExcelJS,
    pushToDrive,
    pullFromDrive,
    scheduleAutoSync,
    updateBadge,
    remoteCall,
    diffToOps
  };
})(window);