/* Bank Posting Analyzer - Universal Backup / Restore (JSON + CSV + Excel)
   Any one of the three files restores: Entries + Bank Setup + Concern Setup + Posting Heads.
   Also understands the older backup format ({rows, bankProfiles, concerns, heads...}). */
(function (global) {
  'use strict';

  const UNIFIED = ['RECORD', 'ID', 'CONCERN', 'LEDGER', 'DATE', 'REF', 'PARTICULARS', 'GRPTYPE', 'GROUP', 'SISTER', 'PARTY',
    'DEBIT', 'CREDIT', 'NARRATION', 'MANUALHEAD', 'BANKNAME', 'ACNO', 'BRANCH', 'HOLDER', 'HEADNAME', 'HEADGROUP', 'KEYWORDS', 'VALUE'];
  const SHEET_COLS = {
    ENTRIES: ['ID', 'CONCERN', 'LEDGER', 'DATE', 'REF', 'PARTICULARS', 'GRPTYPE', 'GROUP', 'SISTER', 'PARTY', 'DEBIT', 'CREDIT', 'NARRATION', 'MANUALHEAD'],
    BANKS: ['ID', 'LEDGER', 'BANKNAME', 'ACNO', 'BRANCH', 'HOLDER', 'CONCERN'],
    CONCERNS: ['CONCERN'],
    HEADS: ['ID', 'HEADNAME', 'HEADGROUP', 'KEYWORDS']
  };
  const FORMAT_VERSION = 2;

  const tick = () => new Promise((r) => setTimeout(r, 0));
  const cleanBom = (s) => (typeof s === 'string' && s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s);
  let idSeq = 0;
  const newId = (p) => p + Date.now().toString(36) + '_' + (idSeq++).toString(36) + Math.random().toString(36).slice(2, 5);

  function helpers(H) {
    H = H || {};
    return {
      norm: H.norm || ((s) => String(s == null ? '' : s).trim().toUpperCase().replace(/\s+/g, ' ')),
      num: H.num || ((v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[,\s]/g, '')); return Number.isFinite(n) ? n : 0; }),
      date: H.parseDate || ((v) => {
        if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
        const s = String(v == null ? '' : v).trim();
        return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
      })
    };
  }

  /* ---------- CSV writer ---------- */
  function csvCell(v) {
    if (v == null) return '';
    const s = typeof v === 'number' ? String(v) : String(v);
    return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const csvLine = (arr) => arr.map(csvCell).join(',');

  async function buildCsv(st, scope, onProgress) {
    const out = ['\uFEFF' + UNIFIED.join(',')];
    const empty = () => new Array(UNIFIED.length).fill('');
    const ix = {}; UNIFIED.forEach((c, i) => { ix[c] = i; });
    const rec = (type, obj) => {
      const a = empty(); a[0] = type;
      for (const k in obj) if (ix[k] !== undefined) a[ix[k]] = obj[k];
      return csvLine(a);
    };
    const entries = scope === 'setup' ? [] : (st.entries || []);
    out.push(rec('META', { ID: 'BankPostingAnalyzer', VALUE: `v${FORMAT_VERSION} | ${new Date().toISOString()} | entries=${entries.length} banks=${(st.banks || []).length} concerns=${(st.concerns || []).length}` }));
    for (const c of st.concerns || []) out.push(rec('CONCERN', { CONCERN: c }));
    for (const b of st.banks || []) out.push(rec('BANK', { ID: b.id, LEDGER: b.ledger, BANKNAME: b.bankName, ACNO: b.acNo, BRANCH: b.branch, HOLDER: b.holder, CONCERN: b.concern }));
    for (const h of st.heads || []) out.push(rec('HEAD', { ID: h.id, HEADNAME: h.name, HEADGROUP: h.group, KEYWORDS: (h.keywords || []).join('|') }));
    const CH = 10000;
    for (let i = 0; i < entries.length; i += CH) {
      const end = Math.min(entries.length, i + CH);
      for (let j = i; j < end; j++) {
        const r = entries[j];
        out.push(rec('ENTRY', { ID: r.id, CONCERN: r.company, LEDGER: r.ledger, DATE: r.date, REF: r.ref, PARTICULARS: r.part, GRPTYPE: r.grpType, GROUP: r.grp, SISTER: r.sis, PARTY: r.party, DEBIT: r.dr || 0, CREDIT: r.cr || 0, NARRATION: r.narr, MANUALHEAD: r.manualHead }));
      }
      if (onProgress) onProgress(end / Math.max(1, entries.length) * 100);
      await tick();
    }
    return out.join('\r\n');
  }

  /* ---------- CSV parser (RFC-4180: quotes, commas, newlines inside cells) ---------- */
  async function parseCsvText(text, onProgress) {
    text = cleanBom(text);
    const rows = [];
    let row = [], field = '', inQ = false, i = 0;
    const n = text.length, STEP = 1500000;
    while (i < n) {
      const stop = Math.min(n, i + STEP);
      for (; i < stop; i++) {
        const ch = text.charCodeAt(i);
        if (inQ) {
          if (ch === 34) {
            if (text.charCodeAt(i + 1) === 34) { field += '"'; i++; } else inQ = false;
          } else field += text[i];
        } else if (ch === 34) inQ = true;
        else if (ch === 44) { row.push(field); field = ''; }
        else if (ch === 10 || ch === 13) {
          if (ch === 13 && text.charCodeAt(i + 1) === 10) i++;
          row.push(field); field = '';
          if (row.length > 1 || row[0] !== '') rows.push(row);
          row = [];
        } else field += text[i];
      }
      if (onProgress) onProgress(i / n * 100);
      await tick();
    }
    if (field !== '' || row.length) { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row); }
    return rows;
  }

  /* ---------- record -> normalized tables ---------- */
  function newTables() {
    return { entries: [], banks: [], concerns: [], heads: [], has: { entries: false, banks: false, concerns: false, heads: false }, notes: [] };
  }

  function addRecord(type, o, T, h) {
    const g = (k) => (o[k] == null ? '' : o[k]);
    if (type === 'ENTRY') {
      const ledger = h.norm(g('LEDGER'));
      const dr = Math.abs(h.num(g('DEBIT'))), cr = Math.abs(h.num(g('CREDIT')));
      if (!ledger && !dr && !cr) return;
      const e = {
        id: String(g('ID')).trim() || newId('r_'), company: h.norm(g('CONCERN')), ledger: ledger || 'UNSPECIFIED',
        date: h.date(g('DATE')), ref: String(g('REF')).trim(), part: h.norm(g('PARTICULARS')), grpType: h.norm(g('GRPTYPE')),
        grp: h.norm(g('GROUP')), sis: h.norm(g('SISTER')), party: h.norm(g('PARTY')), dr, cr, narr: String(g('NARRATION')).trim()
      };
      const mh = String(g('MANUALHEAD')).trim();
      if (mh) e.manualHead = mh;
      T.entries.push(e); T.has.entries = true;
    } else if (type === 'BANK') {
      const ledger = h.norm(g('LEDGER'));
      if (!ledger) return;
      T.banks.push({ id: String(g('ID')).trim() || newId('bp_'), ledger, bankName: h.norm(g('BANKNAME')), acNo: String(g('ACNO')).trim(), branch: h.norm(g('BRANCH')), holder: h.norm(g('HOLDER')), concern: h.norm(g('CONCERN')) });
      T.has.banks = true;
    } else if (type === 'CONCERN') {
      const c = h.norm(g('CONCERN'));
      if (c && !T.concerns.includes(c)) T.concerns.push(c);
      T.has.concerns = true;
    } else if (type === 'HEAD') {
      const name = String(g('HEADNAME')).trim();
      if (!name) return;
      T.heads.push({ id: String(g('ID')).trim() || newId('h_'), name, group: String(g('HEADGROUP')).trim() || 'OTHER', keywords: String(g('KEYWORDS')).split('|').map((s) => s.trim()).filter(Boolean) });
      T.has.heads = true;
    }
  }

  async function tablesFromCsvRows(rows, h, onProgress) {
    const T = newTables();
    if (!rows.length) return T;
    const head = rows[0].map((c) => String(c).trim().toUpperCase());
    const rc = head.indexOf('RECORD');
    if (rc < 0) { T.notRecognized = true; return T; }
    const CH = 10000;
    for (let s = 1; s < rows.length; s += CH) {
      const end = Math.min(rows.length, s + CH);
      for (let r = s; r < end; r++) {
        const type = String(rows[r][rc]).trim().toUpperCase();
        if (!type || type === 'META') continue;
        const o = {};
        for (let c = 0; c < head.length; c++) if (c !== rc) o[head[c]] = rows[r][c];
        addRecord(type, o, T, h);
      }
      if (onProgress) onProgress(end / rows.length * 100);
      await tick();
    }
    return T;
  }

  async function parseCsv(text, H, onProgress) {
    const h = helpers(H);
    const rows = await parseCsvText(text, (p) => onProgress && onProgress(p * 0.5));
    return tablesFromCsvRows(rows, h, (p) => onProgress && onProgress(50 + p * 0.5));
  }

  /* ---------- Excel ---------- */
  async function buildWorkbook(XLSX, st, onProgress) {
    const wb = XLSX.utils.book_new();
    const entries = st.entries || [];
    const step = (p) => onProgress && onProgress(p);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([SHEET_COLS.CONCERNS].concat((st.concerns || []).map((c) => [c]))), 'CONCERNS'); step(10); await tick();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([SHEET_COLS.BANKS].concat((st.banks || []).map((b) => [b.id, b.ledger, b.bankName, b.acNo, b.branch, b.holder, b.concern]))), 'BANKS'); step(20); await tick();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([SHEET_COLS.HEADS].concat((st.heads || []).map((x) => [x.id, x.name, x.group, (x.keywords || []).join('|')]))), 'HEADS'); step(30); await tick();
    const aoa = [SHEET_COLS.ENTRIES];
    const CH = 15000;
    for (let i = 0; i < entries.length; i += CH) {
      const end = Math.min(entries.length, i + CH);
      for (let j = i; j < end; j++) {
        const r = entries[j];
        aoa.push([r.id, r.company || '', r.ledger, r.date, r.ref, r.part, r.grpType, r.grp, r.sis, r.party, r.dr || 0, r.cr || 0, r.narr, r.manualHead || '']);
      }
      step(30 + end / Math.max(1, entries.length) * 50);
      await tick();
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'ENTRIES'); step(90); await tick();
    return wb;
  }

  async function parseWorkbook(XLSX, wb, H, onProgress) {
    const h = helpers(H);
    const T = newTables();
    const names = wb.SheetNames || [];
    let recognized = false;
    for (let s = 0; s < names.length; s++) {
      const ws = wb.Sheets[names[s]];
      const objs = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (!objs.length) { if (/CONCERN|BANK|HEAD|ENTR/i.test(names[s])) { recognized = true; } continue; }
      const keysUp = Object.keys(objs[0]).map((k) => k.trim().toUpperCase());
      const rows = objs.map((o) => { const u = {}; for (const k in o) u[k.trim().toUpperCase()] = o[k]; return u; });
      let type = null;
      const nm = names[s].toUpperCase();
      if (keysUp.includes('RECORD')) {
        for (const o of rows) { const t = String(o.RECORD).trim().toUpperCase(); if (t && t !== 'META') addRecord(t, o, T, h); }
        recognized = true;
      } else {
        if (nm.includes('ENTR')) type = 'ENTRY'; else if (nm.includes('BANK')) type = 'BANK'; else if (nm.includes('CONCERN')) type = 'CONCERN'; else if (nm.includes('HEAD')) type = 'HEAD';
        if (type) {
          recognized = true;
          const CH = 10000;
          for (let i = 0; i < rows.length; i += CH) {
            const end = Math.min(rows.length, i + CH);
            for (let j = i; j < end; j++) addRecord(type, rows[j], T, h);
            await tick();
          }
        }
      }
      if (onProgress) onProgress((s + 1) / names.length * 100);
    }
    if (!recognized) T.notRecognized = true;
    return T;
  }

  /* ---------- JSON: current format + older format ---------- */
  async function fromJson(obj, H, onProgress) {
    const h = helpers(H);
    const T = newTables();
    if (!obj || typeof obj !== 'object') { T.notRecognized = true; return T; }
    const CH = 3000;

    if (Array.isArray(obj.entries)) {
      for (let i = 0; i < obj.entries.length; i += CH) {
        const end = Math.min(obj.entries.length, i + CH);
        for (let j = i; j < end; j++) {
          const r = obj.entries[j]; if (!r) continue;
          const e = Object.assign({}, r);
          e.id = e.id || newId('r_'); e.dr = Math.abs(h.num(e.dr)); e.cr = Math.abs(h.num(e.cr));
          delete e.head; T.entries.push(e);
        }
        if (onProgress) onProgress(end / obj.entries.length * 90);
        await tick();
      }
      T.has.entries = true;
      if (Array.isArray(obj.banks)) { T.banks = obj.banks.filter((b) => b && b.ledger); T.has.banks = true; }
      if (Array.isArray(obj.concerns)) { T.concerns = obj.concerns.map(h.norm).filter(Boolean); T.has.concerns = true; }
      if (Array.isArray(obj.heads) && obj.heads.length && obj.heads[0] && obj.heads[0].name) { T.heads = obj.heads; T.has.heads = true; }
      else if (Array.isArray(obj.heads) && obj.heads.length) T.notes.push('Heads in this file use an older layout, so your current posting heads were kept.');
      return T;
    }

    if (Array.isArray(obj.rows)) {          /* older backup format */
      T.legacy = true;
      const profs = obj.bankProfiles || {};
      const concernSet = [];
      const addC = (c) => { c = h.norm(c); if (c && !concernSet.includes(c)) concernSet.push(c); };
      (obj.concerns || []).forEach(addC);
      let multi = 0;
      for (const key of Object.keys(profs)) {
        const p = profs[key] || {};
        const cs = Array.isArray(p.concerns) ? p.concerns : (p.concern ? [p.concern] : []);
        if (cs.length > 1) multi++;
        cs.forEach(addC);
        T.banks.push({ id: newId('bp_'), ledger: h.norm(key), bankName: h.norm(p.fullName), acNo: String(p.acctNo || '').trim(), branch: h.norm(p.branch), holder: h.norm(p.holder), concern: h.norm(cs[0] || '') });
      }
      if (multi) T.notes.push(`${multi} bank(s) had more than one concern in the old file; the first one was used.`);
      T.concerns = concernSet; T.has.banks = true; T.has.concerns = true;
      const rows = obj.rows;
      for (let i = 0; i < rows.length; i += CH) {
        const end = Math.min(rows.length, i + CH);
        for (let j = i; j < end; j++) {
          const r = rows[j]; if (!r) continue;
          const ledger = h.norm(r.ledger);
          const dr = Math.abs(h.num(r.amt)), cr = Math.abs(h.num(r.crAmt));
          if (!ledger && !dr && !cr) continue;
          T.entries.push({
            id: newId('r_'), company: '', ledger: ledger || 'UNSPECIFIED', date: h.date(r.date || r.iso), ref: String(r.ref || '').trim(),
            part: h.norm(r.part), grpType: h.norm(r.grpType), grp: h.norm(r.grp), sis: h.norm(r.sis), party: h.norm(r.party), dr, cr, narr: String(r.narr || '').trim()
          });
        }
        if (onProgress) onProgress(end / rows.length * 90);
        await tick();
      }
      T.has.entries = true;
      T.notes.push('Older backup format detected and converted. Posting heads are re-calculated by the current rules, and users / passwords are never restored from a backup.');
      return T;
    }
    T.notRecognized = true;
    return T;
  }

  /* ---------- helpers for the restore preview ---------- */
  function findDuplicates(entries) {
    const seen = new Set(), dupIdx = [];
    for (let i = 0; i < entries.length; i++) {
      const r = entries[i];
      const k = [r.ledger, r.date, r.ref, r.dr, r.cr, r.narr, r.part, r.party].join('\u0001');
      if (seen.has(k)) dupIdx.push(i); else seen.add(k);
    }
    return dupIdx;
  }

  function dropIndexes(entries, idxList) {
    if (!idxList.length) return entries;
    const bad = new Set(idxList);
    return entries.filter((_, i) => !bad.has(i));
  }

  global.BPABackup = { UNIFIED, SHEET_COLS, FORMAT_VERSION, buildCsv, parseCsv, buildWorkbook, parseWorkbook, fromJson, findDuplicates, dropIndexes, cleanBom };
})(typeof window !== 'undefined' ? window : globalThis);

