/* Bank Posting Analyzer - High-Speed Offline & Cloud Application Engine */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const VIEW_TITLES = {
    home: 'Dashboard',
    entry: 'Data Entry',
    posting: 'Head-wise Posting',
    bank: 'Bank-wise Analysis',
    banks: 'Bank Account Setup',
    recon: 'Reconciliation',
    reports: 'Export Data',
    summary: 'Bank Analysis Report',
    custom: 'Custom Analysis Report',
    settings: 'Settings'
  };

  const RULES = window.BankRules;
  if (!RULES) throw new Error('bank-rules.js load hoy nai. index.html-e script tag check korun.');

  // Purono keyword-based default heads (v1). Migration-e ei gulo bad jay.
  const LEGACY_HEAD_IDS = ['h_sal', 'h_sup', 'h_util', 'h_bank', 'h_tax', 'h_ib', 'h_sis', 'h_cash', 'h_sales'];
  const DEFAULT_CUSTOM_HEADS = [
    { id: 'c_sales', name: 'SALES & CUSTOMER RECEIPT', group: 'CREDIT',
      keywords: ['SALES', 'RECEIPT', 'COLLECTION', 'CUSTOMER', 'CLIENT', 'EXPORT', 'REMITTANCE', 'PROCEEDS'] }
  ];
  const FALLBACK_DEBIT = { id: 'h_other', name: 'OTHER / UNCATEGORIZED', group: 'OTHER', keywords: [] };
  const FALLBACK_CREDIT = { id: 'c_other', name: 'OTHER / UNCATEGORIZED', group: 'CREDIT', keywords: [] };

  // Built-in heads: debit (d_*) ar credit (c_*). Rule-e fn thakle rule-based, na thakle keyword diye set.
  function ruleHeadDefs() {
    const debit = RULES.DEBIT_HEADS.map((d) => ({ id: 'd_' + d.c, name: d.n.toUpperCase(), group: 'RULE', keywords: [], rule: true }));
    const credit = RULES.CREDIT_HEADS.map((d) => ({
      id: 'c_' + d.c, name: d.n.toUpperCase(), group: 'CREDIT', keywords: [],
      rule: !!RULES.RULE_BY_ID['c_' + d.c]
    }));
    return debit.concat(credit);
  }

  // Saved data (ba backup / Drive) theke heads-ke normalise kora: built-in seed + user custom + fallback
  function normalizeHeads(saved) {
    const src = Array.isArray(saved) ? saved : null;
    const ruleList = ruleHeadDefs().map((d) => {
      if (d.rule || !src) return d;
      const ex = src.find((h) => h && h.id === d.id);
      return ex ? Object.assign({}, d, { keywords: Array.isArray(ex.keywords) ? ex.keywords : [] }) : d;
    });
    const ruleIds = new Set(ruleList.map((h) => h.id));
    const customs = src
      ? src.filter((h) => h && h.id && h.name && !ruleIds.has(h.id) && LEGACY_HEAD_IDS.indexOf(h.id) < 0 &&
          h.id !== 'h_other' && h.id !== 'c_other')
          .map((h) => ({
            id: String(h.id), name: String(h.name).toUpperCase(),
            group: h.group === 'CREDIT' ? 'CREDIT' : 'CUSTOM',
            keywords: Array.isArray(h.keywords) ? h.keywords : []
          }))
      : JSON.parse(JSON.stringify(DEFAULT_CUSTOM_HEADS));
    return ruleList.concat(customs, [Object.assign({}, FALLBACK_DEBIT), Object.assign({}, FALLBACK_CREDIT)]);
  }

  function headsFor(mode = state.amode) {
    return state.heads.filter((h) => (mode === 'credit' ? h.group === 'CREDIT' : h.group !== 'CREDIT'));
  }

  const MONTHS = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

  const state = {
    entries: [],
    banks: [],
    concerns: [],
    heads: [],
    users: [],
    orgs: [],
    cloudCfg: {},
    authCfg: {},
    reconCorr: [],
    uploads: [],
    specialRules: [],
    loginConcern: null,
    settings: { theme: 'aqua', bgDataUrl: '', pageSize: 100 },
    currentUser: null,
    activeView: 'entry',
    amode: 'debit',
    activeConcern: 'ALL',
    postConcerns: ['ALL'],
    periodFrom: '',
    periodTo: '',
    entryPage: 1,
    bankTxPage: 1,
    bankMgrMode: 'concern',
    xferFilter: 'all',
    sumMode: 'concern',
    rpScope: 'all',
    reconData: null,
    reconResult: null,
    reconTab: 'unmatchedBook',
    attachCache: [],
    attUrls: []
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function norm(s) {
    return String(s == null ? '' : s).trim().toUpperCase().replace(/\s+/g, ' ');
  }

  function num(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    if (v == null || v === '') return 0;
    const cleaned = String(v).replace(/[,\u09F3$\s]/g, '').replace(/\(([^)]+)\)/, '-$1');
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  function fmt(n) {
    return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtCompact(n) {
    const v = Number(n) || 0;
    const a = Math.abs(v);
    if (a >= 1e7) return (v / 1e7).toFixed(2) + ' Cr';
    if (a >= 1e5) return (v / 1e5).toFixed(2) + ' Lac';
    return fmt(v);
  }

  function localISO(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseDateISO(v) {
    if (!v && v !== 0) return '';
    if (v instanceof Date && !isNaN(v)) return localISO(v);
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
      if (!isNaN(d)) return d.toISOString().slice(0, 10);
    }
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const m1 = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/);
    if (m1) {
      let d = m1[1].padStart(2, '0');
      let m = m1[2].padStart(2, '0');
      const y = m1[3].length === 2 ? '20' + m1[3] : m1[3];
      if (+m > 12 && +d <= 12) { const t = d; d = m; m = t; }
      return `${y}-${m}-${d}`;
    }
    const m2 = s.match(/^(\d{1,2})[\-\s]([A-Za-z]{3})[\-\s](\d{2,4})$/);
    if (m2) {
      const m = MONTHS[m2[2].toUpperCase()];
      if (m) {
        const y = m2[3].length === 2 ? '20' + m2[3] : m2[3];
        return `${y}-${m}-${m2[1].padStart(2, '0')}`;
      }
    }
    const parsed = new Date(s);
    if (!isNaN(parsed)) return localISO(parsed);
    return '';
  }

  function daysDiff(d1, d2) {
    if (!d1 || !d2) return 9999;
    const t1 = Date.parse(d1), t2 = Date.parse(d2);
    if (isNaN(t1) || isNaN(t2)) return 9999;
    return Math.round(Math.abs(t1 - t2) / 86400000);
  }

  function toast(msg, isError = false) {
    const box = $('toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' error' : '');
    el.innerHTML = `<span class="dot"></span><span>${esc(msg)}</span>`;
    box.appendChild(el);
    requestAnimationFrame(() => el.classList.add('in'));
    setTimeout(() => {
      el.classList.remove('in');
      el.classList.add('out');
      setTimeout(() => el.remove(), 350);
    }, 3200);
  }

  function yieldMain() {
    return new Promise((r) => setTimeout(r, 0));
  }

  function debounce(fn, ms = 160) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  let batchCtx = null; // set while a multi-file import runs under one loader
  function showProgress(title, pct = 0, sub = 'PROCESSING...') {
    let ov = $('roboProgOverlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'roboProgOverlay';
      ov.innerHTML = `<div class="robo-card">
        <div class="robo-head"><span id="roboSub">PROCESSING...</span><span class="robo-time" id="roboPct">0%</span></div>
        <div class="robo-title" id="roboTitle">Working...</div>
        <div class="splash-bar"><div id="roboFill" class="splash-fill" style="width:0%"></div></div>
        <div class="robo-msg" id="roboMsg"></div>
        <div class="robo-log" id="roboLog" hidden></div>
        <div class="robo-foot" id="roboFoot" hidden><button type="button" class="btn" id="roboOk">OK</button></div>
      </div>`;
      document.body.appendChild(ov);
    }
    const foot = $('roboFoot');
    if (foot) foot.hidden = true;
    $('roboTitle').textContent = title;
    $('roboSub').textContent = sub;
    $('roboPct').textContent = Math.round(pct) + '%';
    $('roboFill').style.width = Math.min(100, Math.max(0, pct)) + '%';
    ov.classList.add('show');
  }

  function hideProgress() {
    if (batchCtx) return;
    const ov = $('roboProgOverlay');
    if (ov) ov.classList.remove('show');
  }

  /* Whole app is locked (mouse + keyboard) until the 0-100% bar completes */
  let busyCount = 0;
  const isBusy = () => busyCount > 0;
  window.addEventListener('beforeunload', (e) => {
    if (busyCount > 0) { e.preventDefault(); e.returnValue = ''; }
  });
  function lockUi(on) {
    const app = document.querySelector('.app');
    if (app) app.inert = on;
    const m = $('modal');
    if (m) m.inert = on;
  }

  async function withProgress(title, sub, fn) {
    if (++busyCount === 1) lockUi(true);
    let pct = 0;
    showProgress(title, 0, sub);
    const set = (p, s) => {
      pct = Math.max(pct, Math.min(99, p));
      showProgress(title, pct, s || sub);
    };
    try {
      const res = await fn(set);
      showProgress(title, 100, 'COMPLETE');
      await new Promise((r) => setTimeout(r, 450));
      return res;
    } finally {
      if (--busyCount === 0) lockUi(false);
      hideProgress();
    }
  }

  /* Robotic loader that stays on screen until the user clicks OK after the work completes */
  async function withOkLoader(title, sub, fn, doneMsg) {
    if (++busyCount === 1) lockUi(true);
    let pct = 0;
    let err = null;
    let res;
    showProgress(title, 0, sub);
    const set = (p, s2) => {
      pct = Math.max(pct, Math.min(99, p));
      showProgress(title, pct, s2 || sub);
    };
    try {
      res = await fn(set);
    } catch (e) {
      err = e;
    }
    showProgress(title, 100, err ? 'STOPPED' : 'COMPLETE');
    $('roboMsg').textContent = err ? `Error: ${err.message || err}` : (typeof doneMsg === 'function' ? doneMsg(res) : (doneMsg || 'Done.'));
    $('roboFoot').hidden = false;
    await new Promise((resolve) => {
      $('roboOk').onclick = () => resolve();
      setTimeout(() => $('roboOk').focus(), 0);
    });
    $('roboFoot').hidden = true;
    if (--busyCount === 0) lockUi(false);
    hideProgress();
    if (err) throw err;
    return res;
  }

  /* For network calls that give no real progress: creeps toward 90%, finishes at 100% */
  function creepProgress(set, from = 8, to = 90) {
    let p = from;
    const t = setInterval(() => { p += (to - p) * 0.07; set(p); }, 350);
    return () => clearInterval(t);
  }

  function saveBlob(blob, filename) {
    const a = document.createElement('a');
    const u = URL.createObjectURL(blob);
    a.href = u;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 5000);
  }

  function openModal(title, bodyHtml, wide = false, lockClose = false) {
    const m = $('modal');
    if (!m) return;
    m.innerHTML = `<div class="sheet${wide ? ' wide' : ''}">
      <div class="win-bar">
        <span>${esc(title)}</span>
        ${lockClose ? '' : '<button type="button" class="win-x" id="modalCloseBtn" title="Close">x</button>'}
      </div>
      <div id="modalBody">${bodyHtml}</div>
    </div>`;
    m.dataset.locked = lockClose ? '1' : '';
    m.classList.add('show');
    const xb = $('modalCloseBtn');
    if (xb) xb.onclick = closeModal;
  }

  function closeModal() {
    const m = $('modal');
    if (!m) return;
    m.classList.remove('show');
    setTimeout(() => { if (!m.classList.contains('show')) m.innerHTML = ''; }, 240);
  }

  let bankMapCache = new Map();

  function rebuildBankMap() {
    bankMapCache = new Map();
    for (const b of state.banks) {
      const key = norm(b.ledger);
      if (key) bankMapCache.set(key, b);
    }
  }

  function getBankProfile(ledger) {
    return bankMapCache.get(norm(ledger)) || null;
  }

  function getRowConcern(row) {
    const prof = getBankProfile(row.ledger);
    if (prof && prof.concern) return norm(prof.concern);
    if (row.company) return norm(row.company);
    return 'UNASSIGNED';
  }

  // Engine context for rules: bank profile, concerns, counterparty bank detection
  function ruleCtx() {
    const ledgers = state.banks.map((b) => norm(b.ledger)).filter(Boolean).sort((a, b) => b.length - a.length);
    return {
      memo: new WeakMap(),
      bankKey: (r) => norm(r.ledger),
      concernsOf: (key) => {
        const p = getBankProfile(key);
        return p && p.concern ? [norm(p.concern)] : ['Unassigned'];
      },
      concerns: state.concerns.map(norm),
      findCounterpartyBank: (r) => {
        const src = norm(r.ledger);
        const fields = [r.sis, r.part, r.narr].map(norm).filter(Boolean);
        for (const f of fields) {
          const ex = ledgers.find((l) => l !== src && f === l);
          if (ex) return ex;
        }
        for (const f of fields) {
          const sub = ledgers.find((l) => l !== src && f.indexOf(l) >= 0);
          if (sub) return sub;
        }
        return null;
      }
    };
  }

  /* ---------- Special rules: Group -> Particulars -> Sister bank -> Party -> Head ---------- */
  let spDraft = { side: 'debit', concern: '', bank: '', group: '', parts: [], sis: 'ALL', party: 'ALL', head: '' };

  function uniqVals(list) {
    const m = new Map();
    for (const v of list) {
      const t = String(v == null ? '' : v).trim();
      if (!t) continue;
      const k = norm(t);
      if (!m.has(k)) m.set(k, t);
    }
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  }

  function specialRuleMatches(sr, row) {
    if (norm(sr.group) !== norm(row.grp)) return false;
    if (sr.concern && norm(sr.concern) !== getRowConcern(row)) return false;
    if (sr.bank && norm(sr.bank) !== norm(row.ledger)) return false;
    if (sr.parts && sr.parts.length && !sr.parts.some((p) => norm(p) === norm(row.part))) return false;
    if (sr.sis && sr.sis !== 'ALL' && norm(sr.sis) !== norm(row.sis)) return false;
    if (sr.party && sr.party !== 'ALL' && norm(sr.party) !== norm(row.party)) return false;
    return true;
  }

  // Special rule head (mode-er jonno). Rule-er order-e prothom matching-ta-i jay.
  function specialRuleHead(row, mode, heads) {
    const rules = state.specialRules || [];
    if (!rules.length) return null;
    for (const sr of rules) {
      if (sr.side !== mode || !specialRuleMatches(sr, row)) continue;
      if (heads.some((h) => h.name === sr.head)) return sr.head;
    }
    return null;
  }

  // Ekta row-er head (mode onujayi). Order: manual -> special rule -> rule heads -> keyword heads -> fallback
  function classifyEntry(row, mode = 'debit', ctx = null) {
    const heads = headsFor(mode);
    if (row.manualHead && heads.some((h) => h.name === row.manualHead)) return row.manualHead;
    const sp = specialRuleHead(row, mode, heads);
    if (sp) return sp;
    const c = ctx || ruleCtx();
    for (const h of heads) {
      if (!h.rule) continue;
      const fn = RULES.RULE_BY_ID[h.id];
      if (fn && fn(row, c)) return h.name;
    }
    const hay = `${norm(row.part)} ${norm(row.grp)} ${norm(row.grpType)} ${norm(row.narr)} ${norm(row.party)}`;
    for (const h of heads) {
      if (h.rule || !h.keywords || !h.keywords.length) continue;
      const kws = h.keywords.map(norm).filter(Boolean);
      if (kws.some((k) => hay.indexOf(k) >= 0)) return h.name;
    }
    const other = heads.find((h) => h.id === (mode === 'credit' ? 'c_other' : 'h_other'));
    return other ? other.name : 'OTHER / UNCATEGORIZED';
  }

  // Debit + credit duitai head ekbar-e set kori (row-e r.head = debit, r.headCr = credit)
  function assignHeads(r, c = null) {
    const ctx = c || ruleCtx();
    r.head = classifyEntry(r, 'debit', ctx);
    r.headCr = classifyEntry(r, 'credit', ctx);
    return r;
  }

  function headOf(r, mode = state.amode) {
    const v = mode === 'credit' ? r.headCr : r.head;
    return v || classifyEntry(r, mode);
  }

  function reclassifyAll() {
    const ctx = ruleCtx();
    for (const r of state.entries) assignHeads(r, ctx);
  }

  async function reclassifyAllAsync(onProgress) {
    const ctx = ruleCtx();
    const list = state.entries;
    const CH = 4000;
    for (let i = 0; i < list.length; i += CH) {
      const end = Math.min(list.length, i + CH);
      for (let j = i; j < end; j++) assignHeads(list[j], ctx);
      if (onProgress) onProgress((end / Math.max(1, list.length)) * 100);
      await yieldMain();
    }
  }

  function getFilteredEntries(opts = {}) {
    const from = opts.from !== undefined ? opts.from : state.periodFrom;
    const to = opts.to !== undefined ? opts.to : state.periodTo;
    const lock = lockedConcern();
    const concernFilter = lock || (opts.concern !== undefined ? opts.concern : state.activeConcern);
    const user = state.currentUser;
    const allowedConcerns = user && user.concerns && !user.concerns.includes('ALL')
      ? new Set([...user.concerns.map(norm), 'UNASSIGNED'])
      : null;

    return state.entries.filter((r) => {
      if (from && r.date && r.date < from) return false;
      if (to && r.date && r.date > to) return false;
      const c = getRowConcern(r);
      if (allowedConcerns && !allowedConcerns.has(c)) return false;
      if (concernFilter && concernFilter !== 'ALL') {
        if (Array.isArray(concernFilter)) {
          if (!concernFilter.includes('ALL') && !concernFilter.includes(c)) return false;
        } else if (c !== norm(concernFilter) && !(lock && c === 'UNASSIGNED')) {
          return false;
        }
      }
      return true;
    });
  }

  function rowAmount(r, mode = state.amode) {
    return mode === 'credit' ? (r.cr || 0) : (r.dr || 0);
  }

  function getUniqueConcerns() {
    const set = new Set();
    for (const c of state.concerns) if (norm(c)) set.add(norm(c));
    for (const b of state.banks) if (norm(b.concern)) set.add(norm(b.concern));
    for (const r of state.entries) {
      const c = getRowConcern(r);
      if (c) set.add(c);
    }
    return Array.from(set).sort();
  }

  function getUniqueLedgers(concern = 'ALL') {
    const set = new Set();
    for (const b of state.banks) {
      if (concern === 'ALL' || norm(b.concern) === norm(concern)) set.add(norm(b.ledger));
    }
    for (const r of state.entries) {
      if (concern === 'ALL' || getRowConcern(r) === norm(concern)) set.add(norm(r.ledger));
    }
    return Array.from(set).filter(Boolean).sort();
  }

  function getPayload() {
    return {
      entries: state.entries,
      banks: state.banks,
      concerns: state.concerns,
      heads: state.heads,
      users: [],
      me: state.currentUser || null,
      orgs: state.orgs,
      cloudCfg: state.cloudCfg,
      authCfg: state.authCfg,
      reconCorr: state.reconCorr,
      uploads: state.uploads,
      specialRules: state.specialRules,
      settings: state.settings
    };
  }

  /* What goes to Google Drive: data only. Never users / passwords / keys. */
  function getSyncPayload() {
    return {
      entries: state.entries,
      banks: state.banks,
      concerns: state.concerns,
      heads: state.heads,
      orgs: state.orgs,
      reconCorr: state.reconCorr
    };
  }

  function autoSyncDelay() {
    return 200;
  }

  let saveTimer = null;
  function persistState(triggerSync = true) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      if (window.BPASync) {
        await window.BPASync.dbSet('app_state_v1', getPayload());
        if (triggerSync) queueRemoteSync(autoSyncDelay());
      }
    }, 50);
  }

  async function loadInitialState() {
    const saved = window.BPASync ? await window.BPASync.dbGet('app_state_v1', null) : null;
    if (saved) {
      state.entries = Array.isArray(saved.entries) ? saved.entries : [];
      state.banks = Array.isArray(saved.banks) ? saved.banks : [];
      state.concerns = Array.isArray(saved.concerns) ? saved.concerns : [];
      state.heads = normalizeHeads(saved.heads);
      state.users = [];
      state.orgs = Array.isArray(saved.orgs) && saved.orgs.length ? saved.orgs : JSON.parse(JSON.stringify(window.DEFAULT_ORGS || []));
      state.cloudCfg = Object.assign({}, window.DEFAULT_CLOUD_CFG || {}, saved.cloudCfg || {});
      state.authCfg = Object.assign({}, window.DEFAULT_AUTH_CFG || {}, saved.authCfg || {});
      state.reconCorr = Array.isArray(saved.reconCorr) ? saved.reconCorr : [];
      state.uploads = Array.isArray(saved.uploads) ? saved.uploads : [];
      state.specialRules = Array.isArray(saved.specialRules) ? saved.specialRules : [];
      const bootDups = dedupeEntries();
      if (bootDups) setTimeout(() => toast(`Auto-removed ${bootDups.toLocaleString()} duplicate rows`), 1200);
      state.settings = Object.assign({ theme: 'aqua', bgDataUrl: '', pageSize: 100 }, saved.settings || {});
    } else {
      state.heads = normalizeHeads(null);
      state.users = [];
      state.orgs = JSON.parse(JSON.stringify(window.DEFAULT_ORGS || []));
      state.cloudCfg = Object.assign({}, window.DEFAULT_CLOUD_CFG || {});
      state.authCfg = Object.assign({}, window.DEFAULT_AUTH_CFG || {});
      state.concerns = ['NABIL GROUP OF INDUSTRIES'];
    }
    state.cloudCfg.url = (window.DEFAULT_CLOUD_CFG && window.DEFAULT_CLOUD_CFG.url) || state.cloudCfg.url || '';
    const sb = window.BPASync ? await window.BPASync.dbGet('sync_base_v1', null) : null;
    state.syncBase = sb && sb.snap ? sb.snap : null;
    state.syncRev = sb && sb.snap ? (sb.rev || 0) : 0;
    state.cachedUser = saved && saved.me ? saved.me : null;
    state.token = '';
    rebuildBankMap();
    if (!saved || state.entries.some((r) => !headOf(r) || !r.headCr)) reclassifyAll();
    applyThemeSettings();
    if (window.BPASync) state.attachCache = await window.BPASync.listAttachments();
  }

  function applyThemeSettings() {
    document.documentElement.setAttribute('data-theme', state.settings.theme || 'aqua');
    const bg = $('bgLayer');
    if (bg) {
      if (state.settings.bgDataUrl) {
        bg.style.backgroundImage = `url("${state.settings.bgDataUrl}")`;
        document.body.classList.add('has-bg');
      } else {
        bg.style.backgroundImage = '';
        document.body.classList.remove('has-bg');
      }
    }
  }

  function canUserView(view) {
    const u = state.currentUser;
    if (!u) return false;
    if (u.canAdmin || u.role === 'ADMIN') return true;
    return Array.isArray(u.views) && u.views.includes(view);
  }

  function canEdit() {
    return !!(state.currentUser && state.currentUser.canEdit !== false);
  }

  function canExport() {
    return !!(state.currentUser && state.currentUser.canExport !== false);
  }

  function applyUserChrome() {
    const u = state.currentUser;
    if (!u) return;
    if ($('activeUserBadge')) $('activeUserBadge').textContent = `${u.userId}`;
    const isAdmin = !!(u.canAdmin || u.role === 'ADMIN');
    if ($('navAllBanksBtn')) $('navAllBanksBtn').hidden = !isAdmin;
    if ($('bmAllTab')) $('bmAllTab').hidden = !isAdmin;
    $$('.nav button[data-view], .nav-foot button[data-view]').forEach((btn) => {
      const v = btn.dataset.view;
      if (v === 'allbanks') btn.hidden = !isAdmin;
      else btn.hidden = !canUserView(v);
    });
    updateHeaderBadges();
  }

  const SS_CONC = 'bpa_sess_conc';
  function isAdminRec(u) { return !!(u && (u.canAdmin || u.role === 'ADMIN')); }
  /* Non-admin is locked to the concern chosen at login; admin is never locked */
  function lockedConcern() {
    const u = state.currentUser;
    if (!u || isAdminRec(u) || !authEnabled()) return null;
    return state.loginConcern || null;
  }
  function loginConcernOptions(uid) {
    const u = state.users.find((x) => (norm(x.userId) === uid || (x.email && norm(x.email) === uid)) && x.status !== 'pending');
    if (!u) return { user: null, opts: [] };
    const all = getUniqueConcerns();
    if (isAdminRec(u)) return { user: u, opts: ['ALL', ...all] };
    const own = (u.concerns || []).map(norm).filter((c) => c && c !== 'ALL');
    return { user: u, opts: own.length ? own : all };
  }
  function setSessionConcern(conc) {
    state.activeConcern = conc || 'ALL';
    state.loginConcern = isAdminRec(state.currentUser) ? null : (conc || null);
    ssSet(SS_CONC, conc || '');
  }
  function fillLoginConcerns() {
    const sel = $('lgConc');
    if (!sel) return;
    const { user, opts } = loginConcernOptions(norm($('lgUser').value));
    if (!user) { sel.innerHTML = '<option value="">Enter User ID first</option>'; return; }
    const head = isAdminRec(user) ? '' : '<option value="">Select concern</option>';
    sel.innerHTML = head + opts.map((c) => `<option value="${esc(c)}">${esc(c === 'ALL' ? 'ALL CONCERNS (Admin only)' : c)}</option>`).join('');
  }

  /* ---------- Central server: sign-in, registration, reset, sync ---------- */
  const SS_TOK = 'bpa_tok';
  let pendingCount = 0;
  let syncRunning = false;
  let syncQueued = false;
  let syncTimer2 = null;
  let authOrgs = [];
  let authResetUser = '';
  const SNAP_KEYS = ['entries', 'banks', 'concerns', 'heads', 'uploads', 'specialRules', 'reconCorr', 'settings'];
  const emptyBase = () => ({ entries: [], banks: [], concerns: [], heads: [], uploads: [], specialRules: [], reconCorr: [], settings: {} });
  function snapshotNow() {
    const o = {};
    SNAP_KEYS.forEach((k) => { o[k] = state[k]; });
    return JSON.parse(JSON.stringify(o));
  }
  function localChangedSince(snap) {
    return JSON.stringify(snapshotNow()) !== JSON.stringify(snap);
  }
  function cloudOn() { return !!(state.cloudCfg && state.cloudCfg.url && state.token); }
  function remote(action, body) { return window.BPASync.remoteCall(state.cloudCfg, state.token, action, body || {}); }
  function queueRemoteSync(delay) {
    if (!cloudOn() || !canEdit()) return;
    clearTimeout(syncTimer2);
    syncTimer2 = setTimeout(() => syncNow({ quiet: true }), delay || 1500);
  }

  /* Replace local data with the server copy (only when nothing local is waiting to be sent) */
  function applyServerData(d, me, full, rev) {
    if (me) state.currentUser = Object.assign({}, state.currentUser || {}, me);
    if (full || !state.syncBase) {
      state.entries = Array.isArray(d.entries) ? d.entries : [];
    } else {
      // delta: replace/add the changed rows, drop the removed ones, keep everything else
      const map = new Map(state.entries.map((r) => [r.id, r]));
      (d.entries || []).forEach((r) => map.set(r.id, r));
      (d.removed || []).forEach((id) => map.delete(id));
      state.entries = Array.from(map.values());
    }
    state.syncRev = rev || state.syncRev || 0;
    state.banks = Array.isArray(d.banks) ? d.banks : [];
    state.concerns = Array.isArray(d.concerns) ? d.concerns : [];
    state.heads = normalizeHeads(Array.isArray(d.heads) && d.heads.length ? d.heads : null);
    state.uploads = Array.isArray(d.uploads) ? d.uploads : [];
    state.specialRules = Array.isArray(d.specialRules) ? d.specialRules : [];
    state.reconCorr = Array.isArray(d.reconCorr) ? d.reconCorr : [];
    if (isAdminUser() && d.settings) state.settings = Object.assign({ theme: 'aqua', bgDataUrl: '', pageSize: 100 }, d.settings);
    rebuildBankMap();
    if (state.entries.some((r) => !headOf(r) || !r.headCr)) reclassifyAll();
    applyThemeSettings();
    state.syncBase = snapshotNow();
    if (window.BPASync) window.BPASync.dbSet('sync_base_v1', { snap: state.syncBase, rev: state.syncRev });
  }

  function handleSessionExpired(msg) {
    toast((msg || 'Session expired') + '. Sign in again. Local changes are kept.', true);
    showLoginModal();
  }

  /* Send what changed since the last sync, then load the merged server copy */
  /* Sync progress: shown on the Sync button, the Settings bar and the header badge */
  let syncProg = { running: false, phase: '', pct: 0, msg: '', bad: false };
  function paintSyncStatus() {
    const running = syncProg.running;
    const text = running ? `${syncProg.phase} . ${syncProg.pct}%` : (syncProg.msg || 'Idle');
    if (window.BPASync) window.BPASync.updateBadge(running ? '' + text : (syncProg.msg || 'Drive Ready'), running ? '' : (syncProg.bad ? 'err' : 'ok'));
    const t = $('syncStatusText'); if (t) t.textContent = text;
    const bar = $('syncStatusBar'); if (bar) bar.style.width = syncProg.pct + '%';
    const btn = $('gdPushBtn'); if (btn) btn.textContent = running ? `Syncing... ${syncProg.pct}%` : 'Sync Now (send + receive)';
  }
  function setSyncProg(patch) { syncProg = Object.assign({}, syncProg, patch); paintSyncStatus(); }

  /* Send what changed since the last sync, then load the merged server copy */
  async function syncNow(opts = {}) {
    if (!cloudOn()) return { ok: false, error: 'Not signed in' };
    if (syncRunning) { syncQueued = true; return { ok: false, skipped: true }; }
    if (!navigator.onLine) {
      setSyncProg({ msg: 'Offline - saved on this device', bad: false });
      return { ok: false, offline: true };
    }
    syncRunning = true;
    setSyncProg({ running: true, phase: 'Preparing', pct: 0, bad: false });
    let result = null;
    try {
      const admin = isAdminUser();
      const sent = snapshotNow();

      // If this is initial sync (no syncBase) or opts.fullSync, send everything in one bulkReplace
      const isInitialSync = !state.syncBase || opts.fullSync;
      let ops = [];
      if (isInitialSync && canEdit()) {
        // Send full dataset as bulkReplace - much faster than diff
        setSyncProg({ phase: 'Preparing full sync', pct: 5 });
        const out = await remote('push', {
          ops: [{
            type: 'entry.bulkReplace',
            entries: sent.entries || []
          }]
        });
        state.syncBase = sent;
        state.syncRev = out.rev || 0;
        if (window.BPASync) window.BPASync.dbSet('sync_base_v1', { snap: state.syncBase, rev: state.syncRev });
        setSyncProg({ phase: 'Full sync sent, receiving merged data', pct: 50 });
        // Use pullAll for initial sync to get everything in one go
        const pulled = await remote('pullAll', {});
        if (pulled && pulled.data) {
          applyServerData(pulled.data || {}, pulled.me, pulled.full, pulled.rev);
          renderCurrentView();
          updateHeaderBadges();
          applyUserChrome();
          result = { ok: true, pushed: sent.entries?.length || 0, rejected: [] };
          setSyncProg({ msg: 'Synced ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), bad: false, pct: 100, phase: 'Done' });
          return result;
        }
      } else {
        ops = canEdit() ? window.BPASync.diffToOps(state.syncBase || emptyBase(), sent, admin) : [];
      }
      let rejected = [];
      if (ops.length) {
        // Group ops by type for bulk processing
        const addOps = ops.filter(o => o.type === 'entry.add');
        const updateOps = ops.filter(o => o.type === 'entry.update');
        const otherOps = ops.filter(o => o.type !== 'entry.add' && o.type !== 'entry.update');

        if (addOps.length) {
          setSyncProg({ phase: `Bulk adding ${addOps.length} entries`, pct: 10 });
          const out = await remote('push', { ops: [{ type: 'entry.bulkAdd', entries: addOps.map(o => o.entry) }] });
          rejected = rejected.concat(out.rejected || []);
        }
        if (updateOps.length) {
          setSyncProg({ phase: `Bulk updating ${updateOps.length} entries`, pct: 30 });
          const out = await remote('push', { ops: [{ type: 'entry.bulkUpdate', patches: updateOps.map(o => ({ id: o.id, patch: o.patch })) }] });
          rejected = rejected.concat(out.rejected || []);
        }
        if (otherOps.length) {
          let done = 0;
          for (let i = 0; i < otherOps.length; i += 5000) {
            setSyncProg({ phase: `Sending ${done.toLocaleString()}/${otherOps.length.toLocaleString()}`, pct: Math.round(50 + (done / otherOps.length) * 40) });
            const chunk = otherOps.slice(i, i + 5000);
            const out = await remote('push', { ops: chunk });
            rejected = rejected.concat(out.rejected || []);
            done += chunk.length;
          }
        }
        state.syncBase = sent;
      }
      if (localChangedSince(sent)) {
        syncQueued = true;
        result = { ok: true, pushed: ops.length, rejected, pendingLocal: true };
        setSyncProg({ msg: 'Local changes waiting for next sync', bad: false });
        return result;
      }
      setSyncProg({ phase: 'Receiving merged data', pct: 92 });
      const pulled = await remote('pull', { since: state.syncRev || 0 });
      if (localChangedSince(sent)) {
        syncQueued = true;
        result = { ok: true, pushed: ops.length, rejected, pendingLocal: true };
        setSyncProg({ msg: 'Local changes waiting for next sync', bad: false });
        return result;
      }
      setSyncProg({ phase: 'Applying', pct: 98 });
      applyServerData(pulled.data || {}, pulled.me, pulled.full, pulled.rev);
      renderCurrentView();
      updateHeaderBadges();
      applyUserChrome();
      if (rejected.length) toast(`Server rejected ${rejected.length} change(s): ${rejected[0].reason}`, true);
      result = { ok: true, pushed: ops.length, rejected };
      setSyncProg({ msg: 'Synced ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), bad: false, pct: 100, phase: 'Done' });
      return result;
    } catch (err) {
      const msg = String((err && err.message) || err);
      setSyncProg({ msg: 'Sync failed: ' + msg, bad: true });
      if (/expired|Not signed in|not active/i.test(msg)) { handleSessionExpired(msg); }
      result = { ok: false, error: msg };
      return result;
    } finally {
      syncRunning = false;
      setSyncProg({ running: false, pct: syncProg.pct });
      if (syncQueued) { syncQueued = false; queueRemoteSync(1500); }
    }
  }

  async function enterApp(user) {
    state.currentUser = user;
    state.cachedUser = user;
    state.users = [user];
    const mine = (user.concerns || []).filter((c) => c && c !== 'ALL');
    setSessionConcern(isAdminRec(user) ? 'ALL' : (mine[0] || 'UNASSIGNED'));
    startSession(user.id);
    document.body.classList.remove('app-locked');
    try {
      const o = await window.BPASync.remoteCall(state.cloudCfg, '', 'publicOrgs', {});
      state.orgs = (o.orgs || []).filter((x) => x.id === user.orgId);
    } catch (_) {}
    applyUserChrome();
    await syncNow({ quiet: true });
    applyUserChrome();
    show(canUserView('home') ? 'home' : ((user.views || [])[0] || 'entry'));
    if (isAdminRec(user)) refreshPendingCount(true);
  }

  async function refreshPendingCount(notify) {
    if (!cloudOn() || !isAdminUser()) return;
    try {
      const p = await remote('pendingUsers', {});
      pendingCount = (p.users || []).length;
      if (notify && pendingCount) toast(`${pendingCount} new registration waiting for approval (Settings -> User Setup)`);
    } catch (_) {}
  }

  /* ---- Sign-in screen: Sign In / New Registration / Forgot Password / First-time setup ---- */
  function authMsg(msg, muted) {
    const el = $('authErr');
    if (!el) return;
    el.textContent = msg || '';
    el.className = muted ? 'muted' : 'neg';
  }

  async function doSignIn() {
    const uid = ($('lgUser').value || '').trim();
    const pw = $('lgPass').value || '';
    if (!uid || !pw) return authMsg('Enter User ID and password.');
    authMsg('Signing in...', true);
    try {
      const out = await window.BPASync.remoteCall(state.cloudCfg, '', 'login', { userId: uid, password: pw });
      ssSet(SS_TOK, out.token);
      state.token = out.token;
      closeModal();
      await enterApp(out.user);
      toast(`Welcome, ${out.user.name || out.user.userId}`);
    } catch (err) {
      authMsg(err.message || 'Sign in failed');
    }
  }

  function orgOptions() {
    return authOrgs.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('') || '<option value="">No organization yet - ask admin</option>';
  }

  function renderAuth(mode, note) {
    const box = $('authBox');
    if (!box) return;
    const tabs = (mode === 'setup' || mode === 'offline') ? '' : `
      <div class="row" style="gap:6px;margin-bottom:10px">
        <button type="button" class="btn ${mode === 'signin' ? '' : 'ghost'}" data-auth="signin">Sign In</button>
        <button type="button" class="btn ${mode === 'register' ? '' : 'ghost'}" data-auth="register">New Registration</button>
        <button type="button" class="btn ${(mode === 'forgot' || mode === 'reset') ? '' : 'ghost'}" data-auth="forgot">Forgot Password</button>
      </div>`;
    const bodies = {
      signin: `
        <div class="grid" style="grid-template-columns:1fr">
          <label>User ID / Email<input id="lgUser" autocomplete="username" placeholder="Enter your User ID or Email"></label>
          <label>Password<input id="lgPass" type="password" autocomplete="current-password"></label>
        </div>
        <div class="row end" style="margin-top:8px"><button type="button" class="btn" id="lgSubmit">Sign In -></button></div>`,
      register: `
        <p class="muted" style="margin:0 0 8px">Organization select kore form pura-pura fill korun. Admin approve korle User ID ar password email-e pathano hobe.</p>
        <div class="grid">
          <label>Organization<select id="rgOrg">${orgOptions()}</select></label>
          <label>Employee ID<input id="rgEmp"></label>
          <label>User Name<input id="rgName"></label>
          <label>Joining Date<input id="rgJoin" type="date"></label>
          <label>Designation<input id="rgDesig"></label>
          <label>Contact Number<input id="rgContact"></label>
          <label>Email<input id="rgEmail" type="email"></label>
          <label>User ID<input id="rgUid"></label>
          <label>Password (min 6)<input id="rgPass" type="password"></label>
        </div>
        <div class="row end" style="margin-top:8px"><button type="button" class="btn" id="rgSubmit">Submit Registration</button></div>`,
      forgot: `
        <label>User ID / Email<input id="fgUser"></label>
        <div class="row end" style="margin-top:8px"><button type="button" class="btn" id="fgSend">Send Reset Code to Email</button></div>`,
      reset: `
        <label>6-digit code (email-e pathano hoyeche)<input id="rsCode" inputmode="numeric"></label>
        <label>New Password (min 6)<input id="rsPass" type="password"></label>
        <div class="row end" style="margin-top:8px"><button type="button" class="btn" id="rsSubmit">Set New Password</button></div>`,
      setup: `
        <p class="muted" style="margin:0 0 8px">First-time setup: ekhane organization ar prothom admin toiri hobe.</p>
        <div class="grid">
          <label>Organization Name<input id="suOrg"></label>
          <label>Admin Name<input id="suName"></label>
          <label>Admin User ID<input id="suUid"></label>
          <label>Admin Email<input id="suEmail" type="email"></label>
          <label>Password (min 6)<input id="suPass" type="password"></label>
        </div>
        <div class="row end" style="margin-top:8px"><button type="button" class="btn" id="suSubmit">Create Organization & Admin</button></div>`,
      offline: `
        <p class="neg" style="margin:0 0 10px">Server e connect korte parchi na: ${esc(note || '')}</p>
        <div class="row end"><button type="button" class="btn" id="authRetry">Retry</button></div>`
    };
    box.innerHTML = tabs + bodies[mode] + `<div id="authErr" class="${mode === 'signin' || mode === 'setup' ? 'neg' : 'muted'}" style="margin-top:10px;font-size:12.5px">${mode === 'reset' || mode === 'register' ? esc(note || '') : ''}</div>`;
    if (mode === 'signin' && note) authMsg(note, true);
    box.querySelectorAll('[data-auth]').forEach((b) => { b.onclick = () => renderAuth(b.dataset.auth); });
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    if (mode === 'signin') {
      on('lgSubmit', doSignIn);
      $('lgPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSignIn(); });
      setTimeout(() => { const el = $('lgUser'); if (el) el.focus(); }, 60);
    }
    if (mode === 'register') on('rgSubmit', async () => {
      const v = (id) => ($(id).value || '').trim();
      try {
        await window.BPASync.remoteCall(state.cloudCfg, '', 'register', {
          orgId: v('rgOrg'), employeeId: v('rgEmp'), name: v('rgName'), joinDate: v('rgJoin'),
          designation: v('rgDesig'), contact: v('rgContact'), email: v('rgEmail'), userId: v('rgUid'), password: $('rgPass').value
        });
        renderAuth('signin', 'Registration submitted. Admin approve korle email-e User ID ar password pabben.');
      } catch (err) { authMsg(err.message); }
    });
    if (mode === 'forgot') on('fgSend', async () => {
      const uid = ($('fgUser').value || '').trim();
      if (!uid) return authMsg('User ID ba Email likhun.');
      try {
        await window.BPASync.remoteCall(state.cloudCfg, '', 'requestReset', { userId: uid });
        authResetUser = uid;
        renderAuth('reset', 'Account thakle code email-e gelo (30 minute valid).');
      } catch (err) { authMsg(err.message); }
    });
    if (mode === 'reset') on('rsSubmit', async () => {
      try {
        await window.BPASync.remoteCall(state.cloudCfg, '', 'resetPassword', {
          userId: authResetUser, code: ($('rsCode').value || '').trim(), newPassword: $('rsPass').value
        });
        renderAuth('signin', 'Password change hoyeche. Ekhon sign in korun.');
      } catch (err) { authMsg(err.message); }
    });
    if (mode === 'setup') on('suSubmit', async () => {
      const v = (id) => ($(id).value || '').trim();
      try {
        const out = await window.BPASync.remoteCall(state.cloudCfg, '', 'setup', {
          orgName: v('suOrg'), name: v('suName'), userId: v('suUid'), email: v('suEmail'), password: $('suPass').value
        });
        ssSet(SS_TOK, out.token);
        state.token = out.token;
        closeModal();
        await enterApp(out.user);
      } catch (err) { authMsg(err.message); }
    });
    if (mode === 'offline') on('authRetry', () => showLoginModal());
  }

  async function showLoginModal() {
    ssDel(SS_TOK);
    state.token = '';
    state.currentUser = null;
    document.body.classList.add('app-locked');
    openModal('Sign In Required', '<div id="authBox"><p class="muted">Server er sathe connect hocche...</p></div>', false, true);
    try {
      const o = await window.BPASync.remoteCall(state.cloudCfg, '', 'publicOrgs', {});
      authOrgs = o.orgs || [];
      renderAuth(o.needsSetup ? 'setup' : 'signin');
    } catch (err) {
      renderAuth('offline', err.message || 'offline');
    }
  }

  /* ---------- Session: refresh keeps login, browser close / 10 min idle asks again ---------- */
  const IDLE_LIMIT_MS = 10 * 60 * 1000;
  const SS_UID = 'bpa_sess_uid';
  const SS_TS = 'bpa_sess_ts';
  let lastActive = Date.now();
  let idleTimer = null;
  let activityBound = false;
  const ssGet = (k) => { try { return sessionStorage.getItem(k); } catch (_) { return null; } };
  const ssSet = (k, v) => { try { sessionStorage.setItem(k, v); } catch (_) {} };
  const ssDel = (k) => { try { sessionStorage.removeItem(k); } catch (_) {} };

  function authEnabled() { return state.authCfg.enabled !== false; }

  function readFreshSessionUid() {
    const uid = ssGet(SS_UID);
    const ts = +ssGet(SS_TS) || 0;
    if (uid && Date.now() - ts < IDLE_LIMIT_MS) return uid;
    ssDel(SS_UID); ssDel(SS_TS);
    return null;
  }

  function markActive() { lastActive = Date.now(); }
  function saveStamp() { if (state.currentUser) ssSet(SS_TS, String(lastActive)); }

  function idleTick() {
    if (!state.currentUser || !authEnabled()) return;
    if (isBusy()) markActive();
    saveStamp();
    if (Date.now() - lastActive >= IDLE_LIMIT_MS) {
      logout();
      toast('Signed out after 10 minutes of inactivity. Please sign in again.', true);
    }
  }

  function startSession(uid) {
    ssSet(SS_UID, uid);
    lastActive = Date.now();
    saveStamp();
    if (!activityBound) {
      activityBound = true;
      ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'wheel', 'click'].forEach((ev) => {
        document.addEventListener(ev, markActive, { passive: true, capture: true });
      });
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') idleTick(); });
      window.addEventListener('pagehide', saveStamp);
    }
    if (!idleTimer) idleTimer = setInterval(idleTick, 5000);
  }

  function logout() {
    ssDel(SS_UID); ssDel(SS_TS);
    try { localStorage.removeItem('bpa_session_uid'); } catch (_) {}
    ssDel(SS_CONC);
    state.loginConcern = null;
    state.currentUser = null;
    const t = state.token;
    state.token = '';
    ssDel(SS_TOK);
    if (t && state.cloudCfg && state.cloudCfg.url) window.BPASync.remoteCall(state.cloudCfg, t, 'logout', {}).catch(() => {});
    showLoginModal();
  }

  function show(viewName) {
    let target = viewName;
    if (target === 'allbanks') {
      state.bankMgrMode = 'all';
      target = 'banks';
    }
    if (!canUserView(target)) {
      toast('Access restricted for your role.', true);
      return;
    }
    state.activeView = target;
    document.body.classList.toggle('on-home', target === 'home');

    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'v-' + target));
    $$('.nav button[data-view], .nav-foot button[data-view]').forEach((b) => {
      const isAllBanksBtn = b.dataset.view === 'allbanks';
      const active = isAllBanksBtn
        ? (target === 'banks' && state.bankMgrMode === 'all')
        : (b.dataset.view === target && !(target === 'banks' && state.bankMgrMode === 'all'));
      b.classList.toggle('active', active);
    });

    if ($('ttl')) $('ttl').textContent = VIEW_TITLES[target] || 'Posting Analyzer';
    if (window.innerWidth <= 760 && $('side')) $('side').classList.remove('open');

    renderCurrentView();
  }
  window.show = show;

  function renderCurrentView() {
    updateHeaderBadges();
    switch (state.activeView) {
      case 'home': renderHome(); renderDashExtras(); break;
      case 'entry': renderEntryView(); break;
      case 'posting': renderPostingView(); break;
      case 'bank': renderBankView(); break;
      case 'banks': renderBanksManager(); break;
      case 'recon': renderReconSetup(); renderReconModes(); break;
      case 'reports': renderReportsView(); break;
      case 'summary': renderSummaryView(); break;
      case 'custom': renderCustomReport(); break;
      case 'settings': renderSettingsView(); break;
    }
    $$('[data-input-tab]').forEach((b) => b.classList.toggle('on', b.dataset.inputTab === (state.activeView === 'banks' ? 'banks' : 'entry')));
  }

  function updateHeaderBadges() {
    const entries = getFilteredEntries({ concern: 'ALL' });
    const unidentified = new Set();
    for (const r of state.entries) {
      if (r.ledger && !getBankProfile(r.ledger)) unidentified.add(norm(r.ledger));
    }
    const xfers = computeTransferCrossCheck(entries);
    const unmatchedCount = xfers.filter((x) => !x.matched).length;
    const totalAlerts = unidentified.size + unmatchedCount;

    if ($('activeConcBadge')) $('activeConcBadge').textContent = `Concern: ${state.activeConcern === 'ALL' ? 'All' : state.activeConcern}`;
    if ($('periodWizardBtn')) {
      $('periodWizardBtn').textContent = (state.periodFrom || state.periodTo)
        ? `${state.periodFrom || '...'} -> ${state.periodTo || '...'}`
        : 'All Dates';
    }
    if ($('idSummary')) {
      $('idSummary').textContent = `${state.entries.length.toLocaleString()} Rows . ${unidentified.size} Unidentified`;
    }
    if ($('notifBtn')) $('notifBtn').textContent = `Alerts ${totalAlerts}`;
    if ($('status')) $('status').textContent = navigator.onLine ? 'Online' : 'Offline';

    $$('[data-amode]').forEach((b) => b.classList.toggle('on', b.dataset.amode === state.amode));
  }

  /* ---------- Concern-aware transfer cross-check (v17) ----------
     Sister concern: debit bank (concern A) -> Particulars-e Bank Setup-e thaka concern B.
     Credit bank = concern B, date + amount match, ar credit-er Particulars / Sister Bank A-er sathe relation.
     Shudhu matched pair-i sister matrix-e post hoy. */
  const nk = (s) => norm(s).replace(/[^A-Z0-9]+/g, ' ').trim();
  const padKey = (s) => ' ' + s + ' ';

  function setupConcernKeys() {
    const set = new Set();
    for (const c of state.concerns) { const k = nk(c); if (k && k !== 'UNASSIGNED') set.add(k); }
    for (const b of state.banks) { const k = nk(b.concern); if (k && k !== 'UNASSIGNED') set.add(k); }
    return [...set].sort((a, b) => b.length - a.length);
  }

  function bankConcernKey(ledger) {
    const p = getBankProfile(ledger);
    const k = p && p.concern ? nk(p.concern) : '';
    return k && k !== 'UNASSIGNED' ? k : '';
  }

  function concernDisplay(key) {
    const c = state.concerns.find((x) => nk(x) === key);
    if (c) return c;
    const b = state.banks.find((x) => nk(x.concern) === key);
    return b ? b.concern : key;
  }

  // Text-er moddhe Bank Setup-er concern-er naam (longest match) khuje ber kora
  function concernInText(text, exclude, keys) {
    const t = padKey(nk(text));
    if (!t.trim()) return '';
    for (const c of keys) {
      if (c === exclude) continue;
      if (t.indexOf(padKey(c)) >= 0) return c;
    }
    return '';
  }

  // Row-er counterparty concern: Particulars (bank ledger hole sheta-r concern), tarpor Particulars/Sister/Party/Narration text
  function counterpartyConcern(r, srcKey, keys) {
    const pk = nk(r.part);
    const hitBank = pk ? state.banks.find((b) => nk(b.ledger) === pk && nk(b.concern)) : null;
    if (hitBank && nk(hitBank.concern) !== srcKey && nk(hitBank.concern) !== 'UNASSIGNED') return nk(hitBank.concern);
    for (const f of [r.part, r.sis, r.party, r.narr]) {
      const c = concernInText(f, srcKey, keys);
      if (c) return c;
    }
    return '';
  }

  // Credit leg (bank B) kon debit leg (bank A, concern A)-er sathe relate kina
  function sisterRelation(c, d, A, B, keys) {
    if (counterpartyConcern(c, B, keys) === A) return true;
    const sis = padKey(nk(c.sis));
    if (sis.trim() === '') return false;
    if (sis.indexOf(padKey(A)) >= 0) return true;
    const srcLedger = padKey(nk(d.ledger));
    const prof = getBankProfile(d.ledger);
    const bn = prof && prof.bankName ? padKey(nk(prof.bankName)) : '';
    return sis.indexOf(srcLedger) >= 0 || (bn.trim() !== '' && sis.indexOf(bn) >= 0);
  }

  function sisterCrossCheck(entries) {
    const keys = setupConcernKeys();
    const debits = [];
    const credits = [];
    for (const r of entries) {
      if ((r.dr || 0) > 0 && /SISTER/.test(String(headOf(r, 'debit') || ''))) debits.push(r);
      if ((r.cr || 0) > 0) credits.push(r);
    }
    const credByConc = new Map();
    for (const c of credits) {
      const k = bankConcernKey(c.ledger);
      if (!k) continue;
      if (!credByConc.has(k)) credByConc.set(k, []);
      credByConc.get(k).push(c);
    }
    const used = new Set();
    const results = [];
    debits.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    for (const d of debits) {
      const A = bankConcernKey(d.ledger);
      const row = {
        type: 'sister', date: d.date, fromBank: d.ledger, fromConcern: A ? concernDisplay(A) : '',
        ref: d.ref || '', narr: d.narr || d.part || '', amount: d.dr, debitRow: d, creditRow: null,
        matched: false, matchDate: '', toBank: '', toConcern: '', reason: ''
      };
      if (!A) { row.reason = 'Source bank Bank Setup-e kono concern-e nei'; results.push(row); continue; }
      const B = counterpartyConcern(d, A, keys);
      if (!B) { row.reason = `Particulars "${d.part || '-'}" Bank Setup-er kono concern-er naam na`; results.push(row); continue; }
      row.toConcern = concernDisplay(B);
      let best = null;
      let bestDd = 99999;
      for (const c of credByConc.get(B) || []) {
        if (used.has(c) || Math.abs((d.dr || 0) - (c.cr || 0)) > 1) continue;
        const dd = daysDiff(d.date, c.date);
        if (dd > 7 || dd >= bestDd) continue;
        if (!sisterRelation(c, d, A, B, keys)) continue;
        best = c;
        bestDd = dd;
      }
      if (best) {
        used.add(best);
        Object.assign(row, { toBank: best.ledger, creditRow: best, matched: true, matchDate: best.date });
      } else {
        row.reason = `${row.toConcern} concern-er bank-e same amount/date-er credit nei`;
      }
      results.push(row);
    }
    for (const c of credits) {
      if (used.has(c) || !/SISTER/.test(String(headOf(c, 'credit') || ''))) continue;
      const B = bankConcernKey(c.ledger);
      const A = B ? counterpartyConcern(c, B, keys) : '';
      results.push({
        type: 'sister', date: c.date, fromBank: '', fromConcern: A ? concernDisplay(A) : (c.part || '-'),
        ref: c.ref || '', narr: c.narr || c.part || '', amount: c.cr, debitRow: null, creditRow: c,
        matched: false, matchDate: '', toBank: c.ledger, toConcern: B ? concernDisplay(B) : '',
        reason: 'Matching debit paoa jay nai'
      });
    }
    return results;
  }

  function computeTransferCrossCheck(entries) {
    return [...sisterCrossCheck(entries), ...interbankCrossCheck(entries)];
  }

  // Interbank: head-based (CASH AT BANK / INTER BANK). Matching age-er moto: amount +-1, 7 din.
  function interbankCrossCheck(entries) {
    const outs = [];
    const insByAmt = new Map();
    const allIns = [];

    for (const r of entries) {
      const isIB = (r.dr || 0) > 0
        ? /INTERBANK/.test(String(headOf(r, 'debit') || ''))
        : ((r.cr || 0) > 0 && /INTERBANK/.test(String(headOf(r, 'credit') || '')));
      if (!isIB) continue;
      const type = 'interbank';
      if ((r.dr || 0) > 0) outs.push({ row: r, type, amt: r.dr });
      if ((r.cr || 0) > 0) {
        const rec = { row: r, type, amt: r.cr, used: false };
        allIns.push(rec);
        const key = Math.round(r.cr);
        if (!insByAmt.has(key)) insByAmt.set(key, []);
        insByAmt.get(key).push(rec);
      }
    }

    const results = [];
    for (const o of outs) {
      let best = null;
      let bestScore = 99999;
      const baseKey = Math.round(o.amt);
      for (let k = baseKey - 1; k <= baseKey + 1; k++) {
        const bucket = insByAmt.get(k);
        if (!bucket) continue;
        for (const i of bucket) {
          if (i.used) continue;
          if (norm(i.row.ledger) === norm(o.row.ledger)) continue;
          if (Math.abs(o.amt - i.amt) > 1) continue;
          const dd = daysDiff(o.row.date, i.row.date);
          if (dd <= 7 && dd < bestScore) {
            best = i;
            bestScore = dd;
          }
        }
      }
      if (best) best.used = true;
      results.push({
        type: o.type,
        date: o.row.date,
        fromBank: o.row.ledger,
        toBank: best ? best.row.ledger : (o.row.sis || o.row.party || '-'),
        amount: o.amt,
        ref: o.row.ref || '',
        narr: o.row.narr || o.row.part || '',
        matched: !!best,
        matchDate: best ? best.row.date : ''
      });
    }

    for (const i of allIns) {
      if (!i.used) {
        results.push({
          type: i.type,
          date: i.row.date,
          fromBank: i.row.sis || i.row.party || '-',
          toBank: i.row.ledger,
          amount: i.amt,
          ref: i.row.ref || '',
          narr: i.row.narr || i.row.part || '',
          matched: false,
          matchDate: ''
        });
      }
    }
    return results;
  }

  function renderHome() {
    const rows = getFilteredEntries();
    let dr = 0, cr = 0;
    const banksSet = new Set();
    const headTotals = new Map();
    const concernTotals = new Map();

    for (const r of rows) {
      dr += r.dr || 0;
      cr += r.cr || 0;
      if (r.ledger) banksSet.add(norm(r.ledger));
      const val = rowAmount(r);
      const h = headOf(r);
      headTotals.set(h, (headTotals.get(h) || 0) + val);
      const c = getRowConcern(r);
      const cur = concernTotals.get(c) || { dr: 0, cr: 0 };
      cur.dr += r.dr || 0;
      cur.cr += r.cr || 0;
      concernTotals.set(c, cur);
    }

    const xfers = computeTransferCrossCheck(rows);
    const unmatched = xfers.filter((x) => !x.matched).length;

    const u = state.currentUser;
    $('homeGreet').textContent = `Welcome, ${(u && (u.name || u.userId)) || 'User'}`;
    $('homeSub').textContent = `${(state.orgs[0] && state.orgs[0].name) || 'Nabil Group'} . ${rows.length.toLocaleString()} Transactions Loaded`;

    $('homeStatGrid').innerHTML = `
      <div class="exec-stat"><div class="lbl">Total Debit (Outflow)</div><div class="val">${fmtCompact(dr)}</div><div class="sub">${fmt(dr)}</div></div>
      <div class="exec-stat"><div class="lbl">Total Credit (Deposit)</div><div class="val">${fmtCompact(cr)}</div><div class="sub">${fmt(cr)}</div></div>
      <div class="exec-stat"><div class="lbl">Active Banks</div><div class="val">${banksSet.size}</div><div class="sub">${getUniqueConcerns().length} Concerns</div></div>
      <div class="exec-stat"><div class="lbl">Unmatched Transfers</div><div class="val" style="color:${unmatched ? 'var(--danger)' : 'var(--ok)'}">${unmatched}</div><div class="sub">${xfers.length} Total Transfers</div></div>
    `;

    const cList = Array.from(concernTotals.entries()).sort((a, b) => (b[1].dr + b[1].cr) - (a[1].dr + a[1].cr)).slice(0, 6);
    const maxVal = Math.max(1, ...cList.map((c) => Math.max(c[1].dr, c[1].cr)));
    $('homeFlowChart').innerHTML = cList.length ? cList.map(([name, v]) => `
      <div style="margin-bottom:10px">
        <div class="row" style="justify-content:space-between;font-size:12px;font-weight:650;margin-bottom:4px">
          <span>${esc(name)}</span>
          <span class="muted">Dr: ${fmtCompact(v.dr)} | Cr: ${fmtCompact(v.cr)}</span>
        </div>
        <div style="height:8px;border-radius:99px;background:var(--row);overflow:hidden;margin-bottom:3px">
          <div style="height:100%;width:${(v.dr / maxVal) * 100}%;background:var(--accent);border-radius:99px"></div>
        </div>
        <div style="height:8px;border-radius:99px;background:var(--row);overflow:hidden">
          <div style="height:100%;width:${(v.cr / maxVal) * 100}%;background:var(--ok);border-radius:99px"></div>
        </div>
      </div>
    `).join('') : '<div class="muted">No data imported yet. Go to Data Entry to add or import data.</div>';

    const hList = Array.from(headTotals.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const hSum = Math.max(1, hList.reduce((s, x) => s + x[1], 0));
    $('homeDonutChart').innerHTML = hList.length ? hList.map(([h, val]) => {
      const pct = ((val / hSum) * 100).toFixed(1);
      return `<div style="margin-bottom:9px">
        <div class="row" style="justify-content:space-between;font-size:12.5px;margin-bottom:3px">
          <b>${esc(h)}</b><span>${fmtCompact(val)} (${pct}%)</span>
        </div>
        <div style="height:7px;border-radius:99px;background:var(--row);overflow:hidden">
          <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--accent),var(--accent2))"></div>
        </div>
      </div>`;
    }).join('') : '<div class="muted">No posting head totals yet.</div>';

    const unid = Array.from(banksSet).filter((l) => !getBankProfile(l)).length;
    $('homePulsePanel').innerHTML = `
      <div>
        <div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#93c5fd;font-weight:700">SYSTEM PULSE</div>
        <h3 style="margin:6px 0 12px;color:#fff;font-size:19px">Offline &amp; Audit Status</h3>
        <div class="guide-step" style="background:rgba(255,255,255,.07);border-color:rgba(255,255,255,.12)">
          <b style="color:#fff">Unidentified Ledgers: ${unid}</b>
          <span style="color:#cbd5e1">${unid ? 'Assign bank profiles & concerns via Bank Identify.' : 'All active bank ledgers are mapped cleanly.'}</span>
        </div>
        <div class="guide-step" style="background:rgba(255,255,255,.07);border-color:rgba(255,255,255,.12)">
          <b style="color:#fff">Transfer Match Rate</b>
          <span style="color:#cbd5e1">${xfers.length ? Math.round(((xfers.length - unmatched) / xfers.length) * 100) + '%' : '100%'} (${xfers.length - unmatched}/${xfers.length} verified)</span>
        </div>
      </div>
      <div class="row" style="gap:8px">
        <button type="button" class="btn" onclick="show('summary')">Executive Matrix -></button>
        <button type="button" class="btn ghost" id="pulseIdBtn" style="background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.2)">Bank Identify</button>
      </div>
    `;
    const pid = $('pulseIdBtn');
    if (pid) pid.onclick = openBankIdentifyModal;
  }

  function refreshEntryPreview() {
    const temp = {
      ledger: norm($('f_ledger').value),
      part: $('f_part').value,
      grp: $('f_grp').value,
      grpType: $('f_grpType').value,
      sis: $('f_sis').value,
      party: $('f_party').value,
      narr: $('f_narr').value,
      dr: num($('f_amt').value),
      cr: num($('f_crAmt').value)
    };
    $('preview').innerHTML = `<span class="chip">Posting Head: <b>${esc(classifyEntry(temp, state.amode, ruleCtx()))}</b></span>`;
  }

  function renderEntryView() {
    const parts = new Set(), grps = new Set();
    for (const r of state.entries.slice(-500)) {
      if (r.part) parts.add(r.part);
      if (r.grp) grps.add(r.grp);
    }
    $('partList').innerHTML = Array.from(parts).slice(0, 80).map((p) => `<option value="${esc(p)}">`).join('');
    $('grpList').innerHTML = Array.from(grps).slice(0, 80).map((g) => `<option value="${esc(g)}">`).join('');
    refreshEntryPreview();
    renderEntryTable();
    renderAttachments();
  }

  function openEditEntryModal(rowId) {
    if (!canEdit()) return toast('Read-only permission.', true);
    const r = state.entries.find((x) => x.id === rowId);
    if (!r) return;
    openModal(' Edit Entry & Posting Head', `
      <div class="grid">
        <label>Ledger Name *<input id="ed_ledger" value="${esc(r.ledger)}"></label>
        <label>Date<input id="ed_date" type="date" value="${esc(r.date)}"></label>
        <label>Ref No<input id="ed_ref" value="${esc(r.ref)}"></label>
        <label>Particulars<input id="ed_part" value="${esc(r.part)}"></label>
        <label>Debit Amount<input id="ed_dr" inputmode="decimal" value="${r.dr || 0}"></label>
        <label>Credit Amount<input id="ed_cr" inputmode="decimal" value="${r.cr || 0}"></label>
        <label>Posting Head<select id="ed_head">
          <option value="">-- Auto Classify --</option>
          ${headsFor('debit').map((h) => `<option value="${esc(h.name)}" ${(r.manualHead || headOf(r, 'debit')) === h.name ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}
        </select></label>
        <label>Narration<input id="ed_narr" value="${esc(r.narr)}"></label>
      </div>
      <div class="row end"><button type="button" class="btn" id="edSaveBtn">Save Changes</button></div>
    `);
    $('edSaveBtn').onclick = () => {
      r.ledger = norm($('ed_ledger').value) || r.ledger;
      r.date = $('ed_date').value;
      r.ref = $('ed_ref').value.trim();
      r.part = norm($('ed_part').value);
      r.dr = Math.abs(num($('ed_dr').value));
      r.cr = Math.abs(num($('ed_cr').value));
      r.narr = $('ed_narr').value.trim();
      r.manualHead = $('ed_head').value || '';
      assignHeads(r);
      persistState();
      closeModal();
      renderEntryTable();
      if (state.activeView === 'settings') renderSettingsView();
      updateHeaderBadges();
      toast('Entry updated!');
    };
  }

  function renderEntryTable() {
    const q = norm($('entrySearch') ? $('entrySearch').value : '');
    const base = getFilteredEntries();
    const pre = q
      ? base.filter((r) => `${r.ledger} ${r.part} ${r.narr} ${r.party} ${r.ref} ${headOf(r)}`.toUpperCase().includes(q))
      : base;
    colCtx.entry.pre = pre;
    const list = applyColFilter(pre, colCtx.entry, ENTRY_COLS);

    const ps = state.settings.pageSize || 100;
    const totalPages = Math.max(1, Math.ceil(list.length / ps));
    if (state.entryPage > totalPages) state.entryPage = totalPages;
    const start = (state.entryPage - 1) * ps;
    const slice = list.slice(start, start + ps);

    $('rowCount').textContent = `(${list.length.toLocaleString()} of ${state.entries.length.toLocaleString()})`;

    if (!pre.length) {
      $('entryTable').innerHTML = '<div class="muted" style="padding:14px">No entries found. Add manually or import Excel/CSV/PDF above.</div>';
      return;
    }

    const pager = `
      <div class="row" style="justify-content:space-between;margin-top:10px">
        <span class="muted">Page ${state.entryPage} of ${totalPages} (${start + 1}-${Math.min(start + ps, list.length)} of ${list.length.toLocaleString()})</span>${colFilterActive(colCtx.entry) ? '<button type="button" class="btn ghost" data-cf-clear style="padding:4px 10px;font-size:12px">Clear column filters</button>' : ''}
        <div class="row" style="gap:6px">
          <select id="epSize" style="width:auto;padding:5px 10px;font-size:12px">${[50, 100, 250, 500].map((n) => `<option value="${n}" ${ps === n ? 'selected' : ''}>${n}/page</option>`).join('')}</select>
          <button type="button" class="btn ghost" id="epFirst" ${state.entryPage <= 1 ? 'disabled' : ''}><<</button>
          <button type="button" class="btn ghost" id="epPrev" ${state.entryPage <= 1 ? 'disabled' : ''}><- Prev</button>
          <button type="button" class="btn ghost" id="epNext" ${state.entryPage >= totalPages ? 'disabled' : ''}>Next -></button>
          <button type="button" class="btn ghost" id="epLast" ${state.entryPage >= totalPages ? 'disabled' : ''}>>></button>
        </div>
      </div>`;

    $('entryTable').innerHTML = `
      <div class="tablewrap"><table>
        <thead><tr>
          ${theadHtml(colCtx.entry, ENTRY_COLS).replace('<tr>', '').replace('</tr>', '')}<th></th>
        </tr></thead>
        <tbody>
          ${slice.map((r) => {
            const c = getRowConcern(r);
            const prof = getBankProfile(r.ledger);
            return `<tr>
              <td>${esc(r.date || '')}</td>
              <td><span class="tag ${prof ? 'bank' : 'unknown'}">${esc(c)}</span></td>
              <td><b>${esc(r.ledger)}</b></td>
              <td class="wrap">${esc(r.part)}</td>
              <td><span class="chip" style="padding:3px 9px;font-size:11px">${esc(headOf(r))}</span></td>
              <td class="num">${r.dr ? fmt(r.dr) : ''}</td>
              <td class="num pos">${r.cr ? fmt(r.cr) : ''}</td>
              <td class="wrap">${esc(r.narr)}</td>
              <td class="row" style="gap:4px;flex-wrap:nowrap">
                <button type="button" class="btn ghost" data-edit-id="${esc(r.id)}" style="padding:4px 8px;font-size:11px" title="Edit">Edit</button>
                <button type="button" class="del" data-del-id="${esc(r.id)}" title="Delete">x</button>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>${pager}
    `;

    wireColFilter(colCtx.entry, ENTRY_COLS, $('entryTable'), renderEntryTable);
    $('epSize').onchange = (e) => { state.settings.pageSize = +e.target.value; state.entryPage = 1; persistState(false); renderEntryTable(); };
    $('epFirst').onclick = () => { state.entryPage = 1; renderEntryTable(); };
    $('epPrev').onclick = () => { state.entryPage--; renderEntryTable(); };
    $('epNext').onclick = () => { state.entryPage++; renderEntryTable(); };
    $('epLast').onclick = () => { state.entryPage = totalPages; renderEntryTable(); };

    $$('[data-edit-id]', $('entryTable')).forEach((b) => { b.onclick = () => openEditEntryModal(b.dataset.editId); });
    $$('[data-del-id]', $('entryTable')).forEach((b) => {
      b.onclick = () => {
        if (!isAdminUser()) return toast('Only admin can delete. Operator can edit, viewer can only view.', true);
        const delId = b.dataset.delId;
        confirmThenAuthorize('Delete this entry? This cannot be undone.', () => {
          withOkLoader('Deleting Entry', 'REMOVING ROW', async () => {
            state.entries = state.entries.filter((x) => x.id !== delId);
            persistState();
          }, 'Entry deleted.').then(() => {
            renderEntryTable();
            updateHeaderBadges();
          });
        });
      };
    });
  }

  function mapRawRow(arr, idxMap = null) {
    let company = '', ledger = '', date = '', ref = '', part = '', grpType = '', grp = '', sis = '', party = '', dr = 0, narr = '', cr = 0;
    if (idxMap) {
      const get = (k) => (idxMap[k] >= 0 ? arr[idxMap[k]] : '');
      company = norm(get('company'));
      ledger = norm(get('ledger'));
      date = parseDateISO(get('date'));
      ref = String(get('ref') || '').trim();
      part = norm(get('part'));
      grpType = norm(get('grpType'));
      grp = norm(get('grp'));
      sis = norm(get('sis'));
      party = norm(get('party'));
      dr = Math.abs(num(get('dr')));
      cr = Math.abs(num(get('cr')));
      narr = String(get('narr') || '').trim();
    } else {
      company = norm(arr[0]);
      ledger = norm(arr[1]);
      date = parseDateISO(arr[2]);
      ref = String(arr[3] || '').trim();
      part = norm(arr[4]);
      grpType = norm(arr[5]);
      grp = norm(arr[6]);
      sis = norm(arr[7]);
      party = norm(arr[8]);
      dr = Math.abs(num(arr[9]));
      narr = String(arr[10] || '').trim();
      cr = Math.abs(num(arr[11]));
    }
    if (!ledger && !part && dr === 0 && cr === 0) return null;
    if (ledger === 'LEDGER' || ledger === 'LEDGER NAME' || part === 'PARTICULARS') return null;
    const row = {
      id: 'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
      company, ledger: ledger || 'UNSPECIFIED', date, ref, part, grpType, grp, sis, party, dr, cr, narr
    };
    return row;
  }

  function detectHeaderMap(row) {
    if (!Array.isArray(row)) return null;
    const cells = row.map((c) => norm(c));
    const matches = ['LEDGER', 'PARTICULAR', 'DEBIT', 'CREDIT', 'DATE', 'NARRATION', 'GROUP'].filter((kw) => cells.some((c) => c.includes(kw)));
    if (matches.length < 2) return null;
    const find = (kws) => cells.findIndex((c) => kws.some((k) => c.includes(k)));
    return {
      company: find(['COMPANY', 'CONCERN']),
      ledger: find(['LEDGER', 'BANK NAME', 'ACCOUNT']),
      date: find(['DATE', 'VOUCHER DATE']),
      ref: find(['REF', 'CHEQUE', 'VOUCHER NO']),
      part: find(['PARTICULAR', 'HEAD', 'DETAILS']),
      grpType: find(['GRPTYPE', 'GRP TYPE']),
      grp: find(['GROUP']),
      sis: find(['SISTER']),
      party: find(['PARTY', 'PAYEE']),
      dr: find(['DEBIT', 'WITHDRAWAL', 'DR']),
      cr: find(['CREDIT', 'DEPOSIT', 'CR']),
      narr: find(['NARRATION', 'REMARK', 'DESCRIPTION'])
    };
  }

  async function importRowsChunked(rawRows, label = 'Importing Data') {
    if (!canEdit()) return toast('Read-only permission.', true);
    if (!rawRows || !rawRows.length) return toast('No rows found to import.', true);

    let idxMap = null;
    let startIdx = 0;
    for (let h = 0; h < Math.min(15, rawRows.length); h++) {
      const m = detectHeaderMap(rawRows[h]);
      if (m) { idxMap = m; startIdx = h + 1; break; }
    }

    const total = rawRows.length - startIdx;
    if (total <= 0) return toast('No data rows below header.', true);

    const fileLabel = String(label).replace(/^Importing\s+(PDF\s+)?/, '') || 'Pasted Rows';

    // Inside a multi-file batch the shared loader shows progress; the batch shows OK once at the end
    if (batchCtx) {
      const outer = batchCtx.outer;
      const base = batchCtx.base;
      const span = batchCtx.span;
      const st = await commitRows(rawRows, startIdx, total, idxMap, fileLabel,
        (p, s2) => outer(base + (span * p) / 100, s2));
      batchCtx.current = st;
      return st.count;
    }

    const res = await withOkLoader(label, `0 / ${total.toLocaleString()} ROWS`, async (set) => {
      const st = await commitRows(rawRows, startIdx, total, idxMap, fileLabel, set);
      return st;
    }, (st) => `${st.count.toLocaleString()} new entries saved from ${fileLabel}${st.dups ? `, ${st.dups.toLocaleString()} duplicate skipped` : ''}.`);
    const imported = res.count;
    renderEntryView();
    renderUploadHistory();
    updateHeaderBadges();
    toast(`Imported ${imported.toLocaleString()} entries cleanly!`);
  }

  /* Duplicate key: same Date, Ledger, Ref, Particulars, Group, Narration, Debit and Credit = same row */
  function entryKey(r) {
    const t = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toUpperCase();
    return [t(r.date), t(r.ledger), t(r.ref), t(r.part), t(r.grp), t(r.narr),
      num(r.dr).toFixed(2), num(r.cr).toFixed(2)].join('|');
  }

  /* Keeps the first copy of every row already in data and removes the rest; returns how many were removed */
  function dedupeEntries() {
    const seen = new Set();
    const keep = [];
    for (const r of state.entries) {
      const k = entryKey(r);
      if (seen.has(k)) continue;
      seen.add(k);
      keep.push(r);
    }
    const removed = state.entries.length - keep.length;
    if (removed) { state.entries = keep; persistState(); }
    return removed;
  }

  /* Maps, tags and stores one file's rows; returns a per-ledger report for the loader log */
  async function commitRows(rawRows, startIdx, total, idxMap, fileLabel, set) {
    let added = [];
    const CHUNK = 600;
    for (let i = startIdx; i < rawRows.length; i += CHUNK) {
      const end = Math.min(rawRows.length, i + CHUNK);
      for (let j = i; j < end; j++) {
        const mapped = mapRawRow(rawRows[j], idxMap);
        if (mapped) added.push(mapped);
      }
      set(((end - startIdx) / total) * 100, `${(end - startIdx).toLocaleString()} / ${total.toLocaleString()} ROWS`);
      await yieldMain();
    }

    const batchId = 'UP' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    { const ctxI = ruleCtx(); added.forEach((r) => { assignHeads(r, ctxI); r.batch = batchId; }); }
    // Rows that already exist in data (same key) are not entered again; only new rows are added
    const seenKeys = new Set(state.entries.map(entryKey));
    const fresh = [];
    let dups = 0;
    for (const r of added) {
      const k = entryKey(r);
      if (seenKeys.has(k)) { dups++; continue; }
      seenKeys.add(k);
      fresh.push(r);
    }
    added = fresh;
    for (let k = 0; k < added.length; k += 10000) Array.prototype.push.apply(state.entries, added.slice(k, k + 10000));
    const cleaned = dedupeEntries();

    const ledgers = new Map();
    for (const r of added) {
      const key = norm(r.ledger) || '(no ledger)';
      let e = ledgers.get(key);
      if (!e) {
        const prof = getBankProfile(r.ledger);
        e = { ledger: key, bank: prof ? (prof.bankName || '') : '', listed: !!prof, concern: getRowConcern(r) || '', rows: 0 };
        ledgers.set(key, e);
      }
      e.rows++;
    }
    const banks = [...ledgers.values()];
    const concerns = [...new Set(banks.map((e) => e.concern).filter(Boolean))];
    if (!added.length) return { count: 0, dups, cleaned, batchId, concerns: [], banks: [] }; // nothing new: no upload record

    state.uploads.push({
      id: batchId,
      file: fileLabel,
      rows: added.length,
      uploadedAt: new Date().toISOString(),
      by: (state.currentUser && state.currentUser.userId) || '',
      concerns
    });
    state.entryPage = 1;
    persistState();
    return { count: added.length, dups, cleaned, batchId, concerns, banks };
  }

  /* Several files at once: each is read and saved in turn; the loader lists what went where, OK ends it */
  async function importFilesBatch(files) {
    if (!canEdit()) return toast('Read-only permission.', true);
    const list = Array.from(files || []);
    if (!list.length) return;
    const n = list.length;
    const lines = [];
    const showLog = () => {
      const el = $('roboLog');
      if (!el) return;
      el.innerHTML = lines.map((l) => `<div class="${l.ok ? 'ok' : 'bad'}">${esc(l.text)}</div>`).join('');
      el.hidden = !lines.length;
      el.scrollTop = el.scrollHeight;
    };
    let saved = 0;
    await withOkLoader(`Importing ${n} file${n > 1 ? 's' : ''}`, 'STARTING', async (outer) => {
      batchCtx = { outer, base: 0, span: 100 / n, current: null };
      showLog();
      try {
        for (let i = 0; i < n; i++) {
          const f = list[i];
          batchCtx.base = (i / n) * 100;
          batchCtx.span = 100 / n;
          batchCtx.current = null;
          outer(batchCtx.base, `FILE ${i + 1} / ${n} . ${f.name}`);
          try {
            await handleGenericFileImport(f);
          } catch (e) {
            lines.push({ ok: false, text: `- ${f.name} - ${e.message || e}` });
            showLog();
            continue;
          }
          const st = batchCtx.current;
          if (st && st.count) {
            saved += st.count;
            const dupTxt = st.dups ? ` . ${st.dups.toLocaleString()} duplicate skipped` : '';
            lines.push({ ok: true, text: `+ ${f.name} - ${st.count.toLocaleString()} new rows saved${dupTxt} . concern: ${st.concerns.join(', ') || 'Unassigned'}` });
            st.banks.forEach((b) => {
              const tag = b.listed ? `${b.bank || 'listed'}` : 'not in Bank Setup';
              lines.push({ ok: true, text: `      ${b.ledger} [${tag}] . ${b.rows.toLocaleString()} rows${b.concern ? ` . ${b.concern}` : ''}` });
            });
          } else if (st && st.dups) {
            lines.push({ ok: false, text: `${f.name} - all ${st.dups.toLocaleString()} rows already in data, nothing added` });
          } else {
            lines.push({ ok: false, text: `- ${f.name} - no rows imported (unsupported or empty)` });
          }
          if (st && st.cleaned) lines.push({ ok: true, text: `   removed ${st.cleaned.toLocaleString()} duplicate row(s) already present` });
          showLog();
        }
      } finally {
        batchCtx = null;
      }
      return saved;
    }, (count) => `${count.toLocaleString()} entries saved from ${n} file${n > 1 ? 's' : ''}. Check the log, then click OK.`);

    const el = $('roboLog');
    if (el) { el.hidden = true; el.innerHTML = ''; }
    renderEntryView();
    renderUploadHistory();
    updateHeaderBadges();
    toast(`Imported ${saved.toLocaleString()} entries from ${n} file${n > 1 ? 's' : ''}.`);
  }

  function parseDelimitedText(text) {
    const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return [];
    const sep = lines[0].includes('\t') ? '\t' : ',';
    return lines.map((line) => {
      if (sep === '\t') return line.split('\t');
      const out = [];
      let cur = '', inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { inQ = !inQ; continue; }
        if (ch === ',' && !inQ) { out.push(cur); cur = ''; continue; }
        cur += ch;
      }
      out.push(cur);
      return out;
    });
  }

  async function handleGenericFileImport(file) {
    const name = (file.name || '').toLowerCase();
    try {
      showProgress(`Reading ${file.name}...`, 10, 'LOADING PARSER');
      if (name.endsWith('.csv') || name.endsWith('.txt')) {
        await importRowsChunked(parseDelimitedText(await file.text()), `Importing ${file.name}`);
      } else if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
        const XLSX = await window.BPASync.ensureXLSX();
        const buf = await file.arrayBuffer();
        showProgress(`Parsing ${file.name}...`, 40, 'READING WORKBOOK');
        await yieldMain();
        const wb = XLSX.read(buf, { type: 'array', cellDates: true });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
        await importRowsChunked(rows, `Importing ${file.name}`);
      } else if (name.endsWith('.pdf')) {
        const pdfjs = await window.BPASync.ensurePDF();
        const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
        const rows = [];
        for (let p = 1; p <= pdf.numPages; p++) {
          showProgress(`Reading PDF Page ${p}/${pdf.numPages}`, (p / pdf.numPages) * 60, 'EXTRACTING TEXT');
          const page = await pdf.getPage(p);
          const tc = await page.getTextContent();
          const byY = new Map();
          for (const it of tc.items) {
            const y = Math.round(it.transform[5] / 4) * 4;
            if (!byY.has(y)) byY.set(y, []);
            byY.get(y).push({ x: it.transform[4], str: it.str });
          }
          Array.from(byY.keys()).sort((a, b) => b - a).forEach((y) => {
            const lineItems = byY.get(y).sort((a, b) => a.x - b.x).map((i) => i.str.trim()).filter(Boolean);
            if (lineItems.length >= 2) rows.push(lineItems);
          });
          await yieldMain();
        }
        hideProgress();
        if (!rows.length) return toast('No text rows extracted from PDF.', true);
        const mapped = rows.map((cols) => {
          const line = cols.join(' ');
          const dateMatch = line.match(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}[\-\s][A-Za-z]{3}[\-\s]\d{2,4})\b/);
          const nums = cols.map((c) => num(c)).filter((n) => n > 0);
          const amt = nums.length ? nums[nums.length - 1] : 0;
          if (!amt && !dateMatch) return null;
          return ['', file.name.replace(/\.pdf$/i, '').toUpperCase(), dateMatch ? dateMatch[1] : '', '', line.slice(0, 60), '', '', '', '', amt, line, 0];
        }).filter(Boolean);
        await importRowsChunked(mapped, `Importing PDF ${file.name}`);
      } else if (name.endsWith('.docx')) {
        const JSZip = await window.BPASync.ensureJSZip();
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const docXml = await zip.file('word/document.xml').async('string');
        const txt = docXml.replace(/<w:p[^>]*>/g, '\n').replace(/<[^>]+>/g, ' ').replace(/\s+\n/g, '\n');
        await importRowsChunked(parseDelimitedText(txt), `Importing ${file.name}`);
      } else {
        hideProgress();
        toast('Unsupported file type. Use .xlsx, .csv, .pdf, or .docx', true);
      }
    } catch (err) {
      hideProgress();
      toast('Import error: ' + (err.message || err), true);
    }
  }

  /* ================= UPLOAD HISTORY (Data Entry tab) ================= */
  function uploadsVisible() {
    const lock = lockedConcern();
    return (state.uploads || []).filter((u) => !lock || (u.concerns || []).includes(lock));
  }

  function fmtStamp(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '-' : d.toLocaleString('en-US', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function renderUploadHistory() {
    const host = $('ep-hist');
    if (!host) return;
    const list = uploadsVisible().slice().sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
    const live = {};
    for (const r of state.entries) if (r.batch) live[r.batch] = (live[r.batch] || 0) + 1;
    host.innerHTML = `
      <div class="toolbar" style="margin:0 0 12px"><h3 style="margin:0">Upload History</h3><span class="grow"></span><span class="muted">${list.length} upload${list.length === 1 ? '' : 's'}</span></div>
      ${list.length ? `<div style="overflow:auto"><table id="uploadTable"><thead><tr>
        <th>#</th><th>File Name</th><th>Uploaded On</th><th>Uploaded By</th><th style="text-align:right">Rows Imported</th><th style="text-align:right">Still in Analysis</th><th>Action</th>
      </tr></thead><tbody>
        ${list.map((u, i) => `<tr>
          <td>${i + 1}</td><td>${esc(u.file || '')}</td><td>${esc(fmtStamp(u.uploadedAt))}</td><td>${esc(u.by || '-')}</td>
          <td style="text-align:right">${(u.rows || 0).toLocaleString()}</td>
          <td style="text-align:right">${(live[u.id] || 0).toLocaleString()}</td>
          <td><button type="button" class="btn danger" data-up-del="${esc(u.id)}">Remove</button></td>
        </tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">No uploads recorded yet. Files imported from now on will appear here.</p>'}`;
    $$('[data-up-del]', host).forEach((b) => { b.onclick = () => openUploadRemoveModal(b.dataset.upDel); });
  }

  function openUploadRemoveModal(id) {
    if (!isAdminUser()) return toast('Only admin can remove uploads.', true);
    const up = state.uploads.find((u) => u.id === id);
    if (!up) return;
    const live = state.entries.filter((r) => r.batch === id).length;
    const name = up.file || 'this upload';
    if (!live) {
      confirmThenAuthorize(`Remove upload record "${name}"? No data from it is in analysis now.`, () => removeUploadRecord(id, 'none'));
      return;
    }
    openModal('Remove Upload', `
      <p style="margin:0 0 10px"><b>${esc(name)}</b> theke <b>${live.toLocaleString()}</b> ta data ekhon analysis-e merge ache.</p>
      <p class="muted" style="margin:0 0 12px">Ki korben?</p>
      <div class="picks">
        <button type="button" class="pick" id="upKeep" style="text-align:left"><span></span><b>Keep data</b><span class="muted">Upload record remove; analysis-er data thakbe</span></button>
        <button type="button" class="pick" id="upDelete" style="text-align:left"><span></span><b>Delete data too</b><span class="muted">Record ar ei upload-er ${live.toLocaleString()} ta entry delete</span></button>
      </div>
      <div class="row end" style="margin-top:12px"><button type="button" class="btn ghost" id="upCancel">Cancel</button></div>`);
    $('upCancel').onclick = closeModal;
    $('upKeep').onclick = () => confirmThenAuthorize(`Remove upload record "${name}" and keep its ${live.toLocaleString()} entries in analysis?`, () => removeUploadRecord(id, 'keep'));
    $('upDelete').onclick = () => confirmThenAuthorize(`Delete ${live.toLocaleString()} entries from "${name}" and remove the record? This cannot be undone.`, () => removeUploadRecord(id, 'delete'));
  }

  function removeUploadRecord(id, mode) {
    const up = state.uploads.find((u) => u.id === id);
    if (!up) return;
    const title = mode === 'delete' ? 'Deleting Upload Data' : 'Removing Upload Record';
    const done = mode === 'delete'
      ? 'Upload record and its data deleted.'
      : (mode === 'keep' ? 'Upload record removed. Data kept in analysis.' : 'Upload record removed.');
    withOkLoader(title, 'UPDATING ENTRIES', async (set) => {
      set(20);
      if (mode === 'delete') {
        state.entries = state.entries.filter((r) => r.batch !== id);
      } else {
        state.entries.forEach((r) => { if (r.batch === id) delete r.batch; });
      }
      set(70);
      state.uploads = state.uploads.filter((u) => u.id !== id);
      persistState();
      set(95);
    }, done).then(() => {
      updateHeaderBadges();
      renderUploadHistory();
      renderCurrentView();
    });
  }

  function revokeAttUrls() {
    while (state.attUrls.length) URL.revokeObjectURL(state.attUrls.pop());
  }

  function renderAttachments() {
    revokeAttUrls();
    const list = state.attachCache || [];
    const el = $('attList');
    if (!el) return;
    if (!list.length) {
      el.innerHTML = '<div class="muted">No offline attachments saved yet.</div>';
      return;
    }
    el.innerHTML = list.map((a) => {
      const isImg = (a.type || '').startsWith('image/');
      const isVid = (a.type || '').startsWith('video/');
      const url = (isImg || isVid) && a.blob ? URL.createObjectURL(a.blob) : '';
      if (url) state.attUrls.push(url);
      return `<div class="att">
        <button type="button" class="del" data-del-att="${esc(a.id)}">x</button>
        ${isImg ? `<img src="${url}" alt="">` : (isVid ? `<video src="${url}" controls></video>` : '<div class="fileicon"></div>')}
        <div class="attname" title="${esc(a.name)}">${esc(a.name)}</div>
        <button type="button" class="btn ghost" data-dl-att="${esc(a.id)}" style="padding:4px 8px;font-size:11px">Download</button>
      </div>`;
    }).join('');
    $$('[data-del-att]', el).forEach((b) => {
      b.onclick = async () => {
        await window.BPASync.deleteAttachment(b.dataset.delAtt);
        state.attachCache = await window.BPASync.listAttachments();
        renderAttachments();
      };
    });
    $$('[data-dl-att]', el).forEach((b) => {
      b.onclick = () => {
        const item = state.attachCache.find((x) => x.id === b.dataset.dlAtt);
        if (!item || !item.blob) return;
        const a = document.createElement('a');
        const u = URL.createObjectURL(item.blob);
        a.href = u;
        a.download = item.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(u), 2000);
      };
    });
  }

  function renderPostingView() {
    const type = $('postingAnalysisType').value;
    const hideZero = $('hideZeroHeads').checked;
    $('postingTitle').textContent = `Head-wise Posting (${state.amode === 'credit' ? 'Credit' : 'Debit'})`;

    const concerns = getUniqueConcerns();
    $('postingConcBar').innerHTML = concerns.map((c) => {
      const chk = state.postConcerns.includes('ALL') || state.postConcerns.includes(c);
      return `<label class="multi-item"><input type="checkbox" data-pc="${esc(c)}" ${chk ? 'checked' : ''}><span>${esc(c)}</span></label>`;
    }).join('');
    $('postConcDropBtn').textContent = state.postConcerns.includes('ALL')
      ? 'Concern: All '
      : `Concern: ${state.postConcerns.length} Selected `;

    $$('[data-pc]', $('postingConcBar')).forEach((cb) => {
      cb.onchange = () => {
        const checked = $$('[data-pc]:checked', $('postingConcBar')).map((x) => x.dataset.pc);
        state.postConcerns = checked.length === concerns.length ? ['ALL'] : checked;
        renderPostingView();
      };
    });

    const rows = getFilteredEntries({ concern: state.postConcerns });
    let filtered = rows;
    const xc = ruleCtx();
    const kindOf = (r) => RULES.classifyTransfer(r, xc);
    if (type === 'sister_xfer') filtered = rows.filter((r) => (kindOf(r) || '').indexOf('sister') === 0);
    else if (type === 'interbank_xfer') filtered = rows.filter((r) => kindOf(r) === 'interbank');
    else if (type === 'other_deposit') filtered = rows.filter((r) => (r.cr || 0) > 0 && kindOf(r) !== 'interbank');

    const map = new Map();
    for (const h of headsFor()) map.set(h.name, { count: 0, dr: 0, cr: 0 });
    for (const r of filtered) {
      const h = headOf(r);
      const cur = map.get(h) || { count: 0, dr: 0, cr: 0 };
      cur.count++;
      cur.dr += r.dr || 0;
      cur.cr += r.cr || 0;
      map.set(h, cur);
    }

    let totDr = 0, totCr = 0, totCnt = 0;
    const items = [];
    map.forEach((v, k) => {
      const activeAmt = state.amode === 'credit' ? v.cr : v.dr;
      if (hideZero && activeAmt === 0) return;
      totDr += v.dr; totCr += v.cr; totCnt += v.count;
      items.push({ head: k, ...v });
    });
    items.sort((a, b) => (state.amode === 'credit' ? b.cr - a.cr : b.dr - a.dr));

    const grand = Math.max(1, state.amode === 'credit' ? totCr : totDr);
    $('postingTable').innerHTML = items.length ? `
      <div class="tablewrap"><table>
        <thead><tr><th>SL</th><th>Posting Head</th><th class="num">Entries</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Share %</th></tr></thead>
        <tbody>
          ${items.map((it, idx) => {
            const val = state.amode === 'credit' ? it.cr : it.dr;
            return `<tr>
              <td>${idx + 1}</td>
              <td><b>${esc(it.head)}</b></td>
              <td class="num">${it.count}</td>
              <td class="num">${fmt(it.dr)}</td>
              <td class="num pos">${fmt(it.cr)}</td>
              <td class="num">${((val / grand) * 100).toFixed(1)}%</td>
            </tr>`;
          }).join('')}
          <tr class="sub"><td colspan="2">TOTAL</td><td class="num">${totCnt}</td><td class="num">${fmt(totDr)}</td><td class="num pos">${fmt(totCr)}</td><td class="num">100%</td></tr>
        </tbody>
      </table></div>
    ` : '<div class="muted">No active heads in current filter.</div>';

    renderXferCrossTable(rows, 'xferCrossKpis', 'xferCrossTable', state.xferFilter);
  }

  function renderXferCrossTable(rows, kpiId, tableId, filter = 'all') {
    const allX = computeTransferCrossCheck(rows);
    const matched = allX.filter((x) => x.matched);
    const unmatched = allX.filter((x) => !x.matched);

    $(kpiId).innerHTML = `
      <div class="kpi"><span class="muted">Total Transfers</span><b>${allX.length}</b></div>
      <div class="kpi"><span class="muted">Matched</span><b style="color:var(--ok)">${matched.length}</b></div>
      <div class="kpi"><span class="muted">Unmatched</span><b style="color:var(--danger)">${unmatched.length}</b></div>
      <div class="kpi"><span class="muted">Unmatched Value</span><b>${fmtCompact(unmatched.reduce((s, x) => s + x.amount, 0))}</b></div>
    `;

    let list = allX;
    if (filter === 'interbank') list = allX.filter((x) => x.type === 'interbank');
    else if (filter === 'sister') list = allX.filter((x) => x.type === 'sister');
    else if (filter === 'unmatched') list = unmatched;

    $(tableId).innerHTML = list.length ? `
      <div class="tablewrap"><table>
        <thead><tr><th>Type</th><th>Date</th><th>From Bank</th><th>To Bank / Party</th><th class="num">Amount</th><th>Status</th><th>Narration</th></tr></thead>
        <tbody>
          ${list.slice(0, 300).map((x) => `<tr>
            <td><span class="tag ${x.type === 'sister' ? 'coa' : 'bank'}">${x.type.toUpperCase()}</span></td>
            <td>${esc(x.date)}</td>
            <td><b>${esc(x.fromBank)}</b></td>
            <td>${esc(x.toBank)}</td>
            <td class="num">${fmt(x.amount)}</td>
            <td><span class="tag ${x.matched ? 'bank' : 'unknown'}" style="${x.matched ? '' : 'background:rgba(217,45,32,.15);color:#b42318'}">${x.matched ? 'MATCHED' : 'UNMATCHED'}</span></td>
            <td class="wrap">${esc(x.narr)}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
    ` : '<div class="muted">No transfers in this filter.</div>';
  }

  function renderBankView() {
    const concerns = getUniqueConcerns();
    const curC = $('cSel').value || 'ALL';
    $('cSel').innerHTML = `<option value="ALL">ALL CONCERNS</option>` + concerns.map((c) => `<option value="${esc(c)}" ${c === curC ? 'selected' : ''}>${esc(c)}</option>`).join('');

    const ledgers = getUniqueLedgers($('cSel').value || 'ALL');
    const curB = ledgers.includes($('bSel').value) ? $('bSel').value : (ledgers[0] || '');
    $('bSel').innerHTML = ledgers.length
      ? ledgers.map((l) => `<option value="${esc(l)}" ${l === curB ? 'selected' : ''}>${esc(l)}</option>`).join('')
      : '<option value="">NO BANKS</option>';

    const rows = getFilteredEntries({ concern: $('cSel').value || 'ALL' }).filter((r) => !curB || norm(r.ledger) === norm(curB));
    const groups = Array.from(new Set(rows.map((r) => r.grp).filter(Boolean))).sort();
    const curG = $('gSel').value || 'ALL';
    $('gSel').innerHTML = `<option value="ALL">ALL GROUPS</option>` + groups.map((g) => `<option value="${esc(g)}" ${g === curG ? 'selected' : ''}>${esc(g)}</option>`).join('');

    const kw = norm($('nSel').value);
    const finalRows = rows.filter((r) => (curG === 'ALL' || norm(r.grp) === norm(curG)) && (!kw || norm(r.narr + ' ' + r.part).includes(kw)));

    $('bankNote').textContent = curB ? `${curB}: ${finalRows.length.toLocaleString()} matching entries` : '';

    const prof = getBankProfile(curB);
    $('bankProfileBanner').innerHTML = prof
      ? `<div><b>${esc(prof.bankName || curB)}</b> . A/C: <code>${esc(prof.acNo || '-')}</code> . Branch: ${esc(prof.branch || '-')} . Concern: <span class="chip">${esc(prof.concern || 'UNASSIGNED')}</span></div><button type="button" class="btn ghost" id="editThisBankBtn" style="padding:5px 12px;font-size:12px"> Edit Info</button>`
      : `<div class="muted">Ledger <b>${esc(curB || '-')}</b> has no Bank Profile mapped yet.</div><button type="button" class="btn" id="editThisBankBtn" style="padding:5px 12px;font-size:12px">+ Assign Bank Profile</button>`;
    if ($('editThisBankBtn') && curB) $('editThisBankBtn').onclick = () => openBankProfileModal(prof || { ledger: curB });

    let dr = 0, cr = 0;
    const hMap = new Map();
    for (const r of finalRows) {
      dr += r.dr || 0; cr += r.cr || 0;
      const h = headOf(r);
      const cur = hMap.get(h) || { cnt: 0, dr: 0, cr: 0 };
      cur.cnt++; cur.dr += r.dr || 0; cur.cr += r.cr || 0;
      hMap.set(h, cur);
    }

    $('bankKpis').innerHTML = `
      <div class="kpi"><span class="muted">Total Debit</span><b>${fmt(dr)}</b></div>
      <div class="kpi"><span class="muted">Total Credit</span><b>${fmt(cr)}</b></div>
      <div class="kpi"><span class="muted">Net Flow (Cr - Dr)</span><b>${fmt(cr - dr)}</b></div>
      <div class="kpi"><span class="muted">Transactions</span><b>${finalRows.length}</b></div>
    `;

    const hideZ = $('hideZeroBankHeads').checked;
    const hArr = Array.from(hMap.entries()).filter(([, v]) => !hideZ || (state.amode === 'credit' ? v.cr : v.dr) > 0);
    $('bankTable').innerHTML = hArr.length ? `
      <div class="tablewrap"><table>
        <thead><tr><th>Posting Head</th><th class="num">Count</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
        <tbody>${hArr.map(([h, v]) => `<tr><td><b>${esc(h)}</b></td><td class="num">${v.cnt}</td><td class="num">${fmt(v.dr)}</td><td class="num pos">${fmt(v.cr)}</td></tr>`).join('')}</tbody>
      </table></div>
    ` : '<div class="muted">No heads for this filter.</div>';

    const ps = 100;
    const pages = Math.max(1, Math.ceil(finalRows.length / ps));
    if (state.bankTxPage > pages) state.bankTxPage = pages;
    const st = (state.bankTxPage - 1) * ps;
    const sl = finalRows.slice(st, st + ps);
    $('bankTxCount').textContent = `${finalRows.length.toLocaleString()} rows`;

    const pager = pages > 1 ? `
      <div class="row" style="justify-content:space-between;margin-top:10px">
        <span class="muted">Page ${state.bankTxPage} of ${pages}</span>
        <div class="row" style="gap:6px">
          <button type="button" class="btn ghost" id="btxPrev" ${state.bankTxPage <= 1 ? 'disabled' : ''}><- Prev</button>
          <button type="button" class="btn ghost" id="btxNext" ${state.bankTxPage >= pages ? 'disabled' : ''}>Next -></button>
        </div>
      </div>` : '';

    $('bankTxTable').innerHTML = finalRows.length ? `
      <div class="tablewrap"><table>
        <thead><tr><th>Date</th><th>Ref</th><th>Particulars</th><th>Posting Head</th><th class="num">Debit</th><th class="num">Credit</th><th>Narration</th></tr></thead>
        <tbody>${sl.map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.ref)}</td><td class="wrap">${esc(r.part)}</td><td>${esc(headOf(r))}</td><td class="num">${r.dr ? fmt(r.dr) : ''}</td><td class="num pos">${r.cr ? fmt(r.cr) : ''}</td><td class="wrap">${esc(r.narr)}</td></tr>`).join('')}</tbody>
      </table></div>${pager}
    ` : '<div class="muted">No transactions found.</div>';

    if ($('btxPrev')) $('btxPrev').onclick = () => { state.bankTxPage--; renderBankView(); };
    if ($('btxNext')) $('btxNext').onclick = () => { state.bankTxPage++; renderBankView(); };
  }

  function renderBanksManager() {
    const q = norm($('bmSearch').value);
    const concerns = getUniqueConcerns();
    $$('#bankMgrSeg button').forEach((b) => b.classList.toggle('on', b.dataset.bm === state.bankMgrMode));

    $('concernChipsBar').innerHTML = concerns.map((c) => `<span class="chip">${esc(c)}</span>`).join('');

    const allLedgers = new Set(state.banks.map((b) => norm(b.ledger)));
    const rows = [...state.banks];
    for (const r of state.entries) {
      const l = norm(r.ledger);
      if (l && !allLedgers.has(l)) {
        allLedgers.add(l);
        rows.push({ id: '', ledger: l, bankName: '', branch: '', acNo: '', holder: '', concern: '', unassigned: true });
      }
    }

    const filtered = rows.filter((b) => {
      if (state.bankMgrMode === 'concern' && state.activeConcern !== 'ALL') {
        const c = norm(b.concern);
        if (c && c !== norm(state.activeConcern)) return false;
      }
      if (q) return `${b.ledger} ${b.bankName} ${b.acNo} ${b.concern}`.toUpperCase().includes(q);
      return true;
    });

    $('bmScopeNote').innerHTML = `<span class="muted">Showing ${filtered.length} bank accounts (${rows.filter((x) => x.unassigned).length} unassigned)</span>`;

    $('bankProfilesTable').innerHTML = filtered.length ? `
      <div class="tablewrap"><table>
        <thead><tr><th>Ledger Name</th><th>Bank Name</th><th>A/C Number</th><th>Branch</th><th>Concern</th><th>Actions</th></tr></thead>
        <tbody>${filtered.map((b) => `<tr>
          <td><b>${esc(b.ledger)}</b></td>
          <td>${esc(b.bankName || '-')}</td>
          <td><code>${esc(b.acNo || '-')}</code></td>
          <td>${esc(b.branch || '-')}</td>
          <td><span class="tag ${b.concern ? 'bank' : 'unknown'}">${esc(b.concern || 'UNASSIGNED')}</span></td>
          <td>
            <button type="button" class="btn ghost" data-edit-bp="${esc(b.ledger)}" style="padding:4px 10px;font-size:12px"> Edit</button>
            <button type="button" class="del" data-del-acc="${esc(norm(b.ledger))}" title="Delete account">x</button>
          </td>
        </tr>`).join('')}</tbody>
      </table></div>
    ` : '<div class="muted">No bank profiles found.</div>';

    $$('[data-edit-bp]', $('bankProfilesTable')).forEach((btn) => {
      btn.onclick = () => {
        const existing = state.banks.find((x) => norm(x.ledger) === norm(btn.dataset.editBp));
        openBankProfileModal(existing || { ledger: btn.dataset.editBp });
      };
    });
    $$('[data-del-acc]', $('bankProfilesTable')).forEach((btn) => { btn.onclick = () => deleteBankAccount(btn.dataset.delAcc); });
  }

  function openBankProfileModal(bp = {}) {
    bankSaveHook = null;
    const concerns = getUniqueConcerns();
    openModal(bp.id ? 'Edit Bank Profile' : 'Add Bank Profile', `
      <div class="grid">
        <label>Ledger Name (Match Key) *<input id="bp_ledger" value="${esc(bp.ledger || '')}" placeholder="PUBALI-CD-1043913"></label>
        <label>Bank Name<input id="bp_name" value="${esc(bp.bankName || '')}" placeholder="PUBALI BANK PLC"></label>
        <label>Account Number<input id="bp_ac" value="${esc(bp.acNo || '')}" placeholder="1043913"></label>
        <label>Branch<input id="bp_branch" value="${esc(bp.branch || '')}" placeholder="MOTIJHEEL CORP."></label>
        <label>Account Holder<input id="bp_holder" value="${esc(bp.holder || '')}"></label>
        <label>Target Concern<input id="bp_conc" list="bpConcList" value="${esc(bp.concern || '')}" placeholder="NABIL GROUP"></label>
      </div>
      <datalist id="bpConcList">${concerns.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="row end"><button type="button" class="btn" id="saveBpBtn">Save Bank Info</button></div>
    `);
    $('saveBpBtn').onclick = () => {
      const ledger = norm($('bp_ledger').value);
      if (!ledger) return toast('Ledger Name is required.', true);
      const rec = {
        id: bp.id || 'bp_' + Date.now(),
        ledger,
        bankName: norm($('bp_name').value),
        acNo: $('bp_ac').value.trim(),
        branch: norm($('bp_branch').value),
        holder: norm($('bp_holder').value),
        concern: lockedConcern() || norm($('bp_conc').value)
      };
      if (rec.concern && !state.concerns.includes(rec.concern)) state.concerns.push(rec.concern);
      const idx = state.banks.findIndex((x) => x.id === rec.id || norm(x.ledger) === ledger);
      if (idx >= 0) state.banks[idx] = rec;
      else state.banks.push(rec);
      rebuildBankMap();
      reclassifyAll();
      persistState();
      closeModal();
      renderCurrentView();
      toast('Bank profile saved!');
      const hk = bankSaveHook;
      bankSaveHook = null;
      if (hk) hk();
    };
  }

  function openBankIdentifyModal() {
    const unid = Array.from(new Set(state.entries.map((r) => norm(r.ledger)).filter((l) => l && !getBankProfile(l))));
    if (!unid.length) {
      openModal('Bank Identify', '<p class="pos">All imported bank ledgers are already identified and mapped!</p>');
      return;
    }
    const concerns = getUniqueConcerns();
    openModal(`Identify Unmapped Banks (${unid.length})`, `
      <p class="muted">Assign Concern &amp; Bank Name to unidentified ledgers:</p>
      <div style="max-height:52vh;overflow:auto">
        ${unid.map((l, idx) => `
          <div class="user-row">
            <b style="min-width:170px">${esc(l)}</b>
            <input data-id-bank="${idx}" placeholder="Bank Name" style="max-width:170px">
            <input data-id-conc="${idx}" list="idConcList" placeholder="Concern" value="${esc(concerns[0] || '')}" style="max-width:170px">
          </div>
        `).join('')}
      </div>
      <datalist id="idConcList">${concerns.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="row end" style="margin-top:12px"><button type="button" class="btn" id="saveAllIdBtn">Save All</button></div>
    `, true);

    $('saveAllIdBtn').onclick = () => {
      let saved = 0;
      unid.forEach((l, idx) => {
        const conc = norm(document.querySelector(`[data-id-conc="${idx}"]`).value);
        const bname = norm(document.querySelector(`[data-id-bank="${idx}"]`).value);
        if (conc || bname) {
          if (conc && !state.concerns.includes(conc)) state.concerns.push(conc);
          state.banks.push({ id: 'bp_' + Date.now() + '_' + idx, ledger: l, bankName: bname || l, acNo: '', branch: '', holder: '', concern: conc });
          saved++;
        }
      });
      rebuildBankMap();
      persistState();
      closeModal();
      renderCurrentView();
      toast(`Identified ${saved} bank ledgers!`);
    };
  }

  function renderReconSetup() {
    const ledgers = getUniqueLedgers('ALL');
    const cur = $('rcBank').value;
    $('rcBank').innerHTML = `<option value="">-- Select Bank --</option>` + ledgers.map((l) => `<option value="${esc(l)}" ${l === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
    $('stFile').disabled = !$('rcBank').value;
    $('rcBankHint').textContent = $('rcBank').value
      ? `Book entries for ${$('rcBank').value}: ${state.entries.filter((r) => norm(r.ledger) === norm($('rcBank').value)).length}`
      : 'Select a bank first to enable statement upload.';
    renderCorrTable();
  }

  async function handleStatementUpload(file) {
    try {
      showProgress(`Reading Statement ${file.name}...`, 20);
      const name = file.name.toLowerCase();
      let rows = [];
      if (name.endsWith('.csv') || name.endsWith('.txt')) {
        rows = parseDelimitedText(await file.text());
      } else if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
        const XLSX = await window.BPASync.ensureXLSX();
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
      } else if (name.endsWith('.pdf')) {
        const pdfjs = await window.BPASync.ensurePDF();
        const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          const tc = await page.getTextContent();
          const byY = new Map();
          for (const it of tc.items) {
            const y = Math.round(it.transform[5] / 4) * 4;
            if (!byY.has(y)) byY.set(y, []);
            byY.get(y).push({ x: it.transform[4], str: it.str });
          }
          Array.from(byY.keys()).sort((a, b) => b - a).forEach((y) => {
            const line = byY.get(y).sort((a, b) => a.x - b.x).map((i) => i.str.trim()).filter(Boolean);
            if (line.length >= 2) rows.push(line);
          });
        }
      }
      hideProgress();
      rows = rows.filter((r) => r.some((c) => String(c || '').trim() !== ''));
      if (rows.length < 2) return toast('Could not parse statement rows.', true);

      let hdrIdx = 0;
      for (let i = 0; i < Math.min(15, rows.length); i++) {
        const j = rows[i].map(norm).join('|');
        if (j.includes('DATE') && (j.includes('DEBIT') || j.includes('CREDIT') || j.includes('WITHDRAW') || j.includes('DEPOSIT') || j.includes('BAL'))) {
          hdrIdx = i; break;
        }
      }

      state.reconData = { headers: rows[hdrIdx], rows: rows.slice(hdrIdx + 1) };
      $('stInfo').textContent = `${file.name} (${state.reconData.rows.length} rows)`;
      populateMappingSelectors(state.reconData.headers, state.reconData.rows.slice(0, 5));
      $('mapCard').hidden = false;
    } catch (err) {
      hideProgress();
      toast('Statement read failed: ' + err.message, true);
    }
  }

  function populateMappingSelectors(headers, sampleRows) {
    const opts = headers.map((h, i) => `<option value="${i}">Col ${i + 1}: ${esc(String(h).slice(0, 28))}</option>`).join('');
    ['mDate', 'mDesc', 'mAmt', 'mCr', 'mBal'].forEach((id) => {
      $(id).innerHTML = `<option value="-1">-- None --</option>` + opts;
    });
    headers.forEach((h, i) => {
      const s = norm(h);
      if (s.includes('DATE')) $('mDate').value = i;
      else if (s.includes('DESC') || s.includes('PARTICULAR') || s.includes('NARR')) $('mDesc').value = i;
      else if (s.includes('DEBIT') || s.includes('WITHDRAW') || s === 'DR') $('mAmt').value = i;
      else if (s.includes('CREDIT') || s.includes('DEPOSIT') || s === 'CR') $('mCr').value = i;
      else if (s.includes('BAL')) $('mBal').value = i;
    });
    $('stPreview').innerHTML = `<div class="tablewrap" style="max-height:170px"><table>
      <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${sampleRows.map((r) => `<tr>${headers.map((_, i) => `<td>${esc(r[i] || '')}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  }

  function runReconcile() {
    if (!state.reconData) return;
    const bank = norm($('rcBank').value);
    const dCol = +$('mDate').value, descCol = +$('mDesc').value, drCol = +$('mAmt').value, crCol = +$('mCr').value;
    const side = $('mSide').value, mode = $('mMode').value, tol = +$('rcDays').value || 1;

    const bookRows = state.entries.filter((r) => norm(r.ledger) === bank).map((r) => ({
      id: r.id, date: r.date, desc: r.narr || r.part, dr: r.dr || 0, cr: r.cr || 0, used: false
    }));

    const stmtRows = state.reconData.rows.map((r, i) => {
      let dr = drCol >= 0 ? num(r[drCol]) : 0;
      let cr = crCol >= 0 ? num(r[crCol]) : 0;
      if (mode === 'signed' && drCol >= 0 && crCol < 0) {
        const raw = num(r[drCol]);
        dr = raw < 0 ? Math.abs(raw) : 0;
        cr = raw > 0 ? raw : 0;
      } else {
        dr = Math.abs(dr); cr = Math.abs(cr);
      }
      return { id: 'st_' + i, date: parseDateISO(dCol >= 0 ? r[dCol] : ''), desc: descCol >= 0 ? String(r[descCol] || '') : '', dr, cr, used: false };
    }).filter((x) => x.dr > 0 || x.cr > 0);

    const matched = [];
    const drMap = new Map(), crMap = new Map();
    stmtRows.forEach((s, idx) => {
      s._i = idx;
      if (s.dr > 0) { const k = Math.round(s.dr); if (!drMap.has(k)) drMap.set(k, []); drMap.get(k).push(s); }
      if (s.cr > 0) { const k = Math.round(s.cr); if (!crMap.has(k)) crMap.set(k, []); crMap.get(k).push(s); }
    });
    for (const b of bookRows) {
      const bAmt = side === 'credit' ? b.cr : (side === 'debit' ? b.dr : (b.dr || b.cr));
      const bIsCr = side === 'credit' || (side === 'both' && b.cr > 0 && b.dr === 0);
      if (bAmt <= 0) continue;
      const bucketMap = bIsCr ? crMap : drMap;
      const base = Math.round(bAmt);
      let pick = null;
      for (let k = base - 1; k <= base + 1; k++) {
        const bucket = bucketMap.get(k);
        if (!bucket) continue;
        for (const s of bucket) {
          if (s.used) continue;
          if (pick && s._i > pick._i) continue;
          const sAmt = bIsCr ? s.cr : s.dr;
          if (Math.abs(bAmt - sAmt) <= 0.5 && daysDiff(b.date, s.date) <= tol) pick = s;
        }
      }
      if (pick) {
        b.used = true; pick.used = true;
        matched.push({ book: b, stmt: pick, amt: bAmt, type: bIsCr ? 'CR' : 'DR' });
      }
    }

    const unmatchedBook = bookRows.filter((b) => !b.used && ((side === 'debit' && b.dr > 0) || (side === 'credit' && b.cr > 0) || (side === 'both' && (b.dr > 0 || b.cr > 0))));
    const unmatchedStmt = stmtRows.filter((s) => !s.used && ((side === 'debit' && s.dr > 0) || (side === 'credit' && s.cr > 0) || (side === 'both' && (s.dr > 0 || s.cr > 0))));

    state.reconResult = { matched, unmatchedBook, unmatchedStmt, bank };
    $('reconOut').hidden = false;
    $('rcKpis').innerHTML = `
      <div class="kpi"><span class="muted">Matched</span><b style="color:var(--ok)">${matched.length}</b></div>
      <div class="kpi"><span class="muted">In Book Only</span><b style="color:var(--danger)">${unmatchedBook.length}</b></div>
      <div class="kpi"><span class="muted">In Statement Only</span><b style="color:var(--warn)">${unmatchedStmt.length}</b></div>
      <div class="kpi"><span class="muted">Match Rate</span><b>${(matched.length + unmatchedBook.length) ? Math.round((matched.length / (matched.length + unmatchedBook.length)) * 100) : 100}%</b></div>
    `;

    $('rcGroups').innerHTML = `
      <div class="chips">
        <span class="chip">Book Only Dr: ${fmt(unmatchedBook.reduce((s, x) => s + x.dr, 0))}</span>
        <span class="chip">Book Only Cr: ${fmt(unmatchedBook.reduce((s, x) => s + x.cr, 0))}</span>
        <span class="chip">Statement Only Dr: ${fmt(unmatchedStmt.reduce((s, x) => s + x.dr, 0))}</span>
        <span class="chip">Statement Only Cr: ${fmt(unmatchedStmt.reduce((s, x) => s + x.cr, 0))}</span>
      </div>
    `;
    renderReconTabs();
  }

  function renderReconTabs() {
    if (!state.reconResult) return;
    const tabs = [
      ['unmatchedBook', `Book Only (${state.reconResult.unmatchedBook.length})`],
      ['unmatchedStmt', `Statement Only (${state.reconResult.unmatchedStmt.length})`],
      ['matched', `Matched (${state.reconResult.matched.length})`]
    ];
    $('rcTabs').innerHTML = tabs.map(([k, lbl]) => `<button type="button" class="${state.reconTab === k ? 'on' : ''}" data-rctab="${k}">${lbl}</button>`).join('');
    $$('[data-rctab]', $('rcTabs')).forEach((b) => {
      b.onclick = () => { state.reconTab = b.dataset.rctab; renderReconTabs(); };
    });

    if (state.reconTab === 'matched') {
      $('rcTable').innerHTML = `<div class="tablewrap"><table>
        <thead><tr><th>Type</th><th>Book Date</th><th>Stmt Date</th><th class="num">Amount</th><th>Book Desc</th><th>Stmt Desc</th></tr></thead>
        <tbody>${state.reconResult.matched.map((m) => `<tr><td>${m.type}</td><td>${esc(m.book.date)}</td><td>${esc(m.stmt.date)}</td><td class="num">${fmt(m.amt)}</td><td class="wrap">${esc(m.book.desc)}</td><td class="wrap">${esc(m.stmt.desc)}</td></tr>`).join('')}</tbody>
      </table></div>`;
    } else {
      const list = state.reconTab === 'unmatchedBook' ? state.reconResult.unmatchedBook : state.reconResult.unmatchedStmt;
      $('rcTable').innerHTML = list.length ? `<div class="tablewrap"><table>
        <thead><tr><th>Date</th><th>Description</th><th class="num">Debit</th><th class="num">Credit</th><th>Action</th></tr></thead>
        <tbody>${list.map((r, i) => `<tr>
          <td>${esc(r.date)}</td><td class="wrap">${esc(r.desc)}</td>
          <td class="num">${r.dr ? fmt(r.dr) : ''}</td><td class="num pos">${r.cr ? fmt(r.cr) : ''}</td>
          <td><button type="button" class="btn ghost" data-log-corr="${i}" style="padding:4px 9px;font-size:11px">Log Note</button></td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<div class="muted">Zero discrepancies in this tab!</div>';

      $$('[data-log-corr]', $('rcTable')).forEach((b) => {
        b.onclick = () => {
          const item = list[+b.dataset.logCorr];
          state.reconCorr.unshift({
            date: localISO(new Date()),
            bank: state.reconResult.bank,
            txDate: item.date,
            amt: item.dr || item.cr,
            note: `${state.reconTab}: ${item.desc}`
          });
          persistState();
          renderCorrTable();
          toast('Logged in Correction Log');
        };
      });
    }
  }

  function renderCorrTable() {
    if (!$('corrCount') || !$('corrTable')) return;
    $('corrCount').textContent = `(${state.reconCorr.length})`;
    $('corrTable').innerHTML = state.reconCorr.length ? `<div class="tablewrap"><table>
      <thead><tr><th>Logged</th><th>Bank</th><th>Tx Date</th><th class="num">Amount</th><th>Note</th></tr></thead>
      <tbody>${state.reconCorr.map((c) => `<tr><td>${esc(c.date)}</td><td>${esc(c.bank)}</td><td>${esc(c.txDate)}</td><td class="num">${fmt(c.amt)}</td><td class="wrap">${esc(c.note)}</td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="muted">No correction log entries yet.</div>';
  }

  function renderReportsView() {
    $$('#rpScopeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.rpScope === state.rpScope));
    const concerns = getUniqueConcerns();
    const curC = $('rpConc').value || 'ALL';
    $('rpConc').innerHTML = `<option value="ALL">ALL CONCERNS</option>` + concerns.map((c) => `<option value="${esc(c)}" ${c === curC ? 'selected' : ''}>${esc(c)}</option>`).join('');
    $('rpConcWrap').hidden = state.rpScope === 'all';
    $('rpFrom').value = state.periodFrom;
    $('rpTo').value = state.periodTo;
    $('rpPeriodNote').textContent = (state.periodFrom || state.periodTo)
      ? `Period: ${state.periodFrom || 'Start'} -> ${state.periodTo || 'Present'}`
      : 'Period: All Dates';

    const q = norm($('rpBankSearch').value);
    const ledgers = getUniqueLedgers(state.rpScope === 'all' ? 'ALL' : ($('rpConc').value || 'ALL'))
      .filter((l) => !q || l.includes(q));
    $('rpBankScopeHint').textContent = `${ledgers.length} bank(s) available`;

    $('rpBanks').innerHTML = ledgers.map((l) => `
      <label class="pick"><input type="checkbox" data-rpb="${esc(l)}" checked><b>${esc(l)}</b><span class="muted">${esc((getBankProfile(l) && getBankProfile(l).concern) || '')}</span></label>
    `).join('') || '<div class="muted">No banks available.</div>';

    updateReportsKpi();
    $$('[data-rpb]', $('rpBanks')).forEach((cb) => { cb.onchange = updateReportsKpi; });
  }

  function updateReportsKpi() {
    const sel = new Set($$('[data-rpb]:checked', $('rpBanks')).map((c) => c.dataset.rpb));
    const rows = getFilteredEntries({ from: $('rpFrom').value, to: $('rpTo').value, concern: state.rpScope === 'all' ? 'ALL' : $('rpConc').value })
      .filter((r) => sel.has(norm(r.ledger)));
    const dr = rows.reduce((s, r) => s + (r.dr || 0), 0);
    const cr = rows.reduce((s, r) => s + (r.cr || 0), 0);
    $('rpKpis').innerHTML = `
      <div class="kpi"><span class="muted">Selected Banks</span><b>${sel.size}</b></div>
      <div class="kpi"><span class="muted">Rows</span><b>${rows.length.toLocaleString()}</b></div>
      <div class="kpi"><span class="muted">Total Debit</span><b>${fmtCompact(dr)}</b></div>
      <div class="kpi"><span class="muted">Total Credit</span><b>${fmtCompact(cr)}</b></div>
    `;
  }

  function downloadCSV(filename, rows) {
    const csv = rows.map((r) => r.map((c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    const u = URL.createObjectURL(blob);
    a.href = u;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 2000);
  }

  function saveFileNamed(name, blob) {
    const a = document.createElement('a');
    const u = URL.createObjectURL(blob);
    a.href = u;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 2000);
  }

  // Counterparty concern for a sister-concern transfer row (mirrors original findTargetConcern)
  // Sister concern column name: counterparty bank-er concern, na hole Particulars (sister company naam)
  function sisTargetOf(r, xc) {
    const tgtBank = xc.findCounterpartyBank(r);
    if (tgtBank) {
      const tcs = xc.concernsOf(tgtBank).filter((c) => c && c !== 'Unassigned');
      if (tcs.length) return tcs.join(', ');
    }
    return String(r.part || '').trim() || String(r.sis || '').trim() || 'Unidentified Concern';
  }

  function findTargetConcern(r, xc) {
    const tgt = xc.findCounterpartyBank(r);
    if (tgt) {
      const tcs = xc.concernsOf(tgt).filter((c) => c && c !== 'Unassigned');
      if (tcs.length) return tcs.join(', ');
    }
    const txt = norm(`${r.sis || ''} ${r.part || ''} ${r.narr || ''}`);
    const known = state.concerns.find((c) => c && c !== 'Unassigned' && txt.includes(norm(c)));
    if (known) return known;
    return String(r.sis || '').trim() || String(r.part || '').trim() || 'Unidentified Concern';
  }

  // Builds the model consumed by BPAReport.buildWorkbook (same layout as the original Excel export)
  function buildReportModel(rows, selKeys, amode, period, concernTitle) {
    const isCr = amode === 'credit';
    const xc = ruleCtx();
    const displayOf = new Map(state.banks.map((b) => [norm(b.ledger), b.ledger]));
    const nameOf = (key) => displayOf.get(key) || key;
    const amtOf = (r) => (isCr ? (r.cr || 0) : (r.dr || 0));
    const banks = selKeys.map((key) => {
      const prof = getBankProfile(key) || {};
      const bankRows = rows
        .filter((r) => norm(r.ledger) === key && amtOf(r) > 0)
        .map((r) => ({
          date: r.date, ledger: r.ledger, ref: r.ref, part: r.part, grp: r.grp, narr: r.narr,
          amt: amtOf(r), head: headOf(r, amode), sis: r.sis || '', party: r.party || ''
        }));
      return {
        ledger: nameOf(key),
        fullName: prof.bankName || '',
        acNo: prof.acNo || '',
        concerns: prof.concern || 'UNASSIGNED',
        rows: bankRows
      };
    });

    // Only heads that carry at least one posting in this export are shown (same as original activeHeads)
    const usedHeads = new Set();
    banks.forEach((b) => b.rows.forEach((r) => usedHeads.add(r.head)));
    const heads = headsFor(amode).map((h) => h.name).filter((n) => usedHeads.has(n));

    const sisPairs = [];
    const ibPairs = [];
    rows.forEach((r) => {
      const src = norm(r.ledger);
      if (!selKeys.includes(src)) return;
      const amt = amtOf(r);
      if (!amt) return;
      const hd = String(headOf(r, amode) || '').toUpperCase();
      if (hd.indexOf('SISTER') >= 0) {
        // sister pairs cross-check theke aase (niche)
      } else if (hd.indexOf('INTERBANK') >= 0) {
        const tgt = xc.findCounterpartyBank(r) || String(r.part || '').trim() || 'Unidentified Bank';
        ibPairs.push({ source: nameOf(src), target: nameOf(norm(tgt)), amt });
      }
    });

    // Sister concern transfer (as per guideline): take raw rows of the selected banks whose
    // Group is "SISTER CONCERN BALANCE". Particulars = sister concern name (column header),
    // Debit (or Credit in credit mode) = amount under that bank row.
    rows.forEach((r) => {
      const src = norm(r.ledger);
      if (!selKeys.includes(src)) return;
      const amt = amtOf(r);
      if (!amt) return;
      if (String(r.grp || "").trim().toUpperCase() !== "SISTER CONCERN BALANCE") return;
      const target = String(r.part || "").trim() || "Unidentified Concern";
      sisPairs.push({ target, source: nameOf(src), amt });
    });

    const periodText = (period.from || period.to)
      ? `${period.from || 'Start'} to ${period.to || 'Latest'}`
      : 'All Time data';
    return { mode: isCr ? 'credit' : 'debit', concernTitle, periodText, heads, banks, sisPairs, ibPairs };
  }

  async function runReportsExport() {
    if (!canExport()) return toast('Export permission disabled.', true);
    const sel = $$('[data-rpb]:checked', $('rpBanks')).map((c) => c.dataset.rpb);
    if (!sel.length) return toast('Select at least one bank.', true);
    const rows = getFilteredEntries({ from: $('rpFrom').value, to: $('rpTo').value, concern: state.rpScope === 'all' ? 'ALL' : $('rpConc').value })
      .filter((r) => sel.includes(norm(r.ledger)));
    const mode = $('rpMode').value;

    if (mode === 'csv') {
      sel.forEach((b, i) => {
        setTimeout(() => {
          const sub = rows.filter((r) => norm(r.ledger) === b);
          downloadCSV(`${b}_posting.csv`, [
            ['Date', 'Ledger', 'Ref', 'Particulars', 'Posting Head', 'Debit', 'Credit', 'Narration'],
            ...sub.map((r) => [r.date, r.ledger, r.ref, r.part, headOf(r), r.dr, r.cr, r.narr])
          ]);
        }, i * 350);
      });
      toast('CSV download started.');
      return;
    }

    try {
      showProgress('Preparing Excel Export...', 35);
      const ExcelJS = await window.BPASync.ensureExcelJS();
      const amode = state.amode;
      const period = { from: $('rpFrom').value, to: $('rpTo').value };
      const concernTitle = state.rpScope === 'all' ? 'ALL CONCERN' : ($('rpConc').value || 'ALL CONCERN');
      const writeReport = async (list, fileName) => {
        const model = buildReportModel(rows, list, amode, period, concernTitle);
        const wb = await window.BPAReport.buildWorkbook(ExcelJS, model);
        const buf = await wb.xlsx.writeBuffer();
        saveFileNamed(fileName, new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      };
      if (mode === 'combined') {
        await writeReport(sel, `Bank_Posting_Report_${localISO(new Date())}.xlsx`);
      } else {
        for (const b of sel) {
          await writeReport([b], `${b.replace(/[\\/:*?"<>|]/g, '_')}.xlsx`);
          await new Promise((res) => setTimeout(res, 400));
        }
      }
      hideProgress();
      toast('Excel exported successfully!');
    } catch (err) {
      hideProgress();
      toast('Excel export error: ' + err.message, true);
    }
  }

  function renderSummaryView() {
    $$('#sumViewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.sumMode === state.sumMode));
    const concerns = getUniqueConcerns();
    const curC = $('sumConcSel').value || 'ALL';
    $('sumConcSel').innerHTML = `<option value="ALL">ALL CONCERNS</option>` + concerns.map((c) => `<option value="${esc(c)}" ${c === curC ? 'selected' : ''}>${esc(c)}</option>`).join('');
    $('sumConcSel').hidden = state.sumMode === 'all';

    const banks = getUniqueLedgers(state.sumMode === 'bank' ? $('sumConcSel').value : 'ALL');
    const curB = $('sumBankSel').value || 'ALL';
    $('sumBankSel').innerHTML = `<option value="ALL">ALL BANKS</option>` + banks.map((b) => `<option value="${esc(b)}" ${b === curB ? 'selected' : ''}>${esc(b)}</option>`).join('');
    $('sumBankSel').hidden = state.sumMode !== 'bank';

    const from = $('sumFrom').value || state.periodFrom;
    const to = $('sumTo').value || state.periodTo;
    const rows = getFilteredEntries({
      from,
      to,
      concern: state.sumMode === 'all' ? 'ALL' : ($('sumConcSel').value || 'ALL')
    }).filter((r) => state.sumMode !== 'bank' || $('sumBankSel').value === 'ALL' || norm(r.ledger) === norm($('sumBankSel').value));

    const totDr = rows.reduce((s, r) => s + (r.dr || 0), 0);
    const totCr = rows.reduce((s, r) => s + (r.cr || 0), 0);
    const activeBanks = Array.from(new Set(rows.map((r) => norm(r.ledger)).filter(Boolean))).sort();

    $('sumKpis').innerHTML = `
      <div class="kpi"><span class="muted">Total Debit</span><b>${fmt(totDr)}</b></div>
      <div class="kpi"><span class="muted">Total Credit</span><b>${fmt(totCr)}</b></div>
      <div class="kpi"><span class="muted">Banks Included</span><b>${activeBanks.length}</b></div>
      <div class="kpi"><span class="muted">Entries</span><b>${rows.length.toLocaleString()}</b></div>
    `;

    const modeTxt = state.amode === 'credit' ? 'CREDIT (DEPOSIT)' : 'DEBIT (OUTFLOW)';
    $('sumExecBanner').innerHTML = `
      <div>
        <h3 class="exec-rep-title">EXECUTIVE BANK POSTING MATRIX - ${modeTxt}</h3>
        <div class="exec-rep-sub">${esc((state.orgs[0] && state.orgs[0].name) || 'NABIL GROUP')} . ${from || 'ALL'} to ${to || 'PRESENT'}</div>
      </div>
      <div class="exec-rep-pills">
        <span class="exec-rep-pill">${activeBanks.length} Banks</span>
        <span class="exec-rep-pill">Total: ${fmtCompact(state.amode === 'credit' ? totCr : totDr)}</span>
      </div>
    `;

    const hideZ = $('sumHideZero').checked;
    const headNames = headsFor().map((h) => h.name);
    const bankLabel = (k) => {
      const p = getBankProfile(k);
      return `<b>${esc(k)}</b>${p && p.acNo ? `<span class="exec-bank-sub">${esc(p.acNo)}</span>` : ''}`;
    };
    const concernOf = (r) => getRowConcern(r);

    // Posting heads run across the top row; names (bank or concern) run down the first column.
    const buildMatrix = (list, keyOf, labelOf, drill, nameTitle) => {
      const cells = new Map();
      const rowTot = new Map();
      const colTot = new Map();
      list.forEach((r) => {
        const k = keyOf(r);
        const h = headOf(r);
        const v = rowAmount(r);
        if (!k || v <= 0) return;
        const ck = `${k}\u0001${h}`;
        cells.set(ck, (cells.get(ck) || 0) + v);
        rowTot.set(k, (rowTot.get(k) || 0) + v);
        colTot.set(h, (colTot.get(h) || 0) + v);
      });
      const keys = [...rowTot.keys()].sort((a, b) => rowTot.get(b) - rowTot.get(a));
      if (!keys.length) return '<div class="muted" style="padding:14px">No active data in this period/filter.</div>';
      const cols = headNames.filter((h) => !hideZ || (colTot.get(h) || 0) > 0);
      const grand = [...rowTot.values()].reduce((a, b) => a + b, 0);
      return `<div style="overflow:auto"><table class="exec-matrix">
        <thead><tr>
          <th class="col-sl">SL</th><th class="col-head">${esc(nameTitle)}</th>
          ${cols.map((h) => `<th class="num">${esc(h)}</th>`).join('')}
          <th class="col-tot">Total</th>
        </tr></thead>
        <tbody>${keys.map((k, i) => `<tr>
          <td class="col-sl">${i + 1}</td>
          <td class="col-head">${labelOf(k)}</td>
          ${cols.map((h) => {
            const v = cells.get(`${k}\u0001${h}`) || 0;
            if (!(v > 0)) return '<td class="num-zero">-</td>';
            return drill
              ? `<td class="num-cell clickable" data-drill-h="${esc(h)}" data-drill-b="${esc(k)}">${fmt(v)}</td>`
              : `<td class="num-cell">${fmt(v)}</td>`;
          }).join('')}
          <td class="col-tot">${fmt(rowTot.get(k))}</td>
        </tr>`).join('')}</tbody>
        <tfoot><tr>
          <td class="col-sl">-</td><td class="col-head">GRAND TOTAL</td>
          ${cols.map((h) => `<td>${fmt(colTot.get(h) || 0)}</td>`).join('')}
          <td class="col-tot">${fmt(grand)}</td>
        </tr></tfoot>
      </table></div>`;
    };

    let html;
    if (state.sumMode === 'bank') {
      // Bank-wise: one row per selected bank
      html = buildMatrix(rows, (r) => norm(r.ledger), bankLabel, true, 'Bank Name');
    } else if (($('sumConcSel').value || 'ALL') === 'ALL') {
      // Concern-wise, all concerns: concern rows, then one block per concern with its banks
      html = buildMatrix(rows, concernOf, (k) => `<b>${esc(k)}</b>`, false, 'Concern Name');
      const concList = [...new Set(rows.map(concernOf))].sort();
      html += concList.map((c) => `
        <div style="padding:16px 16px 4px"><h3 style="margin:0">${esc(c)}</h3></div>
        ${buildMatrix(rows.filter((r) => concernOf(r) === c), (r) => norm(r.ledger), bankLabel, true, 'Bank Name')}`).join('');
    } else {
      // Concern-wise, one concern: its bank rows
      html = buildMatrix(rows, (r) => norm(r.ledger), bankLabel, true, 'Bank Name');
    }
    $('sumMatrixWrap').innerHTML = html;

    $$('[data-drill-h]', $('sumMatrixWrap')).forEach((cell) => {
      cell.onclick = () => {
        const h = cell.dataset.drillH, b = cell.dataset.drillB;
        const sub = rows.filter((r) => norm(r.ledger) === b && (headOf(r)) === h && rowAmount(r) > 0);
        openModal(`${h} - ${b} (${sub.length})`, `
          <div class="tablewrap"><table>
            <thead><tr><th>Date</th><th>Ref</th><th>Particulars</th><th class="num">Amount</th><th>Narration</th></tr></thead>
            <tbody>${sub.slice(0, 250).map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.ref)}</td><td class="wrap">${esc(r.part)}</td><td class="num">${fmt(rowAmount(r))}</td><td class="wrap">${esc(r.narr)}</td></tr>`).join('')}</tbody>
          </table></div>
        `, true);
      };
    });

    renderXferCrossTable(rows, 'sumXferKpis', 'sumXferTable', 'all');

    const cMap = new Map();
    for (const r of rows) {
      const c = getRowConcern(r);
      const cur = cMap.get(c) || { cnt: 0, dr: 0, cr: 0 };
      cur.cnt++; cur.dr += r.dr || 0; cur.cr += r.cr || 0;
      cMap.set(c, cur);
    }
    $('sumConcerns').innerHTML = `<div class="tablewrap"><table>
      <thead><tr><th>Concern</th><th class="num">Entries</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
      <tbody>${Array.from(cMap.entries()).map(([c, v]) => `<tr><td><b>${esc(c)}</b></td><td class="num">${v.cnt}</td><td class="num">${fmt(v.dr)}</td><td class="num pos">${fmt(v.cr)}</td></tr>`).join('')}</tbody>
    </table></div>`;

    $('sumBanks').innerHTML = `<div class="tablewrap"><table>
      <thead><tr><th>Bank Ledger</th><th>Concern</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
      <tbody>${activeBanks.map((b) => {
        const sub = rows.filter((r) => norm(r.ledger) === b);
        const dr = sub.reduce((s, r) => s + (r.dr || 0), 0);
        const cr = sub.reduce((s, r) => s + (r.cr || 0), 0);
        return `<tr><td><b>${esc(b)}</b></td><td>${esc((getBankProfile(b) && getBankProfile(b).concern) || 'UNASSIGNED')}</td><td class="num">${fmt(dr)}</td><td class="num pos">${fmt(cr)}</td></tr>`;
      }).join('')}</tbody>
    </table></div>`;
  }

  function openReportWizardModal() {
    openModal('Period & Date Wizard', `
      <div class="grid">
        <label>From Date<input type="date" id="pwFrom" value="${esc(state.periodFrom)}"></label>
        <label>To Date<input type="date" id="pwTo" value="${esc(state.periodTo)}"></label>
      </div>
      <div class="row" style="margin-bottom:14px">
        <button type="button" class="btn ghost" id="pwAll">All Dates</button>
        <button type="button" class="btn ghost" id="pwThisM">This Month</button>
        <button type="button" class="btn ghost" id="pwLastM">Last Month</button>
      </div>
      <div class="row end"><button type="button" class="btn" id="pwApply">Apply Period</button></div>
    `);
    const now = new Date();
    $('pwAll').onclick = () => { $('pwFrom').value = ''; $('pwTo').value = ''; };
    $('pwThisM').onclick = () => {
      const y = now.getFullYear(), m = String(now.getMonth() + 1).padStart(2, '0');
      $('pwFrom').value = `${y}-${m}-01`;
      $('pwTo').value = `${y}-${m}-${new Date(y, now.getMonth() + 1, 0).getDate()}`;
    };
    $('pwLastM').onclick = () => {
      const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0');
      $('pwFrom').value = `${y}-${m}-01`;
      $('pwTo').value = `${y}-${m}-${new Date(y, d.getMonth() + 1, 0).getDate()}`;
    };
    $('pwApply').onclick = () => {
      state.periodFrom = $('pwFrom').value;
      state.periodTo = $('pwTo').value;
      closeModal();
      renderCurrentView();
      toast('Period filter updated!');
    };
  }
  window.openReportWizardModal = openReportWizardModal;

  function openHeadsManagerModal() {
    const modeNow = state.amode === 'credit' ? 'credit' : 'debit';
    const isFallback = (h) => h.id === 'h_other' || h.id === 'c_other';
    const isBuiltIn = (h) => /^(d_|c_CL)/.test(h.id);

    const renderList = () => {
      const box = $('hmList');
      if (!box) return;
      box.innerHTML = headsFor(modeNow).map((h) => {
        const editable = !h.rule && !isFallback(h);
        const badge = h.rule ? 'AUTO RULE' : (isFallback(h) ? 'FALLBACK' : (isBuiltIn(h) ? 'KEYWORD' : 'CUSTOM'));
        return `
        <div class="user-row" style="align-items:flex-start">
          <div style="flex:1;min-width:200px">
            <b>${esc(h.name)}</b> <span class="muted">(${badge})</span>
            ${editable
              ? `<input data-hkw="${esc(h.id)}" value="${esc((h.keywords || []).join(', '))}" placeholder="Keywords comma separated..." style="margin-top:6px;font-size:12px;padding:7px 10px">`
              : '<div class="muted" style="font-size:11.5px;margin-top:4px">Built-in rule / fallback - keyword lagbe na</div>'}
          </div>
          ${(isFallback(h) || isBuiltIn(h)) ? '' : `<button type="button" class="del" data-hdel="${esc(h.id)}">x</button>`}
        </div>`;
      }).join('');
      $$('[data-hdel]', box).forEach((b) => {
        b.onclick = () => { state.heads = state.heads.filter((h) => h.id !== b.dataset.hdel); renderList(); };
      });
    };

    openModal(`Edit / Add Posting Heads & Rules - ${modeNow === 'credit' ? 'Credit' : 'Debit'}`, `
      <div class="row" style="margin-bottom:12px">
        <input id="hmNewName" placeholder="New Head Name (e.g. DIRECTOR LOAN)" style="flex:1">
        <input id="hmNewKw" placeholder="Keywords (comma separated)" style="flex:1">
        <button type="button" class="btn" id="hmAddBtn">+ Add</button>
      </div>
      <div id="hmList" style="max-height:48vh;overflow:auto"></div>
      <div class="row end" style="margin-top:12px"><button type="button" class="btn" id="hmSaveBtn">Save &amp; Reclassify All</button></div>
    `, true);

    renderList();
    $('hmAddBtn').onclick = () => {
      const n = norm($('hmNewName').value);
      if (!n) return;
      const kws = $('hmNewKw').value.split(',').map((x) => norm(x)).filter(Boolean);
      const isCredit = modeNow === 'credit';
      const head = { id: (isCredit ? 'c_' : 'h_') + Date.now(), name: n, group: isCredit ? 'CREDIT' : 'CUSTOM', keywords: kws };
      const otherIdx = state.heads.findIndex((h) => h.id === (isCredit ? 'c_other' : 'h_other'));
      state.heads.splice(otherIdx >= 0 ? otherIdx : state.heads.length, 0, head);
      $('hmNewName').value = ''; $('hmNewKw').value = '';
      renderList();
    };
    $('hmSaveBtn').onclick = () => {
      $$('[data-hkw]').forEach((inp) => {
        const h = state.heads.find((x) => x.id === inp.dataset.hkw);
        if (h) h.keywords = inp.value.split(',').map((x) => norm(x)).filter(Boolean);
      });
      reclassifyAll();
      persistState();
      closeModal();
      renderCurrentView();
      toast('Posting Heads updated & all rows reclassified!');
    };
  }

  function openConcernPopupModal() {
    const lock = lockedConcern();
    if (lock) { toast(`Your login is locked to ${lock}. Log out to choose another concern.`, true); return; }
    const concerns = ['ALL', ...getUniqueConcerns()];
    openModal('Select Active Concern', `
      <div class="picks">
        ${concerns.map((c) => `
          <button type="button" class="pick" data-pick-c="${esc(c)}" style="text-align:left">
            <span>${c === state.activeConcern ? '(active)' : ''}</span>
            <b>${esc(c === 'ALL' ? 'ALL CONCERNS (CONSOLIDATED)' : c)}</b>
            <span class="muted">Select</span>
          </button>
        `).join('')}
      </div>
    `);
    $$('[data-pick-c]').forEach((b) => {
      b.onclick = () => {
        state.activeConcern = b.dataset.pickC;
        closeModal();
        renderCurrentView();
      };
    });
  }

  /* ================= SETTINGS HUB ================= */
  let setTab = 'backup';
  let ddBank = '';
  const cu = { banks: [], conc: 'ALL', head: 'ALL', from: '', to: '', group: 'bank' };
  let rcMode = 'bank';
  let rcBank = 'ALL';
  const rcChecked = new Set();

  const SETTINGS_THEMES = [
    ['aqua', 'Aqua Glass', 's-aqua'],
    ['midnight', 'Midnight Dark', 's-midnight'],
    ['sunset', 'Sunset Warm', 's-sunset'],
    ['mint', 'Mint Fresh', 's-mint'],
    ['ledger', 'Classic Ledger', 's-ledger'],
    ['ledger-dark', 'Ledger Dark', 's-ledger-dark']
  ];

  function isAdminUser() {
    const u = state.currentUser;
    return !!(u && (u.canAdmin || u.role === 'ADMIN'));
  }

  function openSettingsModal() { show('settings'); }

  function settingsTabList() {
    return [
      ['backup', 'Backup Data', true],
      ['theme', 'Theme Settings', true],
      ['users', 'User Setup' + (pendingCount ? ` (${pendingCount})` : ''), isAdminUser()],
      ['concerns', 'Concern Settings', isAdminUser()],
      ['delete', 'Data Delete', isAdminUser()]
    ].filter((t) => t[2]);
  }

  function renderSettingsView() {
    const tabs = settingsTabList();
    if (!tabs.some((t) => t[0] === setTab)) setTab = tabs[0][0];
    const menu = $('setMenu');
    const btnStyle = (on) => `display:block;width:100%;text-align:left;margin:4px 0;padding:10px 12px;border-radius:10px;border:0;cursor:pointer;font-weight:600;color:inherit;background:${on ? 'rgba(37,99,235,.16)' : 'transparent'}`;
    menu.innerHTML = '<div class="muted" style="font-size:11px;letter-spacing:.08em;margin:2px 8px 8px">SETTINGS</div>'
      + tabs.map(([id, lbl]) => `<button type="button" data-set-tab="${id}" style="${btnStyle(id === setTab)}">${lbl}</button>`).join('');
    $$('[data-set-tab]', menu).forEach((b) => { b.onclick = () => { setTab = b.dataset.setTab; renderSettingsView(); }; });

    const body = $('setBody');
    if (setTab === 'backup') { body.innerHTML = settingsBackupHtml(); wireSettingsBackup(); }
    else if (setTab === 'theme') { body.innerHTML = settingsThemeHtml(); wireSettingsTheme(); }
    else if (setTab === 'users') { body.innerHTML = settingsUsersHtml(); wireSettingsUsers(); }
    else if (setTab === 'concerns') { body.innerHTML = settingsConcernsHtml(); wireSettingsConcerns(); }
    else if (setTab === 'delete') { body.innerHTML = settingsDeleteHtml(); wireSettingsDelete(); }
  }

  /* ---- Backup Data ---- */
  function settingsBackupHtml() {
    return `
      <h3 style="margin:0 0 6px">Backup Data</h3>
      <p class="muted" style="margin:0 0 14px">Google Drive sync, offline backup ar restore ekhane.</p>
      <h4 style="margin:0 0 8px">Google Drive Sync &amp; Offline Backup</h4>
      <div class="grid">
        <label>Apps Script URL<input id="gdUrl" type="url" value="${esc(state.cloudCfg.url || '')}"></label>
        <label>Secret Key (Optional)<input id="gdKey" type="password" value="${esc(state.cloudCfg.key || '')}"></label>
      </div>
      <div class="row" style="margin-bottom:14px">
        <label class="checkpill"><input type="checkbox" id="gdAuto" ${state.cloudCfg.autoSync ? 'checked' : ''}> Auto-Sync to Drive</label>
        <button type="button" class="btn" id="gdPushBtn">Sync Now (send + receive)</button>
      </div>
      <div id="syncStatusBox" style="margin:0 0 14px;max-width:560px">
        <div id="syncStatusText" class="muted" style="font-size:13px;margin-bottom:6px">Idle</div>
        <div style="height:8px;border-radius:6px;background:rgba(0,0,0,.08);overflow:hidden"><div id="syncStatusBar" style="height:100%;width:0%;background:#2563eb;transition:width .3s"></div></div>
      </div>
      <div class="row" style="margin-bottom:14px">
        <button type="button" class="btn ghost" id="bkExportJson">JSON Backup</button>
        <button type="button" class="btn ghost" id="bkExportCsv">CSV Backup</button>
        <button type="button" class="btn ghost" id="bkExportXlsx">Excel Backup</button>
        <button type="button" class="btn ghost" id="bkExportSetup">Setup Only (CSV)</button>
        <label class="btn filebtn">Restore Backup (.json / .csv / .xlsx)<input type="file" id="bkImportFile" accept=".json,.csv,.xlsx,.xls"></label>
      </div>
      <div class="muted" style="font-size:12px">Any one file restores everything: entries, bank setup, concern setup and posting heads. "Setup Only" is a small file with just banks, concerns and heads.</div>`;
  }

  function wireSettingsBackup() {
    const saveCloudFields = () => {
      state.cloudCfg.url = $('gdUrl').value.trim();
      state.cloudCfg.key = $('gdKey').value.trim();
      state.cloudCfg.autoSync = $('gdAuto').checked;
      persistState(false);
    };
    ['gdUrl', 'gdKey', 'gdAuto'].forEach((id) => { $(id).onchange = saveCloudFields; });

    paintSyncStatus();
    $('gdPushBtn').onclick = async () => {
      saveCloudFields();
      if (syncRunning) {
        toast(`Sync ekhon chalche (${syncProg.pct}%). Sesh holei abar try korun.`, true);
        return paintSyncStatus();
      }
      const res = await syncNow({});
      const ok = !!(res && res.ok);
      toast(ok ? 'Synced with server' + (res.pushed ? ` . ${res.pushed.toLocaleString()} change(s) sent` : '') : 'Sync note: ' + ((res && (res.error || (res.offline ? 'Offline' : 'pending'))) || 'pending'), !ok);
    };

    $('bkExportJson').onclick = () => exportBackup('json');
    $('bkExportCsv').onclick = () => exportBackup('csv');
    $('bkExportXlsx').onclick = () => exportBackup('xlsx');
    $('bkExportSetup').onclick = () => exportBackup('setup');
    $('bkImportFile').onchange = (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) confirmThenAuthorize('Restore this backup? Current data will be replaced.', () => startRestore(f));
    };
  }

  /* ---- Theme Settings ---- */
  function settingsThemeHtml() {
    return `
      <h3 style="margin:0 0 6px">Theme Settings</h3>
      <p class="muted" style="margin:0 0 14px">Color theme ar wallpaper ekhan theke change korun.</p>
      <div class="theme-grid">
        ${SETTINGS_THEMES.map(([id, lbl, sw]) => `
          <div class="theme-opt ${state.settings.theme === id ? 'on' : ''}" data-set-theme="${id}">
            <span class="swatch ${sw}"></span><span>${lbl}</span>
          </div>`).join('')}
      </div>
      <div class="row" style="margin-top:14px">
        <label class="btn ghost filebtn">Custom Wallpaper<input type="file" id="setBgFile" accept="image/*"></label>
        ${state.settings.bgDataUrl ? '<button type="button" class="btn danger" id="clrBgBtn">Remove Wallpaper</button>' : ''}
      </div>`;
  }

  function wireSettingsTheme() {
    $$('[data-set-theme]').forEach((el) => {
      el.onclick = () => {
        state.settings.theme = el.dataset.setTheme;
        applyThemeSettings();
        persistState(false);
        renderSettingsView();
      };
    });
    if ($('setBgFile')) {
      $('setBgFile').onchange = (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          state.settings.bgDataUrl = r.result;
          applyThemeSettings();
          persistState(false);
          renderSettingsView();
        };
        r.readAsDataURL(f);
      };
    }
    if ($('clrBgBtn')) {
      $('clrBgBtn').onclick = () => {
        state.settings.bgDataUrl = '';
        applyThemeSettings();
        persistState(false);
        renderSettingsView();
      };
    }
  }

  /* ---- User Setup (admin only): organization add, approvals, roles, concerns ---- */
  function roleOptions(cur) {
    return ['ADMIN', 'OPERATOR', 'VIEWER'].map((r) => `<option ${r === cur ? 'selected' : ''}>${r}</option>`).join('');
  }
  function concernCheckboxes(prefix, selected) {
    const list = settingsConcernNames();
    const sel = selected || [];
    return list.map((c) => `<label class="checkpill" style="margin-right:6px"><input type="checkbox" data-cc="${esc(prefix)}" value="${esc(c)}" ${sel.includes(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('')
      || '<span class="muted">Ekhono kono concern nei - Concern Settings-e add korun</span>';
  }
  function settingsUsersHtml() {
    if (!isAdminUser()) return '<div class="muted">Only admin can manage users.</div>';
    return `
      <h3 style="margin:0 0 6px">User Setup</h3>
      <p class="muted" style="margin:0 0 12px">Registration approve, role ar concern ekhane. Notun registration hole Settings-e count dekhabe.</p>
      <h4 style="margin:0 0 6px">Organization Add</h4>
      <div class="row" style="margin-bottom:14px"><input id="orgNewName" placeholder="Organization name" style="max-width:280px"><button type="button" class="btn" id="orgAddBtn">+ Organization Add</button></div>
      <h4 style="margin:0 0 6px">Pending approval</h4>
      <div id="usrPending" class="muted">Loading...</div>
      <h4 style="margin:14px 0 6px">Active users</h4>
      <div id="usrActive" class="muted">Loading...</div>`;
  }

  async function wireSettingsUsers() {
    if (!isAdminUser()) return;
    $('orgAddBtn').onclick = () => {
      const name = ($('orgNewName').value || '').trim();
      if (!name) return toast('Organization name likhun', true);
      userAct(() => remote('createOrg', { name }), 'Organization added');
    };
    await loadUserAdmin();
  }

  async function userAct(fn, okMsg) {
    try { await fn(); toast(okMsg); await loadUserAdmin(); renderSettingsView(); }
    catch (err) { toast(err.message, true); }
  }

  async function loadUserAdmin() {
    const pBox = $('usrPending');
    const aBox = $('usrActive');
    if (!pBox || !aBox) return;
    try {
      const [p, l] = await Promise.all([remote('pendingUsers', {}), remote('listUsers', {})]);
      pendingCount = (p.users || []).length;
      const cc = (prefix) => Array.from(document.querySelectorAll(`[data-cc="${prefix}"]:checked`)).map((x) => x.value);
      pBox.innerHTML = (p.users || []).map((u) => `
        <div class="user-row" style="flex-wrap:wrap">
          <div><b>${esc(u.userId)}</b> . ${esc(u.name)} <span class="muted">. ${esc(u.designation || '')} . emp ${esc(u.employeeId || '')} . ${esc(u.contact || '')} . ${esc(u.email || '')} . joined ${esc(u.joinDate || '')}</span></div>
          <div class="row" style="margin-top:6px;flex-wrap:wrap">
            <select data-role="${esc(u.id)}">${roleOptions('VIEWER')}</select>
            ${concernCheckboxes(u.id, [])}
            <button type="button" class="btn" data-approve="${esc(u.id)}">Approve</button>
            <button type="button" class="btn ghost" data-reject="${esc(u.id)}">x Reject</button>
          </div>
        </div>`).join('') || '<span class="muted">Kono pending registration nei.</span>';
      aBox.innerHTML = (l.users || []).filter((u) => u.status === 'approved').map((u) => `
        <div class="user-row" style="flex-wrap:wrap">
          <div><b>${esc(u.userId)}</b> (${esc(u.role)}) . <span class="muted">${esc(u.name)}</span></div>
          <div class="row" style="margin-top:6px;flex-wrap:wrap">
            <select data-role="${esc(u.id)}">${roleOptions(u.role)}</select>
            ${u.role === 'ADMIN' ? '<span class="muted">Admin: all concerns</span>' : concernCheckboxes(u.id, u.concerns || [])}
            <button type="button" class="btn ghost" data-save="${esc(u.id)}">Save</button>
            ${state.currentUser && u.id === state.currentUser.id ? '<span class="chip">YOU</span>' : `<button type="button" class="del" data-remove="${esc(u.id)}" data-name="${esc(u.userId)}">x Remove</button>`}
          </div>
        </div>`).join('') || '<span class="muted">No users.</span>';

      pBox.querySelectorAll('[data-approve]').forEach((b) => {
        b.onclick = () => {
          const id = b.dataset.approve;
          const role = pBox.querySelector(`[data-role="${id}"]`).value;
          userAct(() => remote('approveUser', { id, role, concerns: cc(id) }), 'Approved - email pathano hoyeche');
        };
      });
      pBox.querySelectorAll('[data-reject]').forEach((b) => {
        b.onclick = () => userAct(() => remote('rejectUser', { id: b.dataset.reject }), 'Rejected');
      });
      aBox.querySelectorAll('[data-save]').forEach((b) => {
        b.onclick = () => {
          const id = b.dataset.save;
          const role = aBox.querySelector(`[data-role="${id}"]`).value;
          userAct(() => remote('updateUser', { id, role, concerns: cc(id) }), 'User updated');
        };
      });
      aBox.querySelectorAll('[data-remove]').forEach((b) => {
        b.onclick = () => confirmThenAuthorize(`Remove user "${b.dataset.name}"?`, () => {
          userAct(() => remote('deleteUser', { id: b.dataset.remove }), 'User removed');
        });
      });
    } catch (err) {
      pBox.textContent = 'Load failed: ' + err.message;
    }
  }


  /* ---- Concern Settings (add / rename / remove) ---- */
  function settingsConcernNames() {
    return getUniqueConcerns().filter((c) => c && c !== 'UNASSIGNED');
  }

  function renameConcern(oldName, newName) {
    state.concerns = state.concerns.map((c) => (norm(c) === oldName ? newName : c));
    if (!state.concerns.some((c) => norm(c) === newName)) state.concerns.push(newName);
    state.banks.forEach((b) => { if (norm(b.concern) === oldName) b.concern = newName; });
    if (state.activeConcern && norm(state.activeConcern) === oldName) state.activeConcern = newName;
    rebuildBankMap();
    persistState();
  }

  function settingsConcernsHtml() {
    const names = settingsConcernNames();
    const rows = names.map((c, i) => {
      const cnt = state.banks.filter((b) => norm(b.concern) === c).length;
      return `
        <div class="user-row">
          <input id="cn_${i}" value="${esc(c)}" style="max-width:260px">
          <button type="button" class="chip" data-cn-open="${i}" title="Show bank accounts" style="cursor:pointer;border:0">${cnt} bank${cnt === 1 ? '' : 's'} &gt;</button>
          <span class="grow"></span>
          <button type="button" class="btn ghost" data-cn-save="${i}">Save</button>
          <button type="button" class="del" data-cn-del="${i}">x</button>
        </div>`;
    }).join('');
    return `
      <h3 style="margin:0 0 6px">Concern Settings</h3>
      <p class="muted" style="margin:0 0 12px">Concern add, rename (edit) ar remove. Rename korle oi concern-er shob bank automatically update hobe.</p>
      <div class="row" style="margin-bottom:14px">
        <input id="cnNew" placeholder="New concern name" style="max-width:280px">
        <button type="button" class="btn" id="cnAdd">+ Add Concern</button>
      </div>
      ${rows || '<div class="muted">No concern yet.</div>'}`;
  }

  function wireSettingsConcerns() {
    const names = settingsConcernNames();
    $$('[data-cn-open]').forEach((b) => { b.onclick = () => openConcernBanksPopup(names[+b.dataset.cnOpen]); });
    $('cnAdd').onclick = () => {
      const v = norm($('cnNew').value);
      if (!v) return toast('Enter a concern name', true);
      if (names.includes(v)) return toast('Concern already exists', true);
      state.concerns.push(v);
      persistState();
      renderSettingsView();
      updateHeaderBadges();
      toast('Concern added!');
    };
    $$('[data-cn-save]').forEach((b) => {
      b.onclick = () => {
        const old = names[+b.dataset.cnSave];
        const nu = norm($('cn_' + b.dataset.cnSave).value);
        if (!nu) return toast('Name cannot be empty', true);
        if (nu === old) return toast('No change');
        if (names.includes(nu)) return toast('Concern already exists', true);
        renameConcern(old, nu);
        renderSettingsView();
        updateHeaderBadges();
        toast('Concern updated!');
      };
    });
    $$('[data-cn-del]').forEach((b) => {
      b.onclick = () => {
        const name = names[+b.dataset.cnDel];
        const cnt = state.banks.filter((x) => norm(x.concern) === name).length;
        confirmThenAuthorize(`Remove concern "${name}"?${cnt ? ` ${cnt} bank(s) will become Unassigned.` : ''}`, () => {
          state.concerns = state.concerns.filter((c) => norm(c) !== name);
          state.banks.forEach((x) => { if (norm(x.concern) === name) x.concern = ''; });
          if (state.activeConcern && norm(state.activeConcern) === name) state.activeConcern = 'ALL';
          rebuildBankMap();
          persistState();
          renderSettingsView();
          updateHeaderBadges();
          toast('Concern removed');
        });
      };
    });
  }

  /* ---- Data Delete: bank list -> bank details -> head filter popup ---- */
  function bankRowsOf(key) { return state.entries.filter((r) => norm(r.ledger) === key); }

  function presentHeadsOf(key) {
    const amode = state.amode;
    const present = new Set(bankRowsOf(key).map((r) => headOf(r, amode)));
    return headsFor(amode).map((h) => h.name).filter((n) => present.has(n));
  }

  function settingsDeleteHtml() {
    const amode = state.amode;
    const banks = state.banks.filter((b) => norm(b.ledger));
    const list = banks.map((b) => {
      const key = norm(b.ledger);
      const rs = bankRowsOf(key);
      const dr = rs.reduce((a, r) => a + (r.dr || 0), 0);
      const cr = rs.reduce((a, r) => a + (r.cr || 0), 0);
      const on = ddBank === key;
      return `<tr data-dd-bank="${esc(key)}" style="cursor:pointer;${on ? 'background:rgba(37,99,235,.14)' : ''}">
        <td><b>${esc(key)}</b></td><td>${esc(b.bankName || '')}</td><td>${esc(b.acNo || '')}</td>
        <td>${esc(norm(b.concern) || '-')}</td><td style="text-align:right">${rs.length}</td>
        <td style="text-align:right">${fmt(dr)}</td><td style="text-align:right">${fmt(cr)}</td></tr>`;
    }).join('');

    let detail = '<div class="muted" style="margin-top:12px">Ekta bank select korun upor theke.</div>';
    if (ddBank) {
      const b = state.banks.find((x) => norm(x.ledger) === ddBank) || {};
      const heads = presentHeadsOf(ddBank);
      detail = `
        <div class="user-row" style="margin-top:12px"><div>
          <b>${esc(b.ledger || ddBank)}</b> . ${esc(b.bankName || '-')} . A/C: <code>${esc(b.acNo || '-')}</code> . Concern: <span class="chip">${esc(norm(b.concern) || 'UNASSIGNED')}</span>
        </div></div>
        <div class="row" style="margin:12px 0 8px;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn" data-dd-head="ALL">All heads (${bankRowsOf(ddBank).length})</button>
          ${heads.map((h) => {
            const rs = bankRowsOf(ddBank).filter((r) => headOf(r, amode) === h);
            return `<button type="button" class="btn ghost" data-dd-head="${esc(h)}">${esc(h)} (${rs.length})</button>`;
          }).join('') || '<span class="muted">No entries for this bank.</span>'}
        </div>
        <div class="muted" style="font-size:12px">Head button click korle popup-e head filter kore entry edit ba delete kora jabe.</div>`;
    }

    return `
      <h3 style="margin:0 0 6px">Data Delete</h3>
      <p class="muted" style="margin:0 0 12px">Bank select korun -> head filter -> entry edit ba delete. Ei kaj admin-er jonno.</p>
      <div style="overflow:auto"><table>
        <thead><tr><th>Ledger</th><th>Bank</th><th>A/C</th><th>Concern</th><th style="text-align:right">Entries</th><th style="text-align:right">Debit</th><th style="text-align:right">Credit</th></tr></thead>
        <tbody>${list || '<tr><td colspan="7" class="muted">No banks.</td></tr>'}</tbody>
      </table></div>
      ${detail}`;
  }

  function wireSettingsDelete() {
    $$('[data-dd-bank]').forEach((tr) => { tr.onclick = () => { ddBank = tr.dataset.ddBank; renderSettingsView(); }; });
    $$('[data-dd-head]').forEach((b) => { b.onclick = () => openDataDeleteHeadModal(ddBank, b.dataset.ddHead); });
  }

  function openDataDeleteHeadModal(bankKey, headName) {
    colCtx.dd.F = {};
    colCtx.dd.S = { key: null, dir: 1 };
    const amode = state.amode;
    const b = state.banks.find((x) => norm(x.ledger) === bankKey);
    const heads = presentHeadsOf(bankKey);
    const sel = headName || 'ALL';
    const rowsFor = (h) => bankRowsOf(bankKey).filter((r) => h === 'ALL' || headOf(r, amode) === h)
      .sort((x, y) => (x.date || '') < (y.date || '') ? -1 : 1);

    openModal(`${esc(b ? b.ledger : bankKey)} - Head Filter`, `
      <div class="row" style="justify-content:space-between;margin-bottom:10px;gap:8px;flex-wrap:wrap">
        <label style="min-width:260px">Head filter<select id="ddHeadSel">
          <option value="ALL">All heads</option>
          ${heads.map((h) => `<option value="${esc(h)}" ${h === sel ? 'selected' : ''}>${esc(h)}</option>`).join('')}
        </select></label>
        <div class="muted" id="ddCount"></div>
      </div>
      <div id="ddTable" style="max-height:60vh;overflow:auto"></div>
      <div class="row end" style="margin-top:10px"><button type="button" class="btn danger" id="ddDelAll">Delete all shown</button></div>
    `, true);

    const draw = () => {
      const h = $('ddHeadSel').value;
      const rowsAll = rowsFor(h);
      colCtx.dd.pre = rowsAll;
      const rows = applyColFilter(rowsAll, colCtx.dd, DD_COLS);
      const total = rows.reduce((a, r) => a + rowAmount(r, amode), 0);
      $('ddCount').textContent = `${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} . ${fmt(total)}`;
      $('ddDelAll').disabled = !rows.length || !canEdit();
      $('ddTable').innerHTML = rows.length ? `<table><thead><tr>
          ${theadHtml(colCtx.dd, DD_COLS).replace('<tr>', '').replace('</tr>', '')}<th></th>
        </tr></thead><tbody>${rows.map((r) => `<tr>
          <td>${esc(r.date)}</td><td>${esc(r.ref)}</td><td>${esc(r.part)}</td><td>${esc(r.narr)}</td>
          <td>${esc(headOf(r, amode))}</td><td style="text-align:right">${fmt(rowAmount(r, amode))}</td>
          <td style="white-space:nowrap"><button type="button" class="btn ghost" data-dd-edit="${esc(r.id)}" style="padding:3px 8px;font-size:11px"> Edit</button>
          <button type="button" class="del" data-dd-del="${esc(r.id)}">x</button></td></tr>`).join('')}</tbody></table>`
        : '<div class="muted">No entries for this head.</div>';

      $$('[data-dd-edit]', $('ddTable')).forEach((btn) => { btn.onclick = () => openEditEntryModal(btn.dataset.ddEdit); });
      $$('[data-dd-del]', $('ddTable')).forEach((btn) => { btn.onclick = () => deleteEntriesAndReopen(bankKey, h, [btn.dataset.ddDel]); });
      wireColFilter(colCtx.dd, DD_COLS, $('ddTable'), draw);
    };
    $('ddHeadSel').onchange = () => { colCtx.dd.F = {}; colCtx.dd.S = { key: null, dir: 1 }; draw(); };
    $('ddDelAll').onclick = () => {
      const ids = applyColFilter(rowsFor($('ddHeadSel').value), colCtx.dd, DD_COLS).map((r) => r.id);
      deleteEntriesAndReopen(bankKey, $('ddHeadSel').value, ids);
    };
    draw();
  }

  /* ================= CUSTOM ANALYSIS REPORT ================= */
  function renderCustomReport() {
    const amode = state.amode;
    const bankKeys = [...new Set(state.banks.map((b) => norm(b.ledger)).filter(Boolean))].sort();
    const concs = ['ALL', ...getUniqueConcerns()];
    const heads = ['ALL', ...headsFor(amode).map((h) => h.name)];
    if (!concs.includes(cu.conc)) cu.conc = 'ALL';
    if (!heads.includes(cu.head)) cu.head = 'ALL';
    cu.banks = cu.banks.filter((k) => bankKeys.includes(k));

    $('cuBank').innerHTML = bankKeys.map((k) => `<option value="${esc(k)}" ${cu.banks.includes(k) ? 'selected' : ''}>${esc(k)}</option>`).join('');
    $('cuConc').innerHTML = concs.map((c) => `<option value="${esc(c)}" ${c === cu.conc ? 'selected' : ''}>${c === 'ALL' ? 'All concerns' : esc(c)}</option>`).join('');
    $('cuHead').innerHTML = heads.map((h) => `<option value="${esc(h)}" ${h === cu.head ? 'selected' : ''}>${h === 'ALL' ? 'All heads' : esc(h)}</option>`).join('');
    $('cuGroup').value = cu.group;
    $('cuFrom').value = cu.from;
    $('cuTo').value = cu.to;

    $('cuBank').onchange = () => { cu.banks = Array.from($('cuBank').selectedOptions).map((o) => o.value); renderCustomReport(); };
    $('cuConc').onchange = () => { cu.conc = $('cuConc').value; renderCustomReport(); };
    $('cuHead').onchange = () => { cu.head = $('cuHead').value; renderCustomReport(); };
    $('cuGroup').onchange = () => { cu.group = $('cuGroup').value; renderCustomReport(); };
    $('cuFrom').onchange = () => { cu.from = $('cuFrom').value; renderCustomReport(); };
    $('cuTo').onchange = () => { cu.to = $('cuTo').value; renderCustomReport(); };
    $('cuExport').onclick = exportCustomCsv;

    const rows = getFilteredEntries({ concern: cu.conc === 'ALL' ? 'ALL' : norm(cu.conc), from: cu.from, to: cu.to })
      .filter((r) => !cu.banks.length || cu.banks.includes(norm(r.ledger)))
      .filter((r) => cu.head === 'ALL' || headOf(r, amode) === cu.head);
    const groups = customGroups(rows, amode);
    const T = groups.reduce((a, g) => ({ n: a.n + g.n, dr: a.dr + g.dr, cr: a.cr + g.cr }), { n: 0, dr: 0, cr: 0 });

    $('cuKpis').innerHTML = `
      <div class="kpi"><span class="muted">Entries</span><b>${T.n.toLocaleString()}</b></div>
      <div class="kpi"><span class="muted">Total Debit</span><b>${fmtCompact(T.dr)}</b></div>
      <div class="kpi"><span class="muted">Total Credit</span><b>${fmtCompact(T.cr)}</b></div>
      <div class="kpi"><span class="muted">Groups</span><b>${groups.length}</b></div>`;

    $('cuTable').innerHTML = groups.length ? `<div style="overflow:auto"><table>
        <thead><tr><th>#</th><th>Group</th><th style="text-align:right">Entries</th><th style="text-align:right">Debit</th><th style="text-align:right">Credit</th><th style="text-align:right">Net (Cr - Dr)</th></tr></thead>
        <tbody>${groups.map((g, i) => `<tr><td>${i + 1}</td><td><b>${esc(g.key)}</b></td><td style="text-align:right">${g.n}</td>
          <td style="text-align:right">${fmt(g.dr)}</td><td style="text-align:right">${fmt(g.cr)}</td><td style="text-align:right">${fmt(g.cr - g.dr)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td></td><td><b>Total</b></td><td style="text-align:right"><b>${T.n}</b></td>
          <td style="text-align:right"><b>${fmt(T.dr)}</b></td><td style="text-align:right"><b>${fmt(T.cr)}</b></td><td style="text-align:right"><b>${fmt(T.cr - T.dr)}</b></td></tr></tfoot>
      </table></div>` : '<div class="muted">No entries match these filters.</div>';
  }

  function customGroups(rows, amode) {
    const keyOf = (r) => {
      if (cu.group === 'concern') return getRowConcern(r);
      if (cu.group === 'head') return headOf(r, amode) || '-';
      if (cu.group === 'bank_head') return `${norm(r.ledger)} . ${headOf(r, amode) || '-'}`;
      return norm(r.ledger);
    };
    const m = new Map();
    rows.forEach((r) => {
      const k = keyOf(r);
      const o = m.get(k) || { key: k, n: 0, dr: 0, cr: 0 };
      o.n += 1; o.dr += r.dr || 0; o.cr += r.cr || 0;
      m.set(k, o);
    });
    return [...m.values()].sort((a, b) => (b.dr + b.cr) - (a.dr + a.cr));
  }

  function exportCustomCsv() {
    const amode = state.amode;
    const rows = getFilteredEntries({ concern: cu.conc === 'ALL' ? 'ALL' : norm(cu.conc), from: cu.from, to: cu.to })
      .filter((r) => !cu.banks.length || cu.banks.includes(norm(r.ledger)))
      .filter((r) => cu.head === 'ALL' || headOf(r, amode) === cu.head);
    const groups = customGroups(rows, amode);
    downloadCSV('custom_analysis.csv', [
      ['Group', 'Entries', 'Debit', 'Credit', 'Net (Cr-Dr)'],
      ...groups.map((g) => [g.key, g.n, g.dr, g.cr, g.cr - g.dr])
    ]);
  }

  /* ================= DASHBOARD EXTRAS ================= */
  function renderDashExtras() {
    if (!$('dashBank')) return;
    const rows = getFilteredEntries();
    const agg = (keyFn) => {
      const m = new Map();
      rows.forEach((r) => {
        const k = keyFn(r);
        const o = m.get(k) || { key: k, dr: 0, cr: 0, n: 0 };
        o.dr += r.dr || 0; o.cr += r.cr || 0; o.n += 1;
        m.set(k, o);
      });
      return [...m.values()].sort((a, b) => (b.dr + b.cr) - (a.dr + a.cr));
    };
    const barList = (list) => {
      if (!list.length) return '<div class="muted">No data for this period.</div>';
      const max = Math.max(...list.map((o) => o.dr + o.cr), 1);
      return list.slice(0, 12).map((o) => `
        <div style="margin:9px 0">
          <div class="row" style="justify-content:space-between;font-size:12.5px;gap:8px"><b>${esc(o.key)}</b><span class="muted">${fmt(o.dr)} Dr . ${fmt(o.cr)} Cr</span></div>
          <div style="height:8px;border-radius:99px;background:rgba(148,163,184,.25);overflow:hidden;display:flex">
            <div style="width:${(o.dr / max * 100).toFixed(2)}%;background:#ef4444"></div>
            <div style="width:${(o.cr / max * 100).toFixed(2)}%;background:#10b981"></div>
          </div>
        </div>`).join('');
    };
    $('dashBank').innerHTML = barList(agg((r) => norm(r.ledger)));
    $('dashConc').innerHTML = barList(agg((r) => getRowConcern(r)));

    const months = new Map();
    rows.forEach((r) => {
      const mk = (r.date || '').slice(0, 7);
      if (!mk) return;
      const o = months.get(mk) || { dr: 0, cr: 0 };
      o.dr += r.dr || 0; o.cr += r.cr || 0;
      months.set(mk, o);
    });
    const keys = [...months.keys()].sort().slice(-12);
    if (!keys.length) { $('dashTrend').innerHTML = '<div class="muted">No dated entries for this period.</div>'; return; }
    const maxV = Math.max(...keys.map((k) => Math.max(months.get(k).dr, months.get(k).cr)), 1);
    const W = 720, H = 220, P = 30;
    const bw = (W - P * 2) / keys.length;
    const bars = keys.map((k, i) => {
      const o = months.get(k);
      const x = P + i * bw;
      const hd = (o.dr / maxV) * (H - P * 2);
      const hc = (o.cr / maxV) * (H - P * 2);
      return `<rect x="${(x + bw * 0.12).toFixed(1)}" y="${(H - P - hd).toFixed(1)}" width="${(bw * 0.36).toFixed(1)}" height="${hd.toFixed(1)}" fill="#ef4444" rx="3"><title>${k} Debit ${fmt(o.dr)}</title></rect>`
        + `<rect x="${(x + bw * 0.5).toFixed(1)}" y="${(H - P - hc).toFixed(1)}" width="${(bw * 0.36).toFixed(1)}" height="${hc.toFixed(1)}" fill="#10b981" rx="3"><title>${k} Credit ${fmt(o.cr)}</title></rect>`
        + `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" font-size="11" text-anchor="middle" fill="currentColor">${k.slice(5)}/${k.slice(2, 4)}</text>`;
    }).join('');
    $('dashTrend').innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto">${bars}</svg>
      <div class="muted" style="font-size:12px"><span style="color:#ef4444">&#9679;</span> Debit &nbsp; <span style="color:#10b981">&#9679;</span> Credit</div>`;
  }

  /* ================= RECONCILIATION MODES ================= */
  function renderReconModes() {
    if (!$('rcModeBank')) return;
    $$('[data-rmode]').forEach((b) => {
      b.classList.toggle('on', b.dataset.rmode === rcMode);
      b.onclick = () => { rcMode = b.dataset.rmode; renderCurrentView(); };
    });
    $('rcModeBank').hidden = rcMode !== 'bank';
    $('rcModeXfer').hidden = rcMode !== 'xfer';
    $('rcModeManual').hidden = rcMode !== 'manual';
    if ($('rcModeRule')) $('rcModeRule').hidden = rcMode !== 'rule';
    if (rcMode === 'rule') renderReconRules();
    if (rcMode === 'xfer') renderReconTransfer();
    if (rcMode === 'manual') renderReconManual();
  }

  function countSpecialMatches(sr) {
    let n = 0;
    for (const r of state.entries) if (specialRuleMatches(sr, r)) n++;
    return n;
  }

  function applySpecialRules(doneText) {
    persistState();
    withOkLoader('Applying Special Rules', 'RECLASSIFYING ENTRIES', (set) => reclassifyAllAsync(set), doneText)
      .then(() => { updateHeaderBadges(); renderCurrentView(); });
  }

  function saveSpecialRule() {
    if (!canEdit()) return toast('Read-only permission.', true);
    const d = spDraft;
    if (!d.concern) return toast('Concern Name select korun.', true);
    if (!d.bank) return toast('Bank Name select korun.', true);
    if (!d.group) return toast('Group Name select korun.', true);
    if (!d.head) return toast('Which Head select korun.', true);
    const rule = {
      id: 'SR' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      side: d.side, concern: d.concern, bank: d.bank, group: d.group, parts: [...d.parts],
      sis: d.sis || 'ALL', party: d.party || 'ALL', head: d.head
    };
    state.specialRules = [...(state.specialRules || []), rule];
    const n = countSpecialMatches(rule);
    applySpecialRules(`Rule saved. ${n.toLocaleString()} entries matched and posted to "${rule.head}".`);
    spDraft.parts = [];
    renderReconRules();
  }

  function renderReconRules() {
    const host = $('rcModeRule');
    if (!host) return;
    const d = spDraft;
    const sideHeads = headsFor(d.side).map((h) => h.name);
    if (d.head && !sideHeads.includes(d.head)) d.head = '';
    const groups = uniqVals(state.entries.map((r) => r.grp));
    const parts = d.group ? uniqVals(state.entries.filter((r) => norm(r.grp) === norm(d.group)).map((r) => r.part)) : [];
    const sisList = uniqVals(state.entries.map((r) => r.sis));
    const concList = uniqVals(state.concerns.filter((c) => norm(c) && norm(c) !== 'UNASSIGNED'));
    const bankList = d.concern ? uniqVals(state.entries.filter((r) => getRowConcern(r) === norm(d.concern)).map((r) => r.ledger)) : [];
    const pick = (list, cur, lbl) => `<option value="">- Select ${lbl} -</option>` + list.map((v) => `<option value="${esc(v)}" ${norm(v) === norm(cur) ? 'selected' : ''}>${esc(v)}</option>`).join('');
    const partyList = uniqVals(state.entries.map((r) => r.party));
    const opts = (list, cur, allLbl) => `<option value="ALL" ${cur === 'ALL' ? 'selected' : ''}>${esc(allLbl)}</option>`
      + list.map((v) => `<option value="${esc(v)}" ${cur !== 'ALL' && norm(cur) === norm(v) ? 'selected' : ''}>${esc(v)}</option>`).join('');
    const rules = state.specialRules || [];
    host.innerHTML = `
      <div class="card" style="margin-bottom:12px">
        <h3 style="margin:0 0 4px">Special Rule Setup</h3>
        <p class="muted" style="margin:0 0 12px">Concern Name ar Bank Name select korun. Ei rule shudhu oi concern-er oi bank-er entry-te apply hobe. Tarpor Group Name, Particulars, Sister Bank ar Party select korun. Ei rule default rule-er age apply hobe.</p>
        <div class="grid">
          <label>Posting Side<select id="spSide"><option value="debit" ${d.side === 'debit' ? 'selected' : ''}>Debit (Payment)</option><option value="credit" ${d.side === 'credit' ? 'selected' : ''}>Credit (Deposit)</option></select></label>
          <label>Concern Name<select id="spConc">${pick(concList, d.concern, 'concern')}</select></label>
          <label>Bank Name<select id="spBank">${pick(bankList, d.bank, 'bank')}</select></label>
          <label>Group Name<select id="spGroup"><option value="">- Select group -</option>${groups.map((g) => `<option value="${esc(g)}" ${norm(g) === norm(d.group) ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
          <label>Sister Concern Bank Name<select id="spSis">${opts(sisList, d.sis, 'All')}</select></label>
          <label>Party Name<select id="spParty">${opts(partyList, d.party, 'All')}</select></label>
          <label>Which Head<select id="spHead"><option value="">- Select head -</option>${sideHeads.map((h) => `<option value="${esc(h)}" ${h === d.head ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>
        </div>
        <div style="margin-top:12px"><b>Particulars</b> <span class="muted">(kichu select na korle "All" dhora hobe)</span>
          <div id="spParts" style="max-height:200px;overflow:auto;margin-top:6px;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:4px 12px">
            ${parts.length ? parts.map((p) => `<label style="display:flex;gap:6px;align-items:center;font-size:12.5px"><input type="checkbox" data-sp-part="${esc(p)}" ${d.parts.some((x) => norm(x) === norm(p)) ? 'checked' : ''}> ${esc(p)}</label>`).join('') : '<span class="muted">Group select korle particulars dekhabe</span>'}
          </div>
        </div>
        <div class="row end" style="margin-top:12px"><button type="button" class="btn" id="spSave">+ Save Special Rule</button></div>
      </div>
      <div class="card">
        <h3 style="margin:0 0 10px">Saved Special Rules (${rules.length})</h3>
        ${rules.length ? `<div style="overflow:auto"><table><thead><tr><th>#</th><th>Side</th><th>Concern</th><th>Bank</th><th>Group Name</th><th>Particulars</th><th>Sister Bank</th><th>Party</th><th>Which Head</th><th style="text-align:right">Matched Entries</th><th>Action</th></tr></thead><tbody>
          ${rules.map((sr, i) => `<tr><td>${i + 1}</td><td>${esc(sr.side)}</td><td>${esc(sr.concern || 'All')}</td><td>${esc(sr.bank || 'All')}</td><td>${esc(sr.group)}</td><td>${esc(sr.parts && sr.parts.length ? sr.parts.join(', ') : 'All')}</td><td>${esc(sr.sis || 'All')}</td><td>${esc(sr.party || 'All')}</td><td>${esc(sr.head)}</td><td style="text-align:right">${countSpecialMatches(sr).toLocaleString()}</td><td><button type="button" class="btn danger" data-sp-del="${esc(sr.id)}">Delete</button></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">Ekhono kono special rule nei.</p>'}
      </div>`;

    $('spSide').onchange = (e) => { d.side = e.target.value; d.head = ''; renderReconRules(); };
    $('spConc').onchange = (e) => { d.concern = e.target.value; d.bank = ''; renderReconRules(); };
    $('spBank').onchange = (e) => { d.bank = e.target.value; };
    $('spGroup').onchange = (e) => { d.group = e.target.value; d.parts = []; renderReconRules(); };
    $('spSis').onchange = (e) => { d.sis = e.target.value; };
    $('spParty').onchange = (e) => { d.party = e.target.value; };
    $('spHead').onchange = (e) => { d.head = e.target.value; };
    $$('[data-sp-part]', host).forEach((cb) => {
      cb.onchange = () => {
        const v = cb.dataset.spPart;
        d.parts = cb.checked ? [...d.parts, v] : d.parts.filter((x) => norm(x) !== norm(v));
      };
    });
    $('spSave').onclick = saveSpecialRule;
    $$('[data-sp-del]', host).forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.spDel;
        confirmThenAuthorize('Delete this special rule? Its entries go back to the default head.', () => {
          state.specialRules = (state.specialRules || []).filter((x) => x.id !== id);
          applySpecialRules('Special rule deleted. Entries re-classified.');
          renderReconRules();
        });
      };
    });
  }

  function renderReconTransfer() {
    const res = computeTransferCrossCheck(getFilteredEntries({ concern: 'ALL' }));
    const matched = res.filter((x) => x.matched);
    const matchedAmt = matched.reduce((a, x) => a + (x.amount || 0), 0);
    const typeLbl = (t) => (t === 'sister' ? 'Sister Concern' : 'Interbank');
    const dash = (v) => esc(v || '-');
    $('rcModeXfer').innerHTML = `
      <div class="card">
        <h3 style="margin:0 0 6px">Concern-to-Concern Transfer</h3>
        <p class="muted" style="margin:0 0 12px">Sister concern: debit bank-er concern + Particulars-e Bank Setup-er concern, credit bank-er concern-er sathe date (7 din) ar amount mile gele matched. Shudhu matched amount sister matrix-e posting hoy.</p>
        <div class="kpis" style="margin-bottom:12px">
          <div class="kpi"><span class="muted">Transfers</span><b>${res.length}</b></div>
          <div class="kpi"><span class="muted">Matched</span><b>${matched.length}</b></div>
          <div class="kpi"><span class="muted">Unmatched</span><b>${res.length - matched.length}</b></div>
          <div class="kpi"><span class="muted">Matched Amount</span><b>${fmtCompact(matchedAmt)}</b></div>
        </div>
        ${res.length ? `<div style="overflow:auto"><table>
          <thead><tr><th>Date</th><th>Type</th><th>From Bank</th><th>From Concern</th><th>To Bank</th><th>To Concern</th><th style="text-align:right">Amount</th><th>Status</th><th>Match Date</th><th>Reason</th></tr></thead>
          <tbody>${res.map((x) => `<tr>
            <td>${esc(x.date)}</td><td>${typeLbl(x.type)}</td><td>${dash(x.fromBank)}</td><td>${dash(x.fromConcern)}</td>
            <td>${dash(x.toBank)}</td><td>${dash(x.toConcern)}</td>
            <td style="text-align:right">${fmt(x.amount)}</td>
            <td style="color:${x.matched ? '#059669' : '#dc2626'};font-weight:600">${x.matched ? 'Matched' : 'Unmatched'}</td>
            <td>${esc(x.matchDate || '-')}</td><td class="muted">${esc(x.reason || '')}</td></tr>`).join('')}</tbody></table></div>`
          : '<div class="muted">No sister concern or interbank transfer entries found.</div>'}
      </div>`;
  }

  function renderReconManual() {
    const bankKeys = [...new Set(state.banks.map((b) => norm(b.ledger)).filter(Boolean))].sort();
    if (rcBank !== 'ALL' && !bankKeys.includes(rcBank)) rcBank = 'ALL';
    const all = getFilteredEntries({ concern: 'ALL' })
      .filter((r) => rcBank === 'ALL' || norm(r.ledger) === rcBank)
      .sort((x, y) => ((x.date || '') < (y.date || '') ? 1 : -1));
    const shown = all.slice(0, 500);
    const sumOf = (xs, f) => xs.reduce((a, r) => a + (r[f] || 0), 0);
    const chk = all.filter((r) => rcChecked.has(r.id));
    const unc = all.filter((r) => !rcChecked.has(r.id));

    $('rcModeManual').innerHTML = `
      <div class="card">
        <div class="toolbar" style="margin:0 0 12px"><div><h3 style="margin:0">Manual Check</h3><div class="muted" style="font-size:12px">Entry tick kore checked ar unchecked total dekhun (ei tick browser-e save thake na)</div></div>
          <span class="grow"></span>
          <select id="rcBankSel" style="max-width:260px"><option value="ALL">All banks</option>${bankKeys.map((k) => `<option value="${esc(k)}" ${k === rcBank ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
          <button type="button" class="btn ghost" id="rcCheckAll">Check all shown</button>
          <button type="button" class="btn ghost" id="rcClear">Clear checks</button>
        </div>
        <div class="kpis" style="margin-bottom:12px">
          <div class="kpi"><span class="muted">Checked</span><b>${chk.length} . ${fmtCompact(sumOf(chk, 'dr') + sumOf(chk, 'cr'))}</b></div>
          <div class="kpi"><span class="muted">Unchecked</span><b>${unc.length} . ${fmtCompact(sumOf(unc, 'dr') + sumOf(unc, 'cr'))}</b></div>
          <div class="kpi"><span class="muted">Debit (all)</span><b>${fmtCompact(sumOf(all, 'dr'))}</b></div>
          <div class="kpi"><span class="muted">Credit (all)</span><b>${fmtCompact(sumOf(all, 'cr'))}</b></div>
        </div>
        ${all.length ? `<div style="overflow:auto;max-height:60vh"><table>
          <thead><tr><th></th><th>Date</th><th>Ledger</th><th>Ref</th><th>Particulars</th><th style="text-align:right">Debit</th><th style="text-align:right">Credit</th></tr></thead>
          <tbody>${shown.map((r) => `<tr>
            <td><input type="checkbox" data-rc-id="${esc(r.id)}" ${rcChecked.has(r.id) ? 'checked' : ''}></td>
            <td>${esc(r.date)}</td><td>${esc(norm(r.ledger))}</td><td>${esc(r.ref)}</td><td>${esc(r.part)}</td>
            <td style="text-align:right">${fmt(r.dr || 0)}</td><td style="text-align:right">${fmt(r.cr || 0)}</td></tr>`).join('')}</tbody></table></div>
          ${all.length > shown.length ? `<div class="muted" style="font-size:12px;margin-top:8px">Showing first ${shown.length} of ${all.length} rows. Bank filter diye narrow korun.</div>` : ''}`
          : '<div class="muted">No entries for this selection.</div>'}
      </div>`;

    $('rcBankSel').onchange = () => { rcBank = $('rcBankSel').value; renderReconManual(); };
    $$('[data-rc-id]', $('rcModeManual')).forEach((cb) => {
      cb.onchange = () => {
        if (cb.checked) rcChecked.add(cb.dataset.rcId); else rcChecked.delete(cb.dataset.rcId);
        renderReconManual();
      };
    });
    $('rcCheckAll').onclick = () => { shown.forEach((r) => rcChecked.add(r.id)); renderReconManual(); };
    $('rcClear').onclick = () => { rcChecked.clear(); renderReconManual(); };
  }


  /* ================= EXCEL-STYLE COLUMN FILTER ================= */
  const colCtx = {
    entry: { F: {}, S: { key: null, dir: 1 }, pre: [] },
    dd: { F: {}, S: { key: null, dir: 1 }, pre: [] }
  };
  const ENTRY_COLS = [
    { key: 'date', label: 'Date', get: (r) => r.date || '', sk: (r) => r.date || '' },
    { key: 'concern', label: 'Concern', get: (r) => getRowConcern(r), sk: (r) => getRowConcern(r) },
    { key: 'ledger', label: 'Ledger (Bank)', get: (r) => norm(r.ledger), sk: (r) => norm(r.ledger) },
    { key: 'part', label: 'Particulars', get: (r) => r.part || '', sk: (r) => r.part || '' },
    { key: 'head', label: 'Posting Head', get: (r) => headOf(r), sk: (r) => headOf(r) },
    { key: 'dr', label: 'Debit', num: true, get: (r) => String(r.dr || 0), sk: (r) => r.dr || 0 },
    { key: 'cr', label: 'Credit', num: true, get: (r) => String(r.cr || 0), sk: (r) => r.cr || 0 },
    { key: 'narr', label: 'Narration', get: (r) => r.narr || '', sk: (r) => r.narr || '' }
  ];
  const DD_COLS = [
    { key: 'date', label: 'Date', get: (r) => r.date || '', sk: (r) => r.date || '' },
    { key: 'ref', label: 'Ref', get: (r) => r.ref || '', sk: (r) => r.ref || '' },
    { key: 'part', label: 'Particulars', get: (r) => r.part || '', sk: (r) => r.part || '' },
    { key: 'narr', label: 'Narration', get: (r) => r.narr || '', sk: (r) => r.narr || '' },
    { key: 'head', label: 'Head', get: (r) => headOf(r, state.amode), sk: (r) => headOf(r, state.amode) },
    { key: 'amt', label: 'Amount', num: true, get: (r) => String(rowAmount(r, state.amode)), sk: (r) => rowAmount(r, state.amode) }
  ];

  const colFmt = (def, v) => (def.num ? (v === '0' || v === '' ? '(blank)' : fmt(+v)) : (v || '(blank)'));

  function applyColFilter(list, ctx, cols) {
    let out = list;
    cols.forEach((c) => {
      const sel = ctx.F[c.key];
      if (sel) out = out.filter((r) => sel.has(c.get(r)));
    });
    if (ctx.S.key) {
      const d = cols.find((c) => c.key === ctx.S.key);
      if (d) {
        out = [...out].sort((a, b) => {
          const x = d.sk(a);
          const y = d.sk(b);
          return (x < y ? -1 : x > y ? 1 : 0) * ctx.S.dir;
        });
      }
    }
    return out;
  }

  function colFilterActive(ctx) {
    return Object.keys(ctx.F).length > 0 || !!ctx.S.key;
  }

  function theadHtml(ctx, cols) {
    return `<tr>${cols.map((c) => {
      const on = !!ctx.F[c.key] || ctx.S.key === c.key;
      const arrow = ctx.S.key === c.key ? (ctx.S.dir > 0 ? ' ^' : ' v') : '';
      return `<th class="${c.num ? 'num' : ''}" style="white-space:nowrap">${esc(c.label)}${arrow}
        <button type="button" data-cf="${c.key}" title="Filter / sort" style="border:0;background:transparent;cursor:pointer;color:${on ? '#2563eb' : 'inherit'};opacity:${on ? 1 : 0.55};margin-left:4px;font-size:11px;padding:0 3px">${on ? '' : ''}</button></th>`;
    }).join('')}</tr>`;
  }

  function wireColFilter(ctx, cols, root, rerender) {
    $$('[data-cf]', root).forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); openColFilter(ctx, cols, b.dataset.cf, b, rerender); };
    });
    $$('[data-cf-clear]', root).forEach((b) => {
      b.onclick = () => { ctx.F = {}; ctx.S = { key: null, dir: 1 }; rerender(); };
    });
  }

  let colPopClose = null;
  function closeColFilter() {
    const old = document.getElementById('colFilterPop');
    if (old) old.remove();
    if (colPopClose) { document.removeEventListener('mousedown', colPopClose, true); colPopClose = null; }
  }

  function openColFilter(ctx, cols, key, anchor, rerender) {
    closeColFilter();
    const def = cols.find((c) => c.key === key);
    if (!def) return;
    const all = [...new Set(ctx.pre.map((r) => def.get(r)))].sort((a, b) => (def.num
      ? (+a) - (+b)
      : String(a).localeCompare(String(b), undefined, { numeric: true })));
    const sel = new Set(ctx.F[key] ? [...ctx.F[key]] : all);
    let pendingSort = ctx.S.key === key ? { ...ctx.S } : { key: null, dir: 1 };

    const pop = document.createElement('div');
    pop.id = 'colFilterPop';
    const rect = anchor.getBoundingClientRect();
    pop.style.cssText = `position:fixed;z-index:400;width:290px;top:${Math.min(rect.bottom + 6, window.innerHeight - 120)}px;left:${Math.max(8, Math.min(rect.left, window.innerWidth - 300))}px;background:#fff;color:#0f172a;border:1px solid rgba(148,163,184,.45);border-radius:12px;box-shadow:0 14px 32px rgba(0,0,0,.28);padding:12px;font-size:13px`;
    pop.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px">Filter: ${esc(def.label)}</div>
      <div class="row" style="gap:6px;margin-bottom:8px">
        <button type="button" class="btn ghost" data-cp-sort="1" style="padding:5px 9px;font-size:12px">A -> Z</button>
        <button type="button" class="btn ghost" data-cp-sort="-1" style="padding:5px 9px;font-size:12px">Z -> A</button>
      </div>
      <input id="cpSearch" placeholder="Search values..." style="width:100%;margin-bottom:8px">
      <div class="row" style="gap:6px;margin-bottom:6px">
        <button type="button" class="btn ghost" id="cpAll" style="padding:4px 9px;font-size:12px">Select all</button>
        <button type="button" class="btn ghost" id="cpNone" style="padding:4px 9px;font-size:12px">Clear</button>
        <span class="muted" id="cpCount" style="margin-left:auto;font-size:12px"></span>
      </div>
      <div id="cpList" style="max-height:240px;overflow:auto;border:1px solid rgba(148,163,184,.3);border-radius:8px;padding:6px"></div>
      <div class="row" style="justify-content:space-between;margin-top:10px">
        <button type="button" class="btn ghost" id="cpClear" style="padding:5px 9px;font-size:12px">Clear this filter</button>
        <div class="row" style="gap:6px">
          <button type="button" class="btn ghost" id="cpCancel" style="padding:5px 9px;font-size:12px">Cancel</button>
          <button type="button" class="btn" id="cpApply" style="padding:5px 9px;font-size:12px">Apply</button>
        </div>
      </div>`;
    document.body.appendChild(pop);

    const search = pop.querySelector('#cpSearch');
    const drawList = () => {
      const q = search.value.trim().toLowerCase();
      const shown = all.map((v, i) => ({ v, i })).filter(({ v }) => !q || colFmt(def, v).toLowerCase().includes(q)).slice(0, 500);
      pop.querySelector('#cpList').innerHTML = shown.map(({ v, i }) => `
        <label style="display:flex;gap:8px;align-items:center;padding:3px 2px;cursor:pointer">
          <input type="checkbox" data-cpv="${i}" ${sel.has(v) ? 'checked' : ''}> <span>${esc(colFmt(def, v))}</span>
        </label>`).join('') || '<div class="muted">No values</div>';
      pop.querySelector('#cpCount').textContent = `${sel.size} of ${all.length} selected`;
      $$('[data-cpv]', pop).forEach((cb) => {
        cb.onchange = () => {
          const v = all[+cb.dataset.cpv];
          if (cb.checked) sel.add(v); else sel.delete(v);
          pop.querySelector('#cpCount').textContent = `${sel.size} of ${all.length} selected`;
        };
      });
    };
    drawList();
    search.oninput = drawList;
    $$('[data-cp-sort]', pop).forEach((b) => {
      b.onclick = () => { pendingSort = { key, dir: +b.dataset.cpSort }; b.style.outline = '2px solid #2563eb'; };
    });
    pop.querySelector('#cpAll').onclick = () => { all.forEach((v) => sel.add(v)); drawList(); };
    pop.querySelector('#cpNone').onclick = () => { sel.clear(); drawList(); };
    pop.querySelector('#cpCancel').onclick = closeColFilter;
    pop.querySelector('#cpClear').onclick = () => {
      delete ctx.F[key];
      if (ctx.S.key === key) ctx.S = { key: null, dir: 1 };
      closeColFilter();
      rerender();
    };
    pop.querySelector('#cpApply').onclick = () => {
      if (sel.size === all.length) delete ctx.F[key];
      else ctx.F[key] = new Set(sel);
      ctx.S = pendingSort.key ? pendingSort : (ctx.S.key === key ? { key: null, dir: 1 } : ctx.S);
      closeColFilter();
      rerender();
    };
    colPopClose = (e) => { if (!pop.contains(e.target)) closeColFilter(); };
    setTimeout(() => document.addEventListener('mousedown', colPopClose, true), 0);
  }

  /* ================= BANK ACCOUNT DELETE + CONCERN BANK POPUP ================= */
  let bankSaveHook = null;

  function openConcernBanksPopup(concern) {
    const banks = state.banks.filter((b) => norm(b.concern) === concern);
    const others = settingsConcernNames().filter((c) => c !== concern);
    openModal(`${esc(concern)} - Bank Accounts (${banks.length})`, `
      <div class="row" style="justify-content:flex-end;margin-bottom:10px"><button type="button" class="btn" id="cbAdd">+ Add Bank to this Concern</button></div>
      ${banks.length ? `<div style="overflow:auto;max-height:60vh"><table>
        <thead><tr><th>Ledger</th><th>Bank Name</th><th>A/C No.</th><th>Branch</th><th>Move to Concern</th><th>Actions</th></tr></thead>
        <tbody>${banks.map((b) => {
          const k = norm(b.ledger);
          return `<tr>
            <td><b>${esc(k)}</b></td><td>${esc(b.bankName || '')}</td><td>${esc(b.acNo || '')}</td><td>${esc(b.branch || '')}</td>
            <td><div class="row" style="gap:4px;flex-wrap:nowrap">
              <select data-cb-sel="${esc(k)}" style="max-width:170px">
                <option value="__pick">Select...</option>
                ${others.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
                <option value="">Unassigned</option>
              </select>
              <button type="button" class="btn ghost" data-cb-move="${esc(k)}" style="padding:4px 8px;font-size:12px">Move</button>
            </div></td>
            <td style="white-space:nowrap">
              <button type="button" class="btn ghost" data-cb-edit="${esc(k)}" style="padding:4px 8px;font-size:12px"> Edit</button>
              <button type="button" class="del" data-cb-del="${esc(k)}">x Delete</button>
            </td></tr>`;
        }).join('')}</tbody></table></div>`
        : '<div class="muted">No bank accounts under this concern.</div>'}
      <div class="muted" style="font-size:12px;margin-top:10px">Move korle bank onno concern-e chole jabe. Delete korle account-er shob entry-o delete hobe.</div>`, true);

    $('cbAdd').onclick = () => {
      bankSaveHook = null;
      openBankProfileModal({ concern });
      bankSaveHook = () => openConcernBanksPopup(concern);
    };
    $$('[data-cb-move]').forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.cbMove;
        const to = $$(`[data-cb-sel]`).find((s) => s.dataset.cbSel === k).value;
        if (to === '__pick') return toast('Select a target concern first', true);
        if (!canEdit()) return toast('Read-only permission.', true);
        const bank = state.banks.find((b) => norm(b.ledger) === k);
        if (!bank) return toast('Bank profile not found', true);
        const target = norm(to);
        if (target && !state.concerns.some((c) => norm(c) === target)) state.concerns.push(target);
        bank.concern = target;
        rebuildBankMap();
        reclassifyAll();
        persistState();
        renderCurrentView();
        toast(`Moved to ${target || 'Unassigned'}`);
        openConcernBanksPopup(concern);
      };
    });
    $$('[data-cb-edit]').forEach((btn) => {
      btn.onclick = () => {
        const bank = state.banks.find((b) => norm(b.ledger) === btn.dataset.cbEdit);
        if (!bank) return;
        openBankProfileModal(bank);
        bankSaveHook = () => openConcernBanksPopup(concern);
      };
    });
    $$('[data-cb-del]').forEach((btn) => {
      btn.onclick = () => {
        deleteBankAccount(btn.dataset.cbDel, () => openConcernBanksPopup(concern));
      };
    });
  }

  /* ================= DELETE GATE: CONFIRM -> AUTHORIZATION ================= */
  // Step 1: confirmation popup. Step 2: signed-in user's password. Only then onOk runs.
  function confirmThenAuthorize(message, onOk) {
    if (!isAdminUser()) { toast('Only admin can delete. Operator can edit, viewer can only view.', true); return; }
    openModal('Confirm Delete', `
      <p style="margin:0 0 14px">${esc(message)}</p>
      <div class="row end" style="gap:8px">
        <button type="button" class="btn ghost" id="dcNo">No, keep it</button>
        <button type="button" class="btn danger" id="dcYes">Yes, continue</button>
      </div>`);
    $('dcNo').onclick = closeModal;
    $('dcYes').onclick = () => requireDeleteAuth(message, onOk);
  }

  function requireDeleteAuth(message, onOk) {
    openModal('Authorization Required', `
      <p style="margin:0 0 10px">${esc(message)}</p>
      <label>Enter your password to authorize<input id="daPass" type="password" autocomplete="off"></label>
      <div class="row end" style="gap:8px;margin-top:12px">
        <button type="button" class="btn ghost" id="daCancel">Cancel</button>
        <button type="button" class="btn danger" id="daOk">Authorize &amp; Delete</button>
      </div>`);
    const input = $('daPass');
    if (input) input.focus();
    $('daCancel').onclick = closeModal;
    const go = async () => {
      const pass = $('daPass').value;
      try {
        await remote('verifyPassword', { password: pass });
      } catch (err) {
        toast('Wrong password. Delete cancelled.', true);
        return;
      }
      closeModal();
      onOk();
    };
    $('daOk').onclick = go;
    $('daPass').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }

  // Listed (profile) or unlisted (ledger seen only in entries): removes the account and its entries.
  function deleteBankAccount(key, after) {
    const prof = state.banks.find((b) => norm(b.ledger) === key);
    const cnt = state.entries.filter((r) => norm(r.ledger) === key).length;
    const msg = (prof ? `Delete bank account "${key}"` : `Delete unlisted account "${key}"`)
      + ` and its ${cnt} entr${cnt === 1 ? 'y' : 'ies'}? This cannot be undone.`;
    confirmThenAuthorize(msg, () => {
      withOkLoader('Deleting Bank Account', `${key} . ${cnt} ENTRIES`, async () => {
        state.banks = state.banks.filter((b) => norm(b.ledger) !== key);
        state.entries = state.entries.filter((r) => norm(r.ledger) !== key);
        rebuildBankMap();
        persistState();
      }, `Bank account deleted (${cnt} entries removed).`).then(() => {
        updateHeaderBadges();
        renderCurrentView();
        if (after) after();
      });
    });
  }

  function deleteEntriesAndReopen(bankKey, head, ids) {
    if (!ids.length) return;
    confirmThenAuthorize(`Delete ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'}? This cannot be undone.`, () => {
      withOkLoader('Deleting Entries', `${ids.length.toLocaleString()} ROWS`, async () => {
        const set = new Set(ids);
        state.entries = state.entries.filter((r) => !set.has(r.id));
        persistState();
      }, `Deleted ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'}.`).then(() => {
        updateHeaderBadges();
        renderSettingsView();
        openDataDeleteHeadModal(bankKey, head);
      });
    });
  }

  /* ================= EXCEL-STYLE FILTER FOR EVERY TABLE ================= */
  // Works on any rendered <table>: header  opens the same filter popup (sort, search, value checklist).
  // Entry table and Data Delete popup have their own record-based filter, so they are skipped here.
  const tblState = new Map();
  const TF_SKIP = /^(actions?|move to concern|)$/i;
  const tfNum = (v) => {
    const t = String(v).replace(/,/g, '').trim();
    return /^\(?-?\d+(\.\d+)?\)?$/.test(t) && t !== '' ? parseFloat(t.replace(/[()]/g, '')) : v;
  };
  const tfVal = (tr, i) => (tr.children[i] ? tr.children[i].innerText : '').replace(/\s+/g, ' ').trim();
  const tfRows = (table) => [...table.querySelectorAll('tbody tr')].filter((tr) => tr.children.length && !tr.children[0].hasAttribute('colspan'));
  const tfCols = (table) => [...table.querySelectorAll('thead th')].map((th, i) => {
    const label = (th.dataset.tfLabel || th.textContent).replace(/\s+/g, ' ').trim();
    return { key: 'c' + i, idx: i, label, skip: TF_SKIP.test(label) || th.hasAttribute('data-nofilter') };
  });

  function tfKey(table) {
    const sec = table.closest('section, #modal');
    const id = sec ? (sec.id || 'modal') : 'page';
    const labels = [...table.querySelectorAll('thead th')].map((th) => th.textContent.replace(/\s+/g, ' ').trim()).join(',');
    return id + '|' + labels;
  }

  function tfApply(table, st) {
    const cols = tfCols(table);
    const rows = tfRows(table);
    rows.forEach((tr) => {
      let show = true;
      for (const c of cols) {
        const sel = st.F[c.key];
        if (sel && !sel.has(tfVal(tr, c.idx))) { show = false; break; }
      }
      tr.hidden = !show;
    });
    if (st.S.key) {
      const col = cols.find((c) => c.key === st.S.key);
      if (col && rows.length) {
        const sorted = [...rows].sort((a, b) => {
          const x = tfNum(tfVal(a, col.idx));
          const y = tfNum(tfVal(b, col.idx));
          return (x < y ? -1 : x > y ? 1 : 0) * st.S.dir;
        });
        const tb = rows[0].parentElement;
        sorted.forEach((tr) => tb.appendChild(tr));
      }
    }
    table.querySelectorAll('thead th [data-tf]').forEach((btn) => {
      const on = !!st.F[btn.dataset.tf] || st.S.key === btn.dataset.tf;
      btn.textContent = on ? '*' : 'v';
      btn.style.opacity = on ? '1' : '0.55';
      btn.style.color = on ? '#2563eb' : 'inherit';
    });
  }

  function openTfPopup(table, key, colKey, anchor) {
    const st = tblState.get(key);
    const cols = tfCols(table);
    const col = cols.find((c) => c.key === colKey);
    if (!st || !col) return;
    const ctx = { F: st.F, S: st.S, pre: tfRows(table) };
    const def = { key: colKey, label: col.label, num: false, get: (tr) => tfVal(tr, col.idx), sk: (tr) => tfNum(tfVal(tr, col.idx)) };
    openColFilter(ctx, [def], colKey, anchor, () => {
      st.F = ctx.F;
      st.S = ctx.S;
      tfApply(table, st);
    });
  }

  function tfEnhance(table) {
    table.dataset.tfOn = '1';
    if (table.closest('#entryTable, #ddTable, #sumMatrixWrap, .exec-matrix')) return;
    const key = tfKey(table);
    if (!tblState.has(key)) tblState.set(key, { F: {}, S: { key: null, dir: 1 } });
    const st = tblState.get(key);
    [...table.querySelectorAll('thead th')].forEach((th, i) => {
      th.dataset.tfLabel = th.textContent.replace(/\s+/g, ' ').trim();
      if (TF_SKIP.test(th.dataset.tfLabel) || th.hasAttribute('data-nofilter')) return;
      if (th.querySelector('[data-tf]')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.tf = 'c' + i;
      btn.title = 'Filter / sort';
      btn.textContent = 'v';
      btn.style.cssText = 'border:0;background:transparent;cursor:pointer;color:inherit;opacity:.55;margin-left:4px;font-size:11px;padding:0 3px';
      th.appendChild(btn);
      btn.onclick = (e) => { e.stopPropagation(); openTfPopup(table, key, 'c' + i, btn); };
    });
    tfApply(table, st);
  }

  let tfTimer = null;
  function startTableFilters() {
    const run = () => {
      tfTimer = null;
      document.querySelectorAll('table').forEach((t) => { if (t.dataset.tfOn !== '1') tfEnhance(t); });
    };
    new MutationObserver(() => { if (!tfTimer) tfTimer = setTimeout(run, 30); })
      .observe(document.body, { childList: true, subtree: true });
    run();
  }

  function openGuideModal() {
    openModal('Quick User Guide', `
      <div class="guide-step"><b>1. Data Entry &amp; Import</b><span>Add manually or paste directly from Excel, or upload .xlsx / .csv / .pdf files. Large files process smoothly in background chunks.</span></div>
      <div class="guide-step"><b>2. Bank Identify &amp; Setup</b><span>Map each Bank Ledger to its Concern, Account Number, and Bank Name so Consolidated &amp; Concern-wise reports group accurately.</span></div>
      <div class="guide-step"><b>3. Head Posting &amp; Cross-Check</b><span>Analyze Debit or Credit by Posting Head and verify Interbank / Sister Concern transfers automatically.</span></div>
      <div class="guide-step"><b>4. Reconcile &amp; Export</b><span>Upload Bank Statements (.xlsx / .csv / .pdf) to auto-match with your book entries and download multi-sheet Excel reports.</span></div>
    `);
  }

  function openNotificationsModal() {
    const unid = Array.from(new Set(state.entries.map((r) => norm(r.ledger)).filter((l) => l && !getBankProfile(l))));
    const unmatched = computeTransferCrossCheck(getFilteredEntries()).filter((x) => !x.matched);
    openModal('System Alerts', `
      <div class="guide-step"><b>Unidentified Bank Ledgers (${unid.length})</b><span>${unid.length ? esc(unid.slice(0, 8).join(', ')) : 'None'}</span></div>
      <div class="guide-step"><b>Unmatched Interbank / Sister Transfers (${unmatched.length})</b><span>${unmatched.length ? 'Open Head Posting -> Cross-Check to review.' : 'All transfers matched!'}</span></div>
      <div class="row end"><button type="button" class="btn" id="notifIdBtn">Identify Banks</button></div>
    `);
    $('notifIdBtn').onclick = openBankIdentifyModal;
  }

  function bindEvents() {
    const side = $('side');
    side.addEventListener('mouseenter', () => { if (window.innerWidth > 760) side.classList.add('open'); });
    side.addEventListener('mouseleave', () => { if (window.innerWidth > 760 && !document.body.classList.contains('pinned')) side.classList.remove('open'); });

    $('pin').onclick = () => {
      if (window.innerWidth <= 760) {
        side.classList.toggle('open');
      } else {
        const pinned = document.body.classList.toggle('pinned');
        side.classList.toggle('open', pinned);
        $('pin').classList.toggle('on', pinned);
      }
    };

    $('brandHome').onclick = () => show('home');
    $$('.nav button[data-view], .nav-foot button[data-view]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.view === 'banks') state.bankMgrMode = 'concern';
        show(b.dataset.view);
      };
    });

    $$('[data-input-tab]').forEach((b) => { b.onclick = () => { if (b.dataset.inputTab === 'banks') state.bankMgrMode = 'concern'; show(b.dataset.inputTab); }; });
    $('navChangeConcernBtn').onclick = openConcernPopupModal;
    startTableFilters();
    $('navLogoutBtn').onclick = logout;
    $('activeConcBadge').onclick = openConcernPopupModal;
    $('openConcernPopup').onclick = openConcernPopupModal;
    $('periodWizardBtn').onclick = openReportWizardModal;
    $('hdrSettingsBtn').onclick = openSettingsModal;
    $('homeSettingsBtn').onclick = openSettingsModal;
    $('homeGuideBtn').onclick = openGuideModal;
    $('notifBtn').onclick = openNotificationsModal;
    $('backupBadge').onclick = openSettingsModal;
    $('activeUserBadge').onclick = openSettingsModal;

    $$('[data-amode]').forEach((btn) => {
      btn.onclick = () => { state.amode = btn.dataset.amode; renderCurrentView(); };
    });

    $$('#entryTabs button').forEach((b) => {
      b.onclick = () => {
        $$('#entryTabs button').forEach((x) => x.classList.toggle('on', x === b));
        ['manual', 'paste', 'file', 'att', 'hist'].forEach((t) => { $('ep-' + t).hidden = b.dataset.etab !== t; });
        if (b.dataset.etab === 'hist') renderUploadHistory();
      };
    });

    ['f_part', 'f_grp', 'f_grpType', 'f_sis', 'f_party', 'f_narr', 'f_amt', 'f_crAmt'].forEach((id) => {
      if ($(id)) $(id).addEventListener('input', refreshEntryPreview);
    });

    $('addRow').onclick = () => {
      if (!canEdit()) return toast('Read-only permission.', true);
      const ledger = norm($('f_ledger').value);
      if (!ledger) return toast('Ledger Name (Bank) is required.', true);
      const row = {
        id: 'r_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        company: state.activeConcern !== 'ALL' ? state.activeConcern : '',
        ledger,
        date: $('f_date').value || localISO(new Date()),
        ref: $('f_ref').value.trim(),
        part: norm($('f_part').value),
        grpType: norm($('f_grpType').value),
        grp: norm($('f_grp').value),
        sis: norm($('f_sis').value),
        party: norm($('f_party').value),
        dr: Math.abs(num($('f_amt').value)),
        cr: Math.abs(num($('f_crAmt').value)),
        narr: $('f_narr').value.trim()
      };
      assignHeads(row);
      state.entries.unshift(row);
      persistState();
      ['f_ref', 'f_part', 'f_amt', 'f_crAmt', 'f_sis', 'f_party', 'f_narr'].forEach((id) => { $(id).value = ''; });
      renderEntryView();
      updateHeaderBadges();
      toast('Entry added!');
    };

    $('loadPaste').onclick = () => {
      const txt = $('paste').value;
      if (!txt.trim()) return toast('Paste rows first.', true);
      importRowsChunked(parseDelimitedText(txt), 'Importing Pasted Rows');
    };

    $('file').onchange = (e) => { const fl = Array.from(e.target.files || []); e.target.value = ''; if (fl.length) importFilesBatch(fl); };
    $('anyFile').onchange = (e) => { const fl = Array.from(e.target.files || []); e.target.value = ''; if (fl.length) importFilesBatch(fl); };

    $('attPicker').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      await window.BPASync.saveAttachment(f);
      state.attachCache = await window.BPASync.listAttachments();
      renderAttachments();
      toast('Attachment saved offline!');
      e.target.value = '';
    };

    $('entrySearch').addEventListener('input', debounce(() => { state.entryPage = 1; renderEntryTable(); }, 160));
    $('idOpen').onclick = openBankIdentifyModal;
    $('entryHeadsBtn').onclick = openHeadsManagerModal;
    $('manageHeadsBtn').onclick = openHeadsManagerModal;

    $('exportRows').onclick = () => {
      if (!canExport()) return toast('Export disabled.', true);
      const rows = getFilteredEntries();
      downloadCSV(`Entries_Posting_${localISO(new Date())}.csv`, [
        ['Concern', 'Ledger', 'Date', 'Ref', 'Particulars', 'Group', 'SisterBank', 'Party', 'Debit', 'Credit', 'Narration', 'Posting Head'],
        ...rows.map((r) => [getRowConcern(r), r.ledger, r.date, r.ref, r.part, r.grp, r.sis, r.party, r.dr, r.cr, r.narr, headOf(r)])
      ]);
    };

    $('clearAll').onclick = () => {
      if (!isAdminUser()) return toast('Only admin can clear data.', true);
      openModal('Clear All Entries?', '<p>This will permanently remove all imported transactions from offline storage.</p><div class="row end"><button type="button" class="btn danger-solid" id="confirmClearBtn">Yes, Clear All</button></div>');
      $('confirmClearBtn').onclick = () => requireDeleteAuth('Remove ALL imported entries permanently?', () => {
        state.entries = [];
        persistState();
        closeModal();
        renderEntryView();
        updateHeaderBadges();
        toast('All entries cleared.');
      });
    };

    $('postingAnalysisType').onchange = renderPostingView;
    $('hideZeroHeads').onchange = renderPostingView;
    $('postConcDropBtn').onclick = (e) => { e.stopPropagation(); $('postConcMenu').hidden = !$('postConcMenu').hidden; };
    document.addEventListener('click', (e) => { if ($('postConcDrop') && !$('postConcDrop').contains(e.target)) $('postConcMenu').hidden = true; });
    $('postConcAll').onclick = () => { state.postConcerns = ['ALL']; renderPostingView(); };
    $('postConcNone').onclick = () => { state.postConcerns = []; renderPostingView(); };
    $$('#xferFilterSeg button').forEach((b) => {
      b.onclick = () => {
        $$('#xferFilterSeg button').forEach((x) => x.classList.toggle('on', x === b));
        state.xferFilter = b.dataset.xf;
        renderPostingView();
      };
    });

    $('exportPosting').onclick = () => {
      if (!canExport()) return;
      const rows = getFilteredEntries({ concern: state.postConcerns });
      const map = new Map();
      rows.forEach((r) => {
        const h = headOf(r);
        const cur = map.get(h) || { cnt: 0, dr: 0, cr: 0 };
        cur.cnt++; cur.dr += r.dr || 0; cur.cr += r.cr || 0;
        map.set(h, cur);
      });
      downloadCSV('Head_Posting.csv', [
        ['Posting Head', 'Entries', 'Debit', 'Credit'],
        ...Array.from(map.entries()).map(([h, v]) => [h, v.cnt, v.dr, v.cr])
      ]);
    };

    $('exportPostingAllSheet').onclick = async () => {
      if (!canExport()) return;
      const XLSX = await window.BPASync.ensureXLSX();
      const rows = getFilteredEntries({ concern: state.postConcerns });
      const wb = XLSX.utils.book_new();
      const map = new Map();
      rows.forEach((r) => {
        const h = headOf(r);
        const cur = map.get(h) || { cnt: 0, dr: 0, cr: 0 };
        cur.cnt++; cur.dr += r.dr || 0; cur.cr += r.cr || 0;
        map.set(h, cur);
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Posting Head', 'Entries', 'Debit', 'Credit'], ...Array.from(map.entries()).map(([h, v]) => [h, v.cnt, v.dr, v.cr])]), 'HEAD_SUMMARY');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Date', 'Concern', 'Ledger', 'Particulars', 'Posting Head', 'Debit', 'Credit', 'Narration'], ...rows.map((r) => [r.date, getRowConcern(r), r.ledger, r.part, headOf(r), r.dr, r.cr, r.narr])]), 'ALL_DATA');
      XLSX.writeFile(wb, `All_In_One_Posting_${localISO(new Date())}.xlsx`);
    };

    $('exportXferCross').onclick = () => {
      const list = computeTransferCrossCheck(getFilteredEntries({ concern: state.postConcerns }));
      downloadCSV('Transfer_CrossCheck.csv', [
        ['Type', 'Date', 'From Bank', 'To Bank', 'Amount', 'Status', 'Narration'],
        ...list.map((x) => [x.type, x.date, x.fromBank, x.toBank, x.amount, x.matched ? 'MATCHED' : 'UNMATCHED', x.narr])
      ]);
    };

    ['cSel', 'bSel', 'gSel', 'hideZeroBankHeads'].forEach((id) => { $(id).onchange = () => { state.bankTxPage = 1; renderBankView(); }; });
    $('nSel').addEventListener('input', debounce(() => { state.bankTxPage = 1; renderBankView(); }, 160));
    $('exportBank').onclick = () => {
      const b = $('bSel').value;
      const rows = getFilteredEntries({ concern: $('cSel').value || 'ALL' }).filter((r) => norm(r.ledger) === norm(b));
      downloadCSV(`${b || 'Bank'}_Statement.csv`, [
        ['Date', 'Ref', 'Particulars', 'Posting Head', 'Debit', 'Credit', 'Narration'],
        ...rows.map((r) => [r.date, r.ref, r.part, headOf(r), r.dr, r.cr, r.narr])
      ]);
    };

    $$('#bankMgrSeg button').forEach((b) => { b.onclick = () => { state.bankMgrMode = b.dataset.bm; renderBanksManager(); }; });
    $('bmSearch').addEventListener('input', debounce(renderBanksManager, 150));
    $('addBankProfileBtn').onclick = () => openBankProfileModal();
    $('addConcernBtn').onclick = () => {
      openModal('+ New Concern', `<label>Concern Name<input id="ncName" placeholder="NABIL FEED MILLS LTD"></label><div class="row end" style="margin-top:12px"><button type="button" class="btn" id="ncSave">Add Concern</button></div>`);
      $('ncSave').onclick = () => {
        const name = norm($('ncName').value);
        if (!name) return;
        if (!state.concerns.includes(name)) state.concerns.push(name);
        persistState();
        closeModal();
        renderBanksManager();
        toast('Concern added!');
      };
    };

    $('rcBank').onchange = renderReconSetup;
    $('stFile').onchange = (e) => { if (e.target.files[0]) handleStatementUpload(e.target.files[0]); e.target.value = ''; };
    $('rcRun').onclick = runReconcile;
    $('rcExport').onclick = () => {
      if (!state.reconResult) return;
      const list = state.reconTab === 'unmatchedBook' ? state.reconResult.unmatchedBook : state.reconResult.unmatchedStmt;
      downloadCSV(`Reconcile_${state.reconTab}.csv`, [['Date', 'Description', 'Debit', 'Credit'], ...list.map((r) => [r.date, r.desc, r.dr, r.cr])]);
    };
    $('corrExport').onclick = () => {
      downloadCSV('Correction_Log.csv', [['Logged', 'Bank', 'TxDate', 'Amount', 'Note'], ...state.reconCorr.map((c) => [c.date, c.bank, c.txDate, c.amt, c.note])]);
    };

    $$('#rpScopeSeg button').forEach((b) => { b.onclick = () => { state.rpScope = b.dataset.rpScope; renderReportsView(); }; });
    $('rpConc').onchange = renderReportsView;
    $('rpFrom').onchange = () => { state.periodFrom = $('rpFrom').value; updateReportsKpi(); };
    $('rpTo').onchange = () => { state.periodTo = $('rpTo').value; updateReportsKpi(); };
    $('rpBankSearch').addEventListener('input', debounce(renderReportsView, 150));
    $('rpAll').onclick = () => { $$('[data-rpb]', $('rpBanks')).forEach((c) => { c.checked = true; }); updateReportsKpi(); };
    $('rpNone').onclick = () => { $$('[data-rpb]', $('rpBanks')).forEach((c) => { c.checked = false; }); updateReportsKpi(); };
    $$('[data-qp]').forEach((b) => {
      b.onclick = () => {
        const now = new Date();
        if (b.dataset.qp === 'all') { state.periodFrom = ''; state.periodTo = ''; }
        else if (b.dataset.qp === 'this') {
          const y = now.getFullYear(), m = String(now.getMonth() + 1).padStart(2, '0');
          state.periodFrom = `${y}-${m}-01`;
          state.periodTo = `${y}-${m}-${new Date(y, now.getMonth() + 1, 0).getDate()}`;
        } else {
          const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
          const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0');
          state.periodFrom = `${y}-${m}-01`;
          state.periodTo = `${y}-${m}-${new Date(y, d.getMonth() + 1, 0).getDate()}`;
        }
        renderReportsView();
      };
    });
    $('rpGo').onclick = runReportsExport;

    $$('#sumViewSeg button').forEach((b) => { b.onclick = () => { state.sumMode = b.dataset.sumMode; renderSummaryView(); }; });
    ['sumConcSel', 'sumBankSel', 'sumFrom', 'sumTo', 'sumHideZero'].forEach((id) => { $(id).onchange = renderSummaryView; });

    $('modal').addEventListener('click', (e) => {
      if (e.target === $('modal') && !$('modal').dataset.locked) closeModal();
    });

    window.addEventListener('online', () => {
      if (window.BPASync) window.BPASync.updateBadge('Drive Ready', 'ok');
      updateHeaderBadges();
      if (cloudOn()) queueRemoteSync(1500);
    });
    window.addEventListener('offline', () => {
      if (window.BPASync) window.BPASync.updateBadge('Offline Mode', 'warn');
      updateHeaderBadges();
    });
  }

  /* ================= Backup & Restore (JSON / CSV / Excel) ================= */
  function snapshotForBackup() {
    return { entries: state.entries, banks: state.banks, concerns: state.concerns, heads: state.heads };
  }

  async function jsonBlobFromState(onProgress) {
    const parts = [];
    const list = state.entries;
    const CH = 4000;
    for (let i = 0; i < list.length; i += CH) {
      const end = Math.min(list.length, i + CH);
      parts.push(JSON.stringify(list.slice(i, end)).slice(1, -1));
      if (onProgress) onProgress((end / Math.max(1, list.length)) * 90);
      await yieldMain();
    }
    const head = JSON.stringify({
      app: 'BankPostingAnalyzer', version: BPABackup.FORMAT_VERSION, exportedAt: new Date().toISOString(),
      banks: state.banks, concerns: state.concerns, heads: state.heads, reconCorr: state.reconCorr
    });
    const body = head.slice(0, -1) + ',"entries":[' + parts.filter(Boolean).join(',') + ']}';
    return new Blob([body], { type: 'application/json' });
  }

  async function exportBackup(kind) {
    if (!canExport()) return toast('Export permission disabled.', true);
    const labels = { json: 'JSON Backup', csv: 'CSV Backup', xlsx: 'Excel Backup', setup: 'Setup CSV' };
    const base = `BankPosting_${kind === 'setup' ? 'Setup' : 'Backup'}_${localISO(new Date())}`;
    try {
      await withProgress(`Preparing ${labels[kind]}`, 'BUILDING FILE', async (set) => {
        if (kind === 'json') {
          const blob = await jsonBlobFromState((p) => set(p));
          set(95, 'SAVING FILE');
          saveBlob(blob, base + '.json');
        } else if (kind === 'csv' || kind === 'setup') {
          const csv = await BPABackup.buildCsv(snapshotForBackup(), kind === 'setup' ? 'setup' : 'full', (p) => set(p * 0.9));
          set(95, 'SAVING FILE');
          saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), base + '.csv');
        } else {
          set(3, 'LOADING EXCEL ENGINE');
          const X = await window.BPASync.ensureXLSX();
          const wb = await BPABackup.buildWorkbook(X, snapshotForBackup(), (p) => set(5 + p * 0.8));
          set(88, 'WRITING EXCEL FILE');
          await yieldMain();
          X.writeFile(wb, base + '.xlsx');
        }
      });
      toast(`${labels[kind]} downloaded.`);
    } catch (err) {
      toast('Export failed: ' + (err.message || err), true);
    }
  }

  async function startRestore(file) {
    if (!isAdminUser()) return toast('Only admin can restore a backup.', true);
    const name = (file.name || '').toLowerCase();
    const H = { norm, num, parseDate: parseDateISO };
    let T;
    try {
      T = await withProgress(`Reading ${file.name}`, 'ANALYZING FILE', async (set) => {
        if (name.endsWith('.json')) {
          set(5, 'READING FILE');
          const text = BPABackup.cleanBom(await file.text());
          set(15, 'PARSING JSON');
          await yieldMain();
          const obj = JSON.parse(text);
          set(30, 'CONVERTING');
          return BPABackup.fromJson(obj, H, (p) => set(30 + p * 0.65, 'CONVERTING ROWS'));
        }
        if (name.endsWith('.csv') || name.endsWith('.txt')) {
          set(5, 'READING FILE');
          const text = await file.text();
          set(10, 'READING CSV');
          return BPABackup.parseCsv(text, H, (p) => set(10 + p * 0.85, 'READING CSV'));
        }
        if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
          set(3, 'LOADING EXCEL ENGINE');
          const X = await window.BPASync.ensureXLSX();
          set(10, 'READING FILE');
          const buf = await file.arrayBuffer();
          await yieldMain();
          set(20, 'READING WORKBOOK');
          const wb = X.read(buf, { type: 'array', cellDates: true });
          await yieldMain();
          set(50, 'CONVERTING SHEETS');
          return BPABackup.parseWorkbook(X, wb, H, (p) => set(50 + p * 0.45, 'CONVERTING SHEETS'));
        }
        throw new Error('Use a .json, .csv or .xlsx backup file.');
      });
    } catch (err) {
      return toast('Cannot read this file: ' + (err.message || err), true);
    }
    if (!T || T.notRecognized || !(T.has.entries || T.has.banks || T.has.concerns || T.has.heads)) {
      return toast('Not a Bank Posting backup. For plain statement data use Data Entry -> import.', true);
    }
    showRestorePreview(file, T);
  }

  function showRestorePreview(file, T) {
    const dupIdx = T.has.entries ? BPABackup.findDuplicates(T.entries) : [];
    const bankConcern = new Map((T.has.banks ? T.banks : state.banks).map((b) => [norm(b.ledger), norm(b.concern)]));
    const loose = T.has.entries ? new Set(T.entries.filter((e) => !bankConcern.get(norm(e.ledger))).map((e) => norm(e.ledger))) : new Set();
    const row = (label, inFile, has, cur) => `<tr><td>${label}</td><td class="num">${has ? inFile.toLocaleString() : '-'}</td><td class="num">${cur.toLocaleString()}</td><td>${has ? 'Replace' : 'Keep as is'}</td></tr>`;
    openModal('Restore Backup', `
      <p class="muted" style="margin-top:0">${esc(file.name)}${T.legacy ? ' . older backup format (auto-converted)' : ''}</p>
      <div class="tablewrap"><table>
        <thead><tr><th>Section</th><th class="num">In file</th><th class="num">Now in app</th><th>Action</th></tr></thead>
        <tbody>
          ${row('Entries', T.entries.length, T.has.entries, state.entries.length)}
          ${row('Bank Setup', T.banks.length, T.has.banks, state.banks.length)}
          ${row('Concerns', T.concerns.length, T.has.concerns, state.concerns.length)}
          ${row('Posting Heads', T.heads.length, T.has.heads, state.heads.length)}
        </tbody>
      </table></div>
      ${loose.size ? `<p class="neg" style="font-size:12.5px;margin:10px 0 0">${loose.size} ledger(s) have no concern assigned yet (${esc(Array.from(loose).slice(0, 4).join(', '))}${loose.size > 4 ? ' ...' : ''}). Assign them later in Bank Setup.</p>` : ''}
      ${T.notes.map((n) => `<p class="muted" style="font-size:12.5px;margin:8px 0 0">- ${esc(n)}</p>`).join('')}
      <div style="margin-top:12px;display:grid;gap:8px">
        ${dupIdx.length ? `<label class="checkpill"><input type="checkbox" id="rsDedupe"> Remove ${dupIdx.length.toLocaleString()} exact duplicate entries</label>` : ''}
        ${state.entries.length ? '<label class="checkpill"><input type="checkbox" id="rsSafety" checked> Download my current data (JSON) before restoring</label>' : ''}
      </div>
      <div class="row end" style="margin-top:14px;gap:8px">
        <button type="button" class="btn ghost" id="rsCancel">Cancel</button>
        <button type="button" class="btn" id="rsGo">Restore Now</button>
      </div>
    `, false, true);
    $('rsCancel').onclick = closeModal;
    $('rsGo').onclick = () => applyRestore(T, {
      dedupe: !!($('rsDedupe') && $('rsDedupe').checked),
      safety: !!($('rsSafety') && $('rsSafety').checked),
      dupIdx
    });
  }

  async function applyRestore(T, opts) {
    try {
      await withProgress('Restoring Backup', 'APPLYING', async (set) => {
        if (opts.safety) {
          set(2, 'SAVING SAFETY COPY');
          const blob = await jsonBlobFromState((p) => set(2 + p * 0.1));
          saveBlob(blob, `BankPosting_BeforeRestore_${localISO(new Date())}.json`);
        }
        set(14, 'APPLYING SETUP');
        await yieldMain();
        if (T.has.entries) state.entries = opts.dedupe ? BPABackup.dropIndexes(T.entries, opts.dupIdx) : T.entries;
        if (T.has.banks) state.banks = T.banks;
        if (T.has.concerns) state.concerns = T.concerns.slice();
        state.heads = normalizeHeads(T.has.heads ? T.heads : state.heads);
        for (const b of state.banks) {
          const c = norm(b.concern);
          if (c && !state.concerns.includes(c)) state.concerns.push(c);
        }
        rebuildBankMap();
        await reclassifyAllAsync((p) => set(18 + p * 0.62, 'CLASSIFYING ENTRIES'));
        set(82, 'SAVING TO OFFLINE DB');
        clearTimeout(saveTimer);
        const ok = window.BPASync ? await window.BPASync.dbSet('app_state_v1', getPayload()) : false;
        if (!ok) toast('Restored in memory, but the offline database could not be written.', true);
        set(96, 'FINALIZING');
      });
    } catch (err) {
      return toast('Restore failed: ' + (err.message || err), true);
    }
    state.entryPage = 1;
    state.bankTxPage = 1;
    state.activeConcern = 'ALL';
    state.postConcerns = ['ALL'];
    closeModal();
    renderCurrentView();
    updateHeaderBadges();
    queueRemoteSync(autoSyncDelay());
    toast(`Backup restored: ${state.entries.length.toLocaleString()} entries, ${state.banks.length} banks, ${state.concerns.length} concerns.`);
  }

  async function boot() {
    await loadInitialState();
    bindEvents();
    if (!navigator.onLine && window.BPASync) window.BPASync.updateBadge('Offline Mode', 'warn');
    try { localStorage.removeItem('bpa_session_uid'); } catch (_) {}

    const tok = ssGet(SS_TOK) || '';
    if (!tok) { showLoginModal(); return; }
    state.token = tok;
    try {
      const me = await window.BPASync.remoteCall(state.cloudCfg, tok, 'me', {});
      await enterApp(me.user);
    } catch (err) {
      const msg = String((err && err.message) || err);
      const offline = !navigator.onLine || /fetch|network|Failed|abort|offline|timed|CONNECT|Unexpected|JSON/i.test(msg);
      if (offline && state.cachedUser) {
        toast('Offline - last saved data dekhacchi. Online hole automatic sync hobe.');
        await enterApp(state.cachedUser);
        return;
      }
      state.token = '';
      ssDel(SS_TOK);
      showLoginModal();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
