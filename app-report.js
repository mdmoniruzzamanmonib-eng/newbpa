/*
 * app-report.js — Bank Report (Data Download > Single Excel) builder
 * ----------------------------------------------------------------------------
 * Purono app-er "bank_report" format ei module-e ache. Layout:
 *   Sheet "Summary"
 *     1. <CONCERN> - BANK PAYMENT / DEPOSIT SUMMARY   (bank x head matrix, bank sheet-er total-e formula link)
 *     2. SISTER CONCERN TRANSFER ANALYSIS             (target concern x source bank)
 *     3. INTERBANK ANALYSIS                           (source bank x counterparty bank)
 *   Sheet per bank: row-wise entries, head column (value = amount jekhane head matched), Total row (SUM formula)
 *
 * Input: model (plain object, engine buildReportModel() theke ashe)
 *   model = {
 *     mode: 'debit' | 'credit',
 *     concernTitle: 'ALL CONCERN',
 *     periodText: 'All Time data',
 *     heads: ['CASH WITHDRAW', ...],               // active head names (order fixed)
 *     banks: [{ ledger, fullName, acNo, concerns,  // one per bank sheet
 *               rows: [{ date:'YYYY-MM-DD', ledger, ref, part, grp, narr, amt, head }] }],
 *     sisPairs: [{ target, source, amt }],         // Sister concern transfer
 *     ibPairs:  [{ source, target, amt }]          // Interbank transfer
 *   }
 *
 * ExcelJS (CDN) dorkar. buildWorkbook(ExcelJS, model) -> Workbook.
 */
(function (global) {
  'use strict';

  const NUMFMT = '#,##0.00;(#,##0.00);"-"';
  // Bank sheet column positions (1-based). Summary-r formula ei HEAD0-er upor depend kore.
  const HEAD0 = 10;

  const thin = (argb) => ({
    top: { style: 'thin', color: { argb } }, bottom: { style: 'thin', color: { argb } },
    left: { style: 'thin', color: { argb } }, right: { style: 'thin', color: { argb } }
  });

  function xlCol(n) {
    let s = '';
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  const qn = (n) => "'" + String(n).replace(/'/g, "''") + "'";
  const safeName = (s) => String(s).replace(/[\\\/?*\[\]:"<>|]+/g, '_').trim() || 'bank';
  const money = (n) => Number(n) || 0;

  function uniqueSheetName(name, used) {
    const base = safeName(name).slice(0, 28);
    let n = base, i = 2;
    while (used.has(n.toUpperCase())) { n = base + ' ' + i; i++; }
    used.add(n.toUpperCase());
    return n;
  }

  function toDate(v) {
    if (!v) return null;
    if (v instanceof Date) return v;
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(v);
    return isNaN(d) ? null : d;
  }

  /* ---------- per-bank sheet ---------- */
  function addBankSheet(wb, name, bank, b, heads, model) {
    const isCredit = model.mode === 'credit';
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4 }] });
    const B = thin('FF94A3B8');
    const amtTitle = isCredit ? 'Credit / Deposit (Total)' : 'Debit (Total)';
    const cols = ['Date', 'Ledger', 'Ref', 'Particulars', 'Group', 'Sister Conc Bank Name', 'Party Name', 'Narration / Remark', amtTitle, ...heads];

    ws.getCell('A1').value = `Bank: ${b.fullName ? `${b.fullName} (${bank})` : bank}${b.acNo ? ` · A/C: ${b.acNo}` : ''}`;
    ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF00355F' } };
    ws.getCell('A2').value = `Concern: ${b.concerns || '—'} · Period: ${model.periodText} · Mode: ${isCredit ? 'Credit Analysis' : 'Debit Analysis'}`;
    ws.getCell('A2').font = { italic: true, color: { argb: 'FF42474F' } };

    const hr = 4, head = ws.getRow(hr);
    cols.forEach((t, i) => { const cell = head.getCell(i + 1); cell.value = t; cell.border = B; });
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00355F' } };
    head.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
    head.height = 44;
    cols.forEach((_, i) => { ws.getColumn(i + 1).width = i === 0 ? 13 : i === 7 ? 38 : i < 7 ? 22 : 16; });

    const rows = b.rows || [];
    const r0 = hr + 1;
    if (!rows.length) {
      ws.getCell(`A${r0}`).value = 'No entries found in this period';
      for (let c = 1; c <= cols.length; c++) ws.getRow(r0).getCell(c).border = B;
    }
    rows.forEach((r, i) => {
      const row = ws.getRow(r0 + i);
      row.getCell(1).value = toDate(r.date) || String(r.date || '');
      row.getCell(1).numFmt = 'dd-mmm-yyyy';
      row.getCell(2).value = r.ledger;
      row.getCell(3).value = r.ref;
      row.getCell(4).value = r.part;
      row.getCell(5).value = r.grp;
      row.getCell(6).value = r.sis || '';
      row.getCell(7).value = r.party || '';
      row.getCell(8).value = r.narr || '';
      row.getCell(8).alignment = { wrapText: true, vertical: 'top' };
      row.getCell(9).value = money(r.amt);
      heads.forEach((h, j) => { if (r.head === h) row.getCell(HEAD0 + j).value = money(r.amt); });
      for (let c = 1; c <= cols.length; c++) {
        if (c >= 9) row.getCell(c).numFmt = NUMFMT;
        row.getCell(c).border = B;
      }
    });

    const tr = r0 + Math.max(rows.length, 1);
    const tot = ws.getRow(tr);
    tot.getCell(1).value = 'Total';
    const headSum = heads.map((h) => rows.reduce((a, r) => a + (r.head === h ? money(r.amt) : 0), 0));
    const amtSum = rows.reduce((a, r) => a + money(r.amt), 0);
    [9, ...heads.map((_, j) => HEAD0 + j)].forEach((c) => {
      const L = xlCol(c);
      const res = c === 9 ? amtSum : headSum[c - HEAD0];
      tot.getCell(c).value = { formula: `SUM(${L}${r0}:${L}${tr - 1})`, result: res };
      tot.getCell(c).numFmt = NUMFMT;
    });
    tot.font = { bold: true, size: 12 };
    for (let c = 1; c <= cols.length; c++) {
      tot.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD2E4FF' } };
      tot.getCell(c).border = {
        top: { style: 'medium' }, bottom: { style: 'double' },
        left: { style: 'thin', color: { argb: 'FF94A3B8' } }, right: { style: 'thin', color: { argb: 'FF94A3B8' } }
      };
    }
    return { name, bank, acNo: b.acNo || '', tr, headSum, total: amtSum };
  }

  /* ---------- Summary sheet ---------- */
  function fillSummary(ws, infos, heads, model) {
    const isCredit = model.mode === 'credit';
    const modeTitle = isCredit ? 'BANK DEPOSIT SUMMARY' : 'BANK PAYMENT SUMMARY';
    const totLabel = isCredit ? 'Total Deposit' : 'Total Payment';
    const T = thin('FFCBD5E1');
    const s1Cols = 4 + heads.length;
    let r = 0;

    // Title
    ws.mergeCells(1, 1, 1, s1Cols);
    ws.getCell(1, 1).value = `${String(model.concernTitle || 'ALL CONCERN').toUpperCase()} - ${modeTitle}`;
    ws.getCell(1, 1).font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
    ws.getCell(1, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    ws.getCell(1, 1).alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(1).height = 26;

    ws.mergeCells(2, 1, 2, s1Cols);
    ws.getCell(2, 1).value = `PERIOD: ${String(model.periodText).toUpperCase()} · MODE: ${isCredit ? 'CREDIT ANALYSIS' : 'DEBIT ANALYSIS'}`;
    ws.getCell(2, 1).font = { italic: true, bold: true, size: 10, color: { argb: 'FF1E293B' } };
    ws.getCell(2, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    ws.getCell(2, 1).alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(2).height = 20;

    // Section 1: bank x head
    const hr1 = 3, h1 = ws.getRow(hr1);
    ['SL No', 'Bank Name', 'Accounts No.', ...heads, totLabel].forEach((t, i) => {
      const cell = h1.getCell(i + 1);
      cell.value = t;
      cell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E2F3' } };
      cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
      cell.border = T;
    });
    h1.height = 38;
    ws.getColumn(1).width = 7;
    ws.getColumn(2).width = 32;
    ws.getColumn(3).width = 22;
    for (let c = 4; c <= s1Cols; c++) ws.getColumn(c).width = 17;

    r = hr1 + 1;
    const r1Start = r;
    infos.forEach((x, idx) => {
      const row = ws.getRow(r);
      const c1 = row.getCell(1); c1.value = idx + 1; c1.alignment = { horizontal: 'center' }; c1.border = T;
      const c2 = row.getCell(2);
      c2.value = { text: x.bank, hyperlink: `#${qn(x.name)}!A1` };
      c2.font = { color: { argb: 'FF0055AA' }, underline: true, bold: true }; c2.border = T;
      const c3 = row.getCell(3);
      c3.value = { text: x.acNo || x.bank, hyperlink: `#${qn(x.name)}!A1` }; c3.border = T;
      heads.forEach((_, j) => {
        const cell = row.getCell(4 + j);
        cell.value = { formula: `${qn(x.name)}!${xlCol(HEAD0 + j)}${x.tr}`, result: x.headSum[j] };
        cell.numFmt = NUMFMT; cell.border = T;
      });
      const tc = row.getCell(s1Cols);
      tc.value = { formula: `${qn(x.name)}!G${x.tr}`, result: x.total };
      tc.numFmt = NUMFMT; tc.font = { bold: true }; tc.border = T;
      r++;
    });
    const tr1 = r, tot1 = ws.getRow(tr1);
    tot1.getCell(2).value = totLabel;
    for (let c = 1; c <= s1Cols; c++) {
      const cell = tot1.getCell(c);
      if (c >= 4) {
        const L = xlCol(c);
        const res = c === s1Cols
          ? infos.reduce((a, x) => a + x.total, 0)
          : infos.reduce((a, x) => a + x.headSum[c - 4], 0);
        cell.value = { formula: `SUM(${L}${r1Start}:${L}${tr1 - 1})`, result: res };
        cell.numFmt = NUMFMT;
      }
      cell.font = { bold: true, size: 11 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD2E4FF' } };
      cell.border = { top: { style: 'medium' }, bottom: { style: 'double' }, left: T.left, right: T.right };
    }
    r += 2;

    // Generic matrix section (bank rows x colNames) — Sister + Interbank
    // opt.leadTotal: bank name-er pashe "Total Transfer" column (bank-wise total) — sister section-e lage
    const writeMatrix = (bannerTitle, hdrColor, colNames, valuesFn, opt = {}) => {
      const lead = !!opt.leadTotal;
      const off = lead ? 1 : 0;
      const first = 4 + off;                 // first concern column
      const n = colNames.length;
      const nCols = first + n;               // last column = row Total
      const lastConc = xlCol(first + n - 1);
      ws.mergeCells(r, 1, r, nCols);
      const bCell = ws.getCell(r, 1);
      bCell.value = bannerTitle;
      bCell.font = { bold: true, size: 12, color: { argb: 'FF0F172A' } };
      bCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      bCell.alignment = { vertical: 'middle', horizontal: 'left' };
      ws.getRow(r).height = 22;
      r++;

      const hr = r, hRow = ws.getRow(hr);
      const heads = ['SL No', 'Bank Name', 'Accounts No.', ...(lead ? ['Total Transfer'] : []), ...colNames, 'Total'];
      heads.forEach((t, i) => {
        const cell = hRow.getCell(i + 1);
        cell.value = t;
        cell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hdrColor } };
        cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
        cell.border = T;
      });
      hRow.height = 34;
      r++;

      const rStart = r;
      const colTotals = colNames.map(() => 0);
      let grand = 0;
      infos.forEach((x, idx) => {
        const row = ws.getRow(r);
        const vals = valuesFn(x);
        const rowTot = vals.reduce((a, v) => a + v, 0);
        grand += rowTot;
        const c1 = row.getCell(1); c1.value = idx + 1; c1.alignment = { horizontal: 'center' }; c1.border = T;
        const c2 = row.getCell(2);
        c2.value = { text: x.bank, hyperlink: `#${qn(x.name)}!A1` };
        c2.font = { color: { argb: 'FF0055AA' }, underline: true, bold: true }; c2.border = T;
        const c3 = row.getCell(3);
        c3.value = { text: x.acNo || x.bank, hyperlink: `#${qn(x.name)}!A1` }; c3.border = T;
        if (lead) {
          const lc = row.getCell(4);
          lc.value = n ? { formula: `SUM(${xlCol(first)}${r}:${lastConc}${r})`, result: rowTot } : 0;
          lc.numFmt = NUMFMT; lc.font = { bold: true }; lc.border = T;
        }
        vals.forEach((v, j) => {
          colTotals[j] += v;
          const cell = row.getCell(first + j);
          cell.value = v || 0; cell.numFmt = NUMFMT; cell.border = T;
        });
        const tc = row.getCell(nCols);
        tc.value = n ? { formula: `SUM(${xlCol(first)}${r}:${lastConc}${r})`, result: rowTot } : 0;
        tc.numFmt = NUMFMT; tc.font = { bold: true }; tc.border = T;
        r++;
      });
      const tr = r, totRow = ws.getRow(tr);
      totRow.getCell(2).value = `Total (${bannerTitle})`;
      for (let c = 1; c <= nCols; c++) {
        const cell = totRow.getCell(c);
        if (c >= 4) {
          const L = xlCol(c);
          let res;
          if (c === nCols) res = grand;
          else if (lead && c === 4) res = grand;
          else res = colTotals[c - first];
          cell.value = { formula: `SUM(${L}${rStart}:${L}${tr - 1})`, result: res };
          cell.numFmt = NUMFMT;
        }
        cell.font = { bold: true, size: 11 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hdrColor } };
        cell.border = { top: { style: 'medium' }, bottom: { style: 'double' }, left: T.left, right: T.right };
      }
      r += 2;
    };

    // Section 2: Sister concern transfer — rows = target concern (total-desc), cols = source bank
    const sisTotals = new Map();
    const sisCell = new Map(); // target -> Map(source -> amt)
    (model.sisPairs || []).forEach((p) => {
      sisTotals.set(p.target, (sisTotals.get(p.target) || 0) + p.amt);
      if (!sisCell.has(p.target)) sisCell.set(p.target, new Map());
      const m = sisCell.get(p.target);
      m.set(p.source, (m.get(p.source) || 0) + p.amt);
    });
    const sisCols = [...sisTotals.keys()].sort((a, b) => sisTotals.get(b) - sisTotals.get(a));
    writeMatrix('SISTER CONCERN TRANSFER ANALYSIS', 'FFC6EFCE', sisCols,
      (x) => sisCols.map((c) => (sisCell.get(c) && sisCell.get(c).get(x.bank)) || 0), { leadTotal: true });

    // Section 3: Interbank — rows = source bank, cols = counterparty bank (name asc)
    const ibCellMap = new Map();
    const ibColSet = new Set();
    (model.ibPairs || []).forEach((p) => {
      ibColSet.add(p.target);
      if (!ibCellMap.has(p.source)) ibCellMap.set(p.source, new Map());
      const m = ibCellMap.get(p.source);
      m.set(p.target, (m.get(p.target) || 0) + p.amt);
    });
    const ibCols = [...ibColSet].sort();
    writeMatrix('INTERBANK ANALYSIS', 'FFFCE4D6', ibCols,
      (x) => ibCols.map((c) => (ibCellMap.get(x.bank) && ibCellMap.get(x.bank).get(c)) || 0));

    ws.views = [{ state: 'frozen', xSplit: 3, ySplit: hr1 }];
  }

  /* ---------- workbook ---------- */
  async function buildWorkbook(ExcelJS, model) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Bank Posting Analyzer';
    wb.created = new Date();
    const sum = wb.addWorksheet('Summary');
    const used = new Set(['SUMMARY']);
    const heads = model.heads || [];
    const infos = (model.banks || []).map((b) => {
      const name = uniqueSheetName(b.ledger, used);
      return addBankSheet(wb, name, b.ledger, b, heads, model);
    });
    fillSummary(sum, infos, heads, model);
    sanitizeWorkbook(wb);
    return wb;
  }

  /* ---------- plain English text only ----------
     Every text cell is cleaned: non-breaking / special spaces -> normal space,
     dashes and curly quotes -> plain ASCII, the "·" separator -> "|",
     line breaks and tabs -> space, any remaining non-ASCII (e.g. Bangla) removed.
     Numbers, dates and formulas are not touched. */
  function cleanText(s) {
    return String(s)
      .replace(/[–—−]/g, '-')
      .replace(/[‘’′]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/·/g, '|')
      .replace(/[\r\n\t\v\f]+/g, ' ')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/ {2,}/g, ' ')
      .trim();
  }
  function sanitizeWorkbook(wb) {
    wb.eachSheet((ws) => {
      ws.eachRow({ includeEmpty: false }, (row) => {
        row.eachCell({ includeEmpty: false }, (cell) => {
          const v = cell.value;
          if (typeof v === 'string') cell.value = cleanText(v);
          else if (v && typeof v === 'object' && typeof v.text === 'string' && !v.formula) cell.value = { ...v, text: cleanText(v.text) };
        });
      });
    });
  }

  global.BPAReport = { buildWorkbook, NUMFMT };
})(typeof window !== 'undefined' ? window : globalThis);
