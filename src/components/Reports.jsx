import React, { useState, useEffect, useCallback, useRef } from "react";
import ExcelJS from "exceljs";
import { saveAs } from "file-saver";
import { I } from "../utils/icons";
import { printFull, printA4 } from "../utils/printMode";
import { supabase } from "../supabase";
import { OUTLETS, SUPPLIERS_LIST } from "../data/seeds";
import { getOutletInventory } from "./staff/S_Inventory";
import { loadOutletOverridesFromDB, resolveOutletPrice } from "./admin/InventoryAdmin";
import { buildHistoryRows } from "./staff/S_PriceHistory";
import {
  getOutlets,
  getSuppliers,
  getSales,
  getSalesRangeStrict,
  getPurchases,
  getReturns,
  getTransfers,
  getExpenses,
  getCashLedger,
  getBankLedger,
  getCapitalLedger,
  getCardLedger,
  getARLedger,
  getAPInvoices,
  getAPPayments,
  getCashBF,
  getBankBF,
  getBankCD,
  getBankBFMonthly,
  getCardBF,
  getCardCD,
  getCashPettyCash,
  getCashCoins,
  getCashPending,
  getCashDifferent,
  getCOA,
  getInventoryMaster,
  getOpeningStock,
  getSupplierBF,   
  setSupplierBF, 
  getSupplierDiff,
  setSupplierDiff, 
   getOwnersCapital,
   setOwnersCapital,
   getPositionLedger,
   POSITION_CATEGORIES, 
   getCrateLedger,
   getEmptyInventoryMaster,
    getEmptyLoanRegister,
   upsertEmptyLoanEntry,
   getPriceHistoryStock,
} from "../db";

// ─── Helpers ──────────────────────────────────────────────────────────────────
// Mirrors S_Inventory.jsx's default supOrder — used ONLY to sort items for
// display so Income Statement's item order matches Current Status exactly.
// Overridden live below by getSuppliers() when the DB has a saved order,
// same as S_Inventory does.
const DEFAULT_SUP_ORDER = [
  "2001-DCSL","2003-UG","2005-ROCKLAND","2004-IDL","2006-DCSL BEER",
  "2002-LION BREWERY","2007-TODDY","2008-ROYAL CASK","2009-LUXURY BRAND",
  "2010-B LANKA","2011-USW","2012-PREMERA","2013-JSP","2014-SIGNATURE",
  "2015-VA","2016-VICTORY","2017-FAVOURITE","2018-FREE LANKA",
  "2019-BAG","2020-SODA","2021-GOLD LEAF","2022-BITE","2023-KASTHURI W/S",
];

const fmt  = n => Number(n || 0).toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtN = n => Number(n || 0).toLocaleString("en-LK", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const today    = () => new Date().toISOString().split("T")[0];
const monthOf  = d  => (d || "").slice(0, 7);
const dayOf    = d  => parseInt((d || "").slice(8, 10)) || 0;

// Same helper Current Status (S_Inventory.jsx) uses: unit cost / selling
// price effective on a given date.
function priceOnDate(masterItem, ov, date) {
  const base = resolveOutletPrice(masterItem, date, masterItem.unitCost, masterItem.sellingPrice);
  return resolveOutletPrice(ov, date, base.unitCost, base.sellingPrice);
}
// Same transfer classification as S_Inventory.jsx (Current Status):
// notes "type:in" / "type:out" win; otherwise fall back to outlet direction.
const rptTransferIn = (rec, outlet) => {
  const notes = rec.notes || "";
  if (notes.includes("type:in")) return true;
  if (notes.includes("type:out")) return false;
  return (rec.to_outlet_id ?? rec.to) === outlet;
};
const rptTransferOut = (rec, outlet) => {
  const notes = rec.notes || "";
  if (notes.includes("type:out")) return true;
  if (notes.includes("type:in")) return false;
  return (rec.from_outlet_id ?? rec.from) === outlet;
};
const rptLineMatchesItem = (l, item) => {
  if (l.itemCode !== item.code) return false;
  if (l.supplier && item.supplier && l.supplier !== item.supplier) return false;
  return true;
};
// Same DCSL empty-deduction rule as Current Status (S_Inventory.jsx)
const EMPTY_PINTS_RATE = 40;
const EMPTY_NIPS_RATE  = 20;
const EMPTY_PINT_ITEMS = ["DES P", "DCA P"];
const EMPTY_NIP_ITEMS  = ["DCA N", "DES N", "DSP N", "DEC N", "DDB N"];
// Crate types tracked in S_Crates.jsx — duplicated here (keys only) so the
// Empty Loan Register can build a "CRATE::type" row for each one without
// importing the whole S_Crates component.
const LOAN_CRATE_TYPES = [
  "plastic_wh", "plastic_wh_n", "plastic_ug", "plastic_toddy", "plastic_beer",
  "wood_ugn", "wood_q", "wood_p", "wood_n",
];
// First day of a given YYYY-MM string
const monthStart = m => m ? `${m}-01` : null;
// Last day of a given YYYY-MM string
const monthEnd = m => {
  if (!m) return null;
  const [y, mo] = m.split("-").map(Number);
  const lastDay = new Date(y, mo, 0).getDate();
  return `${m}-${String(lastDay).padStart(2, "0")}`;
};
// The YYYY-MM string for the calendar month immediately before `m` — used
// ONLY to look up the previous month whose actual closing Balance C/D
// becomes this month's automatic B/F (see SupplierCreditLedger's
// autoBfBalance below). Pure date arithmetic — never today's date.
const prevMonthStr = m => {
  if (!m) return null;
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 2, 1); // mo is 1-indexed; mo-2 = previous month, 0-indexed
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
// ═══════════════════════════════════════════════════════════════
//  IDL 8% ITEMS — these 6 items get 8% trade discount (+VAT on it);
//  every other IDL item keeps 6%. Mirrors Excel "IDL %" sheet.
// ═══════════════════════════════════════════════════════════════
const IDL_EIGHT_PCT_ENABLED = true;          // false = old behaviour (all 6%)
const IDL_EIGHT_PCT_FROM    = "2026-08-01";  // purchases dated before this stay at 6%
const IDL_EIGHT_PCT_NAMES = new Set(["IBCR Q", "IBCR P", "IBBR Q", "IBBR P", "IEV Q", "IEV P"]);
const normItemName  = v => (v || "").toString().toUpperCase().trim().replace(/\s+/g, " ");
const normInvKey    = v => (v || "").toString().trim().toUpperCase();
const isIdlSupplier = raw => normSup(raw) === "IDL";
const isLuxurySupplier = raw => normSup(raw) === "LUXURY BRAND";
const isDisc6Supplier  = raw => ["UG", "IDL"].includes(normSup(raw));   // 6% + VAT columns
const isDisc8Supplier  = raw => normSup(raw) === "IDL";                 // 8% + VAT(8%) columns

// field: "amount" (Amount column) or "payment" (Payment column)
async function loadLuxuryDisc(outlet, month, supplierId, field = "amount") {
  if (!month) return 0;
  try {
    let q = supabase.from("supplier_luxury_discount").select("amount, payment_amount")
      .eq("supplier_id", supplierId).eq("month", month);
    if (outlet !== "ALL") q = q.eq("outlet_id", outlet);
    const { data, error } = await q;
    if (error) throw error;
    const col = field === "payment" ? "payment_amount" : "amount";
    return (data || []).reduce((a, r) => a + (Number(r[col]) || 0), 0);
  } catch (e) { console.error("Luxury discount load failed:", e); return 0; }
}
async function saveLuxuryDisc(outlet, month, supplierId, amount, field = "amount") {
  const col = field === "payment" ? "payment_amount" : "amount";
  const { error } = await supabase.from("supplier_luxury_discount")
    .upsert({ outlet_id: outlet, supplier_id: supplierId, month, [col]: Number(amount) || 0 },
            { onConflict: "outlet_id,supplier_id,month" });
  if (error) console.error("Luxury discount save failed:", error);
  return !error;
}
// Income Statement: Amount-column + Payment-column discounts together
async function loadLuxuryDiscTotal(outlets, month) {
  if (!month || !outlets.length) return 0;
  try {
    const { data, error } = await supabase.from("supplier_luxury_discount")
      .select("supplier_id, amount, payment_amount").eq("month", month).in("outlet_id", outlets);
    if (error) throw error;
    return (data || []).filter(r => isLuxurySupplier(r.supplier_id))
      .reduce((a, r) => a + (Number(r.amount) || 0) + (Number(r.payment_amount) || 0), 0);
  } catch (e) { console.error("Luxury discount total failed:", e); return 0; }
}
// ── Income Statement: manual Other Income entries (month-scoped) ──
const signedManual = e => (e.sign === "-" ? -1 : 1) * (Number(e.amount) || 0);
async function loadManualOtherIncome(outlet, month) {
  if (!month) return [];
  let q = supabase.from("income_other_entries").select("*")
    .eq("month", month).order("created_at", { ascending: true });
  if (outlet !== "ALL") q = q.eq("outlet_id", outlet);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}
async function addManualOtherIncome(outlet, month, description, amount, sign) {
  const { data, error } = await supabase.from("income_other_entries")
    .insert({ outlet_id: outlet, month, description, amount, sign })
    .select().single();
  if (error) throw error;
  return data;
}
// Invoice number of a purchase — same rule PurchaseSummary uses
const purchaseInvNo = p => {
  const m = String(p.notes || "").match(/^Inv:([^|]*)/);
  return normInvKey((m && m[1]) || p.ref || p.invoice_no || "");
};
const isEightPctLine = (l, eightCodes) => {
  if (l.isEmptyItem) return false;
  if (eightCodes.has(l.itemCode) || eightCodes.has(l.code)) return true;
  return [l.itemName, l.name, l.itemCode, l.code].some(v => IDL_EIGHT_PCT_NAMES.has(normItemName(v)));
};
// invoice no -> total value of 8% items bought on it
function buildIdlEightAmtByInvoice(purchases, eightCodes) {
  const map = {};
  (purchases || []).forEach(p => {
    if (!isIdlSupplier(p.supplier_id || p.supplier)) return;
    if ((p.date || "").slice(0, 10) < IDL_EIGHT_PCT_FROM) return;
    const key = purchaseInvNo(p);
    if (!key) return;
    (p.items || []).forEach(l => {
      if (!isEightPctLine(l, eightCodes)) return;
      const amt = Number(l.amount) || (Number(l.qty) * Number(l.unitCost)) || 0;
      map[key] = (map[key] || 0) + amt;
    });
  });
  return map;
}
// THE one place that decides how an invoice is discounted.
// eightAmtRaw = 0 gives exactly the old 6% formula.
function invoiceDiscountSplit(amount, eightAmtRaw) {
  const eightAmt = IDL_EIGHT_PCT_ENABLED ? Math.min(Math.max(eightAmtRaw || 0, 0), amount) : 0;
  const sixAmt   = amount - eightAmt;                 // 6% side = total − 8% side (as Excel)
  const sixPctDis   = (sixAmt / 1.18) * 0.06;
  const vatDis      = (sixAmt * 0.06) - sixPctDis;
  const eightPctDis = (eightAmt / 1.18) * 0.08;
  const vatDis8     = (eightAmt * 0.08) - eightPctDis;
  return { sixAmt, eightAmt, sixPctDis, vatDis, eightPctDis, vatDis8 };
}
async function loadIdlEightAmtMap(outlet) {
  const outlets = outlet === "ALL" ? OUTLETS : [outlet];
  const [inv, ...lists] = await Promise.all([getInventoryMaster(), ...outlets.map(o => getPurchases(o))]);
  const eightCodes = new Set(
    (inv || []).filter(i => isIdlSupplier(i.supplier) && IDL_EIGHT_PCT_NAMES.has(normItemName(i.name)))
               .map(i => i.code)
  );
  return buildIdlEightAmtByInvoice(lists.flatMap(l => l || []), eightCodes);
}
let _idlEightCache = {};
const clearIdlEightCache = () => { _idlEightCache = {}; };
function getIdlEightAmtMap(outlet) {
  if (!_idlEightCache[outlet]) {
    _idlEightCache[outlet] = loadIdlEightAmtMap(outlet).catch(err => {
      console.error("IDL 8% map failed — falling back to 6%:", err);
      delete _idlEightCache[outlet];
      return {};
    });
  }
  return _idlEightCache[outlet];
}
// ─── Shared UI Atoms ─────────────────────────────────────────────────────────
const SH = ({ children }) => (
  <tr style={{ background: "var(--s3)" }}>
    <td colSpan={10} style={{ padding: "7px 12px", fontWeight: 700, fontSize: 12, color: "var(--gld2)", fontFamily: "'Playfair Display',serif", letterSpacing: ".03em" }}>
      {children}
    </td>
  </tr>
);

const TR = ({ label, col2, val, indent = 0, bold = false, total = false, neg = false }) => (
  <tr style={total ? { borderTop: "1.5px solid var(--bdr2)", background: "var(--s2)" } : {}}>
    <td style={{ padding: `5px 12px 5px ${indent * 16 + 12}px`, fontSize: 12, fontWeight: bold || total ? 700 : 400, color: total ? "var(--txt)" : "var(--mut)", minWidth: 280 }}>
      {label}
    </td>
    <td style={{ padding: "5px 14px", textAlign: "right", fontFamily: "'JetBrains Mono',monospace", fontSize: 12, color: "var(--txt)" }}>
      {col2 !== undefined && col2 !== "" ? `Rs.${fmt(col2)}` : ""}
    </td>
    <td style={{ padding: "5px 14px", textAlign: "right", fontFamily: "'JetBrains Mono',monospace", fontSize: 12, fontWeight: bold || total ? 700 : 400, color: neg ? "var(--red)" : total ? "var(--grn)" : "var(--txt)" }}>
      {val !== undefined && val !== "" ? (neg ? "(" : "") + "Rs." + fmt(Math.abs(val)) + (neg ? ")" : "") : ""}
    </td>
  </tr>
);

const TRSplit = ({ label, col2, col3, indent = 0, bold = false, total = false, neg = false }) => (
  <tr style={total ? { borderTop: "1.5px solid var(--bdr2)", background: "var(--s2)" } : {}}>
    <td style={{ padding: `5px 12px 5px ${indent * 16 + 12}px`, fontSize: 12, fontWeight: bold || total ? 700 : 400, color: total ? "var(--txt)" : "var(--mut)", minWidth: 280 }}>
      {label}
    </td>
    <td style={{ padding: "5px 14px", textAlign: "right", fontFamily: "'JetBrains Mono',monospace", fontSize: 12, color: neg ? "var(--red)" : "var(--txt)" }}>
      {col2 !== undefined && col2 !== "" ? (neg ? "(" : "") + "Rs." + fmt(Math.abs(col2)) + (neg ? ")" : "") : ""}
    </td>
    <td style={{ padding: "5px 14px", textAlign: "right", fontFamily: "'JetBrains Mono',monospace", fontSize: 12, fontWeight: bold || total ? 700 : 400, color: total ? "var(--grn)" : "var(--txt)" }}>
      {col3 !== undefined && col3 !== "" ? "Rs." + fmt(col3) : ""}
    </td>
  </tr>
);

// ─── Spinner ─────────────────────────────────────────────────────────────────
const Spinner = () => (
  <div style={{ padding: 40, textAlign: "center", color: "var(--mut)", fontSize: 13 }}>
    Loading report data…
  </div>
);

// ─── Report Wrapper ───────────────────────────────────────────────────────────
function ReportWrap({ title, outlet, month, children }) {
  const mo = month
    ? new Date(month + "-01").toLocaleString("en-LK", { month: "long", year: "numeric" })
    : "All Periods";
  return (
    <div>
      <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
        <button className="btn btnd btnsm" onClick={() => window.print()}>{I.print} Print</button>
      </div>
      <div style={{ background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: "var(--rl)", overflow: "hidden" }}>
        <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--bdr)", background: "var(--s2)" }}>
          <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18, marginBottom: 2 }}>{title}</div>
          <div style={{ fontSize: 11, color: "var(--mut)" }}>
            {outlet === "ALL" ? "All Outlets" : outlet} &nbsp;·&nbsp; {mo}
          </div>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 480 }}>
            <colgroup>
              <col style={{ width: "60%" }} />
              <col style={{ width: "20%" }} />
              <col style={{ width: "20%" }} />
            </colgroup>
            <tbody>{children}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// DATA HOOK — fetches everything from Supabase for given outlet(s) + month
// ══════════════════════════════════════════════════════════════════════════════
function useReportData(outlet, month, outletList) {
  const [data, setData]       = useState(null);
  const [loading, setLoading] = useState(true);
  // Tracks the most recently STARTED load() call. Because saving a field
  // now triggers a silent background reload on every blur, two loads can
  // overlap; whichever network response lands last used to win regardless
  // of which was started last, so an older (pre-edit) snapshot could
  // overwrite a newer one and make a just-typed value seem to vanish a
  // moment later. Only the response matching the latest requestId is
  // applied — everything else is discarded.
  const loadIdRef = useRef(0);

  // Empty Loan Register edits saved THIS session, keyed by row key (e.g.
  // "CRATE::plastic_beer") -> { field: value }. Re-applied on top of
  // EVERY freshly-fetched emptyLoanRows below (see load()). This lives
  // here in the parent hook, not inside EmptyLoanRegister's own state, so
  // it survives that component unmounting/remounting when the person
  // switches report tabs. Root-cause fix for: an edit (most visibly a
  // crate's Actual override) appearing to save, then reverting a few
  // seconds later or after navigating away and back — that happened
  // because the background read-after-write refresh could return a
  // snapshot that predated the save actually being visible, and that
  // stale snapshot became the new source of truth for the whole page
  // (including Stock Summary's emptyStockVal). Cleared only when
  // outlet/month genuinely changes — never by the silent background sync.
  const pendingEmptyLoanEditsRef = useRef({});
  useEffect(() => { pendingEmptyLoanEditsRef.current = {}; }, [outlet, month]);

  const recordEmptyLoanEdit = useCallback((rowKey, field, value) => {
    pendingEmptyLoanEditsRef.current = {
      ...pendingEmptyLoanEditsRef.current,
      [rowKey]: { ...(pendingEmptyLoanEditsRef.current[rowKey] || {}), [field]: value },
    };
  }, []);

  const load = useCallback(async (opts = {}) => {
    const { silent = false } = opts;
   
    const requestId = ++loadIdRef.current;
    clearIdlEightCache();
    if (!silent) setLoading(true);
    try {
      const outlets = outlet === "ALL" ? outletList : [outlet];
       if (!outlets.length) { if (requestId === loadIdRef.current) setLoading(false); return; }

      const mStart = monthStart(month);
      const mEnd   = monthEnd(month);

      const arrayResults = [];
for (const o of outlets) {
    const result = await Promise.all([
    getSales(o), getPurchases(o), getReturns(o), getTransfers(o),
    getExpenses(o), getCashLedger(o), getBankLedger(o),
    getARLedger(o), getAPInvoices(o), getAPPayments(o), getCapitalLedger(o),
    getCardLedger(o), getPositionLedger(o), getCrateLedger(o),
  ]);
  arrayResults.push(result);
}

// Empty/Crate Loan Register — B/F loan + rate are stored per outlet per
// period, so fetch one outlet at a time (same shape as the arrays above)
// and merge below. Summed across outlets for "ALL"; rate uses the last
// non-null value found.
const loanRegResults = [];
for (const o of outlets) {
  loanRegResults.push(await getEmptyLoanRegister(o, month));
}

const scalarResults = [];
for (const o of outlets) {
  const result = await Promise.all([
    getCashBF(o), getBankBF(o),
    getCashPettyCash(o, month), getCashCoins(o, month),
    getCashPending(o, month), getCashDifferent(o, month),
  ]);
  scalarResults.push(result);
}

 const [inv, coa, emptyInvMaster] = await Promise.all([
  getInventoryMaster(), getCOA(), getEmptyInventoryMaster(),
]);

// ── Display-order sort — mirrors S_Inventory.jsx's Current Status sort
// EXACTLY (supplier order, then numeric part of code). `inv` itself is
// left untouched for lookups (invMap etc.); this sorted COPY is used
// only to drive item display order below, so Income Statement's item
// sequence matches Current Status: grouped by supplier, in the same
// per-supplier order, with no other sort key mixed in.
const supOrderRaw = await getSuppliers().catch(() => null);
const supOrderList = (supOrderRaw && supOrderRaw.length)
  ? supOrderRaw.map(s => s.id)
  : DEFAULT_SUP_ORDER;
const invOrderedForDisplay = [...(inv || [])].sort((a, b) => {
  const oi = supOrderList.indexOf(a.supplier);
  const oj = supOrderList.indexOf(b.supplier);
  const supCmp = (oi === -1 ? 999 : oi) - (oj === -1 ? 999 : oj);
  if (supCmp !== 0) return supCmp;
  const numA = parseInt((a.code || "").replace(/\D/g, "")) || 0;
  const numB = parseInt((b.code || "").replace(/\D/g, "")) || 0;
  return numA - numB;
});
      const inMonth = arr => {
        if (!Array.isArray(arr)) return [];
        return mStart ? arr.filter(r => r.date >= mStart && r.date <= mEnd) : arr;
      };

      let sales=[], purchases=[], returns=[], transfers=[], expenses=[];
      let cashLedger=[], bankLedger=[], arLedger=[], apInvoices=[], apPayments=[], capitalLedger=[], crateLedgerAll=[];
      let cardLedgerAll=[], positionLedgerAll=[];
      // FULL, unfiltered cash/bank ledgers (all dates) — needed for a
      // correct as-of-month-end running balance below. cashLedger/bankLedger
      // stay in-month only, unchanged, for Cash Flow Statement's per-day use.
      let cashLedgerAllTime=[], bankLedgerAllTime=[];
      let cashBF=0, bankBF=0, cashPettyCash=0, cashCoins=0, cashPendingBal=0, cashDiffSigned=0;
                arrayResults.forEach(([sal,pur,ret,trn,exp,csh,bnk,ar,apInv,apPay,cap,crd,pos,crt]) => {
        sales      = [...sales,      ...inMonth(sal)];
        purchases  = [...purchases,  ...inMonth(pur)];
        returns    = [...returns,    ...inMonth(ret)];
        transfers  = [...transfers,  ...inMonth(trn)];
        expenses   = [...expenses,   ...inMonth(exp)];
                cashLedger = [...cashLedger, ...inMonth(csh)];
        bankLedger = [...bankLedger, ...inMonth(bnk)];
        // Dedupe duplicate "Daily Sale" cash rows per date (keep only the

        // last one saved) — same rule S_Cash.jsx's In Hand Cash page
        // already applies. Without this, re-saving Daily Sale for a date
        // that was already saved adds another row instead of replacing
        // it, and every duplicate got summed here, wildly inflating
        // Stock Summary's Cash In Hand figure.
        const lastDailySaleIdx = {};
        (csh || []).forEach((e, idx) => {
          if (e.description === "Daily Sale") lastDailySaleIdx[e.date] = idx;
        });
        const cshDeduped = (csh || []).filter((e, idx) =>
          e.description !== "Daily Sale" || lastDailySaleIdx[e.date] === idx
        );
        cashLedgerAllTime = [...cashLedgerAllTime, ...cshDeduped];
        bankLedgerAllTime = [...bankLedgerAllTime, ...(bnk || [])];
        arLedger   = [...arLedger,   ...(ar    || [])];
        apInvoices = [...apInvoices, ...(apInv || [])];
        apPayments = [...apPayments, ...(apPay || [])];
        capitalLedger = [...capitalLedger, ...inMonth(cap)];
        cardLedgerAll  = [...cardLedgerAll,  ...inMonth(crd)];
        // Running balance (Other Credits Outstanding / Liabilities / extra
        // Assets) — kept all-time like apInvoices/apPayments, not
        // inMonth-filtered, so Stock Summary shows the as-of-today balance.
        // FIX: this used to be the 14th name in a 13-value destructure
        // (an off-by-one against getPositionLedger(o), the 13th promise in
        // the Promise.all above), so it was always undefined and
        // positionLedgerAll was permanently empty regardless of what was
        // saved in Position Ledger.
        positionLedgerAll = [...positionLedgerAll, ...(pos || [])];
        // All-time (not inMonth-filtered) — the Empty Loan Register and
        // Stock Summary both need the cumulative balance as of period-end,
        // computed by filtering on date themselves.
        crateLedgerAll = [...crateLedgerAll, ...(crt || [])];
      });

      // Merge per-outlet loan-register maps: bf_loan sums across outlets
      // (each outlet carries its own loan balance for the same item type),
      // rate takes the last non-null value seen.
        const emptyLoanBF = {};
      loanRegResults.forEach(reg => {
      Object.entries(reg || {}).forEach(([key, v]) => {
      if (!emptyLoanBF[key]) emptyLoanBF[key] = { bfLoan: 0, rate: null, details: "", actualOverride: null };
      emptyLoanBF[key].bfLoan += v.bfLoan || 0;
      if (v.rate !== null && v.rate !== undefined) emptyLoanBF[key].rate = v.rate;
      if (v.details) emptyLoanBF[key].details = emptyLoanBF[key].details
       ? `${emptyLoanBF[key].details} / ${v.details}` : v.details;
      if (v.actualOverride !== null && v.actualOverride !== undefined) {
      emptyLoanBF[key].actualOverride = (emptyLoanBF[key].actualOverride || 0) + v.actualOverride;
       }
      });
     });
        scalarResults.forEach(([cbf,bbf,petty,coins,pend,diff]) => {
        cashBF += Number(cbf)||0; bankBF += Number(bbf)||0;
        cashPettyCash += Number(petty)||0; cashCoins += Number(coins)||0;
        cashPendingBal += Number(pend)||0;
        cashDiffSigned += diff?.sign === "-" ? -(Number(diff.amount)||0) : (Number(diff?.amount)||0);
      });

           const invMap = {};
      (inv||[]).forEach(i => { invMap[i.code]=i; if(i.id) invMap[i.id]=i; });

            const overridesByOutlet = {};
      for (const o of outlets) {
        overridesByOutlet[o] = await loadOutletOverridesFromDB(o, false);
      }

      // ── Opening / Purchase / End Stock (Income Statement only) ──
      // Per requirement: these three values, and Cost of Sales derived from
      // them, must come from the SAME Current Status figures shown in
      // Stock/Inventory → Current Status (opening qty, total purchase qty,
      // in-hand stock qty), valued at each item's outlet unit cost — NOT
      // from Daily Sale's first/last saved date. Kept in separate ISxxx
      // variables so the shared openingStockVal/totalPurchase/endStockVal
      // used by Balance Sheet, Purchase Summary, UG Book, Stock Summary,
      // and Cost of Sales Summary are completely untouched.
           let openingStockValIS = 0;
            // Income Statement purchases = EXACT main-item purchase amounts per supplier
      // (the same invoice lines Purchase Summary shows as main items),
      // NOT qty × month-end unit cost, and NOT empty items.
            // Income Statement purchases = same basis as Purchase Summary's main subtotal:
      // main item lines + the invoice-level adjustments (damage / return / late charge).
      // Empty items are excluded.
      const purMainBySupIS = {};
      const noteNum = (notes, key) => {
        const m = String(notes || "").match(new RegExp("\\|" + key + ":(-?\\d+(?:\\.\\d+)?)"));
        return m ? parseFloat(m[1]) : 0;
      };
      const purLineAmt = l => Number(l.amount) || (Number(l.qty) * Number(l.unitCost)) || 0;
      purchases.forEach(p => {
        const sid = p.supplier_id || p.supplier || "Unknown";
        if (normSup(sid) === "EMPTY PURCHASE") return;
        const items     = p.items || [];
               // Empty-bottle codes (DEMP Q/P/N, UEMP Q, BEMP Q, TEMP Q, HEMP Q) are never main stock,
        // even when the invoice line was not flagged isEmptyItem.
        const isEmpLine = l => l.isEmptyItem || /^[A-Z]EMP\b/i.test(String(l.itemCode || l.code || ""));
        const mainLines = items.filter(l => !isEmpLine(l)).reduce((a, l) => a + purLineAmt(l), 0);
        const allLines  = items.reduce((a, l) => a + purLineAmt(l), 0);
        const recTotal  = Number(p.total) || Number(p.grand_total) || allLines;
        const hasEmpty  = items.some(isEmpLine);
                // Damage is NOT part of Income Statement purchases.
        // Invoice with only main items: adjustment = saved total − its lines, with the damage
        // part added back out (damage lowers the saved total, so + damage removes it).
        // Invoice that also holds empty items: only the return saved in the notes is used.
        const damageAmt = noteNum(p.notes, "damage");
        const adj = hasEmpty
          ? noteNum(p.notes, "return")
          : (recTotal - allLines + damageAmt);
        purMainBySupIS[sid] = (purMainBySupIS[sid] || 0) + mainLines + adj;
      
      });
      const totalPurchaseIS = Object.values(purMainBySupIS).reduce((a, v) => a + v, 0);
      let endStockValIS     = 0;
      const openingStockByCodeIS = {};
      const endStockByCodeIS     = {};
      // Per-supplier split of the SAME inHandStock × unitCost used for endStockValIS
      // (identical to Current Status supplier-wise Physical Stock total).
      const stockValBySupplierIS = {};
      // Insertion-order arrays — kept separate from the objects above
      const openingStockOrderIS = [];
      const endStockOrderIS     = [];
            let totalSalesAmt = 0;
      let csProfitTotalIS = 0;
      
      let emptyPintsQtyIS = 0, emptyNipsQtyIS = 0;
      outlets.forEach((o, oi) => {
        const [oSal, oPur, , oTrn] = arrayResults[oi];
        const oSales     = inMonth(oSal);
        const oPurchases = inMonth(oPur);
        const oTransfers = inMonth(oTrn);
        // Use the Current-Status-ordered copy so oInv.forEach below (which
        // drives openingStockOrderIS / endStockOrderIS push order) iterates
        // items in the exact same supplier-grouped sequence Current Status
        // shows — getOutletInventory's filter/map preserves input order.
         const oInv       = getOutletInventory(o, invOrderedForDisplay, overridesByOutlet[o], mEnd);
        // Opening Stock is valued at the price effective on the 1st day of the
        // selected month. Same getOutletInventory / resolveOutletPrice logic, only
        // the date differs, so no second price-history system is created.
        const openingDateInv = getOutletInventory(o, invOrderedForDisplay, overridesByOutlet[o], mStart || mEnd);
        const openingUcByKey = {};
        openingDateInv.forEach(i => { openingUcByKey[`${i.code}__${i.supplier}`] = Number(i.unitCost) || 0; });
          oInv.forEach(item => {
          const sp = Number(item.sellingPrice) || 0;
          const uc = Number(item.unitCost) || 0;
          // Opening Stock must be valued at the price effective on the 1st day
          // of the selected month (openingUcByKey), not the month-end price.
          const ucOpen = openingUcByKey[`${item.code}__${item.supplier}`] ?? uc;

          const salesInRange = oSales
            .filter(s => (s.items || []).some(r => !r.isEmptyItem))
            .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

          let lastEndStock = null;
          const endRows = [];
          salesInRange.filter(s => s.date === mEnd).forEach(sale => {
            const row = (sale.items || []).find(r => !r.isEmptyItem && (
              (r.id && r.id === item.id) ||
              (r.code && r.code === item.code && r.supplier === item.supplier)
            ));
            if (row && row.endStock !== null && row.endStock !== "" && row.endStock !== undefined) endRows.push(row);
          });
          if (endRows.length > 0) {
            const soldRow = endRows.find(r => parseFloat(r.sold) > 0);
            lastEndStock = soldRow ? parseFloat(soldRow.endStock)
              : Math.max(...endRows.map(r => parseFloat(r.endStock)));
          }
          if (lastEndStock === null) {
            // Latest saved date that has an end stock for this item. Zero is valid.
            // Same-date duplicates use the same rule as above: prefer sold>0, else highest.
            let fbDate = null;
            const fbRows = [];
            for (let i = salesInRange.length - 1; i >= 0; i--) {
              const s = salesInRange[i];
              if (fbDate !== null && s.date !== fbDate) break;
              const row = (s.items || []).find(r => !r.isEmptyItem && (
                (r.id && r.id === item.id) ||
                (r.code && r.code === item.code && r.supplier === item.supplier)
              ));
              if (row && row.endStock !== null && row.endStock !== "" && row.endStock !== undefined) {
                fbDate = s.date;
                fbRows.push(row);
              }
            }
            if (fbRows.length > 0) {
              const soldRow = fbRows.find(r => parseFloat(r.sold) > 0);
              lastEndStock = soldRow ? parseFloat(soldRow.endStock)
                : Math.max(...fbRows.map(r => parseFloat(r.endStock)));
            }
          }

          let firstOpening = null;
          if (salesInRange.length > 0) {
            const firstDate = salesInRange[0].date;
            salesInRange.filter(s => s.date === firstDate).forEach(sale => {
              const row = (sale.items || []).find(r => !r.isEmptyItem && (
                (r.id && r.id === item.id) ||
                (r.code && r.code === item.code && r.supplier === item.supplier)
              ));
              if (row && row.openingStock !== null && row.openingStock !== undefined) {
                const op = Number(row.openingStock);
                if (firstOpening === null || op > firstOpening) firstOpening = op;
              }
            });
          }

          let totalPurchase = 0;
          oPurchases
            .filter(p => (p.supplier || p.supplier_id) === item.supplier)
            .forEach(p => (p.items || []).forEach(l => {
              if (l.itemCode === item.code && !l.isEmptyItem) totalPurchase += parseFloat(l.qty) || 0;
            }));
            const opening     = firstOpening !== null ? firstOpening : (Number(item.qty) || 0);
            const inHandStock = lastEndStock !== null ? lastEndStock : opening;

let transferInQty = 0, transferOutQty = 0;
oTransfers.forEach(t => (t.items || t.lines || []).forEach(l => {
  if (!rptLineMatchesItem(l, item)) return;
  const q = parseFloat(l.qty) || 0;
  if (rptTransferIn(t, o))  transferInQty  += q;
  if (rptTransferOut(t, o)) transferOutQty += q;
}));

const totalBottleSale = opening + totalPurchase + transferInQty - transferOutQty - inHandStock;

// DCSL empty-deduction quantities (same items/rule as Current Status)
if ((item.supplier || "").replace(/^\d{4}-/, "").toUpperCase().trim() === "DCSL") {
  const nmE = (item.name || "").toUpperCase().trim().replace(/\s+/g, " ");
  if (EMPTY_PINT_ITEMS.includes(nmE)) emptyPintsQtyIS += totalBottleSale;
  if (EMPTY_NIP_ITEMS.includes(nmE))  emptyNipsQtyIS  += totalBottleSale;
}

          // Sales Revenue = Current Status "Total Sale" (day-wise pricing):
          // each day's sold qty × the selling price effective on THAT day,
          // plus bottles not covered by saved daily "sold" at the latest price.
          const masterItemSR = (inv || []).find(m => m.code === item.code && m.supplier === item.supplier) || item;
          const ovItemSR     = overridesByOutlet[o]?.[`${item.code}__${item.supplier}`];
          const soldByDateSR = {};
          salesInRange.forEach(s => {
            const row = (s.items || []).find(r =>
              !r.isEmptyItem && (
                (r.id && r.id === item.id) ||
                (r.code === item.code && r.supplier === item.supplier)
              )
            );
            if (!row) return;
            const q = parseFloat(row.sold) || 0;
            if (soldByDateSR[s.date] === undefined || q > soldByDateSR[s.date]) soldByDateSR[s.date] = q;
          });
          let itemSaleAmt = 0, soldTrackedSR = 0;
          Object.entries(soldByDateSR).forEach(([date, q]) => {
            const daySP = Number(priceOnDate(masterItemSR, ovItemSR, date).sellingPrice) || 0;
            itemSaleAmt   += q * daySP;
            soldTrackedSR += q;
          });
          itemSaleAmt += (totalBottleSale - soldTrackedSR) * sp;

                  totalSalesAmt += itemSaleAmt;

          // Current Status profit for this item (day-wise price & cost)
          let itemCsProfit = 0;
          Object.entries(soldByDateSR).forEach(([date, q]) => {
            const dp = priceOnDate(masterItemSR, ovItemSR, date);
            itemCsProfit += q * ((Number(dp.sellingPrice) || 0) - (Number(dp.unitCost) || 0));
          });
          itemCsProfit += (totalBottleSale - soldTrackedSR) * (sp - uc);
          csProfitTotalIS += itemCsProfit;
 
          

          // Income Statement — Current Status-based Opening/Purchase/End Stock
          openingStockValIS += opening * ucOpen;
         endStockValIS     += inHandStock * uc;
          stockValBySupplierIS[item.supplier] = (stockValBySupplierIS[item.supplier] || 0) + inHandStock * uc;
                   if (opening > 0) {
            if (!openingStockByCodeIS[item.code]) {
              openingStockByCodeIS[item.code] = { name: item.name || item.code, qty: 0, unitCost: ucOpen };
              openingStockOrderIS.push(item.code); // Current Status (oInv) order, recorded once
            }
            openingStockByCodeIS[item.code].qty += opening;
          }
          if (inHandStock > 0) {
            if (!endStockByCodeIS[item.code]) {
              endStockByCodeIS[item.code] = { name: item.name || item.code, qty: 0, unitCost: uc };
              endStockOrderIS.push(item.code); // Current Status (oInv) order, recorded once
            }
            endStockByCodeIS[item.code].qty += inHandStock;
          }
        });
      });

      const emptyDeductionIS = emptyPintsQtyIS * EMPTY_PINTS_RATE + emptyNipsQtyIS * EMPTY_NIPS_RATE;
      const totalReturns = returns.reduce((a,r)=>a+(Number(r.total)||0),0);
// Returns are already entered as negative "sold" qty in the daily sale,
// so Sales Revenue is already net. Do NOT deduct them again.
const netSalesAmt  = totalSalesAmt;
      // ── Opening Stock ──
      // Mirrors Current Status: firstOpening = r.openingStock from first sale record in month
      let openingStockVal=0;
      const openingStockByCode={};
      const salesSortedAsc = [...sales]
        .filter(s => (s.items||[]).some(r => !r.isEmptyItem))
        .sort((a,b) => (a.date||"").localeCompare(b.date||""));

      // Same as Current Status: get all records on the first date, pick highest openingStock per item
      const firstDate = salesSortedAsc[0]?.date;
      const firstDateSales = firstDate
        ? salesSortedAsc.filter(s => s.date === firstDate)
        : [];

      firstDateSales.forEach(sale => {
        (sale.items||[]).filter(r => !r.isEmptyItem).forEach(r => {
          const item = invMap[r.code] || invMap[r.id];
          const uc = Number(item?.unitCost) || Number(r.unitCost) || 0;
          const q  = parseFloat(r.openingStock) || 0;
          if (q > 0 && uc > 0) {
            if (!openingStockByCode[r.code]) {
              openingStockByCode[r.code] = { name: r.name || item?.name || r.code, qty: 0, unitCost: uc };
            }
            // Same as Current Status: keep highest openingStock per item
            if (q > openingStockByCode[r.code].qty) {
              openingStockByCode[r.code].qty = q;
            }
          }
        });
      });
      openingStockVal = Object.values(openingStockByCode)
        .reduce((a, v) => a + v.qty * v.unitCost, 0);
        
      // ── Purchases by supplier ──
      const purBySup={};
      let totalPurchase=0;
      let totalPurchaseEmpty=0; // Empty Stock purchase total — kept separate from Main Stock
      purchases.forEach(p => {
        const sid=p.supplier_id||p.supplier||"Unknown";
        if (!purBySup[sid]) purBySup[sid]={supId:sid,total:0,records:[]};
        const lt=(p.items||[]).filter(l=>!l.isEmptyItem)
          .reduce((a,l)=>a+(Number(l.amount)||(Number(l.qty)*Number(l.unitCost))||0),0);
        const amt=Number(p.total)||Number(p.grand_total)||lt||0;
        purBySup[sid].total+=amt; purBySup[sid].records.push(p); totalPurchase+=amt;
        totalPurchaseEmpty += (p.items||[]).filter(l=>l.isEmptyItem)
          .reduce((a,l)=>a+(Number(l.amount)||(Number(l.qty)*Number(l.unitCost))||0),0);
      });

      // ── Transfers ──
      // Line value: prefer `amount`; fall back to `stockValue` (saved by Transfer Out
// to an AR account), then qty × unitCost.
const transLineAmt = l =>
  Number(l.amount) || Number(l.stockValue) || (Number(l.qty) * Number(l.unitCost)) || 0;
const transTotal = t =>
  Number(t.total) || (t.items || []).reduce((s, l) => s + transLineAmt(l), 0);
// "type:out|account:1202" = goods sent out to an AR account, not received by an outlet.
const isArTransferOut = t => /^type:out\|account:/i.test(String(t.notes || ""));

const transInAmt = transfers
  .filter(t => !isArTransferOut(t) && (outlet==="ALL" || rptTransferIn(t, outlet)))
  .reduce((a,t) => a + transTotal(t), 0);
const transOutAmt = transfers
  .filter(t => outlet==="ALL" || rptTransferOut(t, outlet))
  .reduce((a,t) => a + transTotal(t), 0);

        // ── End Stock ──
      // Mirrors Current Status: lastEndStock = r.endStock from last sale record on mEnd date
      let endStockVal=0;
      const endStockByCode={};
      const stockValBySupplier={};
      const salesSorted = [...sales]
        .filter(s => (s.items||[]).some(r => !r.isEmptyItem))
        .sort((a,b) => (b.date||"").localeCompare(a.date||""));

      // Same as Current Status: get all records on mEnd date first, fallback to latest available
      const endDateSales = mEnd
        ? salesSorted.filter(s => s.date === mEnd)
        : [];
      const endSalesToUse = endDateSales.length > 0
        ? endDateSales
        : salesSorted.slice(0, 1);

      // Same as Current Status: per item prefer sold>0 row, else take highest endStock
      const endStockItemMap = {};
      endSalesToUse.forEach(sale => {
        (sale.items||[]).filter(r => !r.isEmptyItem).forEach(r => {
          const es = parseFloat(r.endStock);
          if (isNaN(es)) return;
          const existing = endStockItemMap[r.code];
          const soldQty = parseFloat(r.sold) || 0;
          if (!existing) {
            endStockItemMap[r.code] = { ...r, _sold: soldQty };
          } else {
            // Prefer row with sold > 0; otherwise keep highest endStock
            if (soldQty > 0 && existing._sold === 0) {
              endStockItemMap[r.code] = { ...r, _sold: soldQty };
            } else if (es > parseFloat(existing.endStock)) {
              endStockItemMap[r.code] = { ...r, _sold: soldQty };
            }
          }
        });
      });

      Object.entries(endStockItemMap).forEach(([code, r]) => {
        const item = invMap[code] || invMap[r.id];
        const uc = Number(item?.unitCost) || Number(r.unitCost) || 0;
        const q  = parseFloat(r.endStock) || 0;
        if (q > 0 && uc > 0) {
          endStockVal += q * uc;
          endStockByCode[code] = { name: r.name || item?.name || code, qty: q, unitCost: uc };
          if (r.supplier) stockValBySupplier[r.supplier] = (stockValBySupplier[r.supplier] || 0) + q * uc;
        }
      });

      const costOfSales = openingStockVal+totalPurchase+transInAmt-transOutAmt-endStockVal;
      const grossProfit = netSalesAmt-costOfSales;

      // ── Expenses ──
      const expByAcc={};
      expenses.forEach(e=>{
        const aid=e.account_id||e.acc||"Uncategorised";
        if (!expByAcc[aid]) { const cr=(coa||[]).find(c=>c.id===aid); expByAcc[aid]={name:cr?.name||e.description||aid,total:0,id:aid}; }
        expByAcc[aid].total+=Number(e.amount)||0;
      });
      const expRange  = (f,t)=>Object.values(expByAcc).filter(e=>e.id>=f&&e.id<=t).reduce((a,e)=>a+e.total,0);
      const expDetail = (f,t)=>Object.values(expByAcc).filter(e=>e.id>=f&&e.id<=t);
            const expSaleMkt=expRange("5501","5649"), expAdmin=expRange("5650","5799");
      const expFinance=expRange("5800","5899"), expOther=expRange("5900","5999");
      const totalExp=expSaleMkt+expAdmin+expFinance+expOther;

      // ── Visa Card Interest → Income Statement Finance Charge ──
// Source: card_ledger.interest (already loaded month-scoped in cardLedgerAll).
// Kept OUT of totalExp on purpose (Cash Flow / Expense Summary use totalExp).
const CARD_MARKER_TYPES = ["bf", "pending", "cd_manual", "different"];

// FIX: this variable was used below and passed to setData() but never declared,
// causing "ReferenceError: visaCardInterestLedger is not defined".
// Card bank names (Amex is identified by "AMEX" in the name; every other card is Visa)
const { data: cardBankRows } = await supabase.from("bank_accounts")
  .select("id,bank").eq("account_type", "card");
const cardBankById = {};
(cardBankRows || []).forEach(c => { cardBankById[c.id] = c.bank || ""; });

// Card interest taken automatically from the Card Settlement ledger (this month)
let cardIntVisa = 0, cardIntAmex = 0;
(cardLedgerAll || []).forEach(r => {
  if (CARD_MARKER_TYPES.includes(r.balance_type)) return;
  const interest = Number(r.interest) || 0;
  if (!(interest > 0)) return;
  if (/amex/i.test(cardBankById[r.card_id] || "")) cardIntAmex += interest;
  else cardIntVisa += interest;
});
const visaCardInterestLedger = cardIntVisa + cardIntAmex;
const visaCardInterestAdd = visaCardInterestLedger;

// Manually-entered card interest expenses (5800–5899). These are excluded from
// the reports because the card settlement figure above replaces them.
const manualCardIntExp = Object.values(expByAcc)
  .filter(e => e.id >= "5800" && e.id <= "5899" && /card.*interest/i.test(e.name || ""))
  .reduce((a, e) => a + e.total, 0);

      // ── Discounts & Empty ──
      const discBySup={}, emptyDiscBySup={}, empSoldByName={}, empRetByName={};
      apPayments.forEach(p=>{ const d=Number(p.discount)||0; if(d>0){const s=p.supplier_id||"Other"; discBySup[s]=(discBySup[s]||0)+d;} });
      sales.forEach(s=>(s.items||[]).filter(r=>r.isEmptyItem&&r.supplier!=="EMPTY PURCHASE").forEach(e=>{
        const key=e.supplier||e.name||"Empty";
        const sol=parseFloat(e.sold)||0, ret=parseFloat(e.return_)||0, rate=parseFloat(e.rate)||0;
        if(sol>0) empSoldByName[key]=(empSoldByName[key]||0)+sol*rate;
        if(ret>0) empRetByName[key]=(empRetByName[key]||0)+ret*rate;
      }));
      const totalDiscPayment=Object.values(discBySup).reduce((a,v)=>a+v,0);
      const totalDiscEmpty=Object.values(emptyDiscBySup).reduce((a,v)=>a+v,0);
      const totalEmpSold=Object.values(empSoldByName).reduce((a,v)=>a+v,0);
      const totalEmpRet=Object.values(empRetByName).reduce((a,v)=>a+v,0);

      // ── Supplier Credit Ledger 6% Discount & VAT → Income Statement ──
      // For the selected outlet/month, pull every supplier's 6% Discount
      // and VAT Discount exactly as Supplier Credit Ledger computes them
      // (see computeSupplierDiscountVAT), and fold the totals into Other
      // Income. Read-only against apInvoices — Supplier Credit Ledger's
      // own screen/state/calculations are completely untouched.
     const sup6PctDiscBySup = {};
      const sup8PctDiscBySup = {};
      const supVatDiscBySup  = {};   // VAT on 6% discount
      const sup8VatDiscBySup = {};   // VAT on 8% discount
      const supDiscVatPairs = await Promise.all(
        SUPPLIERS_LIST.map(async s => [s.id, await computeSupplierDiscountVAT(outlet, month, s.id, apInvoices)])
      );
      supDiscVatPairs.forEach(([id, { sixPctDis, vatDis, eightPctDis, vatDis8 }]) => {
        if (sixPctDis > 0) sup6PctDiscBySup[id] = sixPctDis;
        if (eightPctDis > 0) sup8PctDiscBySup[id] = eightPctDis;
        if (vatDis > 0) supVatDiscBySup[id] = vatDis;
        if (vatDis8 > 0) sup8VatDiscBySup[id] = vatDis8;
      });
      const totalSup6PctDisc = Object.values(sup6PctDiscBySup).reduce((a, v) => a + v, 0);
      const totalSup8PctDisc = Object.values(sup8PctDiscBySup).reduce((a, v) => a + v, 0);
      const totalSupVatDisc  = Object.values(supVatDiscBySup).reduce((a, v) => a + v, 0);
      const totalSup8VatDisc = Object.values(sup8VatDiscBySup).reduce((a, v) => a + v, 0);

           const totalLuxuryDisc = await loadLuxuryDiscTotal(outlets, month);
      // Price History Total Value for THIS month only, from the existing Price History source.
           // Same rows + Stock values the Price History screen uses: Σ (margin × Stock)
      // for price changes dated inside the selected month, per outlet.
      let priceHistoryOtherInc = 0;
      try {
        if (month) {
          for (const o of outlets) {
            const stockMap = await getPriceHistoryStock(o);
            const phRows = buildHistoryRows(inv, overridesByOutlet[o] || {})
              .filter(r => r.date.slice(0, 7) === month);
             priceHistoryOtherInc += phRows.reduce(
              (a, r) => a + r.margin * (Number(stockMap?.[r.rowKey]) || 0), 0);
          }
        }
      } catch (e) { console.error("Price History total failed:", e); }
      const totalOtherInc=totalDiscPayment+totalDiscEmpty+totalSup6PctDisc+totalSup8PctDisc+totalSupVatDisc+totalSup8VatDisc+totalLuxuryDisc;
      const totalIncome=grossProfit+totalOtherInc;
      const netProfit=totalIncome-totalExp;
 
       // "daysheet" rows (from S_Cash.jsx's "Day Sheet Balance" field) are
      // a manually-entered physical cash count for one date — informational
      // only, same as bf/petty_cash/coins/pending/different — and must be
      // excluded here exactly like S_Cash.jsx's own dedupedLedger already
      // does. Missing this was the real cause of the huge Cash In Hand
      // figure: every daysheet entry was being summed as if it were a real
      // debit transaction, on top of the actual cash ledger.
      const CASH_NON_TXN_TYPES = ["bf","petty_cash","coins","pending","different","daysheet"];
      const cashLedgerTxns = cashLedger.filter(r => !CASH_NON_TXN_TYPES.includes(r.balance_type));
      // FIX: cashBal must be the running balance as of month-END (every
      // txn from the start through mEnd), not just txns dated inside the
      // selected month — otherwise months after the first show a wrong
      // total (e.g. Rs.30,767,158 instead of the real Rs.566,206).
      const cashUpToMonthEnd = mEnd ? cashLedgerAllTime.filter(r => r.date <= mEnd) : cashLedgerAllTime;
      const cashUpToMonthEndTxns = cashUpToMonthEnd.filter(r => !CASH_NON_TXN_TYPES.includes(r.balance_type));
            // Same rule as S_Cash's ledger: the latest Day Sheet Balance (counted cash) on/before
      // month-end replaces the running balance; only later transactions are added after it.
      // Single outlet only (day sheets are per outlet); "ALL" keeps the old behaviour.
      const lastDaySheet = outlet === "ALL" ? null : cashUpToMonthEnd
        .filter(r => r.balance_type === "daysheet")
        .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
        .map(r => ({ date: r.date, amt: (Number(r.debit)||0) - (Number(r.credit)||0) }))
        .pop() || null;
      const cashTxnsForBal = lastDaySheet
        ? cashUpToMonthEndTxns.filter(r => r.date > lastDaySheet.date)
        : cashUpToMonthEndTxns;
      const cashBal=(lastDaySheet ? lastDaySheet.amt : cashBF)+cashTxnsForBal.reduce((a,r)=>a+(Number(r.debit)||0),0)-cashTxnsForBal.reduce((a,r)=>a+(Number(r.credit)||0),0);
      // marker row (bankBF already covers "bf" separately) so a B/F,
      // monthly B/F, Pending, manual C/D, or Different row dated inside
      // the selected month doesn't get summed twice into bankBal.
      const bankLedgerTxns = bankLedger.filter(r => !["bf","bf_monthly","pending","cd_manual","different"].includes(r.balance_type));
      const bankUpToMonthEnd = mEnd ? bankLedgerAllTime.filter(r => r.date <= mEnd) : bankLedgerAllTime;
      const bankUpToMonthEndTxns = bankUpToMonthEnd.filter(r => !["bf","bf_monthly","pending","cd_manual","different"].includes(r.balance_type));
      const bankBal=bankBF+bankUpToMonthEndTxns.reduce((a,r)=>a+(Number(r.debit)||0),0)-bankUpToMonthEndTxns.reduce((a,r)=>a+(Number(r.credit)||0),0);
      const arBal=arLedger.reduce((a,r)=>a+(Number(r.debit)||0)-(Number(r.credit)||0),0);
      const apInvTotal=apInvoices.reduce((a,i)=>a+(Number(i.amount)||0),0);
      const apPaidTotal=apPayments.reduce((a,p)=>a+(Number(p.amount)||0)+(Number(p.discount)||0),0);
      const apBal=apInvTotal-apPaidTotal;

      // Legacy approximation (last empty-item sale's endStock × rate) —
      // kept only as a fallback figure; the real Empty Stock valuation is
      // now emptyLoanStockVal (Physical + Loan, computed further below from
      // the Empty Loan Register) and is applied to emptyStockVal after that.
      let emptyStockValLegacy=0;
      const latestEmpSale=salesSorted.find(s=>(s.items||[]).some(r=>r.isEmptyItem));
      if(latestEmpSale)(latestEmpSale.items||[]).filter(r=>r.isEmptyItem&&r.supplier!=="EMPTY PURCHASE")
        .forEach(r=>{ const es=parseFloat(r.endStock); if(!isNaN(es)) emptyStockValLegacy+=es*(parseFloat(r.rate)||0); });
      let emptyStockVal=emptyStockValLegacy; // reassigned once emptyLoanStockVal is computed below

      const coaNonCurrentAssets=(coa||[]).filter(a=>a.id>="1500"&&a.id<="1999");
      const coaCurrentLiab=(coa||[]).filter(a=>a.id>="2000"&&a.id<="2499");
      const coaNonCurrentLiab=(coa||[]).filter(a=>a.id>="2500"&&a.id<="2999");
      const coaCapital=(coa||[]).filter(a=>a.id>="3000"&&a.id<="3999");
      let totalCurrentAssets=endStockVal+emptyStockVal+cashBal+bankBal+arBal;
      const totalCurrentLiab=apBal;
      let totalAssets=totalCurrentAssets;
      let ownerEquity=totalAssets-totalCurrentLiab;

      // ── Sales by day ──
      const salesByDay={};
      salesSortedAsc.forEach((s, idx) => {
        const d = dayOf(s.date);
        const todayAmt = (s.items||[]).filter(r=>!r.isEmptyItem)
          .reduce((a,r)=>a+(parseFloat(r.sold)||0)*(parseFloat(r.rate)||0), 0);
        const prevAmt = idx > 0
          ? (salesSortedAsc[idx-1].items||[]).filter(r=>!r.isEmptyItem)
              .reduce((a,r)=>a+(parseFloat(r.sold)||0)*(parseFloat(r.rate)||0), 0)
          : 0;
        salesByDay[d] = (salesByDay[d]||0) + (todayAmt - prevAmt);
      });
      // ── Expenses by day ──
      const expByDay={};
      expenses.forEach(e=>{ const d=dayOf(e.date); expByDay[d]=(expByDay[d]||0)+(Number(e.amount)||0); });

     // ── Cost of Sales by item ──
     const cosByItem = {};
     const soldQtyByCode = {}; // real daily sold qty, used only to decide which items to show

    sales.forEach(s => (s.items || []).filter(r => !r.isEmptyItem).forEach(r => {
    const item = invMap[r.code] || invMap[r.id];
    const uc = Number(item?.unitCost) || Number(r.unitCost) || 0;
    if (!cosByItem[r.code]) cosByItem[r.code] = { code: r.code, name: r.name || item?.name || r.code, type: r.type || item?.type || "", purchase: 0, transIn: 0, transOut: 0, returns: 0, adj: 0, unitCost: uc };

   cosByItem[r.code].purchase += parseFloat(r.purchase)    || 0;
   cosByItem[r.code].transIn  += parseFloat(r.transferIn)  || 0;
   cosByItem[r.code].transOut += parseFloat(r.transferOut) || 0;
   cosByItem[r.code].returns  += parseFloat(r.returns)     || 0; 
   cosByItem[r.code].adj      += parseFloat(r.stkSE)       || 0; // same field as Current Status "ADJ. TO STK"

  // track real sold qty separately — purely to decide inclusion, not displayed
  soldQtyByCode[r.code] = (soldQtyByCode[r.code] || 0) + (parseFloat(r.sold) || 0);
}));

// Derive Sold per formula: Opening + Purchase + TransIn − TransOut − Adj
Object.keys(cosByItem).forEach(code => {
  const it = cosByItem[code];
  it.opening = openingStockByCode[code]?.qty || 0;
  it.sold = it.opening + it.purchase + it.transIn - it.transOut - it.adj;
});

// Only keep items that were actually sold this month (real activity, not the derived figure)
Object.keys(cosByItem).forEach(code => {
  if (!(soldQtyByCode[code] > 0)) delete cosByItem[code];
});

      // ── Cash Flow ──
      // Total Sales Cash — matches Sales Summary's "Daily Sale" total
      // exactly: sold × rate per item, only for items whose supplier maps
      // to a known brand (same brandOf() filter Sales Summary uses, which
      // silently skips unmapped suppliers).
      const totalDailySaleCash = sales.reduce((a, s) => {
        if (month && monthOf(s.date) !== month) return a;
        return a + (s.items || []).filter(r => !r.isEmptyItem).reduce((sum, r) => {
          const bk = brandOf(r.supplier);
          if (!bk) return sum;
          const qty = parseFloat(r.sold) || 0;
          return sum + qty * (parseFloat(r.rate) || 0);
        }, 0);
      }, 0);

      // Bank Deposit — matches Sales Summary's "Total Bank Deposit" exactly:
      // only rows actually entered as "Bank Deposit" (excludes transfer
      // reference rows and B/F/pending/CD marker rows).
      const bankDeposit = (bankLedger||[]).reduce((a,r) => {
        if (["bf","bf_monthly","pending","cd_manual","different"].includes(r.balance_type)) return a;
        if ((r.description||"").trim().toLowerCase() !== "bank deposit") return a;
        return a + (Number(r.debit)||0);
      }, 0);

      // Visa Card Deposit — matches Sales Summary's "Total Card Settlement"
      // exactly: card ledger credit (gross settlement) side, excluding
      // marker rows.
      const totalCardSettle = (cardLedgerAll||[]).reduce((a,r) => {
        if (["bf","pending","cd_manual","different"].includes(r.balance_type)) return a;
        return a + (Number(r.credit)||0);
      }, 0);

      // Personal Drawings / Other Cash Payments — Excel's "CASH PAYEMENT"
      // sheet, fed by cash_ledger rows tagged balance_type "drawing" /
      // "other_cash" (entered from S_Expenses.jsx's Other Cash Payments card).
         const personalDrawings = cashLedgerTxns.reduce((a,r)=> r.balance_type==="drawing" ? a+(Number(r.credit)||0) : a, 0);
        const otherCashPayments = cashLedgerTxns.reduce((a,r)=> r.balance_type==="other_cash" ? a+(Number(r.credit)||0) : a, 0);
        const otherPayments = cashLedgerTxns.reduce((a,r)=> r.balance_type==="other_payment" ? a+(Number(r.credit)||0) : a, 0);
      // Personal Drawings paid from a bank account (Bank Ledger, in-month).
      // Kept separate from personalDrawings so Cash Flow Statement (cash only) is unaffected.
      const bankPersonalDrawings = (bankLedger||[]).reduce((a,r) => {
        if (["bf","bf_monthly","pending","cd_manual","different"].includes(r.balance_type)) return a;
        if (!(r.description||"").trim().toLowerCase().startsWith("personal drawing")) return a;
        return a + (Number(r.credit)||0);
      }, 0);

      // Personal Drawings paid from a card account (Card Settlement Ledger, in-month).
      // Saved by the Other Cash Payments card branch with txn_type "drawing".
      const cardPersonalDrawings = (cardLedgerAll||[]).reduce((a,r) => {
        if (r.txn_type !== "drawing") return a;
        return a + (Number(r.debit)||0);
      }, 0);

      // Other Cash Payment breakdown by category (BB CASH/BBB/UBB/DBB/
      // K.K Loan/UG Discount/Other) — same cashLedgerTxns source as
      // otherCashPayments above (already month-scoped via inMonth()),
      // just grouped by description instead of summed into one total.
      // Sum of this map always equals otherCashPayments — no double count,
      // no new transaction, no change to how Other Cash Payment is saved.
    const OCP_CATEGORY_LABELS = [
  "BB CASH", "BBB", "UBB", "DBB", "MR.KK LOAN", "UG DISCOUNT",
  "IDL DISCOUNT", "DCSL BEER DISCOUNT", "ROCKLAND DISCOUNT",
];
const ocpByCategory = {};
cashLedgerTxns.forEach(r => {
  if (r.balance_type !== "other_cash") return;
  const rawDesc = (r.description || "").trim();
  const upper = rawDesc.toUpperCase();
  // Known categories are grouped. Anything else (e.g. "OTHER - Staff welfare")
  // keeps its full description as its own line.
  const label = OCP_CATEGORY_LABELS.find(l => l === upper) || rawDesc || "OTHER";
  ocpByCategory[label] = (ocpByCategory[label] || 0) + (Number(r.credit) || 0);
});

      const cashFlowIn=totalDailySaleCash+totalEmpSold;
      const cashFlowOut=totalExp+totalCardSettle+totalEmpRet+bankDeposit+totalReturns+personalDrawings+otherCashPayments+otherPayments;
      const netCashFlow=cashFlowIn-cashFlowOut;
                // ── Empty Bottles ──
      // KEY CHANGE: grouped by Supplier + Item/Code (not supplier alone), so
      // multiple empty-bottle varieties from the same supplier (e.g. DCSL's
      // DEMP Q / DEMP P / DEMP N) get fully independent daily figures and
      // running balances, while still nesting under the supplier for display.
          const empDailyData={};   // itemKey -> { day: {...} }
      const empItemMeta={};    // itemKey -> { supplier, code, label }
      sales.forEach(s=>{ const day=dayOf(s.date);
        (s.items||[]).filter(r=>r.isEmptyItem&&r.supplier!=="EMPTY PURCHASE").forEach(e=>{
          const supplier = e.supplier || "Empty";
          const itemCode = e.code || e.itemCode || e.name || "ITEM";
          const key = `${supplier}::${itemCode}`;
          // The size/type (Q/P/N) is already the last word of the item's
          // own code (Empty Stock master shows codes like "DEMP Q",
          // "DEMP P", "DEMP N" — confirmed against the inventory screen),
          // and separate sale rows already exist per size (each with its
          // own distinct code), so pulling it straight from itemCode here
          // needs no separate master-table lookup and can't go stale.
          // e.name on the saved sale row is generic ("DES EMP") for every
          // size, which is why the label needs this suffix appended.
          const codeParts = itemCode.trim().split(/\s+/);
          const sizeSuffix = codeParts.length > 1 ? codeParts[codeParts.length - 1] : "";
          if(!empItemMeta[key]) empItemMeta[key] = { supplier, code: itemCode, label: (e.name || itemCode) + (sizeSuffix ? ` - ${sizeSuffix}` : "") };
          if(!empDailyData[key]) empDailyData[key]={};
          if(!empDailyData[key][day]) empDailyData[key][day]={sold:0,return_:0,purchase:0,invPurchase:0,received:0,invIssue:0,issue:0,stkSE:0};
          empDailyData[key][day].sold+=parseFloat(e.sold)||0; empDailyData[key][day].return_+=parseFloat(e.return_)||0;
          empDailyData[key][day].purchase+=parseFloat(e.purchase)||0; empDailyData[key][day].invPurchase+=parseFloat(e.invPurchase)||0;
          empDailyData[key][day].received+=parseFloat(e.received)||0; empDailyData[key][day].invIssue+=parseFloat(e.invIssue)||0;
          empDailyData[key][day].issue+=parseFloat(e.issue)||0; empDailyData[key][day].stkSE+=parseFloat(e.stkSE)||0;
        });
      });
      // Supplier (parent) → ordered list of item keys (children), preserving
      // first-seen order so DCSL's Q/P/N stay grouped together in sequence.
      const empSupplierGroups = [];
      const empSupplierIndex = {};
      Object.keys(empItemMeta).forEach(key => {
        const { supplier } = empItemMeta[key];
        if (!(supplier in empSupplierIndex)) {
          empSupplierIndex[supplier] = empSupplierGroups.length;
          empSupplierGroups.push({ supplier, items: [] });
        }
        empSupplierGroups[empSupplierIndex[supplier]].items.push(key);
      });

      // Real opening balance (B/F) per supplier, taken from the first empty-item
      // sale record in the month (same "first date, actual openingStock" pattern
      // used above for Main opening stock). Without this, every supplier's
      // running balance always started the month at 0 regardless of the real
      // carried-forward balance, so B/F (and every day after it) was wrong.
            // Same "first date, actual openingStock" pattern as before, but now
      // keyed per item (Supplier::Code) instead of per supplier, so each
      // DCSL variety carries forward its own correct B/F.
      const empOpeningByItem = {};
      const empSalesSortedAsc = [...sales]
        .filter(s => (s.items||[]).some(r => r.isEmptyItem && r.supplier!=="EMPTY PURCHASE"))
        .sort((a,b) => (a.date||"").localeCompare(b.date||""));
      const firstEmpDate = empSalesSortedAsc[0]?.date;
      const firstEmpDateSales = firstEmpDate
        ? empSalesSortedAsc.filter(s => s.date === firstEmpDate)
        : [];
      firstEmpDateSales.forEach(sale => {
        (sale.items||[]).filter(r => r.isEmptyItem && r.supplier!=="EMPTY PURCHASE").forEach(r => {
          const supplier = r.supplier || "Empty";
          const itemCode = r.code || r.itemCode || r.name || "ITEM";
          const key = `${supplier}::${itemCode}`;
          const q = parseFloat(r.openingStock) || 0;
          empOpeningByItem[key] = (empOpeningByItem[key] || 0) + q;
        });
      });
      // ── Empty Loan Register — mirrors the Excel STOCK sheet's "EMPTIES
      // STOCK / P/L LOAN DETAILS" box: TYPE | PHYSICAL | LOAN | ACTUAL |
      // RATE | AMOUNT, for every bottle item and every crate type.
      //   PHYSICAL = the item's own running stock balance (same formula as
      //              EmptyBottles' totalBal / the crate ledger's balance)
      //   LOAN     = bf_loan (carried forward, entered by the user) +
      //              this period's Received − Issued movement
      //   ACTUAL   = PHYSICAL + LOAN
      //   AMOUNT   = ACTUAL × RATE (rate: user override, else the item's
      //              unit cost from the Empty Inventory Master, else 0)
      const emptyInvByCode = {};
      (emptyInvMaster || []).forEach(i => { emptyInvByCode[i.code] = i; });

      const emptyLoanRows = [];

     // Bottles — one row per Supplier::Code item.
    // PHYSICAL must match the selected month's Empty Bottles last BAL.
    Object.keys(empItemMeta).forEach(key => {
        const meta = empItemMeta[key];
        let physical = empOpeningByItem[key] || 0;
        let received = 0, issue = 0;
      Object.values(empDailyData[key] || {}).forEach(dd => {
             const stkSE = Number(dd.stkSE || 0);
            const ex  = stkSE > 0 ? stkSE : 0;
            const sho = stkSE < 0 ? Math.abs(stkSE) : 0;

            physical += (dd.purchase||0) + (dd.invPurchase||0) + (dd.received||0) + (dd.return_||0)
            + ex
            - (dd.invIssue||0) - (dd.issue||0) - (dd.sold||0)
            - sho;

                  received += dd.received || 0;
           issue    += (dd.issue || 0) + (dd.invIssue || 0);   // IN ISS counts as issued (same as Excel CAPITAL "ISSUED")
          });
        const movement = received - issue;
        const bfEntry = emptyLoanBF[key] || { bfLoan: 0, rate: null, details: "" };
        // Loan = B/F + Current, where Current (shown in the register's
        // Current column) is the sign-corrected -movement value
        // (Loan -> negative, O/I -> positive). Equivalent to bfLoan - movement.
        const loan = bfEntry.bfLoan - movement;
        const actual = physical + loan;
        const rate = bfEntry.rate !== null && bfEntry.rate !== undefined
       ? bfEntry.rate
       : Number(emptyInvByCode[meta.code]?.unit_cost ?? emptyInvByCode[meta.code]?.unitCost) || 0;
             emptyLoanRows.push({
       key, kind: "bottle", label: `${meta.supplier} — ${meta.label}`,
       details: bfEntry.details || "",
       physical, bfLoan: bfEntry.bfLoan, movement, loan, actual, rate, amount: actual * rate,
      });
      });

      // Crates — one row per crate type, using the raw crate_ledger rows
      // (crateLedgerAll, populated above) filtered to period-end.
      const mEndLoan = monthEnd(month);
      LOAN_CRATE_TYPES.forEach(t => {
        const key = `CRATE::${t}`;
        const bfRow = crateLedgerAll.find(e => e.crate_type === t && e.balance_type === "bf");
        let physical = Number(bfRow?.bf || 0);
        let received = 0, issue = 0;
        crateLedgerAll
          .filter(e => e.crate_type === t && e.balance_type !== "bf" && (!mEndLoan || e.date <= mEndLoan))
          .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
          .forEach(e => {
            physical += Number(e.purchase||0) + Number(e.received||0) - Number(e.returned||0)
          + Number(e.ex||0) - Number(e.issued||0) - Number(e.sold||0) - Number(e.short||0);
            if (!mStart || (e.date >= mStart && e.date <= mEnd)) {
              received += Number(e.received || 0);
              issue    += Number(e.issued   || 0);
            }
          });
         const movement = received - issue;
         const bfEntry = emptyLoanBF[key] || { bfLoan: 0, rate: null, details: "", actualOverride: null };
         // Same Loan = B/F + Current rule as bottles, using the Plastic
         // Crate Ledger's own received/issue movement (unchanged source).
         const loan = bfEntry.bfLoan - movement;
// Crates: staff can type the counted Actual directly, overriding
// the computed Physical+Loan figure. Everything else (Physical,
// Movement, Loan, Rate, Amount) keeps the same logic as before.
          const actual = bfEntry.actualOverride !== null && bfEntry.actualOverride !== undefined
         ? bfEntry.actualOverride
        : physical + loan;
        const rate = bfEntry.rate || 0;
           emptyLoanRows.push({
           key, kind: "crate", label: t,
          details: bfEntry.details || "",
          actualOverride: bfEntry.actualOverride,
          physical, bfLoan: bfEntry.bfLoan, movement, loan, actual, rate, amount: actual * rate,
        });
      });

          // Re-apply any not-yet-confirmed local edits on top of the freshly
      // fetched rows (see pendingEmptyLoanEditsRef above), recomputing the
      // same derived fields (loan/actual/amount) each row was built with —
      // no new formula, just re-running the existing one with the locally
      // known-correct inputs instead of whatever the fetch returned.
      emptyLoanRows.forEach(row => {
        const pending = pendingEmptyLoanEditsRef.current[row.key];
        if (!pending) return;
        if (pending.details !== undefined) row.details = pending.details;
        if (pending.bfLoan !== undefined) {
          row.bfLoan = pending.bfLoan;
          row.loan = row.bfLoan - row.movement;
        }
        if (pending.actualOverride !== undefined) {
          row.actualOverride = pending.actualOverride;
        }
        row.actual = (row.kind === "crate" && row.actualOverride !== null && row.actualOverride !== undefined)
          ? row.actualOverride
          : row.physical + row.loan;
        if (pending.rate !== undefined) row.rate = pending.rate;
        row.amount = row.actual * row.rate;
      });

      const emptyLoanStockVal = emptyLoanRows.reduce((a, r) => a + r.amount, 0);

      // Now that the real Empty Stock valuation is known, fold it into the
      // Balance Sheet totals computed earlier (they started out using the
      // cruder emptyStockValLegacy figure as a placeholder).
      emptyStockVal = emptyLoanStockVal;
      totalCurrentAssets = endStockVal + emptyStockVal + cashBal + bankBal + arBal;
      totalAssets = totalCurrentAssets;
      ownerEquity = totalAssets - totalCurrentLiab;
      

      // crateLedgerAll is already accumulated above (all-time, not month-filtered,
      // since we need the cumulative balance as of period-end for the crate
      // section in Stock Summary — no cost/rate data exists for crates, so
      // it stays quantity-only and doesn't feed into the monetary Net Position).
      // ── Capital Ledger (partner contributions/drawings) ──
      // Mirrors Excel CAPITAL sheet's BY MR.K.K/K.J/K.M (contributions)
      // and TO MR.K.K.Personal/K.J/K.M/Building Owner/Licensee/Manager Loan (drawings).
      const capitalByParty = {};
      capitalLedger.forEach(e => {
        const p = e.party || "Other";
        if (!capitalByParty[p]) capitalByParty[p] = { in: 0, out: 0 };
        capitalByParty[p][e.direction] += Number(e.amount || 0);
      });
      const totalCapitalIn  = capitalLedger.filter(e => e.direction === "in").reduce((a, e) => a + Number(e.amount || 0), 0);
      const totalCapitalOut = capitalLedger.filter(e => e.direction === "out").reduce((a, e) => a + Number(e.amount || 0), 0);
      // Only commit this response if no newer load() has started since —
     // otherwise an older, slower call would clobber a newer, faster one.
     if (requestId !== loadIdRef.current) return;
         setData({ inv, coa, totalSalesAmt, totalReturns, netSalesAmt, openingStockVal, openingStockByCode, totalPurchase, totalPurchaseEmpty, purBySup, transInAmt, transOutAmt, endStockVal, endStockByCode, costOfSales, grossProfit, openingStockValIS, totalPurchaseIS, purMainBySupIS, endStockValIS, openingStockByCodeIS, openingStockOrderIS,endStockByCodeIS,endStockOrderIS, stockValBySupplierIS, discBySup, emptyDiscBySup, empSoldByName, empRetByName, totalDiscPayment, totalDiscEmpty, sup6PctDiscBySup, supVatDiscBySup, totalSup6PctDisc, totalSupVatDisc, sup8PctDiscBySup, totalSup8PctDisc, sup8VatDiscBySup,totalSup8VatDisc, totalLuxuryDisc, totalOtherInc, totalIncome, totalEmpSold, totalEmpRet, expByAcc, expSaleMkt, expAdmin, expFinance, expOther, expDetail, totalExp, netProfit, emptyStockVal, cashBal, bankBal, cashBF, bankBF, arBal, apInvoices, apPayments, apBal, totalCurrentAssets, totalCurrentLiab, totalAssets, ownerEquity, coaNonCurrentAssets, coaCurrentLiab, coaNonCurrentLiab, coaCapital, cashFlowIn, cashFlowOut, netCashFlow, bankDeposit, totalCardSettle, totalDailySaleCash, personalDrawings, bankPersonalDrawings, cardPersonalDrawings, otherCashPayments, otherPayments, ocpByCategory, cashLedger, bankLedger, salesByDay, expByDay, sales, purchases, expenses, returns, transfers, cosByItem, empDailyData, empItemMeta, empSupplierGroups, empOpeningByItem, capitalByParty, totalCapitalIn, totalCapitalOut, crateLedgerAll, cardLedgerAll, stockValBySupplier,  positionLedgerAll, emptyLoanRows, emptyLoanStockVal,emptyStockValLegacy, visaCardInterestAdd, visaCardInterestLedger, cardIntVisa, cardIntAmex, manualCardIntExp, emptyDeductionIS, emptyPintsQtyIS, emptyNipsQtyIS, csProfitTotalIS, priceHistoryOtherInc });
    } catch (err) {
      console.error("Reports load error:", err);
    } finally {
      if (requestId === loadIdRef.current && !silent) setLoading(false);
    }
  }, [outlet, month, outletList]); // eslint-disable-line

   useEffect(() => { load(); }, [load]);

  return { data, loading, refresh: load, recordEmptyLoanEdit };
}

// ══════════════════════════════════════════════════════
// INCOME STATEMENT
// Per PDF: Sales Revenue → Returns → Net → Cost of Sales → Gross Profit
//          → Other Income → Total Income → Expenses → Net Profit
// ══════════════════════════════════════════════════════
    function IncomeStatement({ d, outlet, month }) {
    const {
    totalSalesAmt, totalReturns, netSalesAmt,
    purBySup,
    transInAmt, transOutAmt,
    discBySup, emptyDiscBySup,
    totalDiscPayment, totalDiscEmpty,
    sup6PctDiscBySup = {}, supVatDiscBySup = {}, totalSup6PctDisc = 0, totalSupVatDisc = 0,
        sup8PctDiscBySup = {}, totalSup8PctDisc = 0,
        sup8VatDiscBySup = {}, totalSup8VatDisc = 0,
        totalLuxuryDisc = 0,
        totalOtherInc,
        expDetail, expSaleMkt, expAdmin, expFinance, expOther, totalExp,
        visaCardInterestAdd = 0,
        cardIntVisa = 0,
        cardIntAmex = 0,
        manualCardIntExp = 0,
        priceHistoryOtherInc = 0,
        emptyDeductionIS = 0,
        csProfitTotalIS = null,
         purMainBySupIS = {},
    // Opening Stock / Purchases / End Stock now come from Current Status
    // (opening qty, total purchase qty, in-hand stock qty × each item's
    // outlet unit cost) instead of Daily Sale's first/last saved date.
    // Kept local to this component so Balance Sheet, Purchase Summary,
    // UG Book, Stock Summary, and Cost of Sales Summary are unaffected.
    openingStockValIS: openingStockVal,
    openingStockByCodeIS: openingStockByCode,
    openingStockOrderIS: openingStockOrder,
    totalPurchaseIS: totalPurchase,
    endStockValIS: endStockVal,
    endStockByCodeIS: endStockByCode,
    endStockOrderIS: endStockOrder,
  } = d;

    // Sales Revenue is already net of returns (returns are saved as negative
  // "sold" qty in Daily Sale), so returns are NOT deducted again here.
  // Stock-based cost = Opening + Purchases + Transfer In − Transfer Out − End Stock
  const stockCostOfSales = openingStockVal + totalPurchase + transInAmt - transOutAmt - endStockVal;

  // Cost of Sales that makes Gross Profit equal the Current Status profit
  const costOfSales = csProfitTotalIS !== null
    ? totalSalesAmt - csProfitTotalIS
    : stockCostOfSales;

  // Difference between the two cost methods (price changes / invoice adjustments)
  const costValuationAdj = stockCostOfSales - costOfSales;

   const grossProfit = (totalSalesAmt - costOfSales) - emptyDeductionIS;

  // Manual Other Income entries (saved per outlet + month)
  const [manualEntries, setManualEntries] = useState([]);
  const [moDesc, setMoDesc]     = useState("");
  const [moAmt, setMoAmt]       = useState("");
  const [moSign, setMoSign]     = useState("+");
  const [moSaving, setMoSaving] = useState(false);
  const [moError, setMoError]   = useState(null);
  useEffect(() => {
    let cancelled = false;
    setManualEntries([]);
    loadManualOtherIncome(outlet, month)
      .then(rows => { if (!cancelled) { setManualEntries(rows); setMoError(null); } })
      .catch(err => { if (!cancelled) setMoError("Could not load manual entries: " + err.message); });
    return () => { cancelled = true; };
  }, [outlet, month]);

  async function handleAddManual() {
    const amt = parseFloat(moAmt);
    if (!moDesc.trim() || !(amt > 0)) { setMoError("Enter a description and an amount greater than 0."); return; }
    setMoSaving(true); setMoError(null);
    try {
      const row = await addManualOtherIncome(outlet, month, moDesc.trim(), amt, moSign);
      setManualEntries(prev => [...prev, row]);
      setMoDesc(""); setMoAmt(""); setMoSign("+");
    } catch (err) { setMoError("Save failed: " + err.message); }
    finally { setMoSaving(false); }
  }

  const manualNet = manualEntries.reduce((a, e) => a + signedManual(e), 0);
  // Existing Other Income + Price History value + manual entries (each counted once)
  const totalOtherIncIS = totalOtherInc + priceHistoryOtherInc + manualNet;
  const totalIncome = grossProfit + totalOtherIncIS;
  const expFinanceIS = expFinance - manualCardIntExp + visaCardInterestAdd;
  const totalExpIS   = totalExp - manualCardIntExp + visaCardInterestAdd;
  const netProfit     = totalIncome - totalExpIS;

  // Show More / Show Less — Cost of Sales item-level detail rows only.
  // Default OFF (Show Less) so both screen and print default to the
  // clean summary-totals view; item rows only render (and therefore
  // only print) when staff explicitly expands them.
  const [showCosDetails, setShowCosDetails] = useState(false);

  return (
        <ReportWrap title="Income Statement" outlet={outlet} month={month}>
      {/* Manual Other Income Entry */}
      <tr className="no-print">
        <td colSpan={3} style={{ padding: "10px 12px" }}>
          <div style={{ padding: "10px 12px", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--gld2)", marginBottom: 8 }}>Manual Other Income Entry</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
              <input type="text" placeholder="Description" value={moDesc} disabled={outlet === "ALL"}
                onChange={e => setMoDesc(e.target.value)}
                style={{ padding: "6px 10px", width: 220, background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 12, color: "var(--txt)" }} />
              <input type="number" step="0.01" min="0" placeholder="Amount" value={moAmt} disabled={outlet === "ALL"}
                onChange={e => setMoAmt(e.target.value)}
                style={{ padding: "6px 10px", width: 130, background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 12, color: "var(--txt)" }} />
              <select value={moSign} disabled={outlet === "ALL"} onChange={e => setMoSign(e.target.value)}
                style={{ padding: "6px 10px", background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 12, color: "var(--txt)" }}>
                <option value="+">+</option>
                <option value="-">-</option>
              </select>
              <button className="btn btnd btnsm" onClick={handleAddManual} disabled={moSaving || outlet === "ALL"}>
                {moSaving ? "Saving…" : "Add Entry"}
              </button>
              <span style={{ fontSize: 11, color: "var(--mut)" }}>
                {outlet === "ALL" ? "Select a single outlet to add entries." : `Saved for ${month || "the selected month"} only.`}
              </span>
              {moError && <span style={{ fontSize: 11, color: "var(--red)" }}>{moError}</span>}
            </div>
          </div>
        </td>
      </tr>

      {/* Sales Revenue */}
          <TR label="Sales Revenue" val={totalSalesAmt} bold total />
    

      {/* Cost of Sales */}
      <SH>Cost of Sales</SH>
      <tr className="no-print">
        <td colSpan={3} style={{ padding: "0 12px 6px" }}>
          <button className="btn btnd btnsm" onClick={() => setShowCosDetails(v => !v)}>
            {showCosDetails ? "Show Less" : "Show More"}
          </button>
        </td>
      </tr>
     <TR label="Opening Stock" col2={openingStockVal} indent={1} />
      {showCosDetails && (openingStockOrder || Object.keys(openingStockByCode))
        .filter(code => openingStockByCode[code]?.qty > 0)
        .map(code => {
          const v = openingStockByCode[code];
          return (
            <TR key={code} label={`${v.name || code}  (${fmtN(v.qty)} × Rs.${fmt(v.unitCost)})`} col2={v.qty * v.unitCost} indent={2} />
          );
        })}
      <TR label="(+) Purchases" col2={totalPurchase} indent={1} />
           {showCosDetails && Object.entries(purMainBySupIS).map(([supId, amt]) => (
        <TR key={`pur-${supId}`} label={supId.replace(/^\d{4}-/, "")} col2={amt} indent={2} />
      ))}

      {transInAmt > 0  && <TR label="(+) Transfer In"  col2={transInAmt}  indent={1} />}
      {transOutAmt > 0 && <TR label="(-) Transfer Out" col2={transOutAmt} neg indent={1} />}

    
    <TR label="(-) End Stock" col2={endStockVal} neg indent={1} />
{/* ...showCosDetails end-stock rows... */}

{/* MOVED UP: must sit above the total so the column foots */}
{Math.abs(costValuationAdj) > 0.005 && (
  <TR
    label={costValuationAdj > 0 ? "(-) Price change revaluation" : "(+) Price change revaluation"}
    col2={Math.abs(costValuationAdj)}
    indent={1}
  />
)}

<TR label="Cost of Sales" val={costOfSales} neg total />

{/* NEW subtotal = Excel V433 */}
<TR label="Gross Profit before Empty Deduction" val={totalSalesAmt - costOfSales} bold total />
{emptyDeductionIS !== 0 && <TR label="(-) Empty Deduction" val={emptyDeductionIS} neg indent={1} />}

<TR label="Gross Profit / (Loss)" val={grossProfit} bold total neg={grossProfit < 0} />
      {/* Other Income */}
           <SH>Other Income</SH>

      {Object.entries(discBySup).map(([sup, amt]) => (
        <TR key={`dp-${sup}`} label={`${sup.replace(/^\d{4}-/, "")} Discount on Payment`} col2={amt} indent={1} />
      ))}

      {Object.entries(emptyDiscBySup).map(([sup, amt]) => (
        <TR key={`de-${sup}`} label={`${sup} Discount on Empty`} col2={amt} indent={1} />
      ))}

      {Object.entries(sup6PctDiscBySup).map(([sup, amt]) => (
        <TR key={`s6-${sup}`} label={`${sup.replace(/^\d{4}-/, "")} 6% Discount`} col2={amt} indent={1} />
      ))}

      {Object.entries(supVatDiscBySup).map(([sup, amt]) => (
        <TR key={`sv-${sup}`} label={`${sup.replace(/^\d{4}-/, "")} VAT`} col2={amt} indent={1} />
      ))}

      {Object.entries(sup8PctDiscBySup).map(([sup, amt]) => (
        <TR key={`s8-${sup}`} label={`${sup.replace(/^\d{4}-/, "")} 8% Discount`} col2={amt} indent={1} />
      ))}

      {Object.entries(sup8VatDiscBySup).map(([sup, amt]) => (
        <TR key={`sv8-${sup}`} label={`${sup.replace(/^\d{4}-/, "")} VAT (8%)`} col2={amt} indent={1} />
      ))}

            {totalLuxuryDisc > 0 && (
        <TR label="Luxury Brand 16% Discount" col2={totalLuxuryDisc} indent={1} />
      )}

       <TRSplit label="Price Increase/Decrease" col2={Math.abs(priceHistoryOtherInc)} neg={priceHistoryOtherInc < 0} indent={1} />

        {manualEntries.map(e => (
        <TRSplit key={`mo-${e.id}`} label={e.description}
        col2={Number(e.amount) || 0} neg={e.sign === "-"} indent={1} />
      ))}

      <TR label="Total Other Income" val={totalOtherIncIS} bold total />
      <TR label="Total Income" val={totalIncome} bold total />

      {/* Expenses */}
      <SH>Sale &amp; Marketing Expenses (5501–5649)</SH>
      {expDetail("5501", "5649").map(e => <TR key={e.id} label={e.name} col2={e.total} indent={1} />)}
      <TR label="Total Sale &amp; Marketing" val={expSaleMkt} neg bold />

      <SH>Administration (5650–5799)</SH>
      {expDetail("5650", "5799").map(e => <TR key={e.id} label={e.name} col2={e.total} indent={1} />)}
      <TR label="Total Administration" val={expAdmin} neg bold />

        <SH>Finance Charge (5800–5899)</SH>
       {expDetail("5800", "5899").filter(e => !/card.*interest/i.test(e.name || "")).map(e => <TR key={e.id} label={e.name} col2={e.total} indent={1} />)}
      {cardIntVisa > 0 && <TR label="Visa Card Interest" col2={cardIntVisa} indent={1} />}
      {cardIntAmex > 0 && <TR label="Amex Card Interest" col2={cardIntAmex} indent={1} />}
      <TR label="Total Finance Charge" val={expFinanceIS} neg bold />

      <SH>Other Expenses (5900–5999)</SH>
      {expDetail("5900", "5999").map(e => <TR key={e.id} label={e.name} col2={e.total} indent={1} />)}
       <TR label="Total Other Expenses" val={expOther} neg bold />

      <TR label="Total Expenses" val={totalExpIS} neg total />
      <TR label="Net Profit / (Loss)" val={netProfit} bold total />
    </ReportWrap>
  );
}

// ══════════════════════════════════════════════════════
// BALANCE SHEET
// Per PDF spec — account ranges from COA
// ══════════════════════════════════════════════════════
function BalanceSheet({ d, outlet, month }) {
  const {
    endStockVal, emptyStockVal,
    cashBal, bankBal, arBal, apBal,
    totalCurrentAssets, totalAssets, totalCurrentLiab, ownerEquity,
    netProfit,
    coaNonCurrentAssets,
  } = d;

  return (
    <ReportWrap title="Balance Sheet" outlet={outlet} month={month}>
      {/* Non-current Assets */}
      {coaNonCurrentAssets.length > 0 && (
        <>
          <SH>Non-current Assets (1500–1999)</SH>
          {coaNonCurrentAssets.map(a => (
            <TRSplit key={a.id} label={a.name} col2={0} indent={1} />
          ))}
        </>
      )}

      {/* Current Assets */}
      <SH>Current Assets (1000–1499)</SH>
      <TRSplit label="Main Stock"  col2={endStockVal}   indent={1} />
      <TRSplit label="Empty Stock"                           col2={emptyStockVal}  indent={1} />
      <TRSplit label="Cash in Hand"                          col2={cashBal}         indent={1} />
      <TRSplit label="Bank"                                  col2={bankBal}         indent={1} />
      <TRSplit label="Accounts Receivable (1100)"            col2={arBal}           indent={1} />
      <TRSplit label="Total Assets" col3={totalAssets} bold total />

      {/* Total Capital */}
      <SH>Total Capital</SH>
      <TRSplit label="Net Profit / (Loss) — from Income Statement" col2={netProfit} indent={1} />
      <TRSplit label="Total Capital" col3={ownerEquity} bold total />

      {/* Non-current Liabilities */}
      <SH>Non-current Liabilities (2500–2999)</SH>

      {/* Current Liabilities */}
      <SH>Current Liabilities (2000–2499)</SH>
      <TRSplit label="Accounts Payable" col2={apBal} indent={1} />
      <TRSplit label="Total Current Liabilities" col3={totalCurrentLiab} bold total />

      <TRSplit label="Total Capital and Liabilities" col3={ownerEquity + totalCurrentLiab} bold total />
    </ReportWrap>
  );
}

// Short/Excess details row: Short and Excess side by side, negatives in ( )
const SEDRow = ({ label, s, x, bold = false, total = false }) => {
  const cell = v => (v < 0 ? "(Rs." + fmt(Math.abs(v)) + ")" : "Rs." + fmt(v));
  const color = v => (v < 0 ? "var(--red)" : total ? "var(--grn)" : "var(--txt)");
  const base = { padding: "5px 14px", textAlign: "right", fontFamily: "'JetBrains Mono',monospace", fontSize: 12, fontWeight: bold || total ? 700 : 400 };
  return (
    <tr style={total ? { borderTop: "1.5px solid var(--bdr2)", background: "var(--s2)" } : {}}>
      <td style={{ padding: "5px 12px 5px 28px", fontSize: 12, fontWeight: bold || total ? 700 : 400, color: total ? "var(--txt)" : "var(--mut)" }}>{label}</td>
      <td style={{ ...base, color: color(s) }}>{cell(s)}</td>
      <td style={{ ...base, color: color(x) }}>{cell(x)}</td>
    </tr>
  );
};

// Same month Short/Excess calculation as the Stock/Excess tab (inventory,
// day sheet and total-sales difference), totals only.
function computeStockExcessMonth({ sales, inv, ov, ledger, bfBal, from, to }) {
  const masterByKey = {};
  (inv || []).forEach(m => { masterByKey[`${m.code}__${m.supplier}`] = m; });
  let short = 0, excess = 0;

  (sales || []).forEach(sale => {
    if (!sale.date || sale.date < from || sale.date > to) return;
    (sale.items || []).forEach(r => {
      if (r.isEmptyItem) return;
      const stkSE = Number(r.stkSE) || 0;
      const mk = `${r.code}__${r.supplier}`;
      const dated = masterByKey[mk] ? priceOnDate(masterByKey[mk], ov[mk], sale.date) : null;
      const adminSP = dated ? (Number(dated.sellingPrice) || 0) : (Number(r.adminSellingPrice) || 0);
      const rate = Number(r.rate) || adminSP;
      const sold = parseFloat(r.sold) || 0;
      const amtSE = sold === 0 ? stkSE * adminSP : (stkSE * adminSP) + ((rate - adminSP) * sold);
      if (!amtSE) return;
      if (amtSE < 0) short += Math.abs(amtSE); else excess += amtSE;
    });
  });

  const lastAuto = {};
  (ledger || []).forEach((e, idx) => { if (e.description === "Daily Sale") lastAuto[e.date] = idx; });
  const deduped = (ledger || []).filter((e, idx) =>
    e.balance_type !== "bf" && e.balance_type !== "daysheet" &&
    (e.description !== "Daily Sale" || lastAuto[e.date] === idx));
  let prevDS = null;
  (ledger || []).filter(e => e.balance_type === "daysheet")
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach(row => {
      const dsAmt = Number(row.debit) - Number(row.credit);
      const balanceAsOf = (prevDS ? prevDS.amt : bfBal) + deduped
        .filter(e => e.date <= row.date && (!prevDS || e.date > prevDS.date))
        .reduce((a, t) => a + (t.debit || 0) - (t.credit || 0), 0);
      const diff = Math.round((balanceAsOf - dsAmt) * 100) / 100;
      prevDS = { date: row.date, amt: dsAmt };
      if (row.date < from || row.date > to || !diff) return;
      if (diff > 0) short += diff; else excess += -diff;
    });

  const lastSaleByDate = {};
  (sales || []).forEach(sale => {
    if (!sale.date || sale.date < from || sale.date > to) return;
    if (sale.total === undefined || sale.total === null || sale.total === "") return;
    if (!(sale.items || []).filter(r => !r.isEmptyItem).length) return;
    lastSaleByDate[sale.date] = sale;
  });
  Object.values(lastSaleByDate).forEach(sale => {
    const base = (sale.items || []).filter(r => !r.isEmptyItem)
      .reduce((a, r) => a + (parseFloat(r.sold) || 0) * (parseFloat(r.rate) || 0), 0);
    const diff = Math.round(((Number(sale.total) || 0) - base) * 100) / 100;
    if (!diff) return;
    if (diff < 0) short += -diff; else excess += diff;
  });

  return { short, excess };
}

// ══════════════════════════════════════════════════════
// CAPITAL SHEET
// Per PDF: Owner's Capital + Net Profit - Drawings - Commission = Total Capital
// ══════════════════════════════════════════════════════
  function CapitalSheet({ d, outlet, month }) {
    const {
    cashBal, bankBal, endStockVal, coaCapital,
    capitalByParty = {}, totalCapitalIn = 0, totalCapitalOut = 0,
   personalDrawings: cashPersonalDrawings = 0, bankPersonalDrawings = 0, cardPersonalDrawings = 0, otherCashPayments = 0, ocpByCategory = {},
  } = d;
  const personalDrawings = cashPersonalDrawings + bankPersonalDrawings + cardPersonalDrawings; // cash + bank + card
  // NOTE: sup6PctDiscBySup / supVatDiscBySup (UG & IDL Sales Commission)
  // are no longer used on the Capital Sheet — both commissions have been
  // removed from the Capital category per updated spec. They remain
  // available on Income Statement (d.sup6PctDiscBySup / d.supVatDiscBySup)
  // — this destructure change is local to CapitalSheet only.
    // NOT d.netProfit — that's computed from the old Daily-Sale-based
    // stock figures. Income Statement's ACTUAL displayed Net Profit/Loss
    // is a separate local calculation there, built from the IS-based
    // (Current Status) stock figures. Reproduce that exact same formula
    // from the same underlying `d` fields so Capital Sheet's Net
    // Profit/Loss always equals what Income Statement shows for this
    // selected month — no duplicate raw-data computation, just the same
    // combination Income Statement itself uses.

   // Same Gross Profit as Income Statement: Current Status profit − DCSL Empty Deduction
  const costOfSalesIS = (d.openingStockValIS || 0) + (d.totalPurchaseIS || 0)
    + (d.transInAmt || 0) - (d.transOutAmt || 0) - (d.endStockValIS || 0);
  const grossProfitIS = (d.csProfitTotalIS ?? ((d.totalSalesAmt || 0) - costOfSalesIS)) - (d.emptyDeductionIS || 0);
    // Same Other Income the Income Statement shows: existing total + Price Increament
  // + this month's manual entries (loaded from the same income_other_entries table).
  const [manualOtherEntries, setManualOtherEntries] = useState([]);
  useEffect(() => {
    let cancelled = false;
    setManualOtherEntries([]);              
    loadManualOtherIncome(outlet, month)
      .then(rows => { if (!cancelled) setManualOtherEntries(rows); })
      .catch(err => console.error("Capital Sheet manual other income load failed:", err));
    return () => { cancelled = true; };
  }, [outlet, month]);
  const manualOtherNet = manualOtherEntries.reduce((a, e) => a + signedManual(e), 0);

  const totalOtherIncIS = (d.totalOtherInc || 0) + (d.priceHistoryOtherInc || 0) + manualOtherNet;
  const totalIncomeIS = grossProfitIS + totalOtherIncIS;
   const netProfit = totalIncomeIS - ((d.totalExp || 0) - (d.manualCardIntExp || 0) + (d.visaCardInterestAdd || 0));

    const [ownersCapital, setOwnersCapitalState] = useState(0);
  const [ocDateInput, setOcDateInput] = useState(today());
  const [ocAmountInput, setOcAmountInput] = useState("");
  const [ocSaving, setOcSaving] = useState(false);
  const [ocError, setOcError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getOwnersCapital(outlet, month).then(entry => {
      if (cancelled) return;
      setOwnersCapitalState(entry?.amount || 0);
      setOcDateInput(entry?.date || today());
      setOcAmountInput(entry?.amount ?? "");
      setOcError(null);
    }).catch(err => {
      if (!cancelled) setOcError("Could not load Owners' Capital: " + err.message);
    });
    return () => { cancelled = true; };
  }, [outlet, month]);

  async function handleSetOwnersCapital() {
    setOcSaving(true);
    setOcError(null);
    const amt = parseFloat(ocAmountInput) || 0;
    try {
      const entry = await setOwnersCapital(outlet, ocDateInput, amt, month);
      if (entry) {
        setOwnersCapitalState(entry.amount);
      } else {
        // Save call returned no row — most likely the owners_capital table
        // is missing a UNIQUE constraint on (outlet_id, month), which the
        // upsert's onConflict target requires. Reflect the entered value
        // in the UI so it isn't silently lost, and surface the failure
        // instead of pretending it saved.
        setOwnersCapitalState(amt);
        setOcError("Could not save Owners' Capital — check that owners_capital has a UNIQUE constraint on (outlet_id, month) and correct permissions.");
      }
    } catch (err) {
      setOwnersCapitalState(amt);
      setOcError("Save failed: " + err.message);
    } finally {
      setOcSaving(false);
    }
  }



  // ── Capital Represented By — Stock Summary's own Net Position Total,
  // for the selected outlet/month (item 10) ──
  const [netPositionTotal, setNetPositionTotal] = useState(null);
  useEffect(() => {
    let cancelled = false;
    computeNetPositionTotal(outlet, month, d).then(v => { if (!cancelled) setNetPositionTotal(v); });
    return () => { cancelled = true; };
  }, [outlet, month, d]);

     const parties = Object.keys(capitalByParty);

  // ── Short/Excess details (read-only; does not touch any other figure) ──
  const [seCalc, setSeCalc] = useState(null);
  useEffect(() => {
    if (!month || outlet === "ALL") { setSeCalc(null); return; }
    let cancelled = false;
    Promise.all([getCashLedger(outlet), getCashBF(outlet), loadOutletOverridesFromDB(outlet, false)])
      .then(([ledger, bf, ov]) => {
        if (cancelled) return;
        setSeCalc(computeStockExcessMonth({
          sales: d.sales, inv: d.inv, ov: ov || {}, ledger: ledger || [],
          bfBal: Number(bf) || 0, from: monthStart(month), to: monthEnd(month),
        }));
      })
      .catch(() => { if (!cancelled) setSeCalc(null); });
    return () => { cancelled = true; };
  }, [outlet, month, d]);

  const seMS = monthStart(month), seME = monthEnd(month);
  const posSE = (d.positionLedgerAll || []).filter(e => e.category_group === "stock_se");
  const seBf  = cat => Number(posSE.find(e => e.category === cat && e.date === seMS)?.amount) || 0;
    const seSum = cat => posSE.filter(e => e.category === cat && e.date >= seMS && e.date <= seME)
    .reduce((a, e) => a + (Number(e.amount) || 0), 0);
  const seSumSigned = cat => posSE.filter(e => e.category === cat && e.date >= seMS && e.date <= seME)
    .reduce((a, e) => a + (e.direction === "out" ? -1 : 1) * (Number(e.amount) || 0), 0);
  const seDet = seCalc && {
    bfS:  seBf("short_bf"),  bfX:  seBf("excess_bf"),
    monS: seCalc.short  + seSum("manual_short"),
    monX: seCalc.excess + seSum("manual_excess"),
    recS: seSum("short_recover"), recX: seSum("excess_recover"),
    emS:  seSumSigned("empty_short"),   emX:  seSumSigned("empty_excess"),
    othS: seSumSigned("others_short"),  othX: seSumSigned("others_excess"),
  };
  // Last Month Excess Recover: direction "out" = deduct, "in" = add
  const lmRows = posSE
    .filter(e => (e.category === "lastmonth_short" || e.category === "lastmonth_excess") && e.date >= seMS && e.date <= seME)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const lmSigned = e => (e.direction === "out" ? -1 : 1) * (Number(e.amount) || 0);
  const lmS = lmRows.filter(e => e.category === "lastmonth_short").reduce((a, e) => a + lmSigned(e), 0);
    const lmX = lmRows.filter(e => e.category === "lastmonth_excess").reduce((a, e) => a + lmSigned(e), 0);

  // Others: one row per saved entry, with its description
  const othRows = posSE
    .filter(e => (e.category === "others_short" || e.category === "others_excess") && e.date >= seMS && e.date <= seME)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

  // Total Capital (before Partner Contribution/Drawings) = Owners' Capital
  // + Net Profit/Loss only. UG Sales Commission and Personal Drawings no
  // longer reduce this figure — Personal Drawings now flows into
  // Drawings (TO) below instead (per updated spec).
  const totalCapitalBase = ownersCapital + netProfit;

  // Drawings (TO) — unchanged Partner Drawings (totalCapitalOut) + Other
  // Cash Payment drawings (otherCashPayments), now ALSO including Personal
  // Drawings (personalDrawings), per updated spec.
  const totalDrawingsTO = totalCapitalOut + otherCashPayments + personalDrawings;

  // Final Total Capital = Total Capital + Contributions (BY) − Drawings (TO)
  const finalTotalCapital = totalCapitalBase + totalCapitalIn - totalDrawingsTO;

  return (
    <ReportWrap title="Capital Sheet" outlet={outlet} month={month}>
      {/* ── Owners' Capital entry (month-scoped) ── */}
      <tr className="no-print">
        <td colSpan={3} style={{ padding: "10px 12px" }}>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap", padding: "10px 12px", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 8 }}>
            <div>
              <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--mut2)", marginBottom: 3 }}>Owners' Capital Date</div>
              <input type="date" value={ocDateInput} onChange={e => setOcDateInput(e.target.value)}
                style={{ padding: "6px 10px", background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 12, color: "var(--txt)" }} />
            </div>
            <div>
              <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--mut2)", marginBottom: 3 }}>Owners' Capital Amount</div>
              <input type="number" step="0.01" value={ocAmountInput} onChange={e => setOcAmountInput(e.target.value)}
                placeholder="0.00"
                style={{ padding: "6px 10px", width: 140, background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 12, color: "var(--txt)" }} />
            </div>
             <button className="btn btnd btnsm" onClick={handleSetOwnersCapital} disabled={ocSaving}>
              {ocSaving ? "Saving…" : "Set Owners' Capital"}
            </button>
            <span style={{ fontSize: 11, color: "var(--mut)" }}>Applies only to {month || "the selected month"}.</span>
            {ocError && <span style={{ fontSize: 11, color: "var(--red)" }}>{ocError}</span>}
          </div>
        </td>
      </tr>
          <SH>Capital Summary</SH>
      <TR label="Owners' Capital" col2={ownersCapital} indent={1} />
       <TR label="Net Profit / (Loss)" col2={netProfit} indent={1} />
            {coaCapital
        .filter(a => a.id >= "3003")
        // UG Sales Commission, IDL Sales Commission, and Personal Drawing
        // are no longer part of this placeholder-only fallback list — UG/
        // IDL Commission were removed from the Capital category entirely,
        // and Personal Drawing already renders with its real computed
        // value under Drawings (TO) below, so it must not also appear
        // here as a second, zero-value placeholder row.
        .filter(a => !/UG Sales Commission/i.test(a.name || "") && !/IDL Sales Commission/i.test(a.name || "") && !/Personal Drawing/i.test(a.name || ""))
        .map(a => (
          <TR key={a.id} label={`(-) ${a.name}`} col2={0} neg indent={1} />
        ))}
      <TR label="Total" val={totalCapitalBase} bold total />

      <SH>Contributions (BY)</SH>
      {parties.length === 0 && <TR label="No contributions/drawings recorded this period" col2="" indent={1} />}
      {parties.filter(p => capitalByParty[p].in > 0).map(p => (
        <TR key={`in-${p}`} label={`BY ${p}`} col2={capitalByParty[p].in} indent={1} />
      ))}
      <TR label="Total Contributions" val={totalCapitalIn} bold total />

      <SH> Drawings (TO)</SH>
      {parties.filter(p => capitalByParty[p].out > 0).map(p => (
        <TR key={`out-${p}`} label={`TO ${p}`} col2={capitalByParty[p].out} neg indent={1} />
      ))}
        {Object.entries(ocpByCategory).filter(([, amt]) => amt > 0).map(([label, amt]) => (
        <TR key={`ocp-${label}`} label={label === "MR.KK LOAN" ? "K.K Loan" : label} col2={amt} neg indent={1} />
      ))}
      <TR label="Personal Drawings" col2={personalDrawings} neg indent={1} />
      <TR label="Total Drawings" val={totalDrawingsTO} bold total neg />

      <TR label="Total Capital" val={finalTotalCapital} bold total />

      <SH>Capital Represented By</SH>
      <TR label="Balance Stock" val={netPositionTotal ?? 0} bold total />

      {(() => {
        // Difference = Final Total Capital − Balance Stock.
        // Total Capital > Balance Stock → Short; Total Capital < Balance
        // Stock → Excess; equal → No Difference. Display uses the absolute
        // amount alongside the status label, per spec.
        const balanceStock = netPositionTotal ?? 0;
        const difference = finalTotalCapital - balanceStock;
        const status = difference > 0 ? "Short" : difference < 0 ? "Excess" : "No Difference";
        const statusColor = difference > 0 ? "var(--red)" : difference < 0 ? "var(--grn)" : "var(--mut)";
        return (
          <>
            <TR label="Difference" val={Math.abs(difference)} bold total neg={difference > 0} />
            <tr>
              <td style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, color: "var(--mut)" }}>Status</td>
              <td></td>
              <td style={{ padding: "5px 14px", textAlign: "right", fontFamily: "'JetBrains Mono',monospace", fontSize: 12, fontWeight: 700, color: statusColor }}>
                {status}
              </td>
            </tr>
          </>
        );
      })()}

        {seDet && (<>
        <SH>Short / Excess Details</SH>
        <tr>
          <td style={{ padding: "5px 12px" }}></td>
          <td style={{ padding: "5px 14px", textAlign: "right", fontSize: 11.5, fontWeight: 600, color: "var(--mut)" }}>Short</td>
          <td style={{ padding: "5px 14px", textAlign: "right", fontSize: 11.5, fontWeight: 600, color: "var(--mut)" }}>Excess</td>
        </tr>
        <SEDRow label="B/F Balance"   s={seDet.bfS}  x={seDet.bfX} />
        <SEDRow label="For the Month" s={seDet.monS} x={seDet.monX} />
        <SEDRow label="Recover"       s={-seDet.recS} x={-seDet.recX} />
        <SEDRow label="Empty"         s={seDet.emS}  x={seDet.emX} />
        {othRows.map(e => (
        <SEDRow key={e.id}
            label={`Others${e.notes ? " - " + e.notes : ""}`}
            s={e.category === "others_short"  ? lmSigned(e) : 0}
            x={e.category === "others_excess" ? lmSigned(e) : 0} />
        ))}
        {lmRows.map(e => (
          <SEDRow key={e.id}
            label={`Last Month Excess Recover${e.notes ? " - " + e.notes : ""}`}
            s={e.category === "lastmonth_short"  ? lmSigned(e) : 0}
            x={e.category === "lastmonth_excess" ? lmSigned(e) : 0} />
        ))}
         <SEDRow label="Balance" total
          s={seDet.bfS + seDet.monS - seDet.recS + seDet.emS + seDet.othS + lmS}
          x={seDet.bfX + seDet.monX - seDet.recX + seDet.emX + seDet.othX + lmX} />
      </>)}
       
      <tr>
        <td colSpan={3} style={{ padding: "10px 12px", fontSize: 10.5, color: "var(--mut)", fontStyle: "italic" }}>
          Note: In the next month, this period's Net Profit is auto-added to Owner's Capital.
          Enter partner contributions/drawings from the Capital Ledger page (staff nav).
        </td>
      </tr>
    </ReportWrap>
  );
}

// ══════════════════════════════════════════════════════
// CASH FLOW STATEMENT
// ══════════════════════════════════════════════════════
  function CashFlowStatement({ d, outlet, month }) {
      const {
    totalDailySaleCash, empSoldByName, empRetByName,
    totalEmpSold, totalEmpRet,
    cashFlowIn, cashFlowOut, netCashFlow,
    bankDeposit, totalCardSettle, totalReturns, totalExp,
    personalDrawings, otherCashPayments, otherPayments = 0, ocpByCategory = {},
    cashPettyCash, cashCoins, cashPendingBal, cashDiffSigned,
    cashBF, cashBal,
  } = d;

  // Cash Balance Detail plug — mirrors Excel: Petty Cash + Coins +
  // Total Pending + Cash (ledger) + Different = Total, shown for both
  // B/F and End columns (petty/coins/pending/different are point-in-time
  // figures entered for the period, so they read the same on both sides;
  // only "Cash" moves between B/F and End).
  const detailTotalBF  = cashPettyCash + cashCoins + cashPendingBal + cashBF + cashDiffSigned;
  const detailTotalEnd = cashPettyCash + cashCoins + cashPendingBal + cashBal + cashDiffSigned;

  return (
    <ReportWrap title="Cash Flow Statement" outlet={outlet} month={month}>
      <SH>Cash Inflows</SH>
      <TR label="Total Sales Cash" col2={totalDailySaleCash} indent={1} />
      {totalEmpSold > 0 && <TR label="Empty Sold" col2={totalEmpSold} indent={1} />}
      {Object.entries(empSoldByName).map(([n, v]) => (
        <TR key={n} label={`  BY ${n}`} col2={v} indent={2} />
      ))}
      <TR label="(1) Total Cash Inflows" val={cashFlowIn} bold total />

      <SH>Cash Outflows</SH>
            <TR label="Day Sheet Expenses"     col2={totalExp}           indent={1} />
      {personalDrawings > 0 && <TR label="Personal Drawings"    col2={personalDrawings}  indent={1} />}
      {Object.entries(ocpByCategory).filter(([, amt]) => amt > 0).map(([label, amt]) => (
        <TR key={`cf-ocp-${label}`} label={label === "MR.KK LOAN" ? "K.K Loan" : label} col2={amt} indent={1} />
      ))}
      {otherPayments > 0 && <TR label="Other Payments" col2={otherPayments} indent={1} />}
      <TR label="Bank Deposit"       col2={bankDeposit}      indent={1} />
      <TR label="Visa Card Deposit"  col2={totalCardSettle}  indent={1} />
      {totalEmpRet > 0 && <TR label="Empty Return" col2={totalEmpRet} indent={1} />}
      {Object.entries(empRetByName).map(([n, v]) => (
        <TR key={n} label={`  TO ${n}`} col2={v} indent={2} />
      ))}
      {totalReturns > 0 && <TR label="Return Goods" col2={totalReturns} indent={1} />}
      <TR label="(2) Total Cash Outflows" val={cashFlowOut} bold total />
      <TR label="(1) − (2) Net Cash Balance" val={netCashFlow} bold total />

      <SH>Cash Balance Detail</SH>
      <tr>
        <td style={{ padding:"5px 12px" }}></td>
        <td style={{ padding:"5px 14px", textAlign:"right", fontSize:11.5, fontWeight:600, color:"var(--mut)" }}>B/F Balance</td>
        <td style={{ padding:"5px 14px", textAlign:"right", fontSize:11.5, fontWeight:600, color:"var(--mut)" }}>End Balance</td>
      </tr>
      <TRSplit label="Petty Cash"    col2={cashPettyCash}  col3={cashPettyCash} />
      <TRSplit label="Coins"         col2={cashCoins}      col3={cashCoins} />
      <TRSplit label="Total Pending" col2={cashPendingBal} col3={cashPendingBal} />
      <TRSplit label="Cash" col2={cashBF} col3={cashBal} />
      <TRSplit label="Different" col2={cashDiffSigned} col3={cashDiffSigned} />
      <TRSplit label="Total" col2={detailTotalBF} col3={detailTotalEnd} bold total />
      <TRSplit label="Net Cash" col3={netCashFlow} bold total />
    </ReportWrap>
  );
  }

// ══════════════════════════════════════════════════════════════════════════
// SALES SUMMARY
//
// DATA SOURCE (confirmed from S_Inventory.jsx source):
//   Each saved sale item has:
//     r.supplier  → e.g. "DCSL" or "2001-DCSL" (numeric prefix stripped on display)
//     r.code      → e.g. "D0056"
//     r.type      → e.g. "Q", "P", "N"  (item size/type badge — NOT the brand)
//     r.sold      → cumulative sold qty (incremental diff used for daily calc)
//     r.rate      → selling price per unit
//     r.isEmptyItem → true for empty bottle items (excluded here)
//
// BRAND GROUPING: group by supplier name (strip "XXXX-" prefix if present)
//   IDL          → supplier contains "IDL"
//   RL           → supplier contains "RL" or "ROCKLAND"
//   DCSL         → supplier contains "DCSL" (but NOT "DCSL BEER")
//   UG           → supplier contains "UG"
//   LION BREWERY → supplier contains "LION BREWERY" or "LION"
//   DCSL BEER    → supplier contains "DCSL BEER"
//   TODDY        → supplier contains "TODDY"
//
// COLUMN LAYOUT (matches Excel sheet exactly):
//   DATE | DAILY SALE | DAILY DEPOSIT
//   | IDL(Amt+Qty) | RL(Amt+Qty) | DCSL(Amt+Qty) | UG(Amt+Qty)
//   | LION BREWERY(Amt+Qty) | DCSL BEER(Amt+Qty)
//   | TODDY(Amt only)
//   | PURCHASE | SOLD | OTHER
// ══════════════════════════════════════════════════════════════════════════

export const BRAND_CONFIG = [
  {
    key: "IDL",
    label: "IDL",
    match: s => s.includes("IDL") && !s.includes("ROYAL") && !s.includes("USW"),
    hasQty: false,
  },
  {
    key: "RL",
    label: "RL",
    match: s => s.includes("ROCKLAND") || (s === "RL") || s.startsWith("RL ") || s.endsWith(" RL"),
    hasQty: false,
  },
  {
    key: "DCSL",
    label: "DCSL",
    match: s => s.includes("DCSL") && !s.includes("DCSL BEER") && !s.includes("BEER"),
    hasQty: false,
  },
  {
    key: "UG",
    label: "UG",
    match: s => s === "UG" || s.includes("2003-UG") || s.endsWith("-UG") || s.startsWith("UG-"),
    hasQty: false,
  },
  {
    key: "LION BREWERY",
    label: "LION BREWERY",
    match: s => s.includes("LION"),
    hasQty: false,
  },
  {
    key: "DCSL BEER",
    label: "DCSL BEER",
    match: s => s.includes("DCSL BEER") || (s.includes("BEER") && s.includes("DCSL")),
    hasQty: false,
  },
  {
    key: "TODDY",
    label: "TODDY",
    match: s => s.includes("TODDY"),
    hasQty: false, // Amount only — no Qty column
  },
];

// Normalise supplier string: strip "XXXX-" numeric prefix, uppercase, trim
export function normSup(raw) {
  return (raw || "").replace(/^\d{4}-/, "").toUpperCase().trim();
}

// Return the brand key for a given raw supplier string, or null
export function brandOf(rawSupplier) {
  const s = normSup(rawSupplier);
  for (const b of BRAND_CONFIG) {
    if (b.match(s)) return b.key;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────
function SalesSummary({ d, outlet, month }) {
  const { sales, totalSalesAmt, bankLedger, purchases, cardLedgerAll } = d;

  // ── 1. Per-brand, per-day aggregates ─────────────────────────────────
  const brandDay = {};
  BRAND_CONFIG.forEach(b => { brandDay[b.key] = {}; });

  const dailySale = {};
  const dailySold = {};

  const salesFiltered = [...sales].filter(s => (s.items || []).some(r => !r.isEmptyItem));

  salesFiltered.forEach(s => {
    if (month && monthOf(s.date) !== month) return;
    const day = dayOf(s.date);

    (s.items || []).filter(r => !r.isEmptyItem).forEach(r => {
      const qty = parseFloat(r.sold) || 0;
      const amt = qty * (parseFloat(r.rate) || 0);

      dailySale[day] = (dailySale[day] || 0) + amt;
      dailySold[day] = (dailySold[day] || 0) + qty;

      const bk = brandOf(r.supplier);
      if (!bk) return;

      if (!brandDay[bk][day]) brandDay[bk][day] = { amt: 0, qty: 0 };
      brandDay[bk][day].amt += amt;
      brandDay[bk][day].qty += qty;
    });

    if (s.total !== undefined && s.total !== null && s.total !== "") {
      const itemsTotal = (s.items || []).filter(r => !r.isEmptyItem)
        .reduce((a, r) => a + (parseFloat(r.sold) || 0) * (parseFloat(r.rate) || 0), 0);
      dailySale[day] = (dailySale[day] || 0) + ((Number(s.total) || 0) - itemsTotal);
    }
  });

  // ── 2. Daily Deposit ─────────────────────────────────────────────────
  const dailyDeposit = {};
  (bankLedger || []).forEach(r => {
    if (["bf", "bf_monthly", "pending", "cd_manual", "different"].includes(r.balance_type)) return;
    if (month && monthOf(r.date) !== month) return;
    const desc = (r.description || "").trim().toLowerCase();
    if (desc !== "bank deposit") return;
    const day = dayOf(r.date);
    const deb = Number(r.debit) || 0;
    if (deb > 0) dailyDeposit[day] = (dailyDeposit[day] || 0) + deb;
  });

  // ── 2b. Card Settlement ──────────────────────────────────────────────
  const dailyCardSettlement = {};
  (cardLedgerAll || []).forEach(r => {
    if (["bf", "pending", "cd_manual", "different"].includes(r.balance_type)) return;
    if (month && monthOf(r.date) !== month) return;
    const day = dayOf(r.date);
    const gross = Number(r.credit) || 0;
    if (gross > 0) dailyCardSettlement[day] = (dailyCardSettlement[day] || 0) + gross;
  });

  // ── 3. Purchase ──────────────────────────────────────────────────────
  const dailyPurchase = {};
  (purchases || []).forEach(p => {
    const day = dayOf(p.date);
    const lineTotal = (p.items || [])
      .filter(l => !l.isEmptyItem)
      .reduce((a, l) => a + (Number(l.amount) || (Number(l.qty) * Number(l.unitCost)) || 0), 0);
    const amt = Number(p.total) || Number(p.grand_total) || lineTotal || 0;
    if (amt > 0) dailyPurchase[day] = (dailyPurchase[day] || 0) + amt;
  });

  // ── 4. Grid + totals ─────────────────────────────────────────────────
  const days  = Array.from({ length: 31 }, (_, i) => i + 1);
  const weeks = [[1, 7], [8, 14], [15, 21], [22, 28], [29, 31]];
  const rowMm = Math.min(8, 232 / (days.length + weeks.length + 5)).toFixed(2);

  const wkBrandAmt = (bk, s, e) =>
    days.filter(d => d >= s && d <= e).reduce((a, d) => a + (brandDay[bk][d]?.amt || 0), 0);
  const wkSimple = (map, s, e) =>
    days.filter(d => d >= s && d <= e).reduce((a, d) => a + (map[d] || 0), 0);

  const grandDailySale  = Object.values(dailySale).reduce((a, v) => a + v, 0);
  const grandDeposit    = Object.values(dailyDeposit).reduce((a, v) => a + v, 0);
  const grandCardSettle = Object.values(dailyCardSettlement).reduce((a, v) => a + v, 0);
  const grandPurchase   = Object.values(dailyPurchase).reduce((a, v) => a + v, 0);
  const grandSold       = Object.values(dailySold).reduce((a, v) => a + v, 0);

  const grandBrandAmt = bk => days.reduce((a, d) => a + (brandDay[bk][d]?.amt || 0), 0);

  // ── 5. Average helpers (same rule as Excel AVERAGEIF ">0") ───────────
  // Weekly = average of days with value > 0 in that week
  // Total  = average of the weekly averages
  const avgPositive = arr => {
    const v = arr.filter(x => x > 0);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
  };
  const weekAvg = (s, e) => avgPositive(
    days.filter(d => d >= s && d <= e).map(d => dailySale[d] || 0)
  );
  const totalAvgSale = avgPositive(weeks.map(([s, e]) => weekAvg(s, e)));

  const brandWeekAvg = (bk, s, e) => avgPositive(
    days.filter(d => d >= s && d <= e).map(d => brandDay[bk][d]?.amt || 0)
  );
  const brandTotalAvg = bk => avgPositive(weeks.map(([s, e]) => brandWeekAvg(bk, s, e)));

  const mo = month
    ? new Date(month + "-01").toLocaleString("en-LK", { month: "long", year: "numeric" })
    : "All Periods";

  // ── 6. Cell styles ───────────────────────────────────────────────────
  const thBase = {
    padding: "5px 7px", fontSize: 9, fontWeight: 700, letterSpacing: ".06em",
    textTransform: "uppercase", color: "var(--mut2)", background: "var(--s3)",
    borderBottom: "1px solid var(--bdr)", borderRight: "1px solid var(--bdr)",
    whiteSpace: "nowrap",
  };
  const tdBase = (color) => ({
    padding: "4px 7px", fontSize: 11, fontFamily: "'JetBrains Mono',monospace",
    fontWeight: 400,
    color: color || "var(--txt)",
    borderRight: "1px solid rgba(63,63,70,.2)",
    borderBottom: "1px solid rgba(63,63,70,.15)",
    whiteSpace: "nowrap", textAlign: "right",
  });
  const dayTd = {
    padding: "4px 7px", fontSize: 11, fontWeight: 600, color: "var(--mut2)",
    borderRight: "1px solid var(--bdr)", borderBottom: "1px solid rgba(63,63,70,.15)",
    textAlign: "center", background: "var(--s2)",
  };
  const wkTd = (color) => ({
    padding: "5px 7px", fontFamily: "'JetBrains Mono',monospace", fontSize: 10,
    fontWeight: 700, color: color || "var(--gld2)",
    borderRight: "1px solid var(--bdr)", textAlign: "right",
  });
  const totTd = (color) => ({
    padding: "7px 10px", fontFamily: "'JetBrains Mono',monospace",
    fontWeight: 700, fontSize: 12,
    color: color || "var(--txt)",
    textAlign: "right", borderRight: "1px solid var(--bdr)",
  });

  // ── 7. Weekly subtotal row ───────────────────────────────────────────
  const WeekRow = ({ s, e }) => {
    const wSale    = wkSimple(dailySale, s, e);
    const wDeposit = wkSimple(dailyDeposit, s, e);
    const wCard    = wkSimple(dailyCardSettlement, s, e);
    const wPur     = wkSimple(dailyPurchase, s, e);
    const wSold    = wkSimple(dailySold, s, e);
    const wAvg     = weekAvg(s, e);
    return (
      <tr style={{ background: "var(--gd2)", borderBottom: "2px solid var(--bdr2)" }}>
        <td style={{ ...wkTd(), textAlign: "center", whiteSpace: "nowrap" }}>Wk {s}–{e}</td>
        <td style={wkTd()}>{wSale > 0 ? fmt(wSale) : ""}</td>
        <td style={wkTd("var(--grn)")}>{wAvg > 0 ? fmt(wAvg) : ""}</td>
        <td style={wkTd()}>{wDeposit > 0 ? fmt(wDeposit) : ""}</td>
        <td style={wkTd()}>{wCard > 0 ? fmt(wCard) : ""}</td>

        {BRAND_CONFIG.map(b => {
          const amt = wkBrandAmt(b.key, s, e);
          const avg = brandWeekAvg(b.key, s, e);
          return (
            <React.Fragment key={b.key}>
              <td style={wkTd()}>{amt > 0 ? fmt(amt) : ""}</td>
              <td style={wkTd("var(--grn)")}>{avg > 0 ? fmt(avg) : ""}</td>
            </React.Fragment>
          );
        })}

        <td style={wkTd()}>{wPur > 0 ? fmt(wPur) : ""}</td>
        <td style={wkTd()}>{wSold > 0 ? fmtN(wSold) : ""}</td>
      </tr>
    );
  };

  // ── 8. Render ────────────────────────────────────────────────────────
  return (
    <div>
      <style>{`
        @media print {
          .ssum-scroll { max-height: none !important; overflow: visible !important; }
          .ssum-print-card { background: #fff !important; border: none !important; border-radius: 0 !important; overflow: visible !important; }
          .ssum-print-head { background: #fff !important; color: #000 !important; padding: 0 0 4px !important; border: none !important; text-align: center !important; }
          .ssum-print-head div { color: #000 !important; font-family: Calibri, "Calibri (Body)", Carlito, Arial, sans-serif !important; text-align: center !important; }
          .ssum-print-head div:first-child { font-size: 30px !important; font-weight: 400 !important; line-height: 1.2 !important; }
          .ssum-print-head div:last-child { font-size: 12px !important; line-height: 1.3 !important; }
          .ssum-print-table { min-width: 0 !important; width: 100% !important; border-collapse: collapse !important; table-layout: auto; }
          .ssum-print-table tr { border: none !important; }
          .ssum-print-table th, .ssum-print-table td {
            padding: calc((var(--rh) - 3mm) / 2) 2px !important;
            font-family: Arial, sans-serif !important;
            font-size: 10px !important;
            line-height: 1.1 !important;
            color: #000 !important;
            background: #fff !important;
            border: 1px solid #000 !important;
            white-space: nowrap;
          }
        }
      `}</style>

      <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginBottom: 12 }}>
        <button className="btn btng btnsm" onClick={printA4}>{I.print} Print (A4)</button>
        <button className="btn btng btnsm" onClick={printFull}>{I.print} Print (8K)</button>
      </div>

      <div className="ssum-print-card" style={{ background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: "var(--rl)", overflow: "hidden" }}>

        <div className="ssum-print-head" style={{ padding: "16px 18px", borderBottom: "1px solid var(--bdr)", background: "var(--s2)" }}>
          <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18, marginBottom: 2 }}>Sales Summary</div>
          <div style={{ fontSize: 11, color: "var(--mut)" }}>
            {outlet === "ALL" ? "All Outlets" : outlet} &nbsp;·&nbsp; {mo}
          </div>
        </div>

        <div className="ssum-scroll" style={{ overflowX: "auto" }}>
          <table className="ssum-print-table" style={{ borderCollapse: "collapse", fontSize: 11, minWidth: 1400, "--rh": `${rowMm}mm` }}>
            <thead>
              {/* Row 1 */}
              <tr>
                <th rowSpan={2} style={{ ...thBase, textAlign: "center", minWidth: 42 }}>Date</th>
                <th rowSpan={2} style={{ ...thBase, textAlign: "right" }}>Daily Sale</th>
                <th rowSpan={2} style={{ ...thBase, textAlign: "right", color: "var(--grn)" }}>Avg Sale</th>
                <th rowSpan={2} style={{ ...thBase, textAlign: "right" }}>Daily Deposit</th>
                <th rowSpan={2} style={{ ...thBase, textAlign: "right" }}>Card Settlement</th>

                {BRAND_CONFIG.map(b => (
                  <th key={b.key} colSpan={2}
                    style={{ ...thBase, textAlign: "center", background: "var(--gd2)", color: "var(--gld2)", borderBottom: "1px solid var(--bdr2)" }}>
                    {b.label}
                  </th>
                ))}

                <th rowSpan={2} style={{ ...thBase, textAlign: "right" }}>Purchase</th>
                <th rowSpan={2} style={{ ...thBase, textAlign: "right" }}>Sold</th>
              </tr>

              {/* Row 2 — Sales / Avg under each brand */}
              <tr>
                {BRAND_CONFIG.map(b => (
                  <React.Fragment key={b.key}>
                    <th style={{ ...thBase, textAlign: "right", fontSize: 8 }}>Sales</th>
                    <th style={{ ...thBase, textAlign: "right", fontSize: 8, color: "var(--grn)" }}>Avg</th>
                  </React.Fragment>
                ))}
              </tr>
            </thead>

            <tbody>
              {days.map(day => {
                const weekBreakBefore = weeks.find(([, e]) => e === day - 1);
                const sale    = dailySale[day] || 0;
                const deposit = dailyDeposit[day] || 0;
                const card    = dailyCardSettlement[day] || 0;
                const pur     = dailyPurchase[day] || 0;
                const sold    = dailySold[day] || 0;

                return (
                  <React.Fragment key={day}>
                    {weekBreakBefore && <WeekRow s={weekBreakBefore[0]} e={weekBreakBefore[1]} />}

                    <tr style={{ borderBottom: "1px solid rgba(63,63,70,.25)" }}>
                      <td style={dayTd}>{day}</td>
                      <td style={tdBase(sale > 0 ? "var(--grn)" : "var(--mut2)")}>{sale > 0 ? fmt(sale) : "-"}</td>
                      <td style={tdBase("var(--mut2)")}>{""}</td>
                      <td style={tdBase(deposit > 0 ? "var(--blu)" : "var(--mut2)")}>{deposit > 0 ? fmt(deposit) : "-"}</td>
                      <td style={tdBase(card > 0 ? "var(--blu)" : "var(--mut2)")}>{card > 0 ? fmt(card) : "-"}</td>

                      {BRAND_CONFIG.map(b => {
                        const cell = brandDay[b.key][day];
                        return (
                          <React.Fragment key={b.key}>
                            <td style={tdBase(cell?.amt > 0 ? "var(--txt)" : "var(--mut2)")}>
                              {cell?.amt > 0 ? fmt(cell.amt) : "-"}
                            </td>
                            <td style={tdBase("var(--mut2)")}>{""}</td>
                          </React.Fragment>
                        );
                      })}

                      <td style={tdBase(pur > 0 ? "var(--gld2)" : "var(--mut2)")}>{pur > 0 ? fmt(pur) : "-"}</td>
                     <td style={tdBase(sold > 0 ? "var(--txt)" : "var(--mut2)")}>{sold > 0 ? fmtN(sold) : ""}</td>
                    </tr>
                  </React.Fragment>
                );
              })}

              <WeekRow s={29} e={31} />

              {/* Grand Total */}
              <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2)" }}>
                <td style={{ padding: "7px 10px", fontWeight: 700, fontSize: 12, borderRight: "1px solid var(--bdr)", textAlign: "center" }}>
                  Total
                </td>
                <td style={totTd("var(--grn)")}>{grandDailySale > 0 ? fmt(grandDailySale) : ""}</td>
                <td style={totTd("var(--grn)")}>{totalAvgSale > 0 ? fmt(totalAvgSale) : ""}</td>
                <td style={totTd("var(--blu)")}>{fmt(grandDeposit)}</td>
                <td style={totTd("var(--blu)")}>{fmt(grandCardSettle)}</td>

                {BRAND_CONFIG.map(b => (
                  <React.Fragment key={b.key}>
                    <td style={totTd()}>{grandBrandAmt(b.key) > 0 ? fmt(grandBrandAmt(b.key)) : ""}</td>
                    <td style={totTd("var(--grn)")}>{brandTotalAvg(b.key) > 0 ? fmt(brandTotalAvg(b.key)) : ""}</td>
                  </React.Fragment>
                ))}

                <td style={totTd("var(--gld2)")}>{grandPurchase > 0 ? fmt(grandPurchase) : ""}</td>
                <td style={totTd()}>{grandSold > 0 ? fmtN(grandSold) : ""}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════
// EXPENSE SUMMARY 
// ══════════════════════════════════════════════════════
function ExpenseSummary({ d, outlet, month }) {
  const { expenses, totalExp, coa, cardLedgerAll } = d;

  const [methodFilter, setMethodFilter] = useState("All");
  const methods = ["All", ...new Set((expenses || []).map(e => e.paid_via).filter(Boolean))];
   const acctName = accId => (coa || []).find(a => a.id === accId)?.name || accId || "—";

  const mo = month
    ? new Date(month + "-01").toLocaleString("en-LK", { month: "long", year: "numeric" })
    : "All Periods";
    // Unfiltered — deliberately NOT restricted to active/hidden, because a
  // card account that was later deactivated or hidden must still resolve
  // correctly for a PAST month's interest that already happened under it.
  // Filtering by active/hidden here was the bug: it silently dropped any
  // card account currently toggled off from ever appearing in this list,
  // even though its historical card_ledger interest rows are still valid.
  const [cardAccounts, setCardAccounts] = useState([]);
  useEffect(() => {
    let query = supabase.from("bank_accounts").select("*").eq("account_type", "card");
    if (outlet !== "ALL") query = query.eq("outlet_id", outlet);
    query.then(({ data }) => setCardAccounts(data || []));
  }, [outlet]);

  const cardAccountsById = {};
  cardAccounts.forEach(c => { cardAccountsById[c.id] = c; });

  // Matches the existing "…Card Interest" expense account already set up
  // in Chart of Accounts, if one exists — falls back to a plain label so
  // this never breaks on a schema that doesn't have it yet.
  const findInterestAcc = re => (coa || []).find(a => re.test(a.name || ""));
  const visaInterestAcc = findInterestAcc(/visa.*card.*interest/i);
  const amexInterestAcc = findInterestAcc(/amex.*card.*interest/i);

  // Data-driven: start from whichever card_ids actually carry interest in
  // the month's ledger (the source of truth), THEN resolve each one's
  // account label — rather than starting from a pre-filtered account list
  // and hoping every interest-bearing card_id is still in it.
  //
  // networkTest also now accepts "Viza" (not just "Visa") — this system's
  // own S_Card.jsx mirrors the original Excel "VIZA CARD" / "VIZA CARD 2"
  // sheets, so a card account set up under that legacy spelling in Bank
  // Master ("VIZA CARD 1", "NTB/VIZA", etc.) was matching neither
  // /visa/i nor /amex/i and silently disappearing — no row, not even a
  // zero row — which is exactly the symptom reported.
  function buildInterestRows(networkTest, interestAccMeta, fallbackLabel) {
    const byCardId = {};
    (cardLedgerAll || []).forEach(r => {
      if (["bf", "pending", "cd_manual", "different"].includes(r.balance_type)) return;
      if (!(Number(r.interest) > 0)) return;
      const acc = cardAccountsById[r.card_id];
      if (!networkTest((acc && acc.bank) || "")) return;
      if (!byCardId[r.card_id]) byCardId[r.card_id] = { acc, byDay: {}, total: 0 };
      const day = dayOf(r.date);
      const amt = Number(r.interest) || 0;
      byCardId[r.card_id].byDay[day] = (byCardId[r.card_id].byDay[day] || 0) + amt;
      byCardId[r.card_id].total += amt;
    });
    return Object.entries(byCardId).map(([cardId, v]) => {
      const acctLabel = v.acc ? `${v.acc.bank}` : `Card ${cardId}`;
      return {
        id: `${interestAccMeta ? interestAccMeta.id : fallbackLabel}_${cardId}`,
        name: `${interestAccMeta ? interestAccMeta.name : fallbackLabel} (${acctLabel})`,
        byDay: v.byDay, total: v.total,
      };
    });
  }

  // Only meaningful when no payment-method filter is applied — these rows
  // aren't tied to a paid_via (Cash/Bank/Visa Card/Amex Card/Pending), so
  // they only appear in the "All Payment Methods" view.
  const visaInterestRows = methodFilter === "All"
   ? buildInterestRows(b => !/amex/i.test(b), visaInterestAcc, "Visa Card Interest")
  : [];
const amexInterestRows = methodFilter === "All"
  ? buildInterestRows(b => /amex/i.test(b), amexInterestAcc, "Amex Card Interest")
  : [];
const cardInterestRows = [...visaInterestRows, ...amexInterestRows];

  // Safety net: any card_id with interest that matched NEITHER pattern
  // above (e.g. a bank name spelled some other way entirely) is still
  // surfaced here instead of vanishing silently a second time — so a
  // future naming mismatch is visible immediately instead of requiring
  // another round of debugging.
  const matchedCardIds = new Set(
    (cardLedgerAll || [])
      .filter(r => !["bf","pending","cd_manual","different"].includes(r.balance_type) && Number(r.interest) > 0)
      .map(r => r.card_id)
      .filter(id => {
      return !!cardAccountsById[id];
      })
  );
    const unmatchedInterestRows = methodFilter === "All"
    ? Object.entries(
        (cardLedgerAll || []).reduce((byCardId, r) => {
          if (["bf", "pending", "cd_manual", "different"].includes(r.balance_type)) return byCardId;
          if (!(Number(r.interest) > 0)) return byCardId;
          if (matchedCardIds.has(r.card_id)) return byCardId;
          if (!byCardId[r.card_id]) byCardId[r.card_id] = { acc: cardAccountsById[r.card_id], byDay: {}, total: 0 };
          const day = dayOf(r.date);
          const amt = Number(r.interest) || 0;
          byCardId[r.card_id].byDay[day] = (byCardId[r.card_id].byDay[day] || 0) + amt;
          byCardId[r.card_id].total += amt;
          return byCardId;
        }, {})
      ).map(([cardId, v]) => {
        const acctLabel = v.acc ? `${v.acc.bank}` : `Card ${cardId}`;
        return {
          id: `card_interest_other_${cardId}`,
          name: `Card Interest (${acctLabel})`,
          byDay: v.byDay, total: v.total,
        };
      })
    : [];

  // ── Pivot: one row per account/description, one column per day (1–31) ──
  const filteredExpenses = (expenses || [])
    .filter(e => methodFilter === "All" || e.paid_via === methodFilter);

  const rowsByAcc = {};
  filteredExpenses.forEach(e => {
    const aid = e.account_id || e.acc || "Uncategorised";
    if (!rowsByAcc[aid]) {
      rowsByAcc[aid] = { id: aid, name: acctName(aid) !== "—" ? acctName(aid) : (e.description || aid), byDay: {}, total: 0 };
    }
    const day = dayOf(e.date);
    const amt = Number(e.amount) || 0;
    rowsByAcc[aid].byDay[day] = (rowsByAcc[aid].byDay[day] || 0) + amt;
    rowsByAcc[aid].total += amt;
  });
  const regularRows = Object.values(rowsByAcc)
  .sort((a, b) => String(a.id).localeCompare(String(b.id)));
// Staff-entered card interest expenses are hidden; card interest comes from the Card Settlement ledger
const rows = [
  ...regularRows.filter(r => !(/card.*interest/i.test(r.name || "") && String(r.id) >= "5800" && String(r.id) <= "5899")),
  ...cardInterestRows,
  ...unmatchedInterestRows,
];

const days = Array.from({ length: 31 }, (_, i) => i + 1);
const dayTotal = day => rows.reduce((a, r) => a + (r.byDay[day] || 0), 0);
const filteredTotal = rows.reduce((a, r) => a + r.total, 0);

    const rowMm = Math.min(8, 232 / (rows.length + 2)).toFixed(2);

  // Excel export — uses the SAME rows / dayTotal / filteredTotal shown on screen
  async function downloadExpenseExcel() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Expense Summary");
    const lastCol = days.length + 2; // Description + 31 days + Total
    const colLetter = n => { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

    const FONT = { name: "Arial", size: 8 };
    const DAY_FMT = '#,##0;-#,##0;"-"';   // whole numbers, "-" for zero (as office sheet)
    const TOT_FMT = "#,##0.00";

    // Column widths: narrow day columns like the office sheet
    ws.getColumn(1).width = 32;
    for (let c = 2; c <= days.length + 1; c++) ws.getColumn(c).width = 7;
    ws.getColumn(lastCol).width = 12;

    // Title
    ws.mergeCells(1, 1, 1, lastCol);
    ws.getCell(1, 1).value =
      `Expense Summary  |  ${outlet === "ALL" ? "All Outlets" : outlet}  |  ${mo}` +
      (methodFilter !== "All" ? `  |  ${methodFilter} only` : "");
    ws.getCell(1, 1).font = { name: "Arial", size: 11, bold: true };
    ws.getRow(1).height = 18;
    ws.addRow([]).height = 6;

    const thin = { style: "thin", color: { argb: "FF000000" } };
    const border = { top: thin, left: thin, bottom: thin, right: thin };

    // Header row
    const headerRow = ws.addRow(["Description", ...days, "Total"]);
    headerRow.height = 14;
    headerRow.eachCell(cell => {
      cell.font = { ...FONT, bold: true };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = border;
    });

    // Data rows
    rows.forEach(r => {
      const row = ws.addRow([
        r.name,
        ...days.map(day => (r.byDay[day] > 0 ? r.byDay[day] : 0)),
        r.total,
      ]);
      row.height = 13.5;
      row.eachCell((cell, col) => {
        cell.font = FONT;
        cell.border = border;
        cell.alignment = { vertical: "middle", horizontal: col === 1 ? "left" : "right" };
        if (col === 1) cell.alignment = { vertical: "middle", horizontal: "left", wrapText: false };
        else cell.numFmt = col === lastCol ? TOT_FMT : DAY_FMT;
      });
      row.getCell(lastCol).font = { ...FONT, bold: true };
    });

    // Total row
    const totalRow = ws.addRow([
      methodFilter === "All" ? "Total" : `Total (${methodFilter})`,
      ...days.map(day => (dayTotal(day) > 0 ? dayTotal(day) : 0)),
     filteredTotal,
    ]);
    totalRow.height = 14;
    totalRow.eachCell((cell, col) => {
      cell.font = { ...FONT, bold: true };
      cell.border = { ...border, top: { style: "double", color: { argb: "FF000000" } } };
      cell.alignment = { vertical: "middle", horizontal: col === 1 ? "left" : "right" };
      if (col !== 1) cell.numFmt = col === lastCol ? TOT_FMT : DAY_FMT;
    });

    ws.views = [{ state: "frozen", xSplit: 1, ySplit: 3 }];

    // ── PRINT SETUP (office "EXP SUMMARY" sheet) ──
    ws.pageSetup = {
      paperSize: 130,                       // office paper code (8K) – same as before
      orientation: "landscape",
      fitToPage: true, fitToWidth: 1, fitToHeight: 1,   // Fit Sheet on One Page
      horizontalCentered: true, verticalCentered: false,
      margins: { left: 0.5, right: 0.75, top: 0.3, bottom: 0.3, header: 0.1, footer: 0.1 },
      printArea: `A1:${colLetter(lastCol)}${ws.rowCount}`,   // forces the whole table to be printed
    };
    ws.headerFooter.oddFooter = "&C&D &T";  // date + time, centred (as office)

    const buf = await wb.xlsx.writeBuffer();
    const safeOutlet = (outlet === "ALL" ? "All_Outlets" : outlet).replace(/[^\w-]+/g, "_");
    saveAs(new Blob([buf]), `Expense_Summary_${safeOutlet}_${month || "All"}.xlsx`);
  }
  const th = { padding: "6px 7px", fontSize: 9, fontWeight: 700, letterSpacing: ".05em", textTransform: "uppercase", color: "var(--mut2)", background: "var(--s3)", borderBottom: "1px solid var(--bdr)", borderRight: "1px solid var(--bdr)", whiteSpace: "nowrap", textAlign: "center", position: "sticky", top: 0, zIndex: 2 };
  const tdName = { padding: "5px 10px", fontSize: 11.5, fontWeight: 600, color: "var(--txt)", borderBottom: "1px solid rgba(63,63,70,.15)", borderRight: "1px solid var(--bdr)", whiteSpace: "nowrap", minWidth: 180, position: "sticky", left: 0, zIndex: 1, background: "var(--s1)" };
  const tdCell = (val) => ({
    padding: "4px 6px", fontSize: 10.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right",
    borderRight: "1px solid rgba(63,63,70,.2)", borderBottom: "1px solid rgba(63,63,70,.15)",
    color: val > 0 ? "var(--txt)" : "var(--mut2)", whiteSpace: "nowrap",
  });
  const tdTotal = (bold, color) => ({
    padding: "5px 10px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right",
    borderBottom: "1px solid rgba(63,63,70,.15)", fontWeight: bold ? 700 : 400,
    color: color || "var(--txt)", whiteSpace: "nowrap",
  });

      return (
    <div>
        <style>{`
        .exp-scroll { max-height: 70vh; overflow: auto; }
        .exp-prn { display: none; }
        @media print {
          .exp-scr { display: none !important; }
          .exp-prn { display: inline !important; }
          .exp-scroll { max-height: none !important; overflow: visible !important; }
          .exp-sticky-head, .exp-sticky-col, .exp-sticky-foot { position: static !important; }
          .exp-print-card { background: #fff !important; border: none !important; border-radius: 0 !important; }
         .exp-print-head { background: #fff !important; color: #000 !important; padding: 0 0 4px !important; border: none !important; text-align: center !important; }
          .exp-print-head div { color: #000 !important; font-family: Calibri, "Calibri (Body)", Carlito, Arial, sans-serif !important; text-align: center !important; }
          .exp-print-head div:first-child { font-size: 30px !important; font-weight: 400 !important; line-height: 1.2 !important; }
          .exp-print-head div:last-child { font-size: 12px !important; line-height: 1.3 !important; }
          .exp-print-table { min-width: 0 !important; width: 100% !important; border-collapse: collapse !important; table-layout: auto; }
          .exp-print-table tr { border: none !important; }
          .exp-print-table th, .exp-print-table td {
            padding: calc((var(--rh) - 3mm) / 2) 2px !important;
            font-family: Arial, sans-serif !important;
            font-size: 10px !important;
            line-height: 1.1 !important;
            color: #000 !important;
            background: #fff !important;
            border: 1px solid #000 !important;
            white-space: nowrap;
          }
        .exp-print-table td:first-child, .exp-print-table th:first-child { text-align: left !important; min-width: 0 !important; }
       
        }
      `}</style>
      <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, marginBottom: 12 }}>
        <select value={methodFilter} onChange={e => setMethodFilter(e.target.value)}
          style={{ padding: "6px 10px", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 7, fontSize: 12.5, color: "var(--txt)" }}>
          {methods.map(m => <option key={m} value={m}>{m === "All" ? "All Payment Methods" : m}</option>)}
        </select>
        <button className="btn btng btnsm" onClick={downloadExpenseExcel}>Download Excel</button>
        <button className="btn btnd btnsm" onClick={printA4}>{I.print} Print (A4)</button>
        <button className="btn btnd btnsm" onClick={printFull}>{I.print} Print (8K)</button>
      </div>

            <div className="exp-print-card" style={{ background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: "var(--rl)", overflow: "hidden" }}>
          <div className="exp-print-head" style={{ padding: "16px 18px", borderBottom: "1px solid var(--bdr)", background: "var(--s2)" }}>
          <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18, marginBottom: 2 }}>Expense Summary</div>
          <div style={{ fontSize: 11, color: "var(--mut)" }}>
            {outlet === "ALL" ? "All Outlets" : outlet} &nbsp;·&nbsp; {mo}
            {methodFilter !== "All" && <> &nbsp;·&nbsp; {methodFilter} only</>}
          </div>
        </div>
          <div className="exp-scroll" style={{ overflowX: "auto" }}>
          <table className="exp-print-table" style={{ borderCollapse: "collapse", fontSize: 11, minWidth: 1100, "--rh": `${rowMm}mm` }}>
            <thead>
              <tr>
                <th className="exp-sticky-head exp-sticky-col" style={{ ...th, textAlign: "left", minWidth: 200, left: 0, zIndex: 3 }}>Description</th>
                {days.map(day => <th key={day} className="exp-sticky-head" style={th}>{day}</th>)}
                <th className="exp-sticky-head" style={{ ...th, textAlign: "right" }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={33} style={{ padding: 24, textAlign: "center", color: "var(--mut)" }}>No expenses recorded.</td></tr>
              )}
               {rows.map(r => (
                <tr key={r.id}>
                  <td className="exp-sticky-col" style={tdName}>{r.name}</td>
                   {days.map(day => (
                    <td key={day} style={tdCell(r.byDay[day] || 0)}>
                      {r.byDay[day] > 0
                        ? <><span className="exp-scr">{fmt(r.byDay[day])}</span><span className="exp-prn">{fmtN(r.byDay[day])}</span></>
                        : "-"}
                    </td>
                  ))}
                  <td style={tdTotal(true, "var(--red)")}>{fmt(r.total)}</td>
                </tr>
              ))}

                 <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2)" }}>
                <td className="exp-sticky-foot exp-sticky-col" style={{ ...tdName, fontWeight: 700, borderRight: "1px solid var(--bdr)", bottom: 0, zIndex: 3, background: "var(--s3)" }}>
                  {methodFilter === "All" ? "Total" : `Total (${methodFilter})`}
                </td>
                {days.map(day => (
                  <td key={day} className="exp-sticky-foot" style={{ ...tdCell(dayTotal(day)), fontWeight: 700, position: "sticky", bottom: 0, zIndex: 2, background: "var(--s3)" }}>
                     {dayTotal(day) > 0
                      ? <><span className="exp-scr">{fmt(dayTotal(day))}</span><span className="exp-prn">{fmtN(dayTotal(day))}</span></>
                      : "-"}
                  </td>
                ))}
                <td className="exp-sticky-foot" style={{ ...tdTotal(true, "var(--red)"), position: "sticky", bottom: 0, zIndex: 2, background: "var(--s3)" }}>{fmt(filteredTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════
// PURCHASE SUMMARY 
// ══════════════════════════════════════════════════════
function PurchaseSummary({ d, outlet, month }) {
  const { purBySup, totalPurchase, totalPurchaseEmpty = 0, purchases = [], sales = [] } = d;
  // Purchase Summary Total = Main Stock Purchase Total + Empty Stock Purchase Total
   const grandTotalPurchase = totalPurchase + totalPurchaseEmpty;

  // UI-only regrouping: each line goes under its MAIN supplier.
  const lineAmt = l => Number(l.amount) || (Number(l.qty) * Number(l.unitCost)) || 0;
  const resolveSup = raw => {
    if (!raw) return null;
    const n = normSup(raw);
    const hit = SUPPLIERS_LIST.find(s => s.id === raw || normSup(s.id) === n || normSup(s.name) === n);
    return hit ? hit.id : null;
  };
  const UNASSIGNED = "__unassigned";
  const groups = {};
  const addLine = (k, bucket, p, l) => {
    if (!groups[k]) groups[k] = { main: new Map(), empty: new Map() };
    const m = groups[k][bucket];
    if (!m.has(p)) m.set(p, []);
    m.get(p).push(l);
  };
   // Empty item name/code -> main supplier, learned from existing Daily Sale empty rows
  const emptyNameToSup = {};
  (sales || []).forEach(s => (s.items || []).filter(r => r.isEmptyItem && r.supplier !== "EMPTY PURCHASE").forEach(r => {
    const sid = resolveSup(r.supplier);
    if (!sid) return;
    [r.name, r.code, r.itemCode].forEach(k => { if (k) emptyNameToSup[normUGName(k)] = sid; });
  }));
  // Fallback keywords if an item isn't in this month's sales. Edit to suit.
  // "BEER EMP" is not listed because it could be Lion Brewery or DCSL Beer.
  const EMPTY_KEYWORD_SUP = [
    [/^DES\b|^DEMP\b/, "2001-DCSL"],
    [/^TOD\b/,         "2007-TODDY"],
  ];
  const resolveEmptyLine = l => {
    const keys = [l.itemName, l.name, l.itemCode, l.code].map(normUGName).filter(Boolean);
    for (const k of keys) if (emptyNameToSup[k]) return emptyNameToSup[k];
    for (const k of keys) for (const [re, id] of EMPTY_KEYWORD_SUP) if (re.test(k)) return resolveSup(id) || id;
    return null;
  };

  (purchases || []).forEach(p => {
    const recSup = p.supplier_id || p.supplier || "Unknown";
    const isEmptyRecord = normSup(recSup) === "EMPTY PURCHASE";
    (p.items || []).forEach(l => {
      if (!l.isEmptyItem && !isEmptyRecord) { addLine(recSup, "main", p, l); return; }
      const target = resolveSup(l.supplier || l.supplier_id)
        || resolveEmptyLine(l)
        || (!isEmptyRecord && purBySup[recSup] && resolveSup(recSup) ? recSup : null)
        || UNASSIGNED;
      addLine(target, "empty", p, l);
    });
  });
  const orderedKeys = [
    ...Object.keys(purBySup).filter(k => groups[k]),
    ...Object.keys(groups).filter(k => !(k in purBySup)),
  ];

  return (
    <ReportWrap title="Purchase Summary" outlet={outlet} month={month}>
               {orderedKeys.map(supId => {
        const grp      = groups[supId];
        const supName  = supId === UNASSIGNED ? "Empty Purchase (supplier not identified)" : supId.replace(/^\d{4}-/, "");
        const hasMain  = grp.main.size > 0;
        const hasEmpty = grp.empty.size > 0;
        const mainLineSum = [...grp.main.values()].flat().reduce((a, l) => a + lineAmt(l), 0);
        const mainTotal   = hasMain ? (purBySup[supId]?.total ?? mainLineSum) : 0;
        const emptyTotal  = [...grp.empty.values()].flat().reduce((a, l) => a + lineAmt(l), 0);
        const showSubs    = hasMain && hasEmpty;

        const renderBucket = (bucket, tag) => [...bucket.entries()].map(([p, items]) => {
          const invTotal = items.reduce((a, l) => a + lineAmt(l), 0);
          const invNo = p.ref || p.invoice_no || p.notes?.replace(/^Inv:/, "") || "—";
          return (
            <React.Fragment key={`${tag}-${p.id || p.date}-${invNo}`}>
              {items.map((l, i) => (
                <tr key={`${tag}-${p.id || p.date}_${i}`} style={{ borderBottom: "1px solid rgba(63,63,70,.3)" }}>
                  <td style={{ padding: "5px 10px", fontSize: 11, color: "var(--mut)", fontFamily: "'JetBrains Mono',monospace" }}>{i === 0 ? p.date : ""}</td>
                  <td style={{ padding: "5px 10px", fontSize: 11, color: "var(--mut)" }}>{i === 0 ? invNo : ""}</td>
                  <td style={{ padding: "5px 10px", fontSize: 11.5, fontWeight: 600 }}>{l.itemName || l.name || l.itemCode}</td>
                  <td style={{ padding: "5px 10px", fontSize: 11.5, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>{l.qty}</td>
                  <td style={{ padding: "5px 10px", fontSize: 11.5, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", color: "var(--grn)" }}>Rs.{fmt(lineAmt(l))}</td>
                </tr>
              ))}
              <tr style={{ background: "rgba(63,63,70,.15)" }}>
                <td colSpan={4} style={{ padding: "4px 10px", fontSize: 10.5, fontWeight: 600, color: "var(--mut)", textAlign: "right" }}>Invoice {invNo} Total:</td>
                <td style={{ padding: "4px 10px", fontSize: 11, fontWeight: 700, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", color: "var(--txt)" }}>Rs.{fmt(invTotal)}</td>
              </tr>
            </React.Fragment>
          );
        });
        const subHead = (text, color) => (
          <tr><td colSpan={5} style={{ padding: "6px 10px 4px", fontSize: 10, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color, borderBottom: "1px solid var(--bdr)", background: "var(--s2)" }}>{text}</td></tr>
        );
        const subTotalRow = (label, val, color) => (
          <tr style={{ background: "rgba(63,63,70,.2)" }}>
            <td colSpan={4} style={{ padding: "5px 10px", fontSize: 11, fontWeight: 700, color: "var(--mut)", textAlign: "right" }}>{label}</td>
            <td style={{ padding: "5px 10px", fontSize: 12, fontWeight: 700, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", color }}>Rs.{fmt(val)}</td>
          </tr>
        );

        return (
          <React.Fragment key={supId}>
            <SH>{supName}</SH>
            <tr style={{ background: "var(--s2)" }}>
              {["Date", "Invoice No", "Description", "Qty", "Value"].map((h, i) => (
                <td key={i} style={{ padding: "5px 10px", fontSize: 9, fontWeight: 700, letterSpacing: ".07em", textTransform: "uppercase", color: "var(--mut2)", borderBottom: "1px solid var(--bdr)" }}>{h}</td>
              ))}
            </tr>
            {showSubs && subHead("Main Item Purchases", "var(--gld2)")}
            {renderBucket(grp.main, "m")}
            {showSubs && subTotalRow(`Main Items Subtotal (${supName}):`, mainTotal, "var(--txt)")}
            {hasEmpty && subHead("Empty Item Purchases", "var(--blu)")}
            {renderBucket(grp.empty, "e")}
            {hasEmpty && subTotalRow(`Empty Items Subtotal (${supName}):`, emptyTotal, "var(--blu)")}
            <tr style={{ background: "var(--gd2)", borderTop: showSubs ? "1.5px solid var(--bdr2)" : undefined }}>
              <td colSpan={4} style={{ padding: "6px 10px", fontSize: 11.5, fontWeight: 700, color: "var(--gld2)", textAlign: "right" }}>
                {hasEmpty ? `${supName} Grand Total:` : `Subtotal ${supName}:`}
              </td>
              <td style={{ padding: "6px 10px", fontSize: 12.5, fontWeight: 700, color: "var(--gld2)", textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>
                Rs.{fmt(mainTotal + emptyTotal)}
              </td>
            </tr>
          </React.Fragment>
        );
      })}
        {orderedKeys.length === 0 && (
        <tr><td colSpan={5} style={{ padding: 24, textAlign: "center", color: "var(--mut)" }}>No purchases recorded.</td></tr>
      )}
            <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2)" }}>
        <td colSpan={4} style={{ padding: "7px 10px", fontWeight: 700, fontSize: 12, textAlign: "right" }}>Total Purchase:</td>
        <td style={{ padding: "7px 10px", fontFamily: "'JetBrains Mono',monospace", fontWeight: 700, fontSize: 13, color: "var(--grn)", textAlign: "right" }}>Rs.{fmt(grandTotalPurchase)}</td>
      </tr>
    </ReportWrap>
  );
}

// ══════════════════════════════════════════════════════
// COST OF SALES SUMMARY
// ══════════════════════════════════════════════════════
function CostOfSalesSummary({ d, outlet, month }) {
  const { cosByItem,openingStockByCode} = d;
  const items    = Object.values(cosByItem);
  const totalCOS = items.reduce((a, i) => a + i.sold * i.unitCost, 0);

  return (
    <ReportWrap title="Cost of Sales Summary" outlet={outlet} month={month}>
      <tr style={{ background: "var(--s3)" }}>
        {["Description", "Type","Opening Stock", "Purchase", "Trans In", "Trans Out", "Return", "Adj", "Sold", "Unit Cost", "Cost of Sales"].map(h => (
          <td key={h} style={{ padding: "5px 8px", fontSize: 8.5, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--mut2)", borderBottom: "1px solid var(--bdr)", whiteSpace: "nowrap" }}>{h}</td>
        ))}
      </tr>
      {items.length === 0 && <tr><td colSpan={10} style={{ padding: 24, textAlign: "center", color: "var(--mut)" }}>No sold items this period.</td></tr>}
      {items.map(item => {
        const cos = item.sold * item.unitCost;
        const openQty = openingStockByCode[item.code]?.qty || 0;  
        return (
          <tr key={item.code} style={{ borderBottom: "1px solid rgba(63,63,70,.3)" }}>
            <td style={{ padding: "5px 8px", fontSize: 11.5, fontWeight: 600 }}>{item.name} <span className="ctag">{item.code}</span></td>
            <td style={{ padding: "5px 8px" }}><span className="tpill">{item.type}</span></td>
             <td style={{ padding: "5px 8px", fontSize: 11, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", color: "var(--mut)" }}>
             {openQty > 0 ? fmtN(openQty) : ""}
             </td>
            <td style={{ padding: "5px 8px", fontSize: 11, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>{item.purchase || 0}</td>
            <td style={{ padding: "5px 8px", fontSize: 11, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", color: "var(--blu)" }}>{item.transIn || 0}</td>
            <td style={{ padding: "5px 8px", fontSize: 11, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", color: "var(--gld2)" }}>{item.transOut || 0}</td>
            <td style={{ padding: "5px 8px", fontSize: 11, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", color: "var(--red)" }}>{item.returns || 0}</td>
            <td style={{ padding: "5px 8px", fontSize: 11, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>{item.adj || 0}</td>
            <td style={{ padding: "5px 8px", fontSize: 11.5, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", fontWeight: 600, color: "var(--grn)" }}>{item.sold}</td>
            <td style={{ padding: "5px 8px", fontSize: 11, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", color: "var(--mut)" }}>Rs.{fmt(item.unitCost)}</td>
            <td style={{ padding: "5px 8px", fontSize: 11.5, textAlign: "right", fontFamily: "'JetBrains Mono',monospace", fontWeight: 600, color: "var(--grn)" }}>Rs.{fmt(cos)}</td>
          </tr>
        );
      })}
      <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2)" }}>
        <td colSpan={10} style={{ padding: "7px 8px", fontWeight: 700, fontSize: 12, textAlign: "right" }}>Total Cost of Sales:</td>
        <td style={{ padding: "7px 8px", fontFamily: "'JetBrains Mono',monospace", fontWeight: 700, fontSize: 13, color: "var(--grn)", textAlign: "right" }}>Rs.{fmt(totalCOS)}</td>
      </tr>
    </ReportWrap>
  );
}

// ══════════════════════════════════════════════════════
// EMPTY BOTTLES
// Grouped by Supplier (parent) → Item/Code (child). Each item keeps its
// own independent daily B/F, PUR, IN PUR, REC, RET, EX, IN ISS, ISS, SOL,
// SHO, BAL — items sharing a supplier are never merged.
// Columns: DATE | B/F | PUR | IN PUR | REC | RET | EX | IN ISS | ISS | SOL | SHO | BAL
// ══════════════════════════════════════════════════════
function EmptyBottles({ d, outlet, month }) {
  const { empDailyData, empItemMeta, empSupplierGroups, empOpeningByItem } = d;
  const COLS = ["B/F", "PUR", "IN PUR", "REC", "RET", "EX", "IN ISS", "ISS", "SOL", "SHO", "BAL"];
  const days = Array.from({ length: 31 }, (_, i) => i + 1);

  // Supplier filter — "ALL" prints/shows every supplier together (existing
  // behavior); picking one supplier narrows both the on-screen table and
  // the print output to just that supplier's item groups.
  const [supplierFilter, setSupplierFilter] = useState("ALL");
  const allSuppliers = (empSupplierGroups || []).map(g => g.supplier);
  const visibleGroups = supplierFilter === "ALL"
    ? empSupplierGroups
    : (empSupplierGroups || []).filter(g => g.supplier === supplierFilter);
    const mo = month
    ? new Date(month + "-01").toLocaleString("en-LK", { month: "long", year: "numeric" })
    : "All Periods";

  // ── Styles (narrow-column table, unchanged values, reused per item block) ──
  const thStyle = {
    padding: "6px 6px", fontSize: 9.5, fontWeight: 800, letterSpacing: ".07em",
    textTransform: "uppercase", color: "var(--txt)", borderBottom: "1.5px solid var(--bdr2)",
    borderRight: "1px solid var(--bdr)", textAlign: "center", whiteSpace: "nowrap", background: "var(--s2)",
  };
  const tdStyle = (bold, color) => ({
    padding: "3px 6px", fontSize: 10.5, fontFamily: "'JetBrains Mono',monospace",
    textAlign: "right", borderRight: "1px solid rgba(63,63,70,.2)",
    borderBottom: "1px solid rgba(63,63,70,.15)", fontWeight: bold ? 700 : 400,
    color: color || "var(--txt)", minWidth: 46,
  });
  const dayTdStyle = {
    padding: "3px 7px", fontSize: 11, fontWeight: 600, color: "var(--mut2)",
    borderRight: "1px solid var(--bdr)", borderBottom: "1px solid rgba(63,63,70,.15)",
    textAlign: "center", background: "var(--s2)",
  };

  const empItemKeys = (visibleGroups || []).flatMap(g => g.items);
  const totalItems = empItemKeys.length;

  if ((empSupplierGroups || []).length === 0) {
    return (
      <ReportWrap title="Empty Bottles" outlet={outlet} month={month}>
        <tr><td colSpan={10} style={{ padding: 24, textAlign: "center", color: "var(--mut)" }}>
          No empty bottle data. Record empty bottle transactions in daily Sales.
        </td></tr>
      </ReportWrap>
    );
  }

  if (totalItems === 0) {
    return (
      <ReportWrap title="Empty Bottles" outlet={outlet} month={month}>
        <tr><td colSpan={10} style={{ padding: 24, textAlign: "center", color: "var(--mut)" }}>
          No empty bottle data for the selected supplier.
        </td></tr>
      </ReportWrap>
    );
  }

  // Renders one full-width item block (its own header + 31-day table +
  // TOTAL row + Loan/Overpaid row). Same calculations as before, just laid
  // out vertically per item instead of tiled horizontally.
  const ItemBlock = ({ itemKey, supplierLabel }) => {
    const label = empItemMeta[itemKey]?.label || itemKey;
    let runBal = empOpeningByItem?.[itemKey] || 0;

    const totals = { purchase: 0, invPurchase: 0, received: 0, return_: 0, invIssue: 0, issue: 0, sold: 0, stkSE: 0 };
    Object.values(empDailyData[itemKey] || {}).forEach(dd => {
      totals.purchase    += dd.purchase    || 0;
      totals.invPurchase += dd.invPurchase || 0;
      totals.received    += dd.received    || 0;
      totals.return_     += dd.return_     || 0;
      totals.invIssue    += dd.invIssue    || 0;
      totals.issue       += dd.issue       || 0;
      totals.sold        += dd.sold        || 0;
      totals.stkSE       += dd.stkSE       || 0;
    });
    totals.ex    = totals.stkSE > 0 ? totals.stkSE : 0;
    totals.short = totals.stkSE < 0 ? Math.abs(totals.stkSE) : 0;
    const totalBal = totals.purchase + totals.invPurchase + totals.received + totals.return_
  + totals.ex - totals.invIssue - totals.issue - totals.sold - totals.short;
        const issuedAll = totals.issue + totals.invIssue;      // ISS + IN ISS
    const diff = totals.received - issuedAll;              // Received − Issued
    // Received > Issued → LOAN (negative value); Received < Issued → O/I (positive value);
    // Received = Issued → keep existing zero-case label/color.
    const loanLabel = diff > 0 ? "LOAN" : diff < 0 ? "O/I" : "Loan / OI";
    const loanColor = diff > 0 ? "var(--red)" : diff < 0 ? "var(--grn)" : "var(--grn)";
    const loanDisplayVal = -diff;
    return (
      <div style={{ marginBottom: 22 }}>
        {/* Item block header — Supplier · Item name, e.g. "DCSL — DEMP Q" */}
                <div style={{
          padding: "8px 14px", background: "var(--s2)", borderRadius: "8px 8px 0 0",
          border: "1px solid var(--bdr2)", borderBottom: "none",
        }}>
          <span style={{ fontFamily: "'Playfair Display',serif", fontSize: 14, color: "var(--gld2)", fontWeight: 700 }}>
            {supplierLabel}
          </span>
          <span style={{ fontSize: 12, color: "var(--txt)" }}> &nbsp;—&nbsp; {label}</span>
        </div>

        <div style={{ overflowX: "auto", border: "1px solid var(--bdr)", borderTop: "none", borderRadius: "0 0 8px 8px" }}>
          <table style={{ borderCollapse: "collapse", fontSize: 11, width: "100%" }}>
            <thead>
              <tr>
                <th style={{ ...thStyle, minWidth: 42 }}>DATE</th>
                {COLS.map(col => <th key={col} style={thStyle}>{col}</th>)}
              </tr>
            </thead>
            <tbody>
                            {days.map(day => {
                const dd  = (empDailyData[itemKey] || {})[day] || {};
                const pur = dd.purchase    || 0;
                const ip  = dd.invPurchase || 0;
                const rec = dd.received    || 0;
                const ret = dd.return_     || 0;
                const ii  = dd.invIssue    || 0;
                const iss = dd.issue       || 0;
                const sol = dd.sold        || 0;
                const stkSE = dd.stkSE     || 0;
                const bf  = runBal;
                const ex  = stkSE > 0 ? stkSE : 0;
                const sho = stkSE < 0 ? Math.abs(stkSE) : 0;
                const bal = bf + pur + ip + rec + ret + ex - ii - iss - sol - sho;
                runBal = bal;

                const cell = (col) => {
                  let val = "";
                  if (col === "B/F"    && bf  !== 0) val = fmtN(bf);
                  if (col === "PUR"    && pur  > 0)  val = fmtN(pur);
                  if (col === "IN PUR" && ip   > 0)  val = fmtN(ip);
                  if (col === "REC"    && rec  > 0)  val = fmtN(rec);
                  if (col === "RET"    && ret  > 0)  val = fmtN(ret);
                  if (col === "EX"     && stkSE > 0) val = fmtN(stkSE);
                  if (col === "IN ISS" && ii   > 0)  val = fmtN(ii);
                  if (col === "ISS"    && iss  > 0)  val = fmtN(iss);
                  if (col === "SOL"    && sol  > 0)  val = fmtN(sol);
                  if (col === "SHO"    && stkSE < 0) val = fmtN(Math.abs(stkSE));
                  if (col === "BAL")                 val = fmtN(bal);
                  return val;
                };

                return (
                  <tr key={day}>
                    <td style={dayTdStyle}>{day}</td>
                    {COLS.map(col => (
                      <td key={col} style={tdStyle(
                        col === "BAL",
                        col === "SOL" ? "var(--grn)"
                          : col === "BAL" ? (bal >= 0 ? "var(--grn)" : "var(--red)")
                          : "var(--txt)"
                      )}>
                        {cell(col)}
                      </td>
                    ))}
                  </tr>
                );
              })}

              {/* TOTAL row */}
                <tr style={{ borderTop: "2px solid var(--bdr2)", background: "var(--s3)" }}>
                <td style={{ ...dayTdStyle, fontWeight: 700, fontSize: 10, color: "var(--txt)" }}>TOTAL</td>
                <td style={tdStyle(true)} />{/* B/F blank on total, matches prior behavior */}
                <td style={tdStyle(true)}>{fmtN(totals.purchase)}</td>
                <td style={tdStyle(true)}>{fmtN(totals.invPurchase)}</td>
                <td style={tdStyle(true)}>{fmtN(totals.received)}</td>
                <td style={tdStyle(true)}>{fmtN(totals.return_)}</td>
                <td style={tdStyle(true)}>{totals.ex > 0 ? fmtN(totals.ex) : ""}</td>
                <td style={tdStyle(true)}>{fmtN(totals.invIssue)}</td>
                <td style={tdStyle(true)}>{fmtN(totals.issue)}</td>
                <td style={tdStyle(true, "var(--grn)")}>{fmtN(totals.sold)}</td>
                <td style={tdStyle(true)}>{totals.short > 0 ? fmtN(totals.short) : ""}</td>
                <td style={tdStyle(true, "var(--gld2)")}>{fmtN(totalBal)}</td>
              </tr>

              {/* Loan / Overpaid row */}
                <tr style={{ background: "var(--s2)" }}>
                <td colSpan={COLS.length + 1} style={{ ...tdStyle(true, loanColor), textAlign: "left" }}>
                  RECEIVED {fmtN(totals.received)} &nbsp;·&nbsp; ISSUED {fmtN(issuedAll)} &nbsp;·&nbsp; {loanLabel} {fmtN(loanDisplayVal)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 10, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--mut2)", marginBottom: 3 }}>Supplier</div>
          <select value={supplierFilter} onChange={e => setSupplierFilter(e.target.value)}
            style={{ padding: "6px 10px", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 7, fontSize: 12.5, color: "var(--txt)" }}>
            <option value="ALL">All Suppliers</option>
            {allSuppliers.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <button className="btn btnd btnsm" onClick={() => window.print()}>{I.print} Print</button>
      </div>

      <div style={{ marginBottom: 12 }}>
        <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18, marginBottom: 2 }}>Empty Bottles</div>
        <div style={{ fontSize: 11, color: "var(--mut)" }}>
          {outlet === "ALL" ? "All Outlets" : outlet} &nbsp;·&nbsp; {mo}
          {supplierFilter !== "ALL" && <> &nbsp;·&nbsp; {supplierFilter} only</>}
        </div>
      </div>

      {/* One stacked block per item — grouped visually by supplier via the
          block header, but each item has its own full-width 11-column table. */}
      {visibleGroups.map(g => (
        <div key={g.supplier} className="print-break-inside-avoid" style={{ marginBottom: 8 }}>
          {g.items.map(itemKey => (
            <ItemBlock key={itemKey} itemKey={itemKey} supplierLabel={g.supplier} />
          ))}
        </div>
      ))}
    </div>
  );
}
// ══════════════════════════════════════════════════════════════════════════
// EMPTY LOAN REGISTER — mirrors the Excel STOCK sheet's "EMPTIES STOCK /
// P/L LOAN DETAILS" box: TYPE | PHYSICAL | B/F LOAN | MOVEMENT | LOAN |
// ACTUAL | RATE | AMOUNT for every bottle item and every crate type.
// B/F Loan and Rate are editable per outlet/period — everything else is
// computed live from the existing Empty Bottles / Crate ledgers, so it can
// never drift out of sync with them. The AMOUNT total feeds emptyStockVal
// used on the Balance Sheet and Stock Summary.
// ══════════════════════════════════════════════════════════════════════════
function EmptyLoanRegister({ d, outlet, month, refresh, recordEdit }) {
  const { emptyLoanRows = [] } = d;
  const editable = outlet !== "ALL";

  const [rows, setRows] = useState(emptyLoanRows);
  useEffect(() => { setRows(emptyLoanRows); }, [emptyLoanRows]);
  const [savingKey, setSavingKey] = useState(null);

  function saveField(row, field, rawValue) {
    const isText = field === "details";
    const value = isText ? rawValue : (rawValue === "" ? 0 : (parseFloat(rawValue) || 0));
    setRows(prev => prev.map(r => {
      if (r.key !== row.key) return r;
      if (isText) return { ...r, details: value };
      if (field === "actualOverride") {
        // FIX: was `r.physical - r.loan`, which didn't match the fallback
        // formula used everywhere else in this file (physical + loan) —
        // clearing an override showed the wrong figure.
        const actual = rawValue === "" ? r.physical + r.loan : value;
        return { ...r, actualOverride: rawValue === "" ? null : value, actual, amount: actual * r.rate };
      }
      const bfLoan = field === "bfLoan" ? value : r.bfLoan;
      const rate   = field === "rate"   ? value : r.rate;
      // Mirrors the server-side formula: Loan = B/F − movement
      // (i.e. B/F + Current), so editing B/F inline matches the value
      // that appears after a refresh/reload.
      const loan   = bfLoan - r.movement;
      const actual = (r.kind === "crate" && r.actualOverride !== null && r.actualOverride !== undefined)
        ? r.actualOverride : r.physical + loan;
      return { ...r, bfLoan, rate, loan, actual, amount: actual * rate };
    }));
       setSavingKey(row.key + field);
       // Record this edit in the parent hook's pending-edits overlay
       // (see useReportData) so it's re-applied on top of every future
       // fetch — including the silent one triggered right below — until
       // outlet/month changes. This is the actual fix: it no longer
       // matters whether the background read-after-write returns a stale
       // snapshot, because that snapshot gets this value stamped back on
       // top of it before it ever becomes `d`.
       if (typeof recordEdit === "function") {
         const overlayValue = isText
           ? value
           : (rawValue === "" ? (field === "actualOverride" ? null : 0) : value);
         recordEdit(row.key, field, overlayValue);
       }
       upsertEmptyLoanEntry(outlet, row.key, month, { [field]: isText ? value : (rawValue === "" ? "" : value) })
      .then(() => {
        // Pull the freshly-saved value back through the SAME data source
        // Stock Summary reads (d.emptyLoanRows / d.emptyStockVal). Uses
        // the silent option so this background sync updates `d` (and
        // therefore Stock Summary) without flipping the page-level
        // `loading` flag.
        if (typeof refresh === "function") refresh({ silent: true });
      })
      .catch(err => console.error("EmptyLoanRegister save failed:", err))
      .finally(() => setSavingKey(null));
  }
  const th = { padding: "6px 9px", fontSize: 9.5, fontWeight: 700, letterSpacing: ".05em", textTransform: "uppercase", color: "var(--mut2,var(--mut))", background: "var(--s3)", borderBottom: "1px solid var(--bdr)", whiteSpace: "nowrap", textAlign: "right" };
   const td = (bold, color) => ({ padding: "5px 9px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", borderBottom: "1px solid rgba(63,63,70,.15)", fontWeight: bold ? 700 : 400, color: color || "var(--txt)", whiteSpace: "nowrap" });
     const tdText = (weight, color) => ({ padding: "5px 9px", fontSize: 11.5, fontWeight: weight, textAlign: "left", borderBottom: "1px solid rgba(63,63,70,.15)", color: color || "var(--txt)", whiteSpace: "nowrap" });
  const inputSt = { width: 84, padding: "3px 6px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 4, color: "var(--txt)" };

  const totalAmount = rows.reduce((a, r) => a + r.amount, 0);
  const bottleRows = rows.filter(r => r.kind === "bottle");
  const crateRows  = rows.filter(r => r.kind === "crate");

  const Row = ({ r }) => {
    const [bfText, setBfText]         = useState(String(r.bfLoan ?? 0));
    const [rateText, setRateText]     = useState(r.rate ? String(r.rate) : "");
    const [detailsText, setDetailsText] = useState(r.details || "");
    const [actualText, setActualText] = useState(
      r.actualOverride !== null && r.actualOverride !== undefined ? String(r.actualOverride) : ""
    );
    useEffect(() => { setBfText(String(r.bfLoan ?? 0)); }, [r.bfLoan]);
    useEffect(() => { setRateText(r.rate ? String(r.rate) : ""); }, [r.rate]);
    useEffect(() => { setDetailsText(r.details || ""); }, [r.details]);
    useEffect(() => {
      setActualText(r.actualOverride !== null && r.actualOverride !== undefined ? String(r.actualOverride) : "");
    }, [r.actualOverride]);

    const bfStatus = r.bfLoan > 0
      ? { label: "Over Paid", color: "var(--grn)" }
      : r.bfLoan < 0
        ? { label: "Loan", color: "var(--red)" }
        : { label: "-", color: "var(--mut)" };

    return (
      <tr>
        <td style={tdText(600)}>{r.label}</td>

        <td style={tdText(400, "var(--mut)")}>
  {editable ? (
       <input type="text" className="elr-details" placeholder="short / excess note" value={detailsText} style={{ ...inputSt, width: 150, textAlign: "left", fontFamily: "'Inter',sans-serif" }}
              onChange={e => setDetailsText(e.target.value)}
              onBlur={e => saveField(r, "details", e.target.value)} />
          ) : (r.details || "—")}
        </td>

        <td style={td(false, "var(--mut)")}>{fmtN(r.physical)}</td>

        <td style={td(false)}>
          {editable ? (
            <input type="number" step="1" value={bfText} style={inputSt}
              onChange={e => setBfText(e.target.value)}
              onBlur={e => saveField(r, "bfLoan", e.target.value)} />
          ) : fmtN(r.bfLoan)}
        </td>

        <td style={{ ...tdText(600, bfStatus.color), textAlign: "right" }}>{bfStatus.label}</td>
          <td style={td(false, r.movement > 0 ? "var(--red)" : r.movement < 0 ? "var(--grn)" : "var(--mut)")}>
          {(() => {
            // Reuses the exact same Loan/O-I value Empty Bottle Summary
            // shows (loanDisplayVal = -diff) for bottles, and the same
            // received-issue movement sourced from the Plastic Crate
            // Ledger for crates — no new calculation, just numeric,
            // sign-only display: Loan -> negative, O/I -> positive.
            const currentVal = -r.movement;
            if (currentVal === 0) return "-";
            return currentVal > 0 ? `+${fmtN(currentVal)}` : fmtN(currentVal);
          })()}
        </td>
        <td style={td(true, r.loan >= 0 ? "var(--grn)" : "var(--red)")}>{fmtN(r.loan)}</td>

        <td style={td(true, "var(--gld2)")}>
          {editable && r.kind === "crate" ? (
            <input type="number" step="1" placeholder={fmtN(r.physical + r.loan)} value={actualText} style={{ ...inputSt, color: "var(--gld2)" }}
              onChange={e => setActualText(e.target.value)}
              onBlur={e => saveField(r, "actualOverride", e.target.value)} />
          ) : fmtN(r.actual)}
        </td>

          <td className="elr-rate" style={td(false)}>
          {editable ? (
            <input type="number" step="0.01" value={rateText} style={inputSt}
              onChange={e => setRateText(e.target.value)}
              onBlur={e => saveField(r, "rate", e.target.value)} />
          ) : fmt(r.rate)}
        </td>

            <td className="elr-amt" style={td(true)}>{fmt(r.amount)}</td>
      </tr>
    );
  };

  return (
    <div className="elr-wrap">
      <style>{`
        @media print {
          .elr-wrap input {
            background: #fff !important;
            border: none !important;
            box-shadow: none !important;
            outline: none !important;
            color: #000 !important;
            -webkit-text-fill-color: #000 !important;
            -webkit-appearance: none !important;
            -moz-appearance: textfield !important;
            appearance: none !important;
            padding: 0 !important;
            width: 100% !important;
          }
          .elr-wrap input::-webkit-outer-spin-button,
          .elr-wrap input::-webkit-inner-spin-button { -webkit-appearance: none !important; margin: 0 !important; }
                   /* Full grid + fixed column widths so every column lines up */
          .elr-wrap table { table-layout: fixed !important; width: 100% !important; min-width: 0 !important; border-collapse: collapse !important; }
          .elr-wrap th, .elr-wrap td {
            border: 1px solid #000 !important;
            padding: 3px 5px !important;
            font-family: Arial, sans-serif !important;
            font-size: 10px !important;
            line-height: 1.2 !important;
            color: #000 !important;
            background: #fff !important;
            overflow: hidden;
            white-space: nowrap;
          }
          .elr-wrap th { font-weight: 700 !important; text-align: center !important; }
          .elr-wrap th:nth-child(1), .elr-wrap td:nth-child(1) { width: 17%; text-align: left !important; }
          .elr-wrap th:nth-child(2), .elr-wrap td:nth-child(2) { width: 13%; text-align: left !important; }
          .elr-wrap th:nth-child(3), .elr-wrap td:nth-child(3) { width: 8%; }
          .elr-wrap th:nth-child(4), .elr-wrap td:nth-child(4) { width: 8%; }
          .elr-wrap th:nth-child(5), .elr-wrap td:nth-child(5) { width: 10%; text-align: center !important; }
          .elr-wrap th:nth-child(6), .elr-wrap td:nth-child(6) { width: 8%; }
          .elr-wrap th:nth-child(7), .elr-wrap td:nth-child(7) { width: 8%; }
          .elr-wrap th:nth-child(8), .elr-wrap td:nth-child(8) { width: 9%; }
          .elr-wrap th:nth-child(9), .elr-wrap td:nth-child(9) { width: 8%; }
          .elr-wrap th:nth-child(10), .elr-wrap td:nth-child(10) { width: 11%; }
          .elr-wrap td, .elr-wrap td input { text-align: right; }
          .elr-wrap td:nth-child(1), .elr-wrap td:nth-child(2), .elr-wrap td:nth-child(2) input { text-align: left !important; }
          .elr-wrap td:nth-child(5) { text-align: center !important; }
                  .elr-wrap td[colspan] { text-align: left !important; font-weight: 700 !important; }
          .elr-wrap td[colspan="9"] { width: auto; }
          /* Remove the rounded dark outer box in print */
          .elr-wrap > div:last-child { border: none !important; border-radius: 0 !important; overflow: visible !important; }
          /* Actual column shows the computed figure as a placeholder when no override is typed — keep it visible in print */
          .elr-wrap input::placeholder { color: #000 !important; -webkit-text-fill-color: #000 !important; opacity: 1 !important; }
          /* Details note: hide the "short / excess note" hint when empty */
          .elr-wrap input.elr-details::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; }
        }
      `}</style>
      <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18 }}>Empty Loan Register</div>
        <button className="btn btnd btnsm" onClick={() => window.print()}>{I.print} Print</button>
      </div>
      {!editable && (
        <div style={{ marginBottom: 10, fontSize: 11.5, color: "var(--mut)" }}>
          Select a single outlet to edit B/F Loan and Rate — showing combined totals across all outlets.
        </div>
      )}
      {savingKey && <div style={{ marginBottom: 10, fontSize: 11, color: "var(--mut)" }}>Saving…</div>}

      <div style={{ overflowX: "auto", border: "1px solid var(--bdr)", borderRadius: "var(--rl)" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 980 }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: "left" }}>Type</th>
              <th style={{ ...th, textAlign: "left" }}>Details</th>
              <th style={th}>Physical</th>
              <th style={th}>B/F</th>
              <th style={th}>Loan / Over Paid</th>
              <th style={th}>Current</th>
              <th style={th}>Loan</th>
              <th style={th}>Actual</th>
              <th style={th}>Rate</th>
              <th style={th}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {bottleRows.length > 0 && (
              <tr style={{ background: "var(--s2)" }}>
                <td colSpan={10} style={{ padding: "6px 9px", fontWeight: 700, fontSize: 11, color: "var(--gld2)" }}>Bottles</td>
              </tr>
            )}
            {bottleRows.map(r => <Row key={r.key} r={r} />)}

            {crateRows.length > 0 && (
              <tr style={{ background: "var(--s2)" }}>
                <td colSpan={10} style={{ padding: "6px 9px", fontWeight: 700, fontSize: 11, color: "var(--gld2)" }}>Crates</td>
              </tr>
            )}
            {crateRows.map(r => <Row key={r.key} r={r} />)}

            {rows.length === 0 && (
              <tr><td colSpan={10} style={{ padding: 24, textAlign: "center", color: "var(--mut)" }}>No empty bottle or crate data for this period.</td></tr>
            )}

            <tr style={{ borderTop: "2px solid var(--bdr2)", background: "var(--s3)" }}>
              <td colSpan={9} style={tdText(700)}>Total Empty Stock Value</td>
              <td style={td(true, "var(--gld2)")}>{fmt(totalAmount)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
// ══════════════════════════════════════════════════════════════════════════
// FIXED UG PRODUCT LIST — 
// ══════════════════════════════════════════════════════════════════════════
const UG_FIXED_PRODUCTS = [
  "UES Q", "UES P", "UES N",
  "USP Q", "USP P", "USP N",
  "UL Q",  "UL P",  "UL N",
  "URB Q", "URB P", "URB N",
  "UOW Q", "UOW P", "UOW N",
  "UGS Q", "UGS P", "UGS N",
  "UV6 Q", "UV6 P",
  "USW Q", "USW P",
  "UPV Q", "UPV P",
  "UMDG Q",
  "UAP N",
  "ULE N",
  "UPVGA Q",
];

// Normalises a raw name/code string for matching: uppercase, trim, collapse
// internal whitespace to single spaces (handles "UV6  P" vs "UV6 P").
function normUGName(raw) {
  return (raw || "").toString().toUpperCase().trim().replace(/\s+/g, " ");
}

const UG_NAME_SET = new Set(UG_FIXED_PRODUCTS.map(normUGName));

// Tries itemName first, then itemCode/code, then name — whichever matches
// one of the fixed UG product short names. Returns the canonical short
// name (exact casing/spacing as defined in UG_FIXED_PRODUCTS) or null.
function matchUGProduct(line) {
  const candidates = [line.itemName, line.itemCode, line.code, line.name];
  for (const c of candidates) {
    const n = normUGName(c);
    if (UG_NAME_SET.has(n)) {
      // Return the canonical-cased version from the fixed list
      return UG_FIXED_PRODUCTS.find(p => normUGName(p) === n);
    }
  }
  return null;
}

// Builds a name -> live price lookup from the inventory master (`inv`,
// as returned by getInventoryMaster and already available on report data
// as `d.inv`). Matches inventory items the same way purchase lines are
// matched: by code or name against the fixed UG short-name list.
function buildUGPriceLookup(inv) {
  const lookup = {};
  (inv || []).forEach(item => {
    const candidates = [item.name, item.code, item.itemCode, item.itemName];
    for (const c of candidates) {
      const n = normUGName(c);
      if (UG_NAME_SET.has(n)) {
        const canonical = UG_FIXED_PRODUCTS.find(p => normUGName(p) === n);
        // Prefer unitCost (purchase price) since this is a purchase ledger;
        // fall back to sellingPrice if unitCost isn't set on the item.
        const price = Number(item.unitCost) || Number(item.sellingPrice) || 0;
        lookup[canonical] = price;
        break;
      }
    }
  });
  return lookup;
}

// Builds the set of inventory item CODES 
function buildUGCodeSet(inv) {
  const set = new Set();
  (inv || []).forEach(item => {
    const candidates = [item.name, item.code, item.itemCode, item.itemName];
    for (const c of candidates) {
      const n = normUGName(c);
      if (UG_NAME_SET.has(n)) {
        if (item.code) set.add(item.code);
        if (item.id)   set.add(item.id);
        break;
      }
    }
  });
  return set;
}

function UGBook({ d, outlet, month }) {
  const { purchases, apPayments, apInvoices, openingStockByCode } = d;

  const mStart = monthStart(month);
  const mEnd   = monthEnd(month);

  // ── Manual B/F state (DB-backed, reuses existing supplier_bf table /
  //    getSupplierBF/setSupplierBF, same as SupplierCreditLedger) ────────
  const UG_SUPPLIER_ID = "2003-UG";
  const [manualBF, setManualBFState]     = useState(null);
  const [bfDateInput, setBfDateInput]     = useState(today());
  const [bfAmountInput, setBfAmountInput] = useState("");
  const [bfSaving, setBfSaving]           = useState(false);
    useEffect(() => {
    let cancelled = false;
        getSupplierBF(UG_SUPPLIER_ID, outlet, month).then(entry => {
      if (cancelled) return;
      setManualBFState(entry);
      setBfDateInput(entry?.date || today());
      setBfAmountInput(entry?.amount ?? "");
    });
    return () => { cancelled = true; };
  }, [outlet, month]);

  const [ugAmtDiff, setUgAmtDiff] = useState(0);
  const [ugDamage, setUgDamage]   = useState(0);
  useEffect(() => {
    let cancelled = false;
    getSupplierDiff(UG_SUPPLIER_ID, outlet, month).then(entry => {
      if (cancelled) return;
      setUgAmtDiff(entry?.amountDiff || 0);
      setUgDamage(entry?.damageAmount || 0);
    });
    return () => { cancelled = true; };
  }, [outlet, month]);

  async function handleSetBF() {
    setBfSaving(true);
    const entry = await setSupplierBF(UG_SUPPLIER_ID, outlet, bfDateInput, bfAmountInput, month);
    setBfSaving(false);
    if (entry) setManualBFState(entry);
  }

  // ── 1. UG supplier matcher ────────────────────────────────────────────
  const isUG = raw => {
    const s = (raw || "").trim();
    const stripped = s.replace(/^\d{4}-/, "").toUpperCase().trim();
    return s === "2003-UG" || stripped === "UG";
  };

  // ── 2. Filter UG transactions ─────────────────────────────────────────
  const ugPur = purchases.filter(p => isUG(p.supplier_id || p.supplier || ""));

  const ugPay = (apPayments || []).filter(p =>
    isUG(p.supplier_id || p.supplier || "") &&
    (!mStart || (p.date >= mStart && p.date <= mEnd))
  );

  // ── 3. B/F: UG balance from all months before this one (existing,
  //      unchanged carry-forward logic) ─────────────────────────────────
  const ugInvBefore = (apInvoices || []).filter(p =>
    isUG(p.supplier_id || p.supplier || "") && mStart && p.date < mStart
  );
  const ugPayBefore = (apPayments || []).filter(p =>
    isUG(p.supplier_id || p.supplier || "") && mStart && p.date < mStart
  );
  const computedBfBalance =
    ugInvBefore.reduce((a, i) => a + (Number(i.amount)   || 0), 0) -
    ugPayBefore.reduce((a, p) => a + (Number(p.amount)   || 0)
                                   + (Number(p.discount) || 0), 0);

  // Manual B/F override: only applies from its saved date onward, so it
  // doesn't leak into unrelated earlier months. Months before the manual
  // B/F date keep using the existing computed (from-history) balance.
  const useManualBF    = !!manualBF && (!mEnd || manualBF.date <= mEnd);
  const bfBalance       = useManualBF ? manualBF.amount : computedBfBalance;
  const bfEffectiveDate = useManualBF ? manualBF.date : mStart;

  // ── 4. Fixed product columns (always all 28, in sheet order, using the
  //      exact DB short names as headers). Prices loaded live from the
  //      inventory master so admin price edits reflect automatically.
  const priceLookup = buildUGPriceLookup(d.inv);
  const products = UG_FIXED_PRODUCTS.map(name => ({
    code: name,
    name,
    unitCost: priceLookup[name] || 0,
  }));

  // ── 5. Per-day aggregates, keyed by fixed column code ─────────────────
  const dayData = {};
  const initDay = n => {
    dayData[n] = { qtyByCode: {}, purchaseTotal: 0, paymentTotal: 0 };
  };
  // Track lines that didn't match any fixed product, for debugging
  const unmatched = new Set();

  // Names that should be silently excluded entirely from the UG Book
  // (not counted in PURCHASE/AMOUNT, not flagged as unmatched) — these are
  // tracked separately in the Empty Bottles report instead.
  const UG_EXCLUDED_NAMES = new Set(["UG EMP", "UG EMPTY"].map(normUGName));

  ugPur.forEach(p => {
    const day = dayOf(p.date);
    if (!dayData[day]) initDay(day);
    (p.items || []).filter(l => !l.isEmptyItem).forEach(l => {
      const rawName = l.itemName || l.itemCode || l.code || l.name || "?";
      if (UG_EXCLUDED_NAMES.has(normUGName(rawName))) return; // skip empties entirely

      const match = matchUGProduct(l);
      const qty = Number(l.qty) || 0;
      const amt = Number(l.amount) || qty * (Number(l.unitCost) || 0);

      if (match) {
        dayData[day].qtyByCode[match] =
          (dayData[day].qtyByCode[match] || 0) + qty;
      } else {
        unmatched.add(rawName);
      }
      // Purchase total counts every matched bottled-product UG line
      dayData[day].purchaseTotal += amt;
    });
  });

  if (unmatched.size > 0) {
    // eslint-disable-next-line no-console
    console.warn("UG Book: unmatched product names (not shown in any column):", [...unmatched]);
  }

  ugPay.forEach(p => {
    const day = dayOf(p.date);
    if (!dayData[day]) initDay(day);
    dayData[day].paymentTotal += Number(p.amount) || 0;
  });

  // ── 6. Month totals ───────────────────────────────────────────────────
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  // Print only: 31 days + B/F + TOTAL + 2 header rows + footer summary space
  const rowMm = Math.min(7, 232 / (days.length + 4 + 8)).toFixed(2);

  const totalPurchase = days.reduce((a, d) => a + (dayData[d]?.purchaseTotal || 0), 0);
  const totalPayment  = days.reduce((a, d) => a + (dayData[d]?.paymentTotal  || 0), 0);

  const totalQtyByCode = {};
  products.forEach(p => {
    totalQtyByCode[p.code] = days.reduce(
      (a, d) => a + (dayData[d]?.qtyByCode[p.code] || 0), 0
    );
  });

  // ── 7. Footer calculations ────────────────────────────────────────────
 
  const grossBalance = bfBalance + totalPurchase - totalPayment;
  // Excel rule: discount base includes Damage + DIFF, and both are added to the balance.
  const discountBase = totalPurchase + ugDamage + ugAmtDiff;
  const ugDiscount   = (discountBase / 1.18) * 0.06;      // UG 6% trade discount
  const vatDiscount  = (discountBase * 0.06) - ugDiscount; // VAT on the discount
  const netBalance   = grossBalance + ugDamage + ugAmtDiff - ugDiscount - vatDiscount;

      // P/Stock: END-of-month stock value for UG SUPPLIER items — filtered
    // by supplier (via the existing isUG check, same as Current Status's
    // own Supplier filter), NOT by the 28-name fixed product list. Filtering
    // by name misses any UG item whose name isn't in that fixed list (e.g.
    // a mistyped/unmapped code), which was undercounting P/Stock versus
    // Current Status. endStockByCodeIS itself is unchanged — it already
    // replicates Current Status's exact opening/purchase/in-hand-stock
    // algorithm for the selected month.
    const ugSupplierCodes = new Set((d.inv || []).filter(i => isUG(i.supplier)).map(i => i.code));
    const pStock  = Object.entries(d.endStockByCodeIS || {})
      .filter(([code]) => ugSupplierCodes.has(code))
      .reduce((a, [, v]) => a + (v.qty || 0) * (v.unitCost || 0), 0);
  const mo = month
    ? new Date(month + "-01").toLocaleString("en-LK", { month: "long", year: "numeric" })
    : "All Periods";

  // ── 8. Styles ─────────────────────────────────────────────────────────
  const thBase = {
    padding: "5px 8px",
    fontSize: 9,
    fontWeight: 700,
    letterSpacing: ".06em",
    textTransform: "uppercase",
    color: "var(--mut2)",
    background: "var(--s3)",
    borderBottom: "1px solid var(--bdr)",
    borderRight: "1px solid var(--bdr)",
    whiteSpace: "nowrap",
    textAlign: "center",
  };
  const tdNum = (color, bold) => ({
    padding: "3px 7px",
    fontSize: 11,
    fontFamily: "'JetBrains Mono',monospace",
    textAlign: "right",
    color: color || "var(--txt)",
    borderRight: "1px solid rgba(63,63,70,.2)",
    borderBottom: "1px solid rgba(63,63,70,.15)",
    fontWeight: bold ? 700 : 400,
    whiteSpace: "nowrap",
  });
  const dayTd = {
    padding: "3px 8px",
    fontSize: 11,
    fontWeight: 600,
    color: "var(--mut2)",
    borderRight: "1px solid var(--bdr)",
    borderBottom: "1px solid rgba(63,63,70,.15)",
    textAlign: "center",
    background: "var(--s2)",
    minWidth: 34,
  };
  const totTd = color => ({
    padding: "6px 9px",
    fontFamily: "'JetBrains Mono',monospace",
    fontWeight: 700,
    fontSize: 12,
    color: color || "var(--txt)",
    textAlign: "right",
    borderRight: "1px solid var(--bdr)",
    whiteSpace: "nowrap",
  });
  const footRow = (label, val, color, bold) => (
    <div style={{
      display: "flex", justifyContent: "space-between", alignItems: "center",
      padding: "6px 0", borderBottom: "1px solid var(--bdr)",
    }}>
      <span style={{ fontSize: 12, color: "var(--mut)", fontWeight: bold ? 700 : 400 }}>
        {label}
      </span>
      <span style={{
        fontFamily: "'JetBrains Mono',monospace",
        fontSize: bold ? 14 : 12.5,
        color: color || "var(--txt)",
        fontWeight: bold ? 700 : 600,
      }}>
        {val > 0 ? `Rs.${fmt(val)}` : "—"}
      </span>
    </div>
  );

  // Running balance accumulates as rows render (imperative, not state)
  let runBal = bfBalance;

  // ── 9. Render ─────────────────────────────────────────────────────────
    return (
    <div>
      <style>{`
        @media print {
          .ugb-scroll { max-height: none !important; overflow: visible !important; }
          .ugb-print-card { background: #fff !important; border: none !important; border-radius: 0 !important; overflow: visible !important; }
          .ugb-print-head { background: #fff !important; color: #000 !important; padding: 0 0 4px !important; border: none !important; text-align: center !important; }
          .ugb-print-head div { color: #000 !important; font-family: Calibri, "Calibri (Body)", Carlito, Arial, sans-serif !important; text-align: center !important; }
          .ugb-print-head div:first-child { font-size: 30px !important; font-weight: 400 !important; line-height: 1.2 !important; }
          .ugb-print-head div:last-child { font-size: 12px !important; line-height: 1.3 !important; }
          .ugb-print-table { min-width: 0 !important; width: 100% !important; border-collapse: collapse !important; table-layout: auto; }
          .ugb-print-table tr { border: none !important; }
          .ugb-print-table th, .ugb-print-table td {
            padding: calc((var(--rh) - 3mm) / 2) 1px !important;
            font-family: Arial, sans-serif !important;
            font-size: 8px !important;
            line-height: 1.1 !important;
            color: #000 !important;
            background: #fff !important;
            border: 1px solid #000 !important;
            white-space: nowrap;
          }
          .ugb-print-foot { background: #fff !important; border: none !important; padding: 6px 0 0 !important; }
          .ugb-print-foot * { color: #000 !important; font-family: Arial, sans-serif !important; background: #fff !important; }
        }
      `}</style>
    {/* Print button */}
      <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginBottom: 12 }}>
        <button className="btn btng btnsm" onClick={printA4}>
          {I.print} Print (A4)
        </button>
        <button className="btn btng btnsm" onClick={printFull}>
          {I.print} Print (8K)
        </button>
      </div>

      {/* Manual B/F control — new, isolated section (reuses supplier_bf) */}
      <div className="no-print" style={{ display: "flex", alignItems: "flex-end", gap: 10, marginBottom: 12, flexWrap: "wrap", padding: "10px 12px", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 8 }}>
        <div>
          <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--mut2)", marginBottom: 3 }}>B/F Date</div>
          <input type="date" value={bfDateInput} onChange={e => setBfDateInput(e.target.value)}
            style={{ padding: "6px 10px", background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 12, color: "var(--txt)" }} />
        </div>
        <div>
          <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--mut2)", marginBottom: 3 }}>B/F Amount</div>
          <input type="number" step="0.01" value={bfAmountInput} onChange={e => setBfAmountInput(e.target.value)}
            placeholder="0.00"
            style={{ padding: "6px 10px", width: 140, background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 12, color: "var(--txt)" }} />
        </div>
        <button className="btn btnd btnsm" onClick={handleSetBF} disabled={bfSaving}>
          {bfSaving ? "Saving…" : "Set B/F"}
        </button>
        {manualBF && (
          <span style={{ fontSize: 11, color: "var(--mut)" }}>
            Active: Rs.{fmt(manualBF.amount)} as of {manualBF.date}
          </span>
        )}
      </div>

    <div className="ugb-print-card" style={{
        background: "var(--s1)", border: "1px solid var(--bdr)",
        borderRadius: "var(--rl)", overflow: "hidden",
      }}>

        {/* Card header */}
        <div className="ugb-print-head" style={{ padding: "16px 18px", borderBottom: "1px solid var(--bdr)", background: "var(--s2)" }}>
          <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18, marginBottom: 2 }}>
            UG Book
          </div>
          <div style={{ fontSize: 11, color: "var(--mut)" }}>
            {outlet === "ALL" ? "All Outlets" : outlet} &nbsp;·&nbsp; {mo}
          </div>
        </div>

        <div className="ugb-scroll" style={{ overflowX: "auto" }}>
          <table className="ugb-print-table" style={{ borderCollapse: "collapse", fontSize: 11, "--rh": `${rowMm}mm` }}>
            <thead>

              {/* Row 1 — column labels (always all 28 fixed columns) */}
              <tr>
                <th style={{ ...thBase, minWidth: 38 }}>DATE</th>
                {products.map(p => (
                  <th key={p.code} style={thBase}>{p.code}</th>
                ))}
                <th style={{ ...thBase, textAlign: "right" }}>PURCHASE</th>
                <th style={{ ...thBase, textAlign: "right" }}>AMOUNT</th>
                <th style={{ ...thBase, textAlign: "right" }}>BALANCE</th>
              </tr>

              {/* Row 2 — fixed unit prices */}
              <tr style={{ background: "var(--gd2)" }}>
                <td style={{ ...thBase, background: "var(--gd2)", fontSize: 8.5, color: "var(--gld2)" }}>
                  PRICE
                </td>
                {products.map(p => (
                  <td key={p.code} style={{
                    ...thBase, background: "var(--gd2)",
                    fontSize: 8.5, color: "var(--gld2)", textAlign: "right",
                  }}>
                    {fmtN(p.unitCost)}
                  </td>
                ))}
                <td style={{ ...thBase, background: "var(--gd2)" }} />
                <td style={{ ...thBase, background: "var(--gd2)" }} />
                <td style={{ ...thBase, background: "var(--gd2)" }} />
              </tr>

            </thead>
            <tbody>

             {/* B/F row */}
              <tr style={{ background: "var(--s2)", borderBottom: "1px solid var(--bdr)" }}>
                <td style={{ ...dayTd, fontWeight: 700, fontSize: 9.5, color: "var(--gld2)" }}>
                  B/F{useManualBF ? ` — ${bfEffectiveDate}` : ""}
                </td>
                {products.map(p => (
                  <td key={p.code} style={tdNum("var(--mut2)")} />
                ))}
                <td style={tdNum()} />
                <td style={tdNum()} />
                <td style={tdNum("var(--gld2)", true)}>
                  {bfBalance !== 0 ? fmt(bfBalance) : "—"}
                </td>
              </tr>

              {/* Daily rows 1–31 — BALANCE intentionally blank, matches sheet */}
              {days.map(day => {
                const dd = dayData[day] || { qtyByCode: {}, purchaseTotal: 0, paymentTotal: 0 };
                runBal = runBal + dd.purchaseTotal - dd.paymentTotal;
                const hasAny = dd.purchaseTotal > 0 || dd.paymentTotal > 0;

                return (
                  <tr
                    key={day}
                    style={{
                      borderBottom: "1px solid rgba(63,63,70,.2)",
                      background: hasAny ? "transparent" : "var(--s1)",
                    }}
                  >
                    <td style={dayTd}>{day}</td>

                    {/* Fixed product quantity columns */}
                    {products.map(p => {
                      const qty = dd.qtyByCode[p.code] || 0;
                      return (
                        <td key={p.code} style={tdNum(qty > 0 ? "var(--txt)" : "var(--mut2)")}>
                          {qty > 0 ? fmtN(qty) : "-"}
                        </td>
                      );
                    })}

                    {/* PURCHASE */}
                    <td style={tdNum(dd.purchaseTotal > 0 ? "var(--grn)" : "var(--mut2)")}>
                      {dd.purchaseTotal > 0 ? fmt(dd.purchaseTotal) : "-"}
                    </td>

                    {/* AMOUNT (payment) */}
                    <td style={tdNum(dd.paymentTotal > 0 ? "var(--blu)" : "var(--mut2)")}>
                      {dd.paymentTotal > 0 ? fmt(dd.paymentTotal) : "-"}
                    </td>

                    {/* BALANCE — left blank on daily rows
                        (sheet only shows balance on B/F and TOTAL rows) */}
                    <td style={tdNum("var(--mut2)")}>-</td>
                  </tr>
                );
              })}

              {/* TOTAL row */}
              <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2)" }}>
                <td style={{ ...dayTd, fontWeight: 700, fontSize: 10, color: "var(--txt)" }}>
                  TOTAL
                </td>
                {products.map(p => (
                  <td key={p.code} style={totTd()}>
                    {totalQtyByCode[p.code] > 0 ? fmtN(totalQtyByCode[p.code]) : ""}
                  </td>
                ))}
                <td style={totTd("var(--grn)")}>
                  {totalPurchase > 0 ? fmt(totalPurchase) : ""}
                </td>
                <td style={totTd("var(--blu)")}>
                  {totalPayment > 0 ? fmt(totalPayment) : ""}
                </td>
                <td style={totTd("var(--gld2)")}>
                  {fmt(grossBalance)}
                </td>
              </tr>

            </tbody>
          </table>
        </div>

        {/* ── Footer summary ── */}
        <div className="ugb-print-foot" style={{
          padding: "20px 28px",
          borderTop: "2px solid var(--bdr2)",
          background: "var(--s2)",
        }}>
          <div style={{ maxWidth: 460, marginLeft: "auto" }}>

            {footRow("UG 6% Discount", ugDiscount, "var(--grn)")}
            {footRow("VAT Discount",   vatDiscount, "var(--grn)")}

             {[["DIFF", ugAmtDiff], ["Damage", ugDamage]].map(([label, v]) => (
              <div key={label} style={{
                display: "flex", justifyContent: "space-between", alignItems: "center",
                padding: "6px 0", borderBottom: "1px solid var(--bdr)",
              }}>
                <span style={{ fontSize: 12, color: "var(--mut)" }}>{label}</span>
                <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 12.5, color: v ? "var(--txt)" : "var(--mut2)" }}>
                  {v ? `Rs.${fmt(v)}` : "—"}
                </span>
              </div>
            ))}

            {/* Net Balance */}
            <div style={{
              display: "flex", justifyContent: "space-between", alignItems: "center",
              padding: "9px 0", borderBottom: "2px solid var(--bdr2)",
            }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--txt)" }}>Balance</span>
              <span style={{
                fontFamily: "'JetBrains Mono',monospace",
                fontSize: 15, color: "var(--gld2)", fontWeight: 700,
              }}>
                Rs.{fmt(netBalance)}
              </span>
            </div>

            {/* P/Stock */}
            <div style={{
              display: "flex", justifyContent: "space-between", alignItems: "center",
              padding: "8px 0",
            }}>
              <span style={{ fontSize: 12, color: "var(--mut)" }}>P/Stock</span>
              <span style={{
                fontFamily: "'JetBrains Mono',monospace",
                fontSize: 12.5, color: "var(--txt)", fontWeight: 600,
              }}>
                {pStock > 0 ? `Rs.${fmt(pStock)}` : "—"}
              </span>
            </div>

          </div>
        </div>

      </div>
    </div>
  );
}
// ══════════════════════════════════════════════════════
// SUPPLIER CREDIT LEDGER — mirrors the Excel "IDL %" sheet, which is
// actually an invoice-level outstanding/credit tracker (not a ratio),
// generalised here to work for any supplier that gets a 6% trade
// discount + 18% VAT-on-discount (IDL by default, same as UG Book's
// mechanic — just at invoice level instead of per-product quantity).
// ══════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════
// STOCK SUMMARY — mirrors the Excel "STOCK" sheet: a single month-end
// snapshot combining item stock value, empty bottle stock, bank
// balance, cash in hand, and credit outstanding broken down by
// supplier/category. Reuses the same figures already computed by
// the report data hook (endStockVal, emptyStockVal, cashBal, bankBal)
// so this can never drift from the Balance Sheet's numbers.
// ══════════════════════════════════════════════════════
 const CRATE_TYPE_LABELS = {
  plastic_wh:    "Plastic — W/H",
  plastic_ug:    "Plastic — UG",
  plastic_toddy: "Plastic — Toddy",
  plastic_beer:  "Plastic — Beer",
  wood_ugn:      "Wood — UG N",
  wood_q:        "Wood — Q",
  wood_p:        "Wood — P",
  wood_n:        "Wood — N",
};
// Computes ONE supplier's Balance C/D for one outlet+month — identical
// math to SupplierCreditLedger's own balanceCD (manual B/F override +
// Amount Different / Payment Different corrections). Used by Stock
// Summary so its "Credit Outstanding" can never drift from what
// Supplier Credit Ledger shows for the same supplier/month.
  
   export async function computeSupplierBalanceCD(outlet, month, supplierId, apInvoices, apPayments) {
  const mStart = monthStart(month);
  const mEnd   = monthEnd(month);
  const isSupMatch = raw => normSup(raw) === normSup(supplierId);

  const invThisMonth = (apInvoices || []).filter(i => isSupMatch(i.supplier_id || i.supplier));
  const payThisMonth = (apPayments || []).filter(p =>
    isSupMatch(p.supplier_id || p.supplier) &&
    (!mStart || (p.date >= mStart && p.date <= mEnd))
  );

  const invBefore = (apInvoices || []).filter(i => isSupMatch(i.supplier_id || i.supplier) && mStart && i.date < mStart);
  const payBefore = (apPayments || []).filter(p => isSupMatch(p.supplier_id || p.supplier) && mStart && p.date < mStart);
  const computedBfBalance =
    invBefore.reduce((a, i) => a + (Number(i.amount) || 0), 0) -
    payBefore.reduce((a, p) => a + (Number(p.amount) || 0) + (Number(p.discount) || 0), 0);

  const manualBF = await getSupplierBF(supplierId, outlet, month);
  const useManualBF     = !!manualBF;
  const bfBalance        = useManualBF ? manualBF.amount : computedBfBalance;
  const bfEffectiveDate  = useManualBF ? manualBF.date : mStart;

  const diffEntry      = await getSupplierDiff(supplierId, outlet, month);
  const balanceAmtDiff = diffEntry?.amountDiff  || 0;
  const paymentDiff    = diffEntry?.paymentDiff || 0;
  const damageAmount   = diffEntry?.damageAmount  || 0;
  const damagePayment  = diffEntry?.damagePayment || 0;

  // Read the EXACT outlet/supplier/month discount choice staff made in
  // Supplier Credit Ledger (persisted via the same supplier_diff row) —
  // no more guessing from a hardcoded default list, so this can never
  // disagree with the Ledger once a value has been saved. Falls back to
  // the same default-supplier rule only if nothing was ever saved for
  // this exact outlet+supplier+month.
  const DEFAULT_DISCOUNT_SUPPLIERS = ["2003-UG", "2004-IDL"];
  const applyDiscount = (diffEntry?.applyDiscount !== undefined && diffEntry?.applyDiscount !== null)
    ? !!diffEntry.applyDiscount
    : DEFAULT_DISCOUNT_SUPPLIERS.some(id => normSup(id) === normSup(supplierId));
    const eightMap = (IDL_EIGHT_PCT_ENABLED && applyDiscount && isIdlSupplier(supplierId))
    ? await getIdlEightAmtMap(outlet) : {};

  const rowsAmount = invThisMonth
    .filter(i => (mStart ? i.date >= mStart && i.date <= mEnd : true))
    .filter(i => !useManualBF || i.date >= bfEffectiveDate)
    .reduce((a, i) => {
      const amount = Number(i.amount) || 0;
      if (!applyDiscount) return a + amount;
      const sp = invoiceDiscountSplit(amount, eightMap[normInvKey(i.ref || i.id)]);
      return a + amount - sp.sixPctDis - sp.eightPctDis - sp.vatDis - sp.vatDis8;
    }, 0);

  const totalAmount = bfBalance + rowsAmount;
  const totalPaid = payThisMonth.reduce((a, p) => a + (Number(p.amount) || 0), 0);

 
  
   const isLux = isLuxurySupplier(supplierId);
  const luxuryDisc    = isLux ? await loadLuxuryDisc(outlet, month, supplierId, "amount")  : 0;
  const luxuryDiscPay = isLux ? await loadLuxuryDisc(outlet, month, supplierId, "payment") : 0;
  const totalAmountAdj = totalAmount + balanceAmtDiff + damageAmount - luxuryDisc;
  const totalPaidAdj   = totalPaid   + paymentDiff   + damagePayment + luxuryDiscPay;

  return totalAmountAdj - totalPaidAdj; // Balance C/D
}

// Computes ONE supplier's 6% Discount and VAT Discount totals for one
// outlet+month, using the EXACT same filtering/formula as Supplier
// Credit Ledger's own per-invoice sixPctDis/vatDis columns (see
// SupplierCreditLedger's `rows` calculation) — so Income Statement can
// never disagree with what Supplier Credit Ledger shows for the same
// supplier/month. Read-only against apInvoices; does not touch or alter
// any Supplier Credit Ledger state/calculation.
// Per-supplier physical stock value for ONE outlet+month — copied
// verbatim from the stockValBySupplier block inside useReportData
// (endStockItemMap / endStockVal logic, unchanged), just made callable
// standalone so Admin reports can reuse it without mounting the full
// per-outlet report hook. Does NOT touch or duplicate any other
// calculation — same getSales/getInventoryMaster reads useReportData
// already uses. invMap can be passed in (precomputed once) when looping
// many outlets; otherwise it's fetched here.

export async function computeStockValBySupplier(outlet, month, invMap) {
  const mEnd = monthEnd(month);
  const mStart = monthStart(month);

  // An outlet only carries a physical stock value for a month in which it
  // actually sold something. Otherwise, stock carried forward from earlier
  // months (or a snapshot saved with zero sales) must not be counted.
  const salesForCheck = await getSalesRangeStrict(outlet, mStart, mEnd);
  const tradedThisMonth = salesForCheck.some(s =>
    s.date && s.date >= mStart && s.date <= mEnd &&
    (s.items || []).some(r => !r.isEmptyItem && (parseFloat(r.sold) || 0) > 0)
  );
  if (!tradedThisMonth) return {};

  // Same algorithm as useReportData's stockValBySupplierIS (= Current Status
  // physical stock): in-hand stock × outlet unit cost effective on month-end,
  // keyed by the full supplier id. invMap is accepted only for call compatibility.
  const [inv, rawSales, overrides] = await Promise.all([
    getInventoryMaster(),
    salesForCheck,
    loadOutletOverridesFromDB(outlet, false),
  ]);

  const supOrderRaw = await getSuppliers().catch(() => null);
  const supOrderList = (supOrderRaw && supOrderRaw.length)
    ? supOrderRaw.map(s => s.id)
    : DEFAULT_SUP_ORDER;
  const invOrdered = [...(inv || [])].sort((a, b) => {
    const oi = supOrderList.indexOf(a.supplier);
    const oj = supOrderList.indexOf(b.supplier);
    const supCmp = (oi === -1 ? 999 : oi) - (oj === -1 ? 999 : oj);
    if (supCmp !== 0) return supCmp;
    const numA = parseInt((a.code || "").replace(/\D/g, "")) || 0;
    const numB = parseInt((b.code || "").replace(/\D/g, "")) || 0;
    return numA - numB;
  });

  const oSales = mStart
    ? (rawSales || []).filter(r => r.date >= mStart && r.date <= mEnd)
    : (rawSales || []);
  const salesInRange = oSales
    .filter(s => (s.items || []).some(r => !r.isEmptyItem))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  const oInv = getOutletInventory(outlet, invOrdered, overrides, mEnd);
  const stockValBySupplier = {};

  oInv.forEach(item => {
    const uc = Number(item.unitCost) || 0;
    const matchRow = r => !r.isEmptyItem && (
      (r.id && r.id === item.id) ||
      (r.code && r.code === item.code && r.supplier === item.supplier)
    );
    const hasEnd = r => r && r.endStock !== null && r.endStock !== "" && r.endStock !== undefined;

    let lastEndStock = null;
    const endRows = [];
    salesInRange.filter(s => s.date === mEnd).forEach(sale => {
      const row = (sale.items || []).find(matchRow);
      if (hasEnd(row)) endRows.push(row);
    });
    if (endRows.length > 0) {
      const soldRow = endRows.find(r => parseFloat(r.sold) > 0);
      lastEndStock = soldRow ? parseFloat(soldRow.endStock)
        : Math.max(...endRows.map(r => parseFloat(r.endStock)));
    }
        if (lastEndStock === null) {
      let fbDate = null;
      const fbRows = [];
      for (let i = salesInRange.length - 1; i >= 0; i--) {
        const s = salesInRange[i];
        if (fbDate !== null && s.date !== fbDate) break;
        const row = (s.items || []).find(matchRow);
        if (hasEnd(row)) { fbDate = s.date; fbRows.push(row); }
      }
      if (fbRows.length > 0) {
        const soldRow = fbRows.find(r => parseFloat(r.sold) > 0);
        lastEndStock = soldRow ? parseFloat(soldRow.endStock)
          : Math.max(...fbRows.map(r => parseFloat(r.endStock)));
      }
    }

    let firstOpening = null;
    if (salesInRange.length > 0) {
      const firstDate = salesInRange[0].date;
      salesInRange.filter(s => s.date === firstDate).forEach(sale => {
        const row = (sale.items || []).find(matchRow);
        if (row && row.openingStock !== null && row.openingStock !== undefined) {
          const op = Number(row.openingStock);
          if (firstOpening === null || op > firstOpening) firstOpening = op;
        }
      });
    }

    const opening = firstOpening !== null ? firstOpening : (Number(item.qty) || 0);
    const inHandStock = lastEndStock !== null ? lastEndStock : opening;
    stockValBySupplier[item.supplier] = (stockValBySupplier[item.supplier] || 0) + inHandStock * uc;
  });

  return stockValBySupplier;
}
async function computeSupplierDiscountVAT(outlet, month, supplierId, apInvoices) {
  const mStart = monthStart(month);
  const mEnd   = monthEnd(month);
  const isSupMatch = raw => normSup(raw) === normSup(supplierId);

  const invThisMonth = (apInvoices || []).filter(i => isSupMatch(i.supplier_id || i.supplier));

  const manualBF = await getSupplierBF(supplierId, outlet, month);
  const useManualBF     = !!manualBF;
  const bfEffectiveDate = useManualBF ? manualBF.date : mStart;

  const diffEntry = await getSupplierDiff(supplierId, outlet, month);
  const DEFAULT_DISCOUNT_SUPPLIERS = ["2003-UG", "2004-IDL"];
  const applyDiscount = (diffEntry?.applyDiscount !== undefined && diffEntry?.applyDiscount !== null)
    ? !!diffEntry.applyDiscount
    : DEFAULT_DISCOUNT_SUPPLIERS.some(id => normSup(id) === normSup(supplierId));

  if (!applyDiscount) return { sixPctDis: 0, vatDis: 0 };

   const eightMap = (IDL_EIGHT_PCT_ENABLED && isIdlSupplier(supplierId))
    ? await getIdlEightAmtMap(outlet) : {};

    let sixPctDis = 0, vatDis = 0, eightPctDis = 0, vatDis8 = 0;
  invThisMonth
    .filter(i => (mStart ? i.date >= mStart && i.date <= mEnd : true))
    .filter(i => !useManualBF || i.date >= bfEffectiveDate)
    .forEach(i => {
      const amount = Number(i.amount) || 0;
      const sp = invoiceDiscountSplit(amount, eightMap[normInvKey(i.ref || i.id)]);
      sixPctDis   += sp.sixPctDis;
      eightPctDis += sp.eightPctDis;
           vatDis      += sp.vatDis;    // VAT on the 6% discount
      vatDis8     += sp.vatDis8;   // VAT on the 8% discount
    });

   return { sixPctDis, vatDis, eightPctDis, vatDis8 };
}
// ONE place that decides a bank account's month-end balance. Uses the Balance C/D
// saved in the Bank Ledger for that month; only if none was saved does it fall back
// to monthly B/F (or previous month's C/D) + this month's ledger rows.
async function getBankAccountBalance(outlet, accId, month, bankLedgerRows) {
  const cd = await getBankCD(outlet, accId, month);
  if (cd !== null && cd !== undefined && Number(cd) !== 0) return Number(cd);

  const excl = ["bf", "bf_monthly", "pending", "cd_manual", "different"];
  const txns = (bankLedgerRows || []).filter(r => r.bank_id === accId && !excl.includes(r.balance_type));
  let bf = await getBankBFMonthly(outlet, accId, month);
  if (bf === null || bf === undefined) {
    const prevCD = await getBankCD(outlet, accId, prevMonthStr(month));
    bf = prevCD || (await getBankBF(outlet, accId));
  }
  return (Number(bf) || 0) + txns.reduce((a, r) => a + (Number(r.debit) || 0) - (Number(r.credit) || 0), 0);
}
  // Computes the SAME "Net Position" total Stock Summary shows, for one
// outlet+month, by calling the exact same underlying functions Stock
// Summary uses (getBankBF, getCardCD, computeSupplierBalanceCD) — so
// Capital Sheet's "Capital Represented By" can never disagree with Stock
// Summary for the same outlet/month. Read-only; does not touch, call, or
// alter any state inside the StockSummary component itself.
async function computeNetPositionTotal(outlet, month, d) {
  const stockVal = d.endStockValIS;
  // Bank total: use d.bankBal directly — the SAME value StockSummary's
  // own totalPosition uses (`stockVal + d.emptyStockVal + d.cashBal +
  // d.bankBal + cardTotal + extraAssetsTotal`). This used to be
  // recomputed here from a separate per-account bank_accounts query,
  // which could drift from d.bankBal (different account filtering / B/F
  // source) and made "Balance Stock" on the Capital Sheet disagree with
  // Stock Summary's own Net Position for the same outlet/month.
    let bankTotal = d.bankBal;
  let cardTotal = 0;

  if (outlet !== "ALL") {
    // Same per-account bank total Stock Summary uses (active, non-hidden,
    // non-card accounts: B/F + month's ledger txns, marker rows excluded).
    const { data: bankRows } = await supabase.from("bank_accounts").select("*")
      .eq("outlet_id", outlet).eq("active", true).eq("hidden", false)
      .neq("account_type", "card");
      if (bankRows && bankRows.length) {
      bankTotal = 0;
      for (const acc of bankRows) {
        bankTotal += await getBankAccountBalance(outlet, acc.id, month, d.bankLedger);
      }
    }
    const { data: cardRows } = await supabase.from("bank_accounts").select("*")
      .eq("outlet_id", outlet).eq("active", true).eq("hidden", false)
      .eq("account_type", "card");
    for (const acc of (cardRows || [])) {
      cardTotal += Number(await getCardCD(outlet, acc.id, month)) || 0;
    }
  }

   const supplierBalances = (await Promise.all(
  SUPPLIERS_LIST.map(s => computeSupplierBalanceCD(outlet, month, s.id, d.apInvoices, d.apPayments))
  )).map(v => Math.max(0, v));
  const totalCredit = supplierBalances.reduce((a, v) => a + v, 0);

  const mStartPos = monthStart(month);
  const mEndPos = monthEnd(month);
  const positionUpToMonthEnd = (mStartPos && mEndPos)
    ? (d.positionLedgerAll || []).filter(r => (r.date || "") >= mStartPos && (r.date || "") <= mEndPos)
    : (d.positionLedgerAll || []);
  const categoryBalance = key => positionUpToMonthEnd
    .filter(r => r.category === key)
    .reduce((a, r) => a + (r.direction === "in" ? Number(r.amount) || 0 : -(Number(r.amount) || 0)), 0);
  const EXCLUDED_ASSET_IDS = ["1100", "1400"];
  const extraAssetsTotal = (d.coa || [])
    .filter(a => a.id >= "1000" && a.id <= "1499" && !EXCLUDED_ASSET_IDS.includes(a.id))
    .reduce((a, acc) => a + categoryBalance(acc.id), 0);
  const otherCreditsTotal = (POSITION_CATEGORIES.other_credit || [])
    .filter(c => c.key !== "damage" && !/damage/i.test(c.label))
    .reduce((a, c) => a + categoryBalance(c.key), 0);

  const totalPosition = stockVal + d.emptyStockVal + d.cashBal + bankTotal + cardTotal + extraAssetsTotal;
  return totalPosition - totalCredit - otherCreditsTotal;
}

   function StockSummary({ d, outlet, month }) {
      const { apInvoices, apPayments, crateLedgerAll = [], stockValBySupplierIS: stockValBySupplier = {}, positionLedgerAll = [], coa = [],
      bankLedger = [], cardLedgerAll = [] } = d;
  // Stock Summary's "Stock" must equal Current Status's Total Physical
  // Stock for the selected period. endStockValIS already replicates that
  // exact per-outlet opening/purchase/in-hand-stock algorithm (see
  // useReportData) — reused here instead of the older endStockVal.
  const stockVal = d.endStockValIS;

  // ── Per-account Bank & Card balances — mirrors BankStatement's and
  // CardStatement's own balance calculation exactly (same B/F helper, same
  // exclusion list, same net-of-interest logic for cards), just looped
  // across every account instead of one selected one. Only meaningful for
  // a single outlet since accounts are outlet-specific; for "ALL" outlets
  // we fall back to the existing combined d.bankBal tile and skip the card
  // breakdown, same as BankStatement/CardStatement already do. ──────────
  const [bankAccounts, setBankAccounts] = useState([]);
  const [cardAccounts, setCardAccounts] = useState([]);
  const [bankBalances, setBankBalances] = useState({});
  const [cardBalances, setCardBalances] = useState({});

  useEffect(() => {
    if (outlet === "ALL") { setBankAccounts([]); setCardAccounts([]); return; }
    let cancelled = false;
    (async () => {
      const [{ data: bankRows }, { data: cardRows }] = await Promise.all([
        supabase.from("bank_accounts").select("*")
          .eq("outlet_id", outlet).eq("active", true).eq("hidden", false)
          .neq("account_type", "card").order("bank"),
        supabase.from("bank_accounts").select("*")
          .eq("outlet_id", outlet).eq("active", true).eq("hidden", false)
          .eq("account_type", "card").order("bank"),
      ]);
      if (cancelled) return;
      setBankAccounts(bankRows || []);
      setCardAccounts(cardRows || []);
    })();
    return () => { cancelled = true; };
  }, [outlet]);

  useEffect(() => {
    if (outlet === "ALL" || !bankAccounts.length) { setBankBalances({}); return; }
    let cancelled = false;
       (async () => {
      const entries = {};
      for (const acc of bankAccounts) {
        entries[acc.id] = await getBankAccountBalance(outlet, acc.id, month, bankLedger);
      }
      if (!cancelled) setBankBalances(entries);
    })();
    return () => { cancelled = true; };
  }, [outlet, bankAccounts, bankLedger, month]);

       useEffect(() => {
    if (outlet === "ALL" || !cardAccounts.length) { setCardBalances({}); return; }
    let cancelled = false;
    (async () => {
      const entries = {};
      for (const acc of cardAccounts) {
        // Use the manually-entered Balance C/D from the Card Settlement
        // Ledger (same value getCardCD feeds elsewhere) instead of the
        // computed running balance, per request.
        entries[acc.id] = Number(await getCardCD(outlet, acc.id, month)) || 0;
      }
      if (!cancelled) setCardBalances(entries);
    })();
    return () => { cancelled = true; };
  }, [outlet, cardAccounts, month]);

  // Per-supplier credit outstanding — now computed by the SAME formula
  // SupplierCreditLedger uses for Balance C/D (manual B/F override +
  // Amount Different / Payment Different), so this page and Supplier
  // Credit Ledger can never show different figures for the same
  // supplier/outlet/month.
  const [supplierBalances, setSupplierBalances] = useState({});
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const pairs = await Promise.all(
        SUPPLIERS_LIST.map(async s => [
          s.id,
          await computeSupplierBalanceCD(outlet, month, s.id, apInvoices, apPayments),
        ])
      );
      if (!cancelled) setSupplierBalances(Object.fromEntries(pairs));
    })();
    return () => { cancelled = true; };
  }, [outlet, month, apInvoices, apPayments]);

  const bankAccountRows = outlet !== "ALL" && bankAccounts.length
    ? bankAccounts.map(a => ({
        key: a.id,
        label: `${a.bank}${a.account_no || a.accountNo ? ` - ${a.account_no || a.accountNo}` : ""}`,
        balance: bankBalances[a.id] ?? 0,
      }))
    : [{ key: "bank_combined", label: "Bank Balance", balance: d.bankBal }];

  const cardAccountRows = outlet !== "ALL"
    ? cardAccounts.map(a => ({
        key: a.id,
        label: `${a.bank}${a.account_no || a.accountNo ? ` - ${a.account_no || a.accountNo}` : ""}`,
        balance: cardBalances[a.id] ?? 0,
      }))
    : [];

   
  // selected month. This was a cumulative "as of month-end" running total
  // (<= mEndPos), so a June entry kept reappearing in July, August, etc.
  // Scoping to the exact month range matches every other Stock Summary
  // figure (Stock/Bank/Card/Supplier) — formula/logic inside each entry
  // (category totals, direction in/out) is completely untouched.
  const mStartPos = monthStart(month);
  const mEndPos   = monthEnd(month);
  const positionUpToMonthEnd = mStartPos && mEndPos
    ? positionLedgerAll.filter(r => (r.date || "") >= mStartPos && (r.date || "") <= mEndPos)
    : positionLedgerAll;

  // Running balance per category as of month-end: 'in' raises it, 'out'
  // lowers it. Reads from the month-end-scoped slice above.
  const categoryBalance = key => positionUpToMonthEnd
    .filter(r => r.category === key)
    .reduce((a, r) => a + (r.direction === "in" ? Number(r.amount)||0 : -(Number(r.amount)||0)), 0);

  // Most recent note entered for this category (on/before month-end) — a
  // category's balance is a running total across every entry, so there's no
  // single "the" note; showing the latest one mirrors how B/F values work
  // elsewhere in the app (most recent entry wins).
 
const categoryNote = key => {
    const rows = positionUpToMonthEnd.filter(r => r.category === key && r.notes);
    if (!rows.length) return "";
    return [...rows]
      .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
      .map(r => r.notes)
      .join(" / ");
  };

  // Same 1000–1499 restriction as S_Position.jsx — keeps Fixed Assets
  // (1500–1999) out of this manual Position category list.
  const EXCLUDED_ASSET_IDS = ["1100", "1400"];
  const coaAssetCats     = coa.filter(a => a.id >= "1000" && a.id <= "1499" && !EXCLUDED_ASSET_IDS.includes(a.id)).map(a => ({ key: a.id, label: a.name }));
  const assetRows       = coaAssetCats.map(c => ({ ...c, balance: categoryBalance(c.key), notes: categoryNote(c.key) })).filter(r => r.balance !== 0);
  // "Damage" removed from Other Credit Outstanding — filtered here so
  // POSITION_CATEGORIES itself (and any other consumer of it) is untouched.

const otherCreditRows = POSITION_CATEGORIES.other_credit
  .filter(c => c.key !== "damage" && !/damage/i.test(c.label))
  .map(c => ({ ...c, balance: categoryBalance(c.key), notes: categoryNote(c.key) }));


const othersCat = POSITION_CATEGORIES.other_credit.find(c => /^others$/i.test(c.label));
const othersEntries = othersCat
  ? positionUpToMonthEnd.filter(r => r.category === othersCat.key)
  : [];

// Same fix, mirrored for the Asset side: Asset "Others" was collapsing
// every entry into one row/note via categoryBalance + categoryNote. This
// pulls the individual entries so each can render as its own row.
const assetOthersCat = coaAssetCats.find(c => /^others$/i.test(c.label));
const assetOthersEntries = assetOthersCat
  ? positionUpToMonthEnd.filter(r => r.category === assetOthersCat.key && r.category_group === "asset")
  : [];
  // Staff Loan: one row per saved entry, in the order they were entered
  const staffLoanCat = coaAssetCats.find(c => /staff\s*loan/i.test(c.label));
  const staffLoanEntries = staffLoanCat
    ? positionUpToMonthEnd.filter(r => r.category === staffLoanCat.key && r.category_group === "asset")
    : [];

  const extraAssetsTotal   = assetRows.reduce((a, r) => a + r.balance, 0);
  const otherCreditsTotal  = otherCreditRows.reduce((a, r) => a + r.balance, 0);
  // Card total for Total Assets — sum of per-terminal card balances.
  // Empty for "All Outlets" (cardAccountRows is [] there, same limitation
  // as the Bank fallback), so Card contributes 0 in that view.
  const cardTotal = cardAccountRows.reduce((a, r) => a + r.balance, 0);
  // Crate balances as of period-end — quantity only, no cost basis
  // exists for crates in the Excel model, so this is informational
  // and does NOT feed into the monetary Net Position total below.
  const mEndCrate = monthEnd(month);
  const crateBalances = {};
  Object.keys(CRATE_TYPE_LABELS).forEach(t => { crateBalances[t] = 0; });
  crateLedgerAll
    .filter(e => !mEndCrate || e.date <= mEndCrate)
    .forEach(e => {
      const t = e.crate_type;
      if (!(t in crateBalances)) return;
      crateBalances[t] += Number(e.bf || 0)
        + Number(e.purchase||0) + Number(e.received||0)
        - Number(e.returned||0) - Number(e.ex||0)
        - Number(e.issued||0) - Number(e.sold||0) - Number(e.short||0);
    });
  const crateRows = Object.keys(CRATE_TYPE_LABELS)
    .map(t => ({ type: t, label: CRATE_TYPE_LABELS[t], balance: crateBalances[t] }))
    .filter(r => r.balance !== 0);

    // Outstanding credit per supplier — this IS Supplier Credit Ledger's
  // own Balance C/D for this exact outlet+month (see computeSupplierBalanceCD
  // above). No separate all-time AP-window math anymore, so the two
  // reports can never disagree for the same supplier/month.
    // round to 2 dp (+0 turns -0 into 0) so tiny float residue never shows as "-0.00"
   // round to 2 dp, and a negative (overpaid) supplier balance counts as 0 credit — same rule for every supplier
  const bySupplier = Object.fromEntries(
    Object.entries(supplierBalances).map(([k, v]) => [k, Math.max(0, Math.round((Number(v) || 0) * 100) / 100) + 0])
  );

  const creditRows = SUPPLIERS_LIST
    .map(s => ({ name: s.name, id: s.id, balance: bySupplier[s.id] || 0 }))
    .filter(r => Math.abs(r.balance) > 0.5)
    .sort((a, b) => b.balance - a.balance);

   const totalCredit = creditRows.reduce((a, r) => a + r.balance, 0);
  // Bank total: sum of the SAME per-account rows shown above (bankAccountRows)
  // instead of the separately-computed d.bankBal — these two figures could
  // disagree (different B/F source / account filtering), which made this
  // TOTAL row not match the sum of the individual bank rows displayed just
  // above it. bankAccountRows already falls back to d.bankBal as a single
  // combined row when outlet === "ALL", so behaviour there is unchanged.
  const bankTotalForPosition = bankAccountRows.reduce((a, r) => a + r.balance, 0);
  const totalPosition = stockVal + d.emptyStockVal + d.cashBal + bankTotalForPosition + cardTotal + extraAssetsTotal;
  const netPosition = totalPosition - totalCredit - otherCreditsTotal;
  // Display-only subtotal for the "Stock + Empty + Bank and Card" UI group —
  // derived purely from totalPosition/extraAssetsTotal (both already
  // computed above), so it can never drift from the existing Total Assets
  // formula. No new calculation, just an existing-value subtraction.
  const assetsSubtotal1 = totalPosition - extraAssetsTotal;
  // Supplier Stock vs Credit — mirrors the Excel STOCK sheet's "CREDIT"
  // block: per supplier, compares stock value (at cost) currently held
  // from that supplier against the outstanding credit owed to them, and
  // labels which side is higher (P/STOCK HIGH vs CREDIT HIGH).
  const stockVsCreditRows = SUPPLIERS_LIST
    .map(s => {
      const stockVal = stockValBySupplier[s.id] || 0;
      const creditVal = bySupplier[s.id] || 0;
      return { name: s.name, id: s.id, stockVal, creditVal, label: stockVal >= creditVal ? "P/STOCK HIGH" : "CREDIT HIGH" };
    })
    .filter(r => Math.abs(r.stockVal) > 0.5 || Math.abs(r.creditVal) > 0.5);

    const th = { padding: "8px 12px", fontSize: 10, fontWeight: 700, letterSpacing: ".05em", textTransform: "uppercase", color: "var(--mut2,var(--mut))", background: "var(--s3)", borderBottom: "1px solid var(--bdr)" };
  const td = { padding: "7px 12px", fontSize: 12.5, borderBottom: "1px solid rgba(63,63,70,.15)" };
  const sectionHead = { padding: "10px 12px", fontSize: 12, fontWeight: 700, background: "var(--s2)", borderBottom: "1px solid var(--bdr)" };
  const subHead = { padding: "10px 16px 4px", fontSize: 11.5, fontWeight: 700, color: "var(--mut2,var(--mut))", textTransform: "uppercase", letterSpacing: ".03em" };
  // Coloured highlight bar for each Overall Position category — just a
  // flat background colour on the row, no border/box, matching the
  // dark-theme palette (muted colour, light readable text).
  const catHead = (bg, fg) => ({
    padding: "9px 16px", fontSize: 12.5, fontWeight: 700, letterSpacing: ".02em",
    textTransform: "uppercase", background: bg, color: fg,
  });

  const mo = month ? new Date(month + "-01").toLocaleString("en-LK", { month: "long", year: "numeric" }) : "All Periods";

       return (
    <div className="stk-root">
      <style>{`
        @media print {
          .stk-root, .stk-root * {
            background: #fff !important;
            color: #000 !important;
            box-shadow: none !important;
            border-color: #999 !important;
          }
          .stk-root .no-print { display: none !important; }
        }
      `}</style>
      <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginBottom: 12 }}>
        <button className="btn btnd btnsm" onClick={() => window.print()}>{I.print} Print (Letter)</button>
        <button className="btn btnd btnsm" onClick={printA4}>{I.print} Print (A4)</button>
      </div>

      <div style={{ background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: "var(--rl)", overflow: "hidden" }}>
        <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--bdr)", background: "var(--s2)" }}>
          <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18 }}>Stock &amp; Position Summary</div>
          <div style={{ fontSize: 11, color: "var(--mut)" }}>{outlet === "ALL" ? "All Outlets" : outlet} &nbsp;·&nbsp; {mo}</div>
        </div>

          {/* Top summary tiles */}
           {/* Top summary tiles — screen-only quick glance; the same figures are
          already shown in the "1. Total Assets" table below, so printing
          both is redundant and wastes paper/ink. */}
          <div className="no-print" style={{ display: "flex", flexWrap: "wrap", gap: 12, padding: 16 }}>
          {[
          ["Item Stock (at cost)", stockVal],
          ["Empty Bottle Stock", d.emptyStockVal],
          ["In Hand Cash", d.cashBal],
           ...bankAccountRows.map(r => [r.label, r.balance]),
           ...cardAccountRows.map(r => [`${r.label} (Card)`, r.balance]),
          ].map(([label, val], i) => (
         <div key={`${label}-${i}`} style={{ flex: "1 1 160px", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 8, padding: "12px 14px" }}>
         <div style={{ fontSize: 10.5, color: "var(--mut)", textTransform: "uppercase", letterSpacing: ".04em" }}>{label}</div>
         <div style={{ fontSize: 17, fontWeight: 700, marginTop: 4 }}>Rs.{fmt(val || 0)}</div>
         </div>
          ))}
         </div>

        {/* Overall Position — reordered per spec: Assets (Stock, Empty,
            Bank and Card → subtotal; Other Assets → subtotal) → Total
            Assets → Supplier Stock vs Credit → Credit Outstanding Total →
            Other Credit Outstanding → Net Position. Crate Balances (not
            part of the required financial total) is kept at the very end
            so nothing already shown is removed. Every value below is the
            SAME already-computed variable used before — only position and
            grouping changed. */}
        <div style={sectionHead}>Overall Position</div>

        <div style={catHead("#1d3f66", "#dce8f7")}>Assets</div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <tbody>
              {[
                ["Stock", stockVal],
                ["Empty", d.emptyStockVal],
                ["In Hand Cash", d.cashBal],
                ...bankAccountRows.map(r => [r.label, r.balance]),
                ...cardAccountRows.map(r => [`${r.label} (Card)`, r.balance]),
              ].map(([label, val], i) => (
                <tr key={`${label}-${i}`}>
                  <td style={td}>{label}</td>
                  <td style={td}></td>
                  <td style={{ ...td, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>{fmt(val || 0)}</td>
                </tr>
              ))}
              <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2,var(--bdr))" }}>
                <td style={{ ...td, fontWeight: 700 }}>TOTAL</td>
                <td style={td}></td>
                <td style={{ ...td, textAlign: "right", fontWeight: 700, fontFamily: "'JetBrains Mono',monospace" }}>Rs.{fmt(assetsSubtotal1)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div style={catHead("#1d3f66", "#dce8f7")}>Other Assets</div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <tbody>
              {assetRows.length === 0 && (
                <tr><td colSpan={3} style={{ ...td, textAlign: "center", color: "var(--mut)" }}>No Other Asset entries this period</td></tr>
              )}
                            {assetRows.map((r, i) => {
                // Staff Loan: each saved entry on its own row
                if (staffLoanCat && r.key === staffLoanCat.key && staffLoanEntries.length > 0) {
                  return staffLoanEntries.map((entry, j) => (
                    <tr key={`staff-loan-${entry.id || j}`}>
                      <td style={td}>{j === 0 ? r.label : ""}</td>
                      <td style={{ ...td, color: "var(--mut)", fontStyle: entry.notes ? "normal" : "italic" }}>
                        {entry.notes || "—"}
                      </td>
                      <td style={{ ...td, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>
                        {fmt(entry.direction === "in" ? Number(entry.amount) || 0 : -(Number(entry.amount) || 0))}
                      </td>
                    </tr>
                  ));
                }
                // Asset "Others": show every saved entry as its own row —
                // unchanged from the original logic, just relocated.
                if (assetOthersCat && r.key === assetOthersCat.key && assetOthersEntries.length > 0) {
                  return assetOthersEntries.map((entry, j) => (
                    <tr key={`asset-others-${entry.id || j}`}>
                      <td style={td}>{j === 0 ? r.label : ""}</td>
                      <td style={{ ...td, color: "var(--mut)", fontStyle: entry.notes ? "normal" : "italic" }}>
                        {entry.notes || "—"}
                      </td>
                      <td style={{ ...td, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>
                        {fmt(entry.direction === "in" ? Number(entry.amount) || 0 : -(Number(entry.amount) || 0))}
                      </td>
                    </tr>
                  ));
                }
                return (
                  <tr key={`${r.label}-${i}`}>
                    <td style={td}>{r.label}</td>
                    <td style={{ ...td, color: "var(--mut)", fontStyle: r.notes ? "normal" : "italic" }}>{r.notes || "—"}</td>
                    <td style={{ ...td, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>{fmt(r.balance || 0)}</td>
                  </tr>
                );
              })}
              <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2,var(--bdr))" }}>
                <td style={{ ...td, fontWeight: 700 }}>TOTAL</td>
                <td style={td}></td>
                <td style={{ ...td, textAlign: "right", fontWeight: 700, fontFamily: "'JetBrains Mono',monospace" }}>Rs.{fmt(extraAssetsTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div style={{
          display: "flex", justifyContent: "space-between", alignItems: "center",
          padding: "12px 16px", fontSize: 15, fontWeight: 700,
          background: "var(--s3)", borderTop: "2px solid var(--bdr2,var(--bdr))",
        }}>
          <span style={{ letterSpacing: ".02em", textTransform: "uppercase" }}>Total Assets</span>
          <span style={{ fontFamily: "'JetBrains Mono',monospace", color: "var(--green,#4ade80)" }}>Rs.{fmt(totalPosition)}</span>
        </div>

        {/* Supplier stock value vs credit outstanding — mirrors Excel's CREDIT block */}
        <div style={sectionHead}>Supplier Stock vs Credit</div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: "left" }}>Supplier</th>
                <th style={{ ...th, textAlign: "left" }}>Status</th>
                <th style={{ ...th, textAlign: "right" }}>Stock Value (at cost)</th>
                <th style={{ ...th, textAlign: "right" }}>Credit Outstanding</th>
              </tr>
            </thead>
            <tbody>
              {stockVsCreditRows.length === 0 && (
                <tr><td colSpan={4} style={{ ...td, textAlign: "center", color: "var(--mut)" }}>No supplier stock or credit balances</td></tr>
              )}
              {stockVsCreditRows.map(r => (
                <tr key={r.id}>
                  <td style={td}>{r.name}</td>
                  <td style={{ ...td, color: r.label === "P/STOCK HIGH" ? "var(--green,#4ade80)" : "var(--red,#f87171)", fontWeight: 600 }}>{r.label}</td>
                  <td style={{ ...td, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>{fmt(r.stockVal)}</td>
                  <td style={{ ...td, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>{fmt(r.creditVal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ padding: "6px 12px", fontSize: 10.5, color: "var(--mut)", fontStyle: "italic" }}>
            P/STOCK HIGH = stock value from this supplier exceeds what's owed to them. CREDIT HIGH = the reverse.
          </div>
        </div>

        <div style={catHead("#65438f", "#e6dcf5")}>Credit Outstanding Total</div>
        <div style={{ padding: "8px 16px", display: "flex", justifyContent: "space-between", fontSize: 14 }}>
          <span>Total Credit Outstanding</span>
          <strong style={{ fontFamily: "'JetBrains Mono',monospace", color: "var(--red,#f87171)" }}>Rs.{fmt(totalCredit)}</strong>
        </div>

        <div style={catHead("#246457", "#d3ede6")}>Other Credit Outstanding</div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <tbody>
              {otherCreditRows.map(r => {
                // "Others" category: show every saved entry as its own row instead of
                // one collapsed row. All other categories (Due Deposit, Empty Credits)
                // are untouched and still render as a single aggregate row as before.
                if (othersCat && r.key === othersCat.key && othersEntries.length > 0) {
                  return othersEntries.map((entry, i) => (
                    <tr key={`others-${entry.id || i}`}>
                      <td style={td}>{i === 0 ? r.label : ""}</td>
                      <td style={{ ...td, color: "var(--mut)", fontStyle: entry.notes ? "normal" : "italic" }}>
                        {entry.notes || "—"}
                      </td>
                      <td style={{ ...td, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>
                        {fmt(entry.direction === "in" ? Number(entry.amount) || 0 : -(Number(entry.amount) || 0))}
                      </td>
                    </tr>
                  ));
                }
                return (
                  <tr key={r.key}>
                    <td style={td}>{r.label}</td>
                    <td style={{ ...td, color: "var(--mut)", fontStyle: r.notes ? "normal" : "italic" }}>{r.notes || "—"}</td>
                    <td style={{ ...td, textAlign: "right", fontFamily: "'JetBrains Mono',monospace" }}>{fmt(r.balance)}</td>
                  </tr>
                );
              })}

              <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2,var(--bdr))" }}>
                <td style={{ ...td, fontWeight: 700 }}>Total Other Credit Outstanding</td>
                <td style={td}></td>
                <td style={{ ...td, textAlign: "right", fontWeight: 700, fontFamily: "'JetBrains Mono',monospace", color: "var(--red,#f87171)" }}>Rs.{fmt(Math.abs(otherCreditsTotal))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div style={{
          display: "flex", justifyContent: "space-between", alignItems: "center",
          padding: "14px 16px", margin: "4px 0 0", fontSize: 16, fontWeight: 700,
          background: "#2b5483", color: "#dce8f7", borderTop: "2px solid var(--bdr2,var(--bdr))",
        }}>
          <span style={{ letterSpacing: ".02em", textTransform: "uppercase" }}>Net Position</span>
          <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 17 }}>Rs.{fmt(netPosition)}</span>
        </div>

        </div>
    </div>
  );
}
// ══════════════════════════════════════════════════════
// MULTI-SUPPLIER CREDIT PRINT (print only — read-only mirror of the
// Supplier Credit Ledger screen figures; does not change the ledger)
// ══════════════════════════════════════════════════════
async function buildSupplierLedgerPrintData(outlet, month, supplierId, d) {
  const { apInvoices = [], apPayments = [], purchases = [] } = d;
  const mStart = monthStart(month), mEnd = monthEnd(month);
  const isSup = raw => normSup(raw) === normSup(supplierId);
  const normInvRef = v => (v || "").toString().trim().toUpperCase();

  const [manualRaw, diffEntry] = await Promise.all([
    getSupplierBF(supplierId, outlet, month),
    getSupplierDiff(supplierId, outlet, month),
  ]);
  const manualBF = manualRaw ? { ...manualRaw, date: String(manualRaw.date || "").slice(0, 10) } : null;
  const prev = prevMonthStr(month);
  const autoBf = prev
    ? (await computeSupplierBalanceCD(outlet, prev, supplierId, apInvoices, apPayments).catch(() => 0)) || 0
    : 0;
  const useManualBF = !!manualBF;
  const bfBalance = useManualBF ? manualBF.amount : autoBf;
  const bfEffectiveDate = useManualBF ? manualBF.date : mStart;

  const DEFAULT_DISCOUNT_SUPPLIERS = ["2003-UG", "2004-IDL"];
  const applyDiscount = (diffEntry?.applyDiscount !== undefined && diffEntry?.applyDiscount !== null)
    ? !!diffEntry.applyDiscount
    : DEFAULT_DISCOUNT_SUPPLIERS.some(id => normSup(id) === normSup(supplierId));
  const eightMap = (IDL_EIGHT_PCT_ENABLED && isIdlSupplier(supplierId)) ? await getIdlEightAmtMap(outlet) : {};

  const invThisMonth = apInvoices.filter(i => isSup(i.supplier_id || i.supplier));
  const payThisMonth = apPayments.filter(p => isSup(p.supplier_id || p.supplier) && (!mStart || (p.date >= mStart && p.date <= mEnd)));

  const matchedIds = new Set();
  const rows = invThisMonth
    .filter(i => (mStart ? i.date >= mStart && i.date <= mEnd : true))
    .filter(i => !useManualBF || i.date >= bfEffectiveDate)
    .map(inv => {
      const invNo = inv.ref || inv.id;
      const mp = payThisMonth.filter(p => normInvRef(p.invoiceId || p.notes) === normInvRef(invNo));
      mp.forEach(p => matchedIds.add(p.id));
      const amount = Number(inv.amount) || 0;
      const sp = applyDiscount ? invoiceDiscountSplit(amount, eightMap[normInvKey(invNo)]) : null;
      return {
        invNo, date: inv.date, amount,
        payDate: mp[0]?.date || "",
        paid: mp.reduce((a, p) => a + (Number(p.amount) || 0), 0),
        chq: mp.map(p => p.ref).filter(Boolean).join(", "),
        sixPctDis: sp ? sp.sixPctDis : 0, eightPctDis: sp ? sp.eightPctDis : 0,
        eightAmt: sp ? sp.eightAmt : 0,
        vatDis: sp ? sp.vatDis : 0, vatDis8: sp ? sp.vatDis8 : 0,
        outstanding: sp ? amount - sp.sixPctDis - sp.eightPctDis - sp.vatDis - sp.vatDis8 : amount,
        isOrphanPayment: false,
      };
    });

  const orphanRows = payThisMonth.filter(p => !matchedIds.has(p.id)).map(p => ({
    invNo: p.invoiceId || p.notes || "—", date: p.date, amount: 0, payDate: p.date,
    paid: Number(p.amount) || 0, chq: p.ref || "",
    sixPctDis: 0, eightPctDis: 0, eightAmt: 0, vatDis: 0, vatDis8: 0, outstanding: 0, isOrphanPayment: true,
  }));

  const returnRows = normSup(supplierId) !== "IDL" ? [] : purchases
    .filter(p => isSup(p.supplier_id || p.supplier))
    .filter(p => !mStart || (p.date >= mStart && p.date <= mEnd))
    .filter(p => !useManualBF || p.date >= bfEffectiveDate)
    .map(p => {
      const notes = String(p.notes || "");
      const m = notes.match(/\|return:(-?\d+(?:\.\d+)?)/);
      const amt = m ? parseFloat(m[1]) : 0;
      if (!amt) return null;
      const invNo = (notes.match(/^Inv:([^|]*)/) || [])[1] || p.ref || p.invoice_no || "—";
      return { invNo, date: p.date, amount: amt, payDate: "", paid: amt, chq: "",
        sixPctDis: 0, eightPctDis: 0, eightAmt: 0, vatDis: 0, vatDis8: 0, outstanding: 0, isOrphanPayment: false };
    }).filter(Boolean);

  const allRows = [...rows, ...orphanRows, ...returnRows]
    .sort((a, b) => (a.date || a.payDate || "").localeCompare(b.date || b.payDate || ""));

  let runBal = bfBalance;
  const lines = allRows.map(r => { runBal += r.amount - r.paid; return { ...r, balance: runBal }; });

  const isLux = isLuxurySupplier(supplierId);
  const luxuryDisc    = isLux ? await loadLuxuryDisc(outlet, month, supplierId, "amount")  : 0;
  const luxuryDiscPay = isLux ? await loadLuxuryDisc(outlet, month, supplierId, "payment") : 0;
  const amtDiff = diffEntry?.amountDiff || 0, payDiff = diffEntry?.paymentDiff || 0;
  const damageAmt = diffEntry?.damageAmount || 0, damagePay = diffEntry?.damagePayment || 0;


  const totalAmount = bfBalance + rows.reduce((a, r) => a + r.amount - r.sixPctDis - r.eightPctDis - r.vatDis - r.vatDis8, 0)
    + returnRows.reduce((a, r) => a + r.amount, 0);
  const totalPaid = allRows.reduce((a, r) => a + r.paid, 0);
  const totalAmountAdj = totalAmount + amtDiff + damageAmt - luxuryDisc;
  const totalPaidAdj = totalPaid + payDiff + damagePay + luxuryDiscPay;

  return {
    supplierId, name: (SUPPLIERS_LIST.find(s => s.id === supplierId) || {}).name || supplierId,
    bfBalance, lines, show6: isDisc6Supplier(supplierId) && applyDiscount, show8: isDisc8Supplier(supplierId) && applyDiscount,
    totalAmountAdj, totalPaidAdj,
    totalSix: rows.reduce((a, r) => a + r.sixPctDis, 0), totalVat: rows.reduce((a, r) => a + r.vatDis, 0),
    totalEight: rows.reduce((a, r) => a + r.eightPctDis, 0), totalVat8: rows.reduce((a, r) => a + r.vatDis8, 0),
    amtDiff, payDiff, damageAmt, damagePay, luxuryDisc, luxuryDiscPay, isLux,
    runBal, balanceCD: totalAmountAdj - totalPaidAdj,
  };
}

function SupplierCreditPrintSheet({ d, outlet, month, supplierIds, onReady }) {
  const [blocks, setBlocks] = useState(null);
  const firedRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const out = [];
      for (const id of supplierIds) {
        try { out.push(await buildSupplierLedgerPrintData(outlet, month, id, d)); }
        catch (e) { console.error("Credit print load failed for", id, e); }
      }
      if (!cancelled) setBlocks(out);
    })();
    return () => { cancelled = true; };
  }, [outlet, month, supplierIds, d]);

  useEffect(() => {
    if (!blocks || firedRef.current) return;
    firedRef.current = true;
    const t = setTimeout(() => onReady && onReady(), 200);
    return () => clearTimeout(t);
  }, [blocks]); // eslint-disable-line

  if (!blocks) return null;
  const pages = [];
  for (let i = 0; i < blocks.length; i += 6) pages.push(blocks.slice(i, i + 6));
  const mo = month ? new Date(month + "-01").toLocaleString("en-LK", { month: "long", year: "numeric" }).toUpperCase() : "ALL PERIODS";
  const n0 = v => (v ? fmt(v) : "-");

  return (
    <div className="scl-ps">
      <style>{`
        .scl-ps { display: none; }
        @media print {
          .scl-multi-active .scl-single, .scl-multi-active .no-print { display: none !important; }
          .scl-multi-active .scl-ps { display: block !important; }
          .scl-ps, .scl-ps * { color: #000 !important; background: #fff !important; font-family: Arial, sans-serif !important; }
          .scl-ps-page { page-break-after: always; }
          .scl-ps-page:last-child { page-break-after: auto; }
          .scl-ps-title { text-align: center; font-size: 12px; font-weight: 700; line-height: 1.35; margin-bottom: 4mm; }
          .scl-ps-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm 5mm; align-items: start; }
          .scl-ps-blk { break-inside: avoid; page-break-inside: avoid; }
          .scl-ps-name { font-size: 10px; font-weight: 700; margin-bottom: 1px; }
          .scl-ps-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; border: 0.5mm solid #000 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .scl-ps-tbl th, .scl-ps-tbl td { border: 0.35mm solid #000 !important; padding: 1px 3px; font-size: 8px; line-height: 1.2; height: 11px; white-space: nowrap; overflow: hidden; text-align: right; font-variant-numeric: tabular-nums; }
          .scl-ps-tbl th { font-weight: 700; text-align: center; white-space: normal; font-size: 7.5px; vertical-align: middle; }
          .scl-ps-tbl td.l { text-align: left; }
          .scl-ps-tbl tr.b td { font-weight: 700; }
           .scl-ps-tbl thead th { border-bottom: 0.6mm solid #000 !important; }
          .scl-ps-tbl tr.b td { border-top: 0.5mm solid #000 !important; }
        }
      `}</style>
      {pages.map((pg, pi) => (
        <div key={pi} className="scl-ps-page">
          <div className="scl-ps-title">
            NAME: {outlet === "ALL" ? "ALL OUTLETS" : String(outlet).toUpperCase()}<br />
            OUTSTANDING DETAILS<br />MONTH: {mo}
          </div>
          <div className="scl-ps-grid">
            {pg.map(b => {
             const disc = b.show6 || b.show8;
              const cols = 7 + (b.show6 ? 2 : 0) + (b.show8 ? 2 : 0) + (disc ? 1 : 0);
              const w = [8, 6, 14, 13, 8, 13,
                ...(b.show6 ? [10, 9] : []), ...(b.show8 ? [10, 9] : []),
                ...(disc ? [13] : []), 14];
              const wSum = w.reduce((a, x) => a + x, 0);
              return (
                <div key={b.supplierId} className="scl-ps-blk">
                  <div className="scl-ps-name">{b.name.toUpperCase()} CREDIT</div>
                  <table className="scl-ps-tbl">
                    <colgroup>
                      {w.map((x, i) => <col key={i} style={{ width: `${((x / wSum) * 100).toFixed(2)}%` }} />)}
                    </colgroup>
                    <thead><tr>
                      <th>Date</th><th>Chq</th><th>Invoice</th><th>Amount</th><th>Pay Date</th><th>Payment</th>
                      {b.show6 && <><th>6% Dis</th><th>VAT</th></>}
                      {b.show8 && <><th>8% Dis</th><th>VAT 8%</th></>}
                      {(b.show6 || b.show8) && <th>Outstanding</th>}
                      <th>Balance</th>
                    </tr></thead>
                    <tbody>
                    <tr className="b"><td className="l" colSpan={cols - 1}>B/F Balance</td><td>{b.bfBalance !== 0 ? fmt(b.bfBalance) : "-"}</td></tr>
                      {b.lines.map((r, i) => (
                        <tr key={i}>
                          <td className="l">{r.isOrphanPayment ? "-" : (r.date || "").slice(5)}</td>
                          <td className="l">{(r.chq || "").split(",").map(c => c.trim().slice(-3)).filter(Boolean).join(", ") || "-"}</td>
                          <td className="l">{r.isOrphanPayment ? `${r.invNo} (prior)` : r.invNo}</td>
                          <td>{r.isOrphanPayment ? "-" : fmt(r.amount)}</td>
                          <td className="l">{(r.payDate || "").slice(5) || "-"}</td>
                          <td>{r.paid !== 0 ? fmt(r.paid) : "-"}</td>
                          {b.show6 && <><td>{r.isOrphanPayment ? "-" : n0(r.sixPctDis)}</td><td>{r.isOrphanPayment ? "-" : n0(r.vatDis)}</td></>}
                          {b.show8 && <><td>{r.eightAmt > 0 ? fmt(r.eightPctDis) : "-"}</td><td>{r.eightAmt > 0 ? fmt(r.vatDis8) : "-"}</td></>}
                          {(b.show6 || b.show8) && <td>{r.isOrphanPayment ? "-" : fmt(r.outstanding)}</td>}
                          <td>{fmt(r.balance)}</td>
                        </tr>
                      ))}
                      {b.amtDiff !== 0 && <tr><td className="l" colSpan={3}>Amount Different</td><td>{fmt(b.amtDiff)}</td><td colSpan={cols - 4} /></tr>}
                      {b.payDiff !== 0 && <tr><td className="l" colSpan={3}>Payment Different</td><td /><td /><td>{fmt(b.payDiff)}</td><td colSpan={cols - 6} /></tr>}
                      {b.damageAmt !== 0 && <tr><td className="l" colSpan={3}>Damage Amount</td><td>{fmt(b.damageAmt)}</td><td colSpan={cols - 4} /></tr>}
                      {b.damagePay !== 0 && <tr><td className="l" colSpan={3}>Damage Payment</td><td /><td /><td>{fmt(b.damagePay)}</td><td colSpan={cols - 6} /></tr>}
                      {b.isLux && b.luxuryDisc !== 0 && <tr><td className="l" colSpan={3}>16% Discount Amount</td><td>{fmt(b.luxuryDisc)}</td><td colSpan={cols - 4} /></tr>}
                      {b.isLux && b.luxuryDiscPay !== 0 && <tr><td className="l" colSpan={3}>16% Discount Payment</td><td /><td /><td>{fmt(b.luxuryDiscPay)}</td><td colSpan={cols - 6} /></tr>}
                      <tr className="b">
                        <td className="l" colSpan={3}>TOTAL</td><td>{fmt(b.totalAmountAdj)}</td><td /><td>{fmt(b.totalPaidAdj)}</td>
                        {b.show6 && <><td>{fmt(b.totalSix)}</td><td>{fmt(b.totalVat)}</td></>}
                        {b.show8 && <><td>{fmt(b.totalEight)}</td><td>{fmt(b.totalVat8)}</td></>}
                        {(b.show6 || b.show8) && <td />}
                        <td>{fmt(b.runBal)}</td>
                      </tr>
                      <tr className="b"><td className="l" colSpan={cols - 1}>Balance C/D</td><td>{fmt(b.balanceCD)}</td></tr>
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
function SupplierCreditLedger({ d, outlet, month, supplierId, setSupplierId, applyDiscount, setApplyDiscount }) {
 const { apInvoices, apPayments, purchases } = d;
  

  // ── Manual B/F state (DB-backed) ──
  const [manualBF, setManualBFState]      = useState(null);
  const [bfDateInput, setBfDateInput]     = useState(today());
  const [bfAmountInput, setBfAmountInput] = useState("");
  const [bfSaving, setBfSaving]           = useState(false);
  // Automatic carry-forward fallback — the PREVIOUS month's actual final
  // Balance C/D (B/F + Invoices − applicable 6%/VAT Discounts − Payments
  // − Amount/Payment Differences), used ONLY when no manual B/F has been
  // saved for THIS month/supplier/outlet. Computed via
  // computeSupplierBalanceCD — the same function already used for Balance
  // C/D elsewhere in this file — so the carried-forward figure can never
  // disagree with what this same ledger would show for the previous
  // month. Replaces the old raw invoice/payment sum, which ignored
  // discounts and manual differences and produced an incorrect next-month
  // B/F.
  const [autoBfBalance, setAutoBfBalance] = useState(0);
  
  const normBFDate = v => {
    if (!v) return "";
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v).slice(0, 10);
  };

  useEffect(() => {
    let cancelled = false;
    getSupplierBF(supplierId, outlet, month).then(entry => {
      if (cancelled) return;
      const normEntry = entry ? { ...entry, date: normBFDate(entry.date) } : entry;
      setManualBFState(normEntry);
      setBfDateInput(normEntry?.date || today());
      setBfAmountInput(normEntry?.amount ?? "");
    });
    return () => { cancelled = true; };
  }, [supplierId, outlet, month]);

  async function handleSetBF() {
    setBfSaving(true);
    const entry = await setSupplierBF(supplierId, outlet, bfDateInput, bfAmountInput, month);
    setBfSaving(false);
    if (entry) setManualBFState(entry);
  }

  // Previous-month → this-month carry-forward. Recomputes whenever the
  // supplier, outlet, month, or underlying invoice/payment data change —
  // always tied to the SAME supplier key already used throughout this
  // component (supplierId), never row position or display order.
  useEffect(() => {
    let cancelled = false;
    const prevMonth = prevMonthStr(month);
    if (!prevMonth) { setAutoBfBalance(0); return; }
    computeSupplierBalanceCD(outlet, prevMonth, supplierId, apInvoices, apPayments)
      .then(v => { if (!cancelled) setAutoBfBalance(v || 0); })
      .catch(() => { if (!cancelled) setAutoBfBalance(0); });
    return () => { cancelled = true; };
  }, [supplierId, outlet, month, apInvoices, apPayments]);

  const mStart = monthStart(month);
  const mEnd   = monthEnd(month);

  // Normalises supplier IDs before comparing — guards against case or
  // whitespace differences between the SUPPLIERS_LIST used by this dropdown
  // and the supplier_id values saved from Account Payable (S_AP.jsx).
    const [eightMap, setEightMap] = useState({});
  useEffect(() => {
    let cancelled = false;
    if (!IDL_EIGHT_PCT_ENABLED || !isIdlSupplier(supplierId)) { setEightMap({}); return; }
    getIdlEightAmtMap(outlet).then(m => {
      if (cancelled) return;
      
      setEightMap(m);
    });
    return () => { cancelled = true; };
  }, [supplierId, outlet, month, apInvoices]);
   const isSup = raw => normSup(raw) === normSup(supplierId);

  const invThisMonth = (apInvoices || []).filter(i => isSup(i.supplier_id || i.supplier));
  const payThisMonth = (apPayments || []).filter(p =>
    isSup(p.supplier_id || p.supplier) &&
    (!mStart || (p.date >= mStart && p.date <= mEnd))
  );

   // Manual B/F override: if a manual B/F has been saved for this exact
  // supplier/outlet/month, it replaces the automatic carry-forward.
  // Invoices dated before the manual B/F date are excluded from the rows
  // below so they aren't double-counted (they're already folded into the
  // manual figure).
  // manualBF is fetched already scoped to this exact `month`, so no
  // date-range check is needed here — its mere presence means it was set
  // for this specific period, and it will correctly be absent (falling
  // back to autoBfBalance — the previous month's real Balance C/D) for
  // every other month.
  const useManualBF     = !!manualBF;
  const bfBalance        = useManualBF ? manualBF.amount : autoBfBalance;
  const bfEffectiveDate  = useManualBF ? manualBF.date : mStart;
  // Normalises an invoice-reference string for matching — trims whitespace
  // and ignores case, so a payment saved from Account Payable still matches
  // its invoice even if Supabase round-trips introduced stray spacing.
  const normInvRef = v => (v || "").toString().trim().toUpperCase();

   const matchedPaymentIds = new Set();

  const rows = invThisMonth
    .filter(i => (mStart ? i.date >= mStart && i.date <= mEnd : true))
    .filter(i => !useManualBF || i.date >= bfEffectiveDate)
    .map(inv => {
      const invNo = inv.ref || inv.id;
      // Match Account Payable payments to this invoice. p.invoiceId is what
      // S_AP.jsx's savePayment() saves (pf.invNo, i.e. the invoice's ref);
      // p.notes is kept as a fallback for older/alternate save paths.
      const matchedPayments = payThisMonth.filter(
        p => normInvRef(p.invoiceId || p.notes) === normInvRef(invNo)
      );
      matchedPayments.forEach(p => matchedPaymentIds.add(p.id));
      const paid      = matchedPayments.reduce((a, p) => a + (Number(p.amount) || 0), 0);
      const discount  = matchedPayments.reduce((a, p) => a + (Number(p.discount) || 0), 0);
      const chq       = matchedPayments.map(p => p.ref).filter(Boolean).join(", ");
      const payDate   = matchedPayments[0]?.date || "";
            const amount = Number(inv.amount) || 0;
      const sp = applyDiscount ? invoiceDiscountSplit(amount, eightMap[normInvKey(invNo)]) : null;
      const sixPctDis   = sp ? sp.sixPctDis : 0;
      const eightPctDis = sp ? sp.eightPctDis : 0;
      const eightAmt    = sp ? sp.eightAmt : 0;
           const vatDis      = sp ? sp.vatDis  : 0;   // VAT on the 6% discount
      const vatDis8     = sp ? sp.vatDis8 : 0;   // VAT on the 8% discount
      const outstanding = amount - sixPctDis - eightPctDis - vatDis - vatDis8;
      return { invNo, date: inv.date, amount, payDate, paid, chq, sixPctDis, eightPctDis, eightAmt, vatDis, vatDis8, outstanding, discount, isOrphanPayment: false };
    });

  // Payments made this month that don't match any invoice shown above —
  // either the invoice belongs to an earlier period already folded into
  // B/F Balance (this Rockland case), or no invoice exists for it at all.
  // These still reduce the running balance, same as your paper ledger's
  // "PAYMENT" column against a B/F-only balance — so show them as their
  // own row (blank Invoice No / Amount) instead of the money silently
  // disappearing from the period.
  const orphanPaymentRows = payThisMonth
    .filter(p => !matchedPaymentIds.has(p.id))
    .map(p => ({
      invNo: p.invoiceId || p.notes || "—",
      date: p.date, // sort key only — rendered blank, see below
      amount: 0,
      payDate: p.date,
      paid: Number(p.amount) || 0,
      chq: p.ref || "",
      sixPctDis: 0,
      vatDis: 0,
      outstanding: 0,
      discount: Number(p.discount) || 0,
      isOrphanPayment: true,
    }));

    // Purchase Window Return → IDL ledger only. Derived from the saved purchase
  // (notes: "Inv:xxx|return:25000"), so date/invoice/amount are exactly what
  // staff entered, and it can never be duplicated on reload.
  const returnRows = normSup(supplierId) !== "IDL" ? [] : (purchases || [])
    .filter(p => isSup(p.supplier_id || p.supplier))
    .filter(p => !mStart || (p.date >= mStart && p.date <= mEnd))
    .filter(p => !useManualBF || p.date >= bfEffectiveDate)
    .map(p => {
      const notes = String(p.notes || "");
      const m = notes.match(/\|return:(-?\d+(?:\.\d+)?)/);
      const amt = m ? parseFloat(m[1]) : 0;
      if (!amt) return null;
      const invNo = (notes.match(/^Inv:([^|]*)/) || [])[1] || p.ref || p.invoice_no || "—";
      return { invNo, date: p.date, amount: amt, payDate: "", paid: amt, chq: "",
               sixPctDis: 0, vatDis: 0, outstanding: 0, discount: 0,
               isOrphanPayment: false, isReturn: true };
    })
    .filter(Boolean);

  const allRows = [...rows, ...orphanPaymentRows, ...returnRows]
    .sort((a, b) => (a.date || a.payDate || "").localeCompare(b.date || b.payDate || ""));

    // "Total" here matches the Excel sheet's Total row: the Amount column
  // total includes B/F Balance (shown at the top of that column), and the
  // Payment column total includes EVERY payment made this period —
  // including orphan payments whose invoice belongs to an earlier period
  // and is already folded into bfBalance. Using only `rows` for either of
  // these undercounts both, since orphan payments live in allRows/
  // orphanPaymentRows, not `rows`.
   const totalAmount      = bfBalance + rows.reduce((a, r) => a + r.amount - r.sixPctDis - r.eightPctDis - r.vatDis - r.vatDis8, 0)
    + returnRows.reduce((a, r) => a + r.amount, 0);
  const totalVatDis8 = rows.reduce((a, r) => a + r.vatDis8, 0);
  const totalPaid        = allRows.reduce((a, r) => a + r.paid, 0);
  const totalSixPctDis   = rows.reduce((a, r) => a + r.sixPctDis, 0);
    const totalEightPctDis = rows.reduce((a, r) => a + r.eightPctDis, 0);
  const totalVatDis      = rows.reduce((a, r) => a + r.vatDis, 0);
  let runBal = bfBalance;

    // Staff-entered manual corrections — these ADD directly into the Amount
  // Total / Payment Total shown on the TOTAL row (not applied as a separate
  // adjustment to Balance C/D). Persisted per supplier/outlet/month via
  // supplier_diff (same load/save pattern as manualBF above), so the value
  // survives reloads and reappears when this exact month is reselected.
 
  const [balanceAmtDiff, setBalanceAmtDiff] = useState(0);
  const [paymentDiff, setPaymentDiff]       = useState(0);
  const [damageAmt, setDamageAmt]           = useState(0);
  const [damagePay, setDamagePay]           = useState(0);
  const [diffSaving, setDiffSaving] = useState(false);
  const [diffError, setDiffError]   = useState(null);
  // AFTER (new)
  const [hideDiscCols, setHideDiscCols] = useState(false);
  const [luxuryDisc, setLuxuryDiscState] = useState(0);
  const [luxurySaving, setLuxurySaving]  = useState(false);
    const [luxuryDiscPay, setLuxuryDiscPayState] = useState(0);
  const isLuxury = isLuxurySupplier(supplierId);

  // ── Multi-supplier print (print only) ──
  const [multiOpen, setMultiOpen] = useState(false);
  const [multiSel, setMultiSel]   = useState([]);
  const [printJob, setPrintJob]   = useState(null); // { mode: "A4" | "8K", ids: [...] }
  useEffect(() => {
    if (!printJob) return;
    const done = () => setPrintJob(null);
    window.addEventListener("afterprint", done);
    return () => window.removeEventListener("afterprint", done);
  }, [printJob]);
  function startMultiPrint(mode) {
    const ids = SUPPLIERS_LIST.map(s => s.id).filter(id => multiSel.includes(id));
    if (!ids.length) return;
    setPrintJob({ mode, ids });
  }
  // Columns show only for eligible suppliers, when "apply discount" is ticked,
  // and not hidden by the new checkbox. Display only, no calculation changes.
  const show6 = isDisc6Supplier(supplierId) && applyDiscount && !hideDiscCols;
  const show8 = isDisc8Supplier(supplierId) && applyDiscount && !hideDiscCols;
  const colWidths = [90, 90, 130, 120, 120, 120, ...(show6 ? [90, 90] : []), ...(show8 ? [90, 90] : []), 120, 120];
  const colCount  = colWidths.length;
  const tableMinWidth = colWidths.reduce((a, w) => a + w, 0);

useEffect(() => {
    let cancelled = false;
    if (!isLuxury) { setLuxuryDiscState(0); setLuxuryDiscPayState(0); return; }
    loadLuxuryDisc(outlet, month, supplierId, "amount").then(v => { if (!cancelled) setLuxuryDiscState(v); });
    loadLuxuryDisc(outlet, month, supplierId, "payment").then(v => { if (!cancelled) setLuxuryDiscPayState(v); });
    return () => { cancelled = true; };
  }, [supplierId, outlet, month]);

  async function handleLuxurySave(v, field = "amount") {
    setLuxurySaving(true);
    const ok = await saveLuxuryDisc(outlet, month, supplierId, v, field);
    setLuxurySaving(false);
    setDiffError(ok ? null : "Could not save Luxury discount — check that supplier_luxury_discount exists with correct permissions.");
  }
  useEffect(() => {
    let cancelled = false;
    getSupplierDiff(supplierId, outlet, month).then(entry => {
      if (cancelled) return;
    
      setBalanceAmtDiff(entry?.amountDiff || 0);
      setPaymentDiff(entry?.paymentDiff || 0);
      setDamageAmt(entry?.damageAmount  || 0);
      setDamagePay(entry?.damagePayment || 0);
      // Persisted per outlet/supplier/month, same row as amountDiff/paymentDiff.
      // Falls back to the existing default-supplier-list rule only when no
      // saved value exists yet for this outlet+supplier+month (e.g. never
      // touched before) — preserves current behaviour for untouched records.
      if (entry?.applyDiscount !== undefined && entry?.applyDiscount !== null) {
        setApplyDiscount(!!entry.applyDiscount);
      }
      setDiffError(null);
    });
    return () => { cancelled = true; };
  }, [supplierId, outlet, month]);

  async function saveDiff(nextAmountDiff, nextPaymentDiff, nextApplyDiscount = applyDiscount, nextDamageAmt = damageAmt, nextDamagePay = damagePay) {
    setDiffSaving(true);
    setDiffError(null);
    // 4th arg persists the checkbox in the SAME supplier_diff row as
    // amountDiff/paymentDiff — additive column only, no other columns
    // touched, no other table involved.
    const result = await setSupplierDiff(supplierId, outlet, month, nextAmountDiff, nextPaymentDiff, nextApplyDiscount, nextDamageAmt, nextDamagePay);
    setDiffSaving(false);
    if (!result) {
      setDiffError("Could not save — check that supplier_diff exists with correct permissions.");
    }
  }

  // Persists the discount checkbox the moment staff toggle it (not just on
  // blur, since a checkbox has no blur event) — same supplier_diff row,
  // amountDiff/paymentDiff untouched.
  function handleApplyDiscountToggle(val) {
    setApplyDiscount(val);
    saveDiff(balanceAmtDiff, paymentDiff, val);
  }

const totalAmountAdj = totalAmount + balanceAmtDiff + damageAmt - luxuryDisc;
const totalPaidAdj   = totalPaid + paymentDiff + damagePay + luxuryDiscPay;
// Balance C/D = Total Amount − Total Payment (using the adjusted totals
// above — no extra term added/subtracted here)
const balanceCD = totalAmountAdj - totalPaidAdj;

    const th = { padding: "8px 9px", fontSize: 10.5, fontWeight: 600, letterSpacing: ".08em", textTransform: "uppercase", color: "#f3f4f6", background: "#1f2937", borderBottom: "2px solid #4b5563", whiteSpace: "nowrap", textAlign: "right" };
  const td = (bold) => ({ padding: "5px 9px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", borderBottom: "1px solid rgba(63,63,70,.15)", fontWeight: bold ? 700 : 400, whiteSpace: "nowrap" });

  const supplierName = (SUPPLIERS_LIST.find(s => s.id === supplierId) || {}).name || supplierId;
  const mo = month ? new Date(month + "-01").toLocaleString("en-LK", { month: "long", year: "numeric" }) : "All Periods";

   return (
    
    <div className={printJob ? "scl-multi-active" : ""}>
        <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <select value={supplierId} onChange={e => setSupplierId(e.target.value)} style={{ padding: "6px 10px", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 7, fontSize: 12.5, color: "var(--txt)" }}>
            {SUPPLIERS_LIST.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--mut)", cursor: "pointer" }}>
            <input type="checkbox" checked={applyDiscount} onChange={e => handleApplyDiscountToggle(e.target.checked)} />
            Apply 6% trade discount + VAT
          </label>
          {isDisc6Supplier(supplierId) && applyDiscount && (
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--mut)", cursor: "pointer" }}>
              <input type="checkbox" checked={hideDiscCols} onChange={e => setHideDiscCols(e.target.checked)} />
              Hide discount &amp; VAT columns
            </label>
          )}
          
          {diffSaving && <div style={{ fontSize: 11, color: "var(--mut)" }}>Saving…</div>}
          {diffError && <div style={{ fontSize: 11, color: "var(--red)" }}>{diffError}</div>}
        </div>
         <div style={{ display: "flex", gap: 8, alignItems: "flex-start", position: "relative" }}>
        <button className="btn btng btnsm" onClick={() => setMultiOpen(v => !v)}>{I.print} Print Suppliers ▾</button>
          {multiOpen && (
            <div style={{ position: "absolute", top: "100%", right: 0, zIndex: 20, marginTop: 6, width: 280, padding: 12, background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 8, boxShadow: "0 6px 20px rgba(0,0,0,.35)" }}>
              <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                <button className="btn btnd btnsm" onClick={() => setMultiSel(SUPPLIERS_LIST.map(s => s.id))}>All Suppliers</button>
                <button className="btn btnd btnsm" onClick={() => setMultiSel([])}>Clear</button>
                <span style={{ fontSize: 11, color: "var(--mut)", alignSelf: "center" }}>{multiSel.length} selected</span>
              </div>
              <div style={{ maxHeight: 260, overflowY: "auto", marginBottom: 8 }}>
                {SUPPLIERS_LIST.map(s => (
                  <label key={s.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, padding: "3px 0", cursor: "pointer" }}>
                    <input type="checkbox" checked={multiSel.includes(s.id)}
                      onChange={e => setMultiSel(prev => e.target.checked ? [...prev, s.id] : prev.filter(x => x !== s.id))} />
                    {s.name}
                  </label>
                ))}
              </div>
              {multiSel.length > 6 && (
                <div style={{ fontSize: 10.5, color: "var(--mut)", marginBottom: 8 }}>
                  6 suppliers per page — will print on {Math.ceil(multiSel.length / 6)} pages.
                </div>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btng btnsm" disabled={!multiSel.length || !!printJob} onClick={() => startMultiPrint("A4")}>{I.print} Print (A4)</button>
                <button className="btn btng btnsm" disabled={!multiSel.length || !!printJob} onClick={() => startMultiPrint("8K")}>{I.print} Print (8K)</button>
              </div>
            </div>
          )}
        </div>
      </div>
      {/* Manual B/F control — new, isolated section */}
      <div className="no-print" style={{ display: "flex", alignItems: "flex-end", gap: 10, marginBottom: 12, flexWrap: "wrap", padding: "10px 12px", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 8 }}>
        <div>
          <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--mut2)", marginBottom: 3 }}>B/F Date</div>
          <input type="date" value={bfDateInput} onChange={e => setBfDateInput(e.target.value)}
            style={{ padding: "6px 10px", background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 12, color: "var(--txt)" }} />
        </div>
        <div>
          <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--mut2)", marginBottom: 3 }}>B/F Amount</div>
          <input type="number" step="0.01" value={bfAmountInput} onChange={e => setBfAmountInput(e.target.value)}
            placeholder="0.00"
            style={{ padding: "6px 10px", width: 140, background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 12, color: "var(--txt)" }} />
        </div>
        <button className="btn btnd btnsm" onClick={handleSetBF} disabled={bfSaving}>
        {bfSaving ? "Saving…" : "Set B/F"}
        </button>
        {manualBF && (
          <span style={{ fontSize: 11, color: "var(--mut)" }}>
            Active: Rs.{fmt(manualBF.amount)} as of {manualBF.date}
          </span>
        )}
         </div> 
      <div className="scl-single" style={{ background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: "var(--rl)", overflow: "hidden" }}>
        <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--bdr)", background: "var(--s2)" }}>
          <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18 }}>{supplierName} Credit Ledger</div>
          <div style={{ fontSize: 11, color: "var(--mut)" }}>{outlet === "ALL" ? "All Outlets" : outlet} &nbsp;·&nbsp; {mo}</div>
        </div>

        <div style={{ overflowX: "auto" }}>
             <style>{`
            .scl-row:hover { background: rgba(31,41,55,.5) !important; }
          `}</style>
             <table style={{ width: "100%", minWidth: tableMinWidth, tableLayout: "fixed", borderCollapse: "collapse", fontSize: 11 }}>
            <colgroup>
             {colWidths.map((w, i) => <col key={i} style={{ width: w }} />)}
            </colgroup>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: "left" }}>Date</th>
                <th style={{ ...th, textAlign: "left" }}>Chq No</th>
                <th style={{ ...th, textAlign: "left" }}>Invoice No</th>
                <th style={th}>Amount</th>
                <th style={{ ...th, textAlign: "left", paddingLeft: 24 }}>Pay Date</th>
                <th style={th}>Payment</th>
                {show6 && <th style={th}>6% Dis</th>}
                {show6 && <th style={th}>VAT Dis</th>}
                {show8 && <th style={th}>8% Dis</th>}
                {show8 && <th style={th}>VAT (8%)</th>}
                <th style={th}>Outstanding</th>
                <th style={th}>Balance</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ background: "var(--s2)" }}>
                <td style={td(true)} colSpan={colCount - 1}>B/F Balance</td>
                <td style={td(true)}>{bfBalance !== 0 ? fmt(bfBalance) : "—"}</td>
              </tr>
              {allRows.length === 0 && (
                <tr><td colSpan={colCount} style={{ padding: 20, textAlign: "center", color: "var(--mut)" }}>No invoices this period</td></tr>
              )}
              {allRows.map((r, i) => {
                runBal += r.amount - r.paid;
                return (
                  <tr key={i} className="scl-row" style={{ background: i % 2 === 1 ? "rgba(63,63,70,.15)" : "transparent" }}>
                    <td style={{ ...td(false), textAlign: "left" }}>{r.isOrphanPayment ? "—" : r.date}</td>
                    <td title={r.chq || ""} style={{ ...td(false), textAlign: "left" }}>{(r.chq || "").split(",").map(c => c.trim().slice(-3)).filter(Boolean).join(", ") || "—"}</td>
                    <td style={{ ...td(false), textAlign: "left" }}>{r.isOrphanPayment ? `${r.invNo} (prior period)` : r.invNo}</td>
                    <td style={td(false)}>{r.isOrphanPayment ? "—" : fmt(r.amount)}</td>
                    <td style={{ ...td(false), textAlign: "left", paddingLeft: 24 }}>{r.payDate || "—"}</td>
                    <td style={td(false)}>{r.paid !== 0 ? fmt(r.paid) : "-"}</td>
                      {show6 && <td style={td(false)}>{r.isOrphanPayment ? "—" : fmt(r.sixPctDis)}</td>}
                    {show6 && <td style={td(false)}>{r.isOrphanPayment ? "—" : fmt(r.vatDis)}</td>}
                    {show8 && (
                      <td style={td(false)} title={r.eightAmt > 0 ? `8% items: Rs.${fmt(r.eightAmt)}` : ""}>
                        {r.isOrphanPayment ? "—" : r.eightAmt > 0 ? fmt(r.eightPctDis) : "-"}
                      </td>
                    )}
                     {show8 && <td style={td(false)}>{r.isOrphanPayment ? "—" : r.eightAmt > 0 ? fmt(r.vatDis8) : "-"}</td>}
                    <td style={td(false)}>{r.isOrphanPayment ? "—" : fmt(r.outstanding)}</td>
                    <td style={td(true)}>{fmt(runBal)}</td>
                  </tr>
                );
              })}

            <tr>
                <td style={{ ...td(false), textAlign: "left" }} colSpan={3}>Amount Different</td>
                <td style={td(false)}>
                  <input type="number" step="0.01" value={balanceAmtDiff}
                    onChange={e => setBalanceAmtDiff(parseFloat(e.target.value) || 0)}
                    onBlur={e => saveDiff(parseFloat(e.target.value) || 0, paymentDiff)}
                    style={{ width: 90, padding: "3px 6px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 4, color: "var(--txt)" }} />
                </td>
                {Array.from({ length: colCount - 4 }).map((_, i) => <td key={i} style={td(false)} />)}
              </tr>
              <tr>
                <td style={{ ...td(false), textAlign: "left" }} colSpan={3}>Payment Different</td>
                <td style={td(false)} /><td style={td(false)} />
                <td style={td(false)}>
                  <input type="number" step="0.01" value={paymentDiff}
                    onChange={e => setPaymentDiff(parseFloat(e.target.value) || 0)}
                    onBlur={e => saveDiff(balanceAmtDiff, parseFloat(e.target.value) || 0)}
                    style={{ width: 90, padding: "3px 6px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 4, color: "var(--txt)" }} />
                </td>
                {Array.from({ length: colCount - 6 }).map((_, i) => <td key={i} style={td(false)} />)}
              </tr>
              <tr>
                <td style={{ ...td(false), textAlign: "left" }} colSpan={3}>Damage Amount</td>
                <td style={td(false)}>
                  <input type="number" step="0.01" value={damageAmt}
                    onChange={e => setDamageAmt(parseFloat(e.target.value) || 0)}
                    onBlur={e => saveDiff(balanceAmtDiff, paymentDiff, applyDiscount, parseFloat(e.target.value) || 0, damagePay)}
                    style={{ width: 90, padding: "3px 6px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 4, color: "var(--txt)" }} />
                </td>
                {Array.from({ length: colCount - 4 }).map((_, i) => <td key={i} style={td(false)} />)}
              </tr>
              <tr>
                <td style={{ ...td(false), textAlign: "left" }} colSpan={3}>Damage Payment</td>
                <td style={td(false)} /><td style={td(false)} />
                <td style={td(false)}>
                  <input type="number" step="0.01" value={damagePay}
                    onChange={e => setDamagePay(parseFloat(e.target.value) || 0)}
                    onBlur={e => saveDiff(balanceAmtDiff, paymentDiff, applyDiscount, damageAmt, parseFloat(e.target.value) || 0)}
                    style={{ width: 90, padding: "3px 6px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 4, color: "var(--txt)" }} />
                </td>
                {Array.from({ length: colCount - 6 }).map((_, i) => <td key={i} style={td(false)} />)}
              </tr>
              {isLuxury && (
                <tr>
                  <td style={{ ...td(false), textAlign: "left" }} colSpan={3}>16% Discount Amount</td>
                  <td style={td(false)}>
                    <input type="number" step="0.01" value={luxuryDisc} disabled={outlet === "ALL" || luxurySaving}
                      onChange={e => setLuxuryDiscState(parseFloat(e.target.value) || 0)}
                      onBlur={e => handleLuxurySave(parseFloat(e.target.value) || 0)}
                      style={{ width: 90, padding: "3px 6px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 4, color: "var(--txt)" }} />
                  </td>
                {Array.from({ length: colCount - 4 }).map((_, i) => <td key={i} style={td(false)} />)}
                </tr>
              )}
              {isLuxury && (
                <tr>
                  <td style={{ ...td(false), textAlign: "left" }} colSpan={3}>16% Discount Payment</td>
                  <td style={td(false)} /><td style={td(false)} />
                  <td style={td(false)}>
                    <input type="number" step="0.01" value={luxuryDiscPay} disabled={outlet === "ALL" || luxurySaving}
                      onChange={e => setLuxuryDiscPayState(parseFloat(e.target.value) || 0)}
                      onBlur={e => handleLuxurySave(parseFloat(e.target.value) || 0, "payment")}
                      style={{ width: 90, padding: "3px 6px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 4, color: "var(--txt)" }} />
                  </td>
                  {Array.from({ length: colCount - 6 }).map((_, i) => <td key={i} style={td(false)} />)}
                </tr>
              )}

              <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2)" }}>
                <td style={td(true)} colSpan={3}>TOTAL</td>
                <td style={td(true)}>{fmt(totalAmountAdj)}</td>
                <td style={td(true)}></td>
                <td style={td(true)}>{fmt(totalPaidAdj)}</td>
                 {show6 && <td style={td(true)}>{fmt(totalSixPctDis)}</td>}
                {show6 && <td style={td(true)}>{fmt(totalVatDis)}</td>}
                {show8 && <td style={td(true)}>{fmt(totalEightPctDis)}</td>}
                {show8 && <td style={td(true)}>{fmt(totalVatDis8)}</td>}
                <td style={td(true)}></td>
                <td style={td(true)}>{fmt(runBal)}</td>
              </tr>
              <tr style={{ background: "var(--s2)" }}>
                <td style={td(true)} colSpan={colCount - 1}>Balance C/D</td>
                <td style={td(true)}>{fmt(balanceCD)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {printJob && (
        <SupplierCreditPrintSheet
          d={d} outlet={outlet} month={month} supplierIds={printJob.ids}
          onReady={() => (printJob.mode === "8K" ? printFull : printA4)()}
        />
      )}
    </div>
  );
}




// ══════════════════════════════════════════════════════
// CASH PAYMENT SUMMARY — lists the Other Cash Payment / Personal Drawing
// entries saved from the Expenses window (cash_ledger rows tagged
// balance_type "other_cash" / "drawing"). Read-only; uses d.cashLedger,
// which useReportData already loads month-scoped for the selected outlet.
// ══════════════════════════════════════════════════════
function CashPaymentSummary({ d, outlet, month }) {
  // All three types the Expenses window saves to the cash ledger
  const SUMMARY_TYPES = ["other_cash", "drawing", "other_payment"];
  const typeLabel = t =>
    t === "drawing" ? "Personal Drawing"
    : t === "other_payment" ? "Other Payment"
    : "Other Cash";

  const rows = (d.cashLedger || [])
    .filter(r => SUMMARY_TYPES.includes(r.balance_type))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  const sumOf = t => rows
    .filter(r => r.balance_type === t)
    .reduce((a, r) => a + (Number(r.credit) || 0), 0);
  const total = rows.reduce((a, r) => a + (Number(r.credit) || 0), 0);

  const th = { padding: "6px 9px", fontSize: 9.5, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--mut2)", background: "var(--s3)", borderBottom: "1px solid var(--bdr)", whiteSpace: "nowrap", textAlign: "right" };
  const td = (bold) => ({ padding: "5px 9px", fontSize: 11.5, fontFamily: "'JetBrains Mono',monospace", textAlign: "right", borderBottom: "1px solid rgba(63,63,70,.15)", fontWeight: bold ? 700 : 400, whiteSpace: "nowrap" });
  const mo = month ? new Date(month + "-01").toLocaleString("en-LK", { month: "long", year: "numeric" }) : "All Periods";

  return (
    <div>
      <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
        <button className="btn btnd btnsm" onClick={() => window.print()}>{I.print} Print</button>
      </div>
      <div style={{ background: "var(--s1)", border: "1px solid var(--bdr)", borderRadius: "var(--rl)", overflow: "hidden" }}>
        <div style={{ padding: "16px 18px", borderBottom: "1px solid var(--bdr)", background: "var(--s2)" }}>
          <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 18, marginBottom: 2 }}>Cash Payment Summary</div>
          <div style={{ fontSize: 11, color: "var(--mut)" }}>
            {outlet === "ALL" ? "All Outlets" : outlet} &nbsp;·&nbsp; {mo}
          </div>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 480 }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: "left" }}>Date</th>
                <th style={{ ...th, textAlign: "left" }}>Type</th>
                <th style={{ ...th, textAlign: "left" }}>Description</th>
                <th style={th}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={4} style={{ padding: 24, textAlign: "center", color: "var(--mut)" }}>No Other Cash Payment entries for this period.</td></tr>
              )}
              {rows.map((r, i) => (
                <tr key={r.id || i}>
                  <td style={{ ...td(false), textAlign: "left" }}>{r.date}</td>
                  <td style={{ ...td(false), textAlign: "left" }}>{r.balance_type === "drawing" ? "Personal Drawing" : "Other Cash"}</td>
                  <td style={{ ...td(false), textAlign: "left" }}>{r.description || "—"}</td>
                  <td style={td(false)}>Rs.{fmt(r.credit)}</td>
                </tr>
              ))}
              <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr2)" }}>
                <td style={{ ...td(true), textAlign: "left" }} colSpan={3}>Total</td>
                <td style={td(true)}>Rs.{fmt(total)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default function Reports({ user }) {
  const isAdmin    = user?.role === "admin";
  const userOutlet = user?.outlet || OUTLETS[0];

  const [report,      setReport]      = useState("income");
  const [outlet,      setOutlet]      = useState(isAdmin ? "ALL" : userOutlet);
  const [month,       setMonth]       = useState(today().slice(0, 7));
  const [outletList,  setOutletList]  = useState(OUTLETS);
  const [supplierId,  setSupplierId]  = useState("2004-IDL");
  // 6% trade discount + VAT-on-discount only genuinely applies to UG and IDL
  // per the Excel CREDITORS sheet (Beer credit has no such columns at all).
  // Default it correctly per supplier, but let the user override manually.
  const DISCOUNT_SUPPLIERS = ["2003-UG", "2004-IDL"];
  const [applyDiscount, setApplyDiscount] = useState(DISCOUNT_SUPPLIERS.includes("2004-IDL"));
  const [discountTouched, setDiscountTouched] = useState(false);
  function handleSupplierChange(id) {
    setSupplierId(id);
    if (!discountTouched) setApplyDiscount(DISCOUNT_SUPPLIERS.includes(id));
  }

   const effectiveOutlet = isAdmin ? outlet : userOutlet;

  // Load outlet list from Supabase
  useEffect(() => {
    getOutlets(OUTLETS).then(list => { if (list?.length) setOutletList(list); });
  }, []);

  const { data: d, loading, refresh, recordEmptyLoanEdit } = useReportData(effectiveOutlet, month, outletList);
  

  const reportList = [
    { id: "income",    label: "Income Statement",      icon: "📊" },
    { id: "capital",   label: "Capital Sheet",         icon: "💰" },
    { id: "cashflow",  label: "Cash Flow Statement",   icon: "💸" },
    { id: "sales",     label: "Sales Summary",         icon: "📈" },
    { id: "expenses",  label: "Expense Summary",       icon: "📉" },
    { id: "purchase",  label: "Purchase Summary",      icon: "🛒" },
    { id: "emptybott", label: "Empty Bottles",         icon: "🍾" },
    { id: "emptyloan", label: "Empty Loan Register",   icon: "🔁" },
    { id: "ugbook",    label: "UG Book",               icon: "📒" },
    { id: "supledger", label: "Supplier Credit Ledger", icon: "🧾" },
    { id: "stocksum",  label: "Stock Summary",          icon: "📦" },
    { id: "cashpay",   label: "Cash Payment Summary",   icon: "💵" },
  ];

    const iS  = { width: "100%", padding: "5px 8px", background: "var(--s2)", border: "1px solid var(--bdr)", borderRadius: 6, fontSize: 11.5, fontFamily: "'Inter',sans-serif", color: "var(--txt)", outline: "none" };
  const lbl = { fontSize: 9, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--mut2)", marginBottom: 3 };

        return (
    <div style={{ display:"flex", flexDirection:"column", width:"100%", height:"100%", overflow:"hidden" }}>

      {/* ── Top Bar ── */}
      <div className="no-print" style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 20px", background:"var(--s1)", borderBottom:"1px solid var(--bdr)", flexShrink:0, flexWrap:"wrap" }}>

        {/* Report selector */}
        <select value={report} onChange={e=>setReport(e.target.value)} style={{ padding:"6px 10px", background:"var(--s2)", border:"1px solid var(--bdr)", borderRadius:7, fontSize:12.5, fontFamily:"'Inter',sans-serif", color:"var(--txt)", outline:"none" }}>
          {reportList.map(r=><option key={r.id} value={r.id}>{r.icon} {r.label}</option>)}
        </select>

        {/* Month */}
        <input type="month" value={month} onChange={e=>setMonth(e.target.value)} style={{ padding:"6px 10px", background:"var(--s2)", border:"1px solid var(--bdr)", borderRadius:7, fontSize:12.5, fontFamily:"'Inter',sans-serif", color:"var(--txt)", outline:"none" }} />

        {/* Outlet */}
        {isAdmin ? (
          <select value={outlet} onChange={e=>setOutlet(e.target.value)} style={{ padding:"6px 10px", background:"var(--s2)", border:"1px solid var(--bdr)", borderRadius:7, fontSize:12.5, fontFamily:"'Inter',sans-serif", color:"var(--txt)", outline:"none", appearance:"none" }}>
            <option value="ALL">All Outlets</option>
            {outletList.map(o=><option key={o}>{o}</option>)}
          </select>
        ) : (
          <span style={{ padding:"5px 10px", background:"var(--s3)", border:"1px solid var(--bdr)", borderRadius:6, fontSize:11.5, color:"var(--gld2)", fontWeight:600 }}>{userOutlet}</span>
        )}

        {/* Outlet + period label */}
        <span style={{ fontSize:11.5, color:"var(--mut)", marginLeft:4 }}>
          {effectiveOutlet==="ALL"?"All Outlets":effectiveOutlet} · {month ? new Date(month+"-01").toLocaleString("en-LK",{month:"long",year:"numeric"}) : "All Periods"}
        </span>

              {/* Refresh — reloads report data without changing outlet/month.
            Needed because entries saved elsewhere (e.g. Position Ledger,
            AP Payments) don't auto-refresh this page's cached data. */}
        <button className="btn btnd btnsm" style={{ marginLeft:"auto" }} onClick={refresh} disabled={loading}>
          {I.refresh || "↻"} Refresh
        </button>
      {/* Print — hidden on Supplier Credit Ledger (it uses its own multi-supplier print) */}
        {report !== "supledger" && (
          <button className="btn btng btnsm" onClick={()=>window.print()}>{I.print} Print</button>
        )}
        
      </div>

      {/* ── Report Content ── */}
       <div style={{ flex:1, overflowY:"auto", overflowX:"hidden", padding:"24px 32px 40px" }}>
        {loading ? <Spinner /> : !d ? (
          <div style={{ padding:40, textAlign:"center", color:"var(--mut)" }}>No data loaded.</div>
        ) : (
          <>
            {report==="income"    && <IncomeStatement    d={d} outlet={effectiveOutlet} month={month}/>}
            {report==="capital"   && <CapitalSheet       d={d} outlet={effectiveOutlet} month={month}/>}
            {report==="cashflow"  && <CashFlowStatement  d={d} outlet={effectiveOutlet} month={month}/>}
            {report==="sales"     && <SalesSummary       d={d} outlet={effectiveOutlet} month={month}/>}
            {report==="expenses"  && <ExpenseSummary     d={d} outlet={effectiveOutlet} month={month}/>}
            {report==="purchase"  && <PurchaseSummary    d={d} outlet={effectiveOutlet} month={month}/>}
            {report==="emptybott" && <EmptyBottles       d={d} outlet={effectiveOutlet} month={month}/>}
            {report==="emptyloan" && <EmptyLoanRegister  d={d} outlet={effectiveOutlet} month={month} refresh={refresh} recordEdit={recordEmptyLoanEdit}/>}
            {report==="ugbook"    && <UGBook             d={d} outlet={effectiveOutlet} month={month}/>}
            {report==="supledger" && <SupplierCreditLedger d={d} outlet={effectiveOutlet} month={month} supplierId={supplierId} setSupplierId={handleSupplierChange} applyDiscount={applyDiscount} setApplyDiscount={val => { setApplyDiscount(val); setDiscountTouched(true); }}/>}
            {report==="stocksum"  && <StockSummary        d={d} outlet={effectiveOutlet} month={month}/>}
            {report==="cashpay"   && <CashPaymentSummary d={d} outlet={effectiveOutlet} month={month}/>}
          </>
        )}
      </div>
    </div>
  );
}
