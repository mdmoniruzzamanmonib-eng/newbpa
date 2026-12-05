/*
 * bank-rules.js - Bank Posting Analyzer: auto-posting rules (single source of truth)
 * ----------------------------------------------------------------------------
 * Ei file-e thakche:
 *   1. DEBIT heads  (Bank Payment / Outflow)  - auto rule (fn)
 *   2. CREDIT heads (Bank Deposit / Inflow)   - auto rule (fn), jegulo rule nei
 *      segulo keyword diye Edit / Add Heads modal theke set kora jay
 *   3. Transfer classifier (interbank / sister_prop / sister_company)
 *
 * Engine (app-engine.js) ei rules-gulo use kore. Ekta row-er jonno engine
 * EK-ti head pick kore (prothom matching head, list-er order onujayi), jate
 * head-wise total ar AD/CTOT total double-count na hoy.
 *
 * Row shape (app-engine.js-er data):
 *   { ledger, date, ref, part, grp, grpType, sis, party, narr, dr, cr, manualHead? }
 *
 * ctx (engine-er theke ashe):
 *   ctx.bankKey(row)              -> source bank ledger (UPPERCASE)
 *   ctx.concernsOf(key)           -> string[]  (e.g. ["NABIL GROUP"]) ; ["Unassigned"] default
 *   ctx.findCounterpartyBank(row) -> counterparty bank ledger | null
 *   ctx.concerns                  -> string[]  known concern names
 */
(function (global) {
  "use strict";

  /* ---------- helpers ---------- */
  const N = (s) => String(s == null ? "" : s).trim().toUpperCase();
  const IN = (v, list) => list.map(N).includes(N(v));

  /* ---------- 1. Transfer classifier ---------- */
  // Return: "interbank" | "sister_prop" | "sister_company" | null
  function _classifyTransfer(r, ctx) {
    const g = N(r.grp);
    const sis = N(r.sis);
    const txt = N(`${r.sis || ""} ${r.part || ""} ${r.narr || ""}`);

    const target = ctx.findCounterpartyBank(r);
    const isSisGrp =
      /SISTER\s*CONCERN|SISTER\s*COMP|INTER\s*COMP/.test(g) || /SISTER\s*CONCERN/.test(txt);
    const isBankGrp =
      g === "CASH AT BANK" || /INTER\s*BANK/.test(g) || /INTER\s*BANK/.test(txt);

    const srcC = ctx.concernsOf(ctx.bankKey(r)).filter((c) => c && c !== "Unassigned");
    const otherConcHit =
      srcC.length > 0 &&
      ctx.concerns.some((c) => c && c !== "Unassigned" && !srcC.includes(c) && txt.includes(N(c)));

    const txWord =
      /\b(TRANSFER|TRF|TRNSFR|JOMA|DEPOSIT|PAID|PAY|PAYMENT|REMIT)\b|THEKE|TE\s+JOMA|KE\s+PAY/.test(txt);

    const isTxGroup = isBankGrp || isSisGrp || !!sis || otherConcHit || (!!target && txWord);
    if (!isTxGroup) return null;

    if (target) {
      const tgtC = ctx.concernsOf(target).filter((c) => c && c !== "Unassigned");
      if (srcC.length && tgtC.length) {
        if (srcC.some((c) => tgtC.includes(c))) return "interbank";
        if (g === "SISTER CONCERN BALANCE" || txt.includes("PROPRIETOR")) return "sister_prop";
        return "sister_company";
      }
    }
    if (isBankGrp) return "interbank";
    if (isSisGrp || otherConcHit || !!sis) {
      return g === "SISTER CONCERN BALANCE" || txt.includes("PROPRIETOR") ? "sister_prop" : "sister_company";
    }
    return null;
  }

  // ctx.memo (WeakMap) thakle, ek row-er transfer result ekbar-i hisab hoy
  function classifyTransfer(r, ctx) {
    const memo = ctx && ctx.memo;
    if (!memo) return _classifyTransfer(r, ctx);
    if (memo.has(r)) return memo.get(r);
    const v = _classifyTransfer(r, ctx);
    memo.set(r, v);
    return v;
  }

  /* Debit transfer: DEBIT_Analysis_MAPPING.xlsx onujayi group-based (concern lookup lage na).
     CASH AT BANK / INTER BANK -> interbank, SISTER CONCERN BALANCE -> proprietorship. */
  function classifyDebitTransfer(r) {
    const g = N(r.grp);
    if (g === "SISTER CONCERN BALANCE") return "sister_prop";
    if (g === "CASH AT BANK" || /INTER\s*BANK/.test(g)) return "interbank";
    if (/SISTER\s*COMP|INTER\s*COMP/.test(g)) return "sister_company";
    return null;
  }

  /* ---------- 2. DEBIT heads (Bank Payment) ---------- */
  // Order matters: prothom matching head-i pick hoy.
  const DEBIT_HEADS = [
    { c: "L",  n: "Opening Balance",            fn: (r) => N(r.part) === "OPENING BALANCE" },
    { c: "M",  n: "Cash Withdraw",              fn: (r) => N(r.grp) === "CASH IN HAND" },
    { c: "N",  n: "Interbank Transfer",         fn: (r) => classifyDebitTransfer(r) === "interbank" },
    { c: "O",  n: "Sister Concern Transfer- Proprietorship", fn: (r) => classifyDebitTransfer(r) === "sister_prop" },
    { c: "P",  n: "Sister Concern Transfer- Company",        fn: (r) => classifyDebitTransfer(r) === "sister_company" },
    { c: "Q",  n: "Bank Loan Payment",
      fn: (r) => IN(r.grp, [
        "MURABAHA TR (SIBL)-SHIMUL", "MURABAHA TR (IBBL)-SHIMUL", "MURABAHA TR (IBBL)-NATI",
        "MURABAHA TR (FSIBL)-SHIMUL", "LONG TERM LOAN", "SHORT TERM LOAN FROM (SIBL)",
        "SHORT TERM LOAN FROM IBBL", "SHORT TERM LOAN FROM PREMIER BANK", "BAI-MUAZZAL(SIBL)-FEED",
        "MURABAHA TR (IBBL)", "SHORT TERM LOAN FROM CBL",
      ]) },
    { c: "R",  n: "Sundry Investment",          fn: (r) => N(r.grp) === "INVESTMENT IN OTHERS" },
    { c: "S",  n: "Share Investment",           fn: (r) => N(r.grp) === "INVESTMENT IN SHARE MARKET" },
    { c: "T",  n: "FDR Investment",             fn: (r) => N(r.grp) === "INVESTMENT IN FDR" },
    { c: "U",  n: "Advance Against Expenses",
      fn: (r) =>
        IN(r.grp, ["ADVANCE AGAINST L/C", "SUNDRY ADVANCES"]) ||
        (N(r.grp) === "OTHERS ADVANCE" && N(r.part) !== "ADVANCE INCOME TAX") },
    { c: "V",  n: "Advance Income Tax",
      fn: (r) => N(r.grp) === "OTHERS ADVANCE" && N(r.part) === "ADVANCE INCOME TAX" },
    { c: "W",  n: "Tax Exp",
      fn: (r) => N(r.grp) === "OFFICE & ADMINISTRATIVE EXPENSES" && N(r.part) === "TAX EXPENSES" },
    { c: "X",  n: "Vat Exp",                    fn: (r) => IN(r.part, ["VAT EXPENSES", "VAT EXP"]) },
    { c: "Y",  n: "Bank Charge",
      fn: (r) => N(r.grp) === "FINANCIAL EXPENSES" && N(r.part) === "BANK CHARGE" },
    { c: "Z",  n: "Interest Expenses",
      fn: (r) => N(r.grp) === "FINANCIAL EXPENSES" && N(r.part) === "INTEREST EXPENSES" },
    { c: "AA", n: "Wrongly Posted",
      fn: (r) => !!r.wronglyPosted || N(r.part).includes("WRONGLY POSTED") || N(r.grp).includes("WRONGLY POSTED") },
    { c: "AB", n: "Total Party Payment",   // source-e "Toal Party Patyment" chhilo (typo) - thik kora holo
      fn: (r) =>
        IN(r.grp, [
          "ACCRUED EXPENSES", "ACCOUNTS PAYABLE", "SELLING & DISTRIBUTION EXPENSES",
          "OFFICE & ADMINISTRATIVE EXPENSES", "NONCURRENT ASSETS", "LAND DEVELOPMENT-PRANTIK ABASIK",
          "ACCOUNTS RECEIVABLE", "OTHER DIRECT EXPENSES",
        ]) && !IN(r.part, ["TAX EXPENSES", "ADVANCE INCOME TAX", "VAT EXPENSES", "VAT EXP"]) },
    { c: "AC", n: "Others Expenses",           fn: (r) => N(r.grp) === "CAPITAL ACCOUNT" },
  ];

  /* ---------- 3. CREDIT heads (Bank Deposit) ---------- */
  // Auto rule shudhu ei 4-ti-te ache; baki gulo keyword/manual diye set korte hoy.
  const CREDIT_HEADS = [
    { c: "CL1",  n: "Opening Amount" },
    { c: "CL2",  n: "Cash Deposit" },
    { c: "CL3",  n: "Interbank Transfer",                  fn: (r, x) => classifyTransfer(r, x) === "interbank" },
    { c: "CL4",  n: "Sister Comp Transfer- Proprietorship", fn: (r, x) => classifyTransfer(r, x) === "sister_prop" },
    { c: "CL5",  n: "Sister Comp Transfer- Company",       fn: (r, x) => classifyTransfer(r, x) === "sister_company" },
    { c: "CL6",  n: "Bank Loan Received" },
    { c: "CL7",  n: "Share Encashment" },
    { c: "CL8",  n: "FDR Encashment" },
    { c: "CL9",  n: "Dividend Profit" },
    { c: "CL10", n: "Bond Profit" },
    { c: "CL11", n: "Bank Profit" },
    { c: "CL12", n: "Other Income" },
    { c: "CL13", n: "Paid Up Capital" },
    { c: "CL14", n: "LC Refund & Other Adv" },
    { c: "CL15", n: "Insurance Refund" },
    { c: "CL16", n: "Wrongly Posted", fn: (r) => !!r.wronglyPosted || N(r.part).includes("WRONGLY POSTED") || N(r.grp).includes("WRONGLY POSTED") },
    { c: "CL17", n: "Remuneration" },
    { c: "CL18", n: "House Property" },
    { c: "CL19", n: "Other Concern Deposit" },
    { c: "CL20", n: "Own Concern Deposit" },
  ];

  // rule-id -> {fn}. Engine head id: "d_<code>" (debit) / "c_<code>" (credit)
  const RULE_BY_ID = {};
  DEBIT_HEADS.forEach((d) => { if (d.fn) RULE_BY_ID["d_" + d.c] = d.fn; });
  CREDIT_HEADS.forEach((d) => { if (d.fn) RULE_BY_ID["c_" + d.c] = d.fn; });

  /* ---------- 5. Expense detail (DEBIT_Analysis_MAPPING.xlsx: 30-137 column) ---------- */
  // Expense row-er Particulars ei list-er kono ekta naam hole oi detail head pabe.
  const EXPENSE_DETAILS = [
    { g: "COST OF SALES", n: "COST OF GOODS SOLD" },
    { g: "COST OF SALES", n: "CRUSHING EXPENSE" },
    { g: "COST OF SALES", n: "INVENTORY RETURN" },
    { g: "COST OF SALES", n: "WEIGHT GAIN" },
    { g: "FINANCIAL EXPENSES", n: "BANK CHARGE" },
    { g: "FINANCIAL EXPENSES", n: "EXCHANGE GAIN" },
    { g: "FINANCIAL EXPENSES", n: "EXCHANGE LOSS" },
    { g: "FINANCIAL EXPENSES", n: "INTEREST EXPENSES" },
    { g: "FINANCIAL EXPENSES", n: "INTEREST INCOME" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "AUDIT FEE" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "COMPUTER ACCESSORIES" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "CONSULTENCY FEE-A" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "CONVEYANCE EXPENSES-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "COOKERIES ITEM" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "CREDIT RATING EXPENSES" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "DONATION & SUBSCRIPTIONS-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "DONATION EXPENSES (E)" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "DONATION EXPENSES (E)-2026" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "DRESS & WEAR-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "ELECTRIC GOODS EXPENSE-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "ELECTRICITY BILL-A" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "EMPLOYEE WELFARE EXPENSE" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "ENTERTAINMENT-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "FEES FINE PENALTY & OTHER EXPENSES" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "FESTIVAL BONUS-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "FUEL & LUBRICANT-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "GARDENING EXPENSE-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "GAS BILL- HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "GULSHAN FLAT (B-4) EXPENSES" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "HAJJ EXPENSE" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "HEALTH FUND" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "HOTEL RENT" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "HOUSE RENT EXPENSES-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "LEGAL EXPENSES" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "LICENCE & RENEWEAL" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "MAINTENANCE CHARGE OF ERP ORANGE SOFTWARE" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "MAINTENANCE CHARGE OF HRM SOFTWARE" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "MANAGEMENT EXPENSES" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "MEDICAL ALLOWANCE" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "MOBILE AND INTERNET BILL-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "OFFICE KITCHEN & PANTRY SUPPLIES" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "OFFICE RENT EXPENSE" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "OTHERS EXPENSES-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "POSTAGE AND COURIER-A" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "PRINTING AND STATIONARY-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "REPAIR & MAINTAINANCE EXPENSES-HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "REPAIR & MAINTENANCE VEHICLE HO" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "REPAIR & MAINTENANCE-VEHICLE" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "RJSC CHARGE" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "SALARY AND ALLOWANCE-A" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "SECURITY SERVICE EXP" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "TAX EXPENSES" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "TOUR AND TRAVELLING -A" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "TRACKING EXPENSE ( EMPLOYEE & VEHICLE)" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "TRAINING" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "VAT EXPENSES" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "WASH & CLEAN" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "WATER BILL" },
    { g: "OFFICE & ADMINISTRATIVE EXPENSES", n: "ZAKAT" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "ADVERTISEMENT EXPENSE" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "BROKER COMMISSION, MARSHA CAPITAL-(VG)" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "CAR PARKING" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "CARRIAGE OUTWARD" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "DISCOUNT & OTHER EXPENSE" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "PROMOTIONAL EXPENSE" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "SALARY AND ALLOWANCE-SD" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "SALES COMMISSION" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "SALES DISCOUNT" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "SALES INCENTIVE" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "SAMPLING & FREE DISTRIBUTION EXP." },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "TA/DA-SD" },
    { g: "SELLING & DISTRIBUTION EXPENSES", n: "TENDER COST" },
    { g: "OTHER DIRECT EXPENSES", n: "BAG PPURCHASE-F" },
    { g: "OTHER DIRECT EXPENSES", n: "CARRIAGE INWARD" },
    { g: "OTHER DIRECT EXPENSES", n: "CONVEYANCE EXPENSES-F" },
    { g: "OTHER DIRECT EXPENSES", n: "COST OF PACKING" },
    { g: "OTHER DIRECT EXPENSES", n: "ELECTRIC GOODS EXPENSE-F" },
    { g: "OTHER DIRECT EXPENSES", n: "ELERTRICITY BILL-F" },
    { g: "OTHER DIRECT EXPENSES", n: "ENTERTAINMENT-F" },
    { g: "OTHER DIRECT EXPENSES", n: "ESCORT ALLOWANCE" },
    { g: "OTHER DIRECT EXPENSES", n: "FESTIVAL BONUS-F" },
    { g: "OTHER DIRECT EXPENSES", n: "FUEL & LUBRICANT-F" },
    { g: "OTHER DIRECT EXPENSES", n: "GODOWN RENT EXPENSES" },
    { g: "OTHER DIRECT EXPENSES", n: "HARDWARE GOODS-F" },
    { g: "OTHER DIRECT EXPENSES", n: "HOUSE RENT EXPENSES-(LABOR)" },
    { g: "OTHER DIRECT EXPENSES", n: "HOUSEHOLD ITEM PURCHASE" },
    { g: "OTHER DIRECT EXPENSES", n: "IFTER EXPENSES-F" },
    { g: "OTHER DIRECT EXPENSES", n: "IMPORT PERMISSION (IP) EXPENSES" },
    { g: "OTHER DIRECT EXPENSES", n: "INSURANCE EXPENSES" },
    { g: "OTHER DIRECT EXPENSES", n: "LABOUR EXPENSES" },
    { g: "OTHER DIRECT EXPENSES", n: "LC CANCEL EXPENSES" },
    { g: "OTHER DIRECT EXPENSES", n: "LC EXPENSES" },
    { g: "OTHER DIRECT EXPENSES", n: "MEDICAL EXPENSES-F" },
    { g: "OTHER DIRECT EXPENSES", n: "MISCELLANEOUS EXPENSES" },
    { g: "OTHER DIRECT EXPENSES", n: "OTHERS EXPENSES-F" },
    { g: "OTHER DIRECT EXPENSES", n: "OVERTIME ALLOWANCE-F" },
    { g: "OTHER DIRECT EXPENSES", n: "PACKING EXPENSES" },
    { g: "OTHER DIRECT EXPENSES", n: "PESTICIDE" },
    { g: "OTHER DIRECT EXPENSES", n: "POLYTHEN PURCHASE" },
    { g: "OTHER DIRECT EXPENSES", n: "PRINTING AND STATIONARY-F" },
    { g: "OTHER DIRECT EXPENSES", n: "REPAIR & MAINTAINANCE EXPENSES-F" },
    { g: "OTHER DIRECT EXPENSES", n: "SALARY AND ALLOWANCE-F" },
    { g: "OTHER DIRECT EXPENSES", n: "SCALE EXPENSES" },
    { g: "OTHER DIRECT EXPENSES", n: "STORAGE & SPARES PARTS-F" },
    { g: "OTHER DIRECT EXPENSES", n: "SURVEYOR BILL" },
    { g: "OTHER DIRECT EXPENSES", n: "TRIPLE PURCHASE" },
    { g: "INDIRECT EXPENSES", n: "WEIGHT LOSS" },
    { g: "INDIRECT INCOME (EXPENSES)", n: "LIGHTER FREGITH EXPENSE" }
  ];
  const EXPENSE_DETAIL_SET = new Map(EXPENSE_DETAILS.map((d) => [N(d.n), d]));
  function expenseDetailOf(r) {
    const d = EXPENSE_DETAIL_SET.get(N(r.part));
    return d ? { group: d.g, name: d.n } : null;
  }

  /* ---------- 4. Report rules (reference - engine ei onujayi report banay) ---------- */
  const REPORT_RULES = {
    summary: {
      scopes: ["ALL", "CONCERN", "BANK"],
      periodFilter: "date >= from AND date <= to",
      hideZeroRows: true,
      bankSortKey: { debit: "debit total desc", credit: "credit total desc" },
      kpis: ["Entries", "Identified Ledgers", "Bank Debit", "Bank Credit"],
    },
    head_all: { rowKey: "concern", colKey: "head", hideZeroHeads: true, totalRow: true },
    sister_xfer: {
      debitCodes: ["O", "P"], creditCodes: ["CL4", "CL5"], nameRx: "SISTER CONCERN|SISTER COMP",
      row: "targetConcern", sub: "sourceConcern", col: "sourceBank",
    },
    interbank_xfer: {
      debitCodes: ["N"], creditCodes: ["CL3"], nameRx: "INTER BANK",
      row: "sourceBank", sub: "sourceConcern", col: "counterpartyBank",
    },
    other_deposit: {
      mode: "credit", creditCodes: ["CL4", "CL5"], nameRx: "OTHER CONCERN DEPOSIT|SISTER CONC",
      row: "targetConcern", col: "sourceBank",
    },
  };

  const BankRules = {
    EXPENSE_DETAILS,
    expenseDetailOf,
    classifyDebitTransfer,
    DEBIT_HEADS,
    CREDIT_HEADS,
    RULE_BY_ID,
    REPORT_RULES,
    classifyTransfer,
    N,
    IN,
  };

  global.BankRules = BankRules;
  if (typeof module !== "undefined" && module.exports) module.exports = BankRules;
})(typeof window !== "undefined" ? window : globalThis);
