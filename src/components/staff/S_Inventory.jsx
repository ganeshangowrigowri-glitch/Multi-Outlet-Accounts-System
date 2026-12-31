import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import ExcelJS from "exceljs";
import { saveAs } from "file-saver";
import { ls, lss, fmt, oKey, today, uid } from "../../utils/helpers";
import { replaceSaleForDate, addCashEntry,deleteCashEntryForDate, deleteEmptyCashEntriesForDate, addGLEntry, getPurchases, getTransfers, getReturns, getSales, getInventoryMaster,  getEmptyInventoryMaster, getOpeningStock, saveOpeningStock, getSuppliers, getSalesStrict} from "../../db";
import { I } from "../../utils/icons";
import { SEED_INVENTORY } from "../../data/seeds";
import { resolveOutletPrice, resolveItemPrice, loadOutletOverridesFromDB } from "../admin/InventoryAdmin";
import S_PriceHistory from "./S_PriceHistory";
import S_Crates from "./S_Crates";
const EMPTY_PURCHASE_SUP_ID = "EMPTY_PURCHASE"; // adjust to match your actual Supabase ID

const MAIN_EMPTY_SUP_IDS = new Set([
  "2001-DCSL",
  "2002-LION BREWERY",
  "2003-UG",
  "2006-DCSL BEER",
  "2007-TODDY",
]);

// ── Auto Received: Main-stock purchase qty → Empty "Received" (date-wise) ──
const EMPTY_RECEIVED_AUTO_MAP = [
  { emptyCode: "DEMP Q", supplier: "2001-DCSL",         names: ["DES Q","DSP Q","DCA Q"] },
  { emptyCode: "DEMP P", supplier: "2001-DCSL",         names: ["DES P","DSP P","DCA P"] },
  { emptyCode: "DEMP N", supplier: "2001-DCSL",         names: ["DES N","DSP N","DCA N","DDB N","DEC N"] },
  { emptyCode: "UEMP Q", supplier: "2003-UG",           names: ["UES Q","USP Q"] },
  { emptyCode: "BEMP Q", supplier: "2002-LION BREWERY", quart: true },
  { emptyCode: "TEMP Q", supplier: "2007-TODDY",        quart: true },
  { emptyCode: "HEMP Q", supplier: "2006-DCSL BEER",    quart: true },
];

// ─────────────────────────────────────────────────────────────
//  OUTLET MAIN INVENTORY
//  Reads master + outlet overrides (Tab 3).
//  Override key is `code__supplier` (composite) to allow same
//  code to exist under different suppliers (e.g. LION BREWERY
//  and KASTHURI W/S sharing the same item codes).
// ─────────────────────────────────────────────────────────────
   export function getOutletInventory(outlet, masterOverride, overridesMap, dateStr) {
  const master    = masterOverride || ls("inv_main", SEED_INVENTORY);
  const overrides = overridesMap || {};
  const d = dateStr || today();
  return master
    .filter(item => {
      const ovKey = `${item.code}__${item.supplier}`;
      return item.type !== "EM" && !overrides[ovKey]?.hidden;
    })
        .map(item => {
  const ovKey = `${item.code}__${item.supplier}`;
  const ov    = overrides[ovKey];
  //  Resolve the MASTER price effective on this date first — same dated
  // priceHistory logic already used for outlet overrides — so a Main
  // Stock price change (Tab 1) never applies retroactively to earlier
  // dates here either. This becomes the fallback for outlet pricing,
  // exactly as item.unitCost/sellingPrice did before.
   const { unitCost, sellingPrice } = resolveItemPrice(item, ov, d);
  return {
    ...item,
    unitCost,
    sellingPrice,
    qty: ov?.qty !== undefined ? ov.qty : 0,
  };
});
}


// ─────────────────────────────────────────────────────────────
//  EMPTY STOCK SEED
//  Each row has a UNIQUE `id` (supplierId__code pattern) so
//  React keys never clash even when the same code appears under
//  multiple suppliers (DCSL and EMPTY PURCHASE both have DEMP Q).
// ─────────────────────────────────────────────────────────────
const EMPTY_SEED_STAFF = [
  // ── DCSL ──
  { id:"DCSL__DEMP_Q",  code:"DEMP Q",  name:"DES EMP",  supplier:"DCSL",           unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  { id:"DCSL__DEMP_P",  code:"DEMP P",  name:"DES EMP",  supplier:"DCSL",           unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  { id:"DCSL__DEMP_N",  code:"DEMP N",  name:"DES EMP",  supplier:"DCSL",           unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  // ── LION BREWERY ──
  { id:"LION__BEMP_Q",  code:"BEMP Q",  name:"BEER EMP", supplier:"LION BREWERY",   unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  // ── TODDY ──
  { id:"TODD__TEMP_Q",  code:"TEMP Q",  name:"TOD EMP",  supplier:"TODDY",          unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  // ── UG ──
  { id:"UG__UEMP_Q",    code:"UEMP Q",  name:"UG EMP",   supplier:"UG",             unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  // ── DCSL BEER ──
  { id:"BEER__HEMP_Q",  code:"HEMP Q",  name:"HEI EMP",  supplier:"DCSL BEER",      unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  // ── EMPTY PURCHASE (independent supplier — includes all of the above items) ──
  { id:"EP__DEMP_Q",    code:"DEMP Q",  name:"DES EMP",  supplier:"EMPTY PURCHASE", unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  { id:"EP__DEMP_P",    code:"DEMP P",  name:"DES EMP",  supplier:"EMPTY PURCHASE", unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  { id:"EP__DEMP_N",    code:"DEMP N",  name:"DES EMP",  supplier:"EMPTY PURCHASE", unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  { id:"EP__BEMP_Q",    code:"BEMP Q",  name:"BEER EMP", supplier:"EMPTY PURCHASE", unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  { id:"EP__TEMP_Q",    code:"TEMP Q",  name:"TOD EMP",  supplier:"EMPTY PURCHASE", unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  { id:"EP__UEMP_Q",    code:"UEMP Q",  name:"UG EMP",   supplier:"EMPTY PURCHASE", unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
  { id:"EP__HEMP_Q",    code:"HEMP Q",  name:"HEI EMP",  supplier:"EMPTY PURCHASE", unitCost:0, sellingPrice:0, qty:0, type:"EMP" },
];

// ─────────────────────────────────────────────────────────────
//  OUTLET EMPTY INVENTORY
//  Override key is item.id (unique) NOT item.code, because the
//  same code can exist under different empty suppliers.
// ────────────────────────────────────────────────────────────
// Fixed display order for the Empty tab: supplier first, then size Q → P → N.
const EMPTY_SUP_ORDER  = ["DCSL", "UG", "LION BREWERY", "DCSL BEER", "TODDY"];
const EMPTY_SIZE_ORDER = ["Q", "P", "N"];
export function sortEmptyItems(arr) {
  const supOf  = it => (it.supplier || "").replace(/^\d{4}-/, "").toUpperCase().trim();
  const sizeOf = it => (it.code || "").trim().split(/\s+/).pop().toUpperCase();
  const rank   = (list, v) => { const i = list.indexOf(v); return i === -1 ? 999 : i; };
  return [...arr].sort((a, b) =>
    rank(EMPTY_SUP_ORDER, supOf(a)) - rank(EMPTY_SUP_ORDER, supOf(b)) ||
    rank(EMPTY_SIZE_ORDER, sizeOf(a)) - rank(EMPTY_SIZE_ORDER, sizeOf(b))
  );
}

function getOutletEmptyInventory(outlet, masterOverride, emptyMasterData, overridesMap, dateStr) {
  
const master = 
    (emptyMasterData && emptyMasterData.length > 0)
      ? emptyMasterData.filter(i => i.supplier !== "EMPTY PURCHASE")
      : (masterOverride
          ? masterOverride.filter(i => i.type === "EMP" && i.supplier !== "EMPTY PURCHASE")
          : []
        ).length > 0
          ? masterOverride.filter(i => i.type === "EMP" && i.supplier !== "EMPTY PURCHASE")
          : EMPTY_SEED_STAFF.filter(i => i.supplier !== "EMPTY PURCHASE");

    const overrides = overridesMap || {};
    const d = dateStr || today()

     const result = master
    .filter(item => item.supplier !== "EMPTY PURCHASE" && !overrides[`${item.code}__${item.supplier}`]?.hidden)
    .map(item => {
      const ovKey = `${item.code}__${item.supplier}`;
      const ov = overrides[ovKey];
      // ✅ Resolve the MASTER empty price effective on this date first —
      // same dated priceHistory logic as outlet overrides — before
      // layering any outlet-specific override on top.
       const { unitCost, sellingPrice } = resolveItemPrice(item, ov, d);
      return {
        ...item,
        id:           item.id || `${item.supplier}__${item.code}`.replace(/\s/g, "_"),
        unitCost,
        sellingPrice,
        qty: ov?.qty !== undefined ? ov.qty : 0,
      };
    });
   // Deduplicate by code__supplier
  const seen = new Set();
  return sortEmptyItems(result.filter(item => {
    const key = `${item.code}__${item.supplier}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }));
}


// ─────────────────────────────────────────────────────────────
//  OPENING STOCK HELPER
//  Priority: explicit opening for this date → yesterday's
//  saved end stock → seed qty (first-time).
// ─────────────────────────────────────────────────────────────
function prevDate(dateStr) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

function txnDate(rec) {
  return (rec.date || "").slice(0, 10);
}


function txnItems(rec) {
  return rec.items || rec.lines || [];
}

function lineMatchesItem(l, item) {
  if (l.itemCode !== item.code) return false;
  if (l.supplier && item.supplier && l.supplier !== item.supplier) return false;
  return true;
}

function isTransferIn(rec, outlet) {
  const notes = rec.notes || "";
  if (notes.includes("type:in")) return true;
  if (notes.includes("type:out")) return false;
  return (rec.to_outlet_id ?? rec.to) === outlet;
}

function isTransferOut(rec, outlet) {
  const notes = rec.notes || "";
  if (notes.includes("type:out")) return true;
  if (notes.includes("type:in")) return false;
  return (rec.from_outlet_id ?? rec.from) === outlet;
}
// Rejects if a save step takes too long, so one stuck request can never block every later save
function withTimeout(promise, ms = 45000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Save timed out — please try again")), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}
async function propagateOpeningForward(outlet, fromDate, endStockMain, endStockEmp) {
  const d = new Date(fromDate);
  d.setDate(d.getDate() + 1);
  const nextDay = d.toISOString().slice(0, 10);
  const existing = await getOpeningStock(outlet, nextDay);
  const mergedMain = endStockMain
    ? { ...(existing?.main || {}), ...endStockMain }
    : existing?.main || null;
  const mergedEmp = endStockEmp
    ? { ...(existing?.emp || {}), ...endStockEmp }
    : existing?.emp || null;
  await saveOpeningStock(outlet, nextDay, mergedMain, mergedEmp);
}

function getOpeningForDate(outlet, date, seedMain, seedEmp) {
  // 1. Explicit opening saved for today
  const todayOpening = ls(oKey(outlet, `opening_${date}`), null);
  if (todayOpening) return todayOpening;

  // 2. Yesterday's end stock from saved daily sale
  const yDate    = prevDate(date);
  const yOpening = ls(oKey(outlet, `opening_${yDate}`), null);
  if (yOpening) return yOpening;

  const yesSales = ls(oKey(outlet, "sales"), []).find(s => s.date === yDate);
  if (yesSales) {
    const main = {}, emp = {};
    (yesSales.mainRows || []).forEach(r => {
      const es = r.endStock !== "" && r.endStock !== undefined
        ? parseFloat(r.endStock) || 0
        : null;
      if (es !== null) main[r.code] = es;
    });
    // For empty rows key by unique id
    (yesSales.empRows || []).forEach(r => {
      const es = r.endStock !== "" && r.endStock !== undefined
        ? parseFloat(r.endStock) || 0
        : null;
      if (es !== null) emp[r.id] = es;
    });
    if (Object.keys(main).length || Object.keys(emp).length) return { main, emp };
  }

  // 3. Fall back to seed qty
  const main = {}, emp = {};
  seedMain.forEach(i => { main[i.code] = Number(i.qty) || 0; });
  seedEmp.forEach(e  => { emp[e.id]   = Number(e.qty) || 0; });
  return { main, emp };
}

// ─────────────────────────────────────────────────────────────
//  SCROLL ARROWS
// ─────────────────────────────────────────────────────────────
function ScrollArrows({ scrollBy, status, onRetry }) {
  return (
    <div style={{ display:"flex", justifyContent:"space-between", marginBottom:4 }}>
      <button onClick={() => scrollBy(-300)} style={{
        width:28, height:24, borderRadius:5,
        border:"1px solid var(--s3,#444)",
        background:"var(--s2,#252540)", color:"var(--txt,#ccc)",
        cursor:"pointer", fontSize:15,
        display:"flex", alignItems:"center", justifyContent:"center",
            }}>‹</button>
      {status && (
        <span onClick={status === "failed" ? onRetry : undefined}
          style={{ fontSize:11, alignSelf:"center",
            cursor: status === "failed" ? "pointer" : "default",
            color: status === "failed" ? "var(--red)" : status === "saved" ? "var(--grn)" : "var(--mut)" }}>
          {status === "saving" ? "Saving…" : status === "saved" ? "Saved ✓" : "Save failed — click to retry"}
        </span>
      )}
      <button onClick={() => scrollBy(300)} style={{
        width:28, height:24, borderRadius:5,
        border:"1px solid var(--s3,#444)",
        background:"var(--s2,#252540)", color:"var(--txt,#ccc)",
        cursor:"pointer", fontSize:15,
        display:"flex", alignItems:"center", justifyContent:"center",
      }}>›</button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
//  MAIN COMPONENT
//  subTab  → "daily" | "status"
//  dailyTab → "main"  | "empty"
// ─────────────────────────────────────────────────────────────
 // DCSL empty-bottle deduction (Current Status only)
const PINTS_EMPTY_RATE = 40;
const NIPS_EMPTY_RATE  = 20;
const DCSL_PINT_ITEMS  = ["DES P", "DCA P"];
const DCSL_NIP_ITEMS   = ["DCA N", "DES N", "DSP N", "DEC N", "DDB N"];
function CsTotals({ csData, fmt, physStock }) {
  const totSale      = csData.reduce((a, r) => a + r.totalSaleAmt,   0);
  const totProfit    = csData.reduce((a, r) => a + r.profit,         0);
  const totPhys      = csData.reduce((a, r) =>
    a + Number(r.physicalStockOverride !== "" ? r.physicalStockOverride : r.physicalStock), 0);
  const totTBS       = csData.reduce((a, r) => a + r.totalBottleSale, 0);
  const totOpening   = csData.reduce((a, r) => a + (Number(r.opening)     || 0), 0);
  const totInHand    = csData.reduce((a, r) => a + (Number(r.inHandStock)  || 0), 0);
  const totPurchase  = csData.reduce((a, r) => a + (Number(r.totalPurchase)|| 0), 0);
    const isDcsl = r => (r.supplier || "").replace(/^\d{4}-/, "").toUpperCase().trim() === "DCSL";
  const nm     = r => (r.name || "").toUpperCase().trim().replace(/\s+/g, " ");
  const dcslRows = csData.filter(isDcsl);
  const pintsQty = dcslRows.filter(r => DCSL_PINT_ITEMS.includes(nm(r)))
    .reduce((a, r) => a + (Number(r.totalBottleSale) || 0), 0);
  const nipsQty  = dcslRows.filter(r => DCSL_NIP_ITEMS.includes(nm(r)))
    .reduce((a, r) => a + (Number(r.totalBottleSale) || 0), 0);
  const pintsEmpty = pintsQty * PINTS_EMPTY_RATE;
  const nipsEmpty  = nipsQty  * NIPS_EMPTY_RATE;
  const totalEmptyDeduction = pintsEmpty + nipsEmpty;
  const finalProfit = totProfit - totalEmptyDeduction;
  const showDeduction = dcslRows.some(r => DCSL_PINT_ITEMS.includes(nm(r)) || DCSL_NIP_ITEMS.includes(nm(r)));

  // Same 17-cell layout as the Totals row so columns stay aligned on screen and in print.
  const dedRow = (key, label, amount, rowStyle, amtStyle) => (
    <tr key={key} style={rowStyle}>
      <td className="col-num" /><td className="col-code" />
      <td colSpan={2} />
      <td className="col-type" />
      <td colSpan={6} className="rt" style={{ fontSize:11.5, paddingRight:11, ...(amtStyle?.label || {}) }}>{label}</td>
      <td className="rt mono" style={{ ...(amtStyle?.amount || {}) }}>{amount}</td>
      <td className="col-margin" />
      <td colSpan={4} />
    </tr>
  );
 return (
    <tfoot>
      <tr style={{ background:"var(--s3)", fontWeight:700 }}>
        <td className="col-num" />
        <td className="col-code" />
        <td className="rt" style={{ paddingRight:11, fontSize:11.5 }}>Totals:</td>
        <td />
        <td className="col-type" />
        <td className="rt mono bold">{totOpening}</td>
        <td className="rt mono bold">{totPurchase || "—"}</td>
        <td className="rt mono bold" style={{ color:"var(--grn)" }}>{totInHand}</td>
        <td className="rt mono bold">{totTBS}</td>
        <td className="rt mono bold">Rs.{fmt(totPhys)}</td>
        <td className="rt mono cg bold">Rs.{fmt(totSale)}</td>
        <td className="rt mono cg bold">Rs.{fmt(totProfit)}</td>
        <td className="col-margin" />
        <td />
        <td />
               <td />
        <td />
      </tr>
      {showDeduction && [
        dedRow("pints", `Pints Empty — ${pintsQty} pints × Rs.${PINTS_EMPTY_RATE}`,
          `(Rs.${fmt(pintsEmpty)})`, { background:"var(--s2)" }, { amount:{ color:"var(--red)" } }),
        dedRow("nips", `Nips Empty — ${nipsQty} nips × Rs.${NIPS_EMPTY_RATE}`,
          `(Rs.${fmt(nipsEmpty)})`, { background:"var(--s2)" }, { amount:{ color:"var(--red)" } }),
        dedRow("totded", "Total Empty Deduction",
          `(Rs.${fmt(totalEmptyDeduction)})`,
          { background:"var(--s3)", fontWeight:700, borderTop:"1px solid var(--bdr)" },
          { amount:{ color:"var(--red)", fontWeight:700 }, label:{ fontWeight:700 } }),
        dedRow("final", "Final Profit",
          `Rs.${fmt(finalProfit)}`,
          { background:"var(--s3)", fontWeight:700, borderTop:"2px solid var(--bdr2,var(--bdr))" },
          { amount:{ color: finalProfit >= 0 ? "var(--grn)" : "var(--red)", fontWeight:700, fontSize:13 },
            label:{ fontWeight:700, fontSize:12.5 } }),
      ]}
    </tfoot>

  );
}
// Unit cost / selling price effective on a given date
// (same dated priceHistory logic already used by getOutletInventory)
function priceOnDate(masterItem, ov, date) {
  return resolveItemPrice(masterItem, ov, date);
}
// ── Keyboard navigation for the Daily Sale tables (Main + Empty) ──
function navKey(e) {
  const el = e.target;
  if (el.tagName !== "INPUT" || el.type !== "number") return;
  if (!["Enter", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
  if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent?.isComposing) return;

  const tr = el.closest("tr");
  if (!tr) return;
  const rowInputs = Array.from(tr.querySelectorAll("input"));
  const idx = rowInputs.indexOf(el);
  let target = null;

  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    target = rowInputs[idx + (e.key === "ArrowRight" ? 1 : -1)] || null;
    if (!target) return;
  } else {
    const dir = e.key === "ArrowUp" ? "previousElementSibling" : "nextElementSibling";
    for (let row = tr[dir]; row; row = row[dir]) {
      const cand = row.querySelectorAll("input")[idx];
      if (cand) { target = cand; break; }
    }
  }

  e.preventDefault();
  if (target) {
    target.focus();
    try { target.select(); } catch (_) {}
  }
}
// ── Auto-save: debounced, one save at a time, tied to the outlet/date it was typed for ──
function useAutoSave(rows, saveFn, scopeKey, delay = 800) {
  const [status, setStatus] = useState("");          // "" | "saving" | "saved" | "failed"
  const dirtyRef = useRef(false);
  const timerRef = useRef(null);
  const saveRef  = useRef(saveFn);                   // save closure captured WITH the rows it will save
  const busyRef  = useRef(null);

  const run = useCallback(async () => {
    clearTimeout(timerRef.current);
    while (busyRef.current) await busyRef.current.catch(() => {});   // never overlap two saves
    if (!dirtyRef.current) return true;
    dirtyRef.current = false;                        // edits typed during the save set it again
    setStatus("saving");
     const p = withTimeout(saveRef.current(true), 60000);
    busyRef.current = p;
    try {
      const ok = await p;
      if (ok === false) {                            // skipped (manual save running) → retry shortly
        dirtyRef.current = true;
        timerRef.current = setTimeout(run, 500);
        return false;
      }
      if (!dirtyRef.current) setStatus("saved");     // "Saved" only after the DB confirmed
      return true;
    } catch (err) {
      console.error("Auto-save failed", err);
      dirtyRef.current = true;                       // keep the entry, allow retry
      setStatus("failed");
      return false;
    } finally {
      busyRef.current = null;
    }
  }, []);

  useEffect(() => {                                  // runs after every rows change
    if (!dirtyRef.current) return;                   // reloads from DB are not user edits
    saveRef.current = saveFn;
    setStatus("saving");
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(run, delay);
  }, [rows]); // eslint-disable-line

  // leaving the screen / switching outlet: flush with the OLD outlet's closure
  useEffect(() => () => { clearTimeout(timerRef.current); if (dirtyRef.current) run(); }, [scopeKey]); // eslint-disable-line

  useEffect(() => {                                  // warn if the tab is closed with unsaved data
    const h = e => { if (dirtyRef.current || busyRef.current) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  return {
    status, flush: run, retry: run,
    markDirty: () => { dirtyRef.current = true; },
    begin: () => { clearTimeout(timerRef.current); dirtyRef.current = false; },  // manual save takes over
  };
}
// ── Control bar (module level so inputs keep focus while typing) ──
function CtrlBar({ date, setDate, supFilter, setSupFilter, suppliers, onSave, saveLabel, count, supLabel, search, setSearch }) {
  const iS  = { padding:"4px 8px", background:"var(--s2)", border:"1px solid var(--bdr)", borderRadius:6, fontSize:12, color:"var(--txt)", outline:"none" };
  const lbl = { fontSize:9, fontWeight:700, letterSpacing:".08em", textTransform:"uppercase", color:"var(--mut)", display:"block", marginBottom:2 };
  return (
    <div style={{ display:"flex", alignItems:"flex-end", gap:8, flexWrap:"wrap", padding:"6px 0" }}>
      <div>
        <label style={lbl}>Date</label>
        <input type="date" value={date} onChange={e => setDate(e.target.value)} style={{ ...iS, width:148 }} />
      </div>
      <div>
        <label style={lbl}>{supLabel || "Supplier"}</label>
        <select value={supFilter} onChange={e => setSupFilter(e.target.value)} style={{ ...iS, minWidth:130 }}>
          {suppliers.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <div className="no-print">
        <label style={lbl}>Search</label>
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Name, code or description…"
          style={{ ...iS, width:180 }}
        />
      </div>
      <button className="btn btng" style={{ marginBottom:0 }} onClick={onSave}>
        {I.check} {saveLabel}
      </button>
      <button className="btn btnd btnsm no-print" style={{ marginBottom:0 }} onClick={() => window.print()}>
        {I.print} Print
      </button>
      <span style={{ marginLeft:"auto", fontSize:11, color:"var(--mut)", alignSelf:"center" }}>
        {count} items{supFilter !== "ALL" ? ` · ${supFilter}` : ""}
      </span>
    </div>
  );
}
export default function S_Inventory({ outlet, user, toast_, subTab, dailyTab }) {
  const [supOrder, setSupOrder] = useState([
  "2001-DCSL","2003-UG","2005-ROCKLAND","2004-IDL","2006-DCSL BEER",
  "2002-LION BREWERY","2007-TODDY","2008-ROYAL CASK","2009-LUXURY BRAND",
  "2010-B LANKA","2011-USW","2012-PREMERA","2013-JSP","2014-SIGNATURE",
  "2015-VA","2016-VICTORY","2017-FAVOURITE","2018-FREE LANKA",
  "2019-BAG","2020-SODA","2021-GOLD LEAF","2022-BITE","2023-KASTHURI W/S",
]);

const [supReady, setSupReady] = useState(false);
useEffect(() => {
  getSuppliers().then(data => {
    if (data && data.length > 0) {
      setSupOrder(data.map(s => s.id));
    }
    setSupReady(true);
  });
}, []);



  const [mainDate,      setMainDate]      = useState(today());
  const mainDateRef = useRef(mainDate);
  mainDateRef.current = mainDate;
  const [mainSupFilter, setMainSupFilter] = useState("ALL");
  const [mainSearch,    setMainSearch]    = useState("");
  const [empDate,       setEmpDate]       = useState(today());
  const [empSupFilter,  setEmpSupFilter]  = useState("ALL");
  const [empSearch,     setEmpSearch]     = useState("");
  const [justSaved,     setJustSaved]     = useState(false);
  const [justSavedEmp,  setJustSavedEmp]  = useState(false);
  const [saleDiffSign,  setSaleDiffSign]  = useState("+");
  const [saleDiffAmt,   setSaleDiffAmt]   = useState("");
  const saleDiffKeyRef = useRef("");
  const [csFrom,        setCsFrom]        = useState(() => today().slice(0, 7) + "-01");
  const [csTo,          setCsTo]          = useState(today);
  const [csSupFilter,   setCsSupFilter]   = useState("ALL");   // full supplier id, e.g. "2004-IDL"
  const [physStock,     setPhysStock]     = useState({});
  const [dbPurchases, setDbPurchases] = useState([]);
const [dbTransfers, setDbTransfers] = useState([]);
const [dbReturns,   setDbReturns]   = useState([]);
const [dbSales,     setDbSales]     = useState([]);
const dbSalesRef = useRef([]);
const [txnOutlet, setTxnOutlet] = useState("");
const [ovrOutlet, setOvrOutlet] = useState("");
const [invReady,  setInvReady]  = useState(false);
const latestOutletRef = useRef(outlet);
latestOutletRef.current = outlet;
const dataReady = txnOutlet === outlet && ovrOutlet === outlet && invReady;

const refreshTxnData = useCallback(() => {
  Promise.all([getPurchases(outlet), getTransfers(outlet), getReturns(outlet)])
    .then(([p, t, r]) => {
      if (latestOutletRef.current !== outlet) return;
      setDbPurchases(p);
      setDbTransfers(t);
      setDbReturns(r);
      setTxnOutlet(outlet);
    });
}, [outlet]);

useEffect(() => {
refreshTxnData();
}, [outlet, refreshTxnData]);


useEffect(() => {
  const onFocus = () => refreshTxnData();
  window.addEventListener("focus", onFocus);
  return () => window.removeEventListener("focus", onFocus);
}, [refreshTxnData]);

// Purchase → Transfer Goods saves send this signal, so Daily Sale
// reloads transfers immediately instead of waiting for a page refresh.
useEffect(() => {
  const onTxnChanged = () => refreshTxnData();
  window.addEventListener("txn-changed", onTxnChanged);
  return () => window.removeEventListener("txn-changed", onTxnChanged);
}, [refreshTxnData]);

  const mainTableRef = useRef(null);
  const empTableRef  = useRef(null);
  const csTableRef = useRef(null);
  const skipNextReloadRef = useRef(false);
  const skipNextEmpReloadRef = useRef(false);
  const skipNextReloadDateRef = useRef(null);
  const skipNextEmpReloadDateRef = useRef(null);
  const openingWriteLockRef = useRef(Promise.resolve());
   const savingMainRef = useRef(false);
  const savingEmpRef  = useRef(false);

  // Load lock: which outlet + date is fully loaded on screen
  const [mainLoadedKey, setMainLoadedKey] = useState("");
  const [empLoadedKey,  setEmpLoadedKey]  = useState("");
  const [loadError,     setLoadError]     = useState("");
  const mainLoadSeq = useRef(0);
  const empLoadSeq  = useRef(0);
  const salesReqRef = useRef(null);
  const mainLocked = mainLoadedKey !== `${outlet}|${mainDate}`;
  const empLocked  = empLoadedKey  !== `${outlet}|${empDate}`;

  // Main and Empty share one download if they ask at the same time
  const fetchSales = () => {
    if (salesReqRef.current?.outlet !== outlet) {
      const req = { outlet };
      req.promise = getSalesStrict(outlet).finally(() => {
        if (salesReqRef.current === req) salesReqRef.current = null;
      });
      salesReqRef.current = req;
    }
    return salesReqRef.current.promise;
  };
  const mainScrollBy = useCallback(d => mainTableRef.current?.scrollBy({ left:d, behavior:"smooth" }), []);
  const empScrollBy  = useCallback(d => empTableRef.current?.scrollBy({ left:d, behavior:"smooth" }), []);

const [masterInv, setMasterInv] = useState(() => ls("inv_main", SEED_INVENTORY));
const [emptyMaster, setEmptyMaster] = useState([]);
const [outletOverridesMain, setOutletOverridesMain] = useState({});
const [outletOverridesEmp,  setOutletOverridesEmp]  = useState({});

const refreshOutletOverrides = useCallback(() => {
  Promise.all([
    loadOutletOverridesFromDB(outlet, false),
    loadOutletOverridesFromDB(outlet, true),
   ]).then(([mainOv, empOv]) => {
    if (latestOutletRef.current !== outlet) return;
    setOutletOverridesMain(mainOv);
    setOutletOverridesEmp(empOv);
    setOvrOutlet(outlet);
  }).catch(err => {
    console.error("OVR load failed", err);
    setLoadError("Could not load prices. Check the internet and reload the page.");
  });
}, [outlet]);

useEffect(() => {
  refreshOutletOverrides();
}, [refreshOutletOverrides]);

useEffect(() => {
  const onFocus = () => refreshOutletOverrides();
  window.addEventListener("focus", onFocus);
  return () => window.removeEventListener("focus", onFocus);
}, [refreshOutletOverrides]);

// ── Load master inventory from Supabase ──
useEffect(() => {
  if (!supReady) return;
  // Load empty master separately to guarantee prices from Tab 2
  const emptyReq = getEmptyInventoryMaster().then(empData => {
    if (empData && empData.length > 0) {
      const empItems = empData.filter(i => i.supplier !== "EMPTY PURCHASE");
      setEmptyMaster(empItems);
    }
  });


   const mainReq = getInventoryMaster().then(data => {
    if (data && data.length > 0) {
      // EMP items already handled above — skip them here
      const empItems = data.filter(i => i.type === "EMP" && i.supplier !== "EMPTY PURCHASE");
      if (empItems.length > 0) setEmptyMaster(prev => prev.length > 0 ? prev : empItems);

      // Main items → masterInv state (sorted)
      const mainItems = data.filter(i => i.type !== "EMP");
      const sorted = [...mainItems].sort((a, b) => {
        const oi = supOrder.indexOf(a.supplier);
        const oj = supOrder.indexOf(b.supplier);
        const supCmp = (oi === -1 ? 999 : oi) - (oj === -1 ? 999 : oj);
        if (supCmp !== 0) return supCmp;
        const numA = parseInt((a.code || "").replace(/\D/g, "")) || 0;
        const numB = parseInt((b.code || "").replace(/\D/g, "")) || 0;
        return numA - numB;
      });
      lss("inv_main", sorted);
      setMasterInv(sorted);
    }
  });
  Promise.all([emptyReq, mainReq]).then(() => setInvReady(true));
}, [supOrder, supReady]);

const seedMain = useMemo(
  () => getOutletInventory(outlet, masterInv, outletOverridesMain, mainDate),
  [outlet, masterInv, outletOverridesMain, mainDate]
);
const seedEmp = useMemo(() => {
  return getOutletEmptyInventory(outlet, masterInv, emptyMaster, outletOverridesEmp, empDate);
}, [outlet, masterInv, emptyMaster, outletOverridesEmp, empDate]);
  // ── Supplier dropdown for Main tab (strip numeric prefix for display) ──
  const mainSuppliers = useMemo(() => {
    const stripped = seedMain.map(i => (i.supplier || "").replace(/^\d{4}-/, "").trim() || "—");
    return ["ALL", ...[...new Set(stripped)].sort()];
  }, [seedMain]);

  // ── Supplier dropdown for Empty tab (use full supplier name) ──
  // AFTER 
const empSuppliers = useMemo(() => {
  const sups = seedEmp
    .filter(i => i.supplier !== "EMPTY PURCHASE")
    .map(i => (i.supplier || "").trim() || "EMP");
  return ["ALL", ...[...new Set(sups)]];
}, [seedEmp]);
  // ── Main rows state ──
  const [mainRows, setMR] = useState(() =>
    seedMain.map(i => ({
      ...i,
      adminSellingPrice: Number(i.sellingPrice) || 0,
      openingStock: Number(i.qty) || 0,
      purchase:0, transferIn:0, transferOut:0, returns:0,
      sold:"", rate: Number(i.sellingPrice) || 0, endStock:"",
    }))
  );
const [empRows, setER] = useState(() =>
  seedEmp
    .filter(e => e.supplier !== "EMPTY PURCHASE")
    .map(e => ({
      ...e,
      adminSellingPrice: Number(e.sellingPrice) || Number(e.rate) || 0,
      openingStock: Number(e.qty) || 0,
      purchase:0, invPurchase:"", received:"",
      return_:"", invIssue:"", issue:"",
      sold:"", rate: Number(e.sellingPrice) || Number(e.rate) || 0, endStock:"",
    }))
);
  
    useEffect(() => {
  if (!dataReady) return;
  if (skipNextReloadRef.current) {
    skipNextReloadRef.current = false;
       if (skipNextReloadDateRef.current === mainDate && !mainLocked) {
      skipNextReloadDateRef.current = null;
      return;
    }
    // mainDate changed since this skip was requested (e.g. user switched
    // dates right after saving) — do NOT skip; always reload for the newly
    // selected date so stale data never carries forward.
    skipNextReloadDateRef.current = null;
  }
 const lsMain = getOutletInventory(outlet, masterInv, outletOverridesMain, mainDate);
const baseMaster = masterInv || ls("inv_main", SEED_INVENTORY);
const baseQtyByCode = {};
baseMaster.forEach(i => { baseQtyByCode[i.code] = Number(i.qty) || 0; });


const baseMain = {};
lsMain.forEach(i => { baseMain[i.code] = baseQtyByCode[i.code] || 0; });
  const prev = new Date(mainDate);
  prev.setDate(prev.getDate() - 1);
  const yDate = prev.toISOString().slice(0, 10);

  // Build purchase / transfer / return maps in the SAME effect
  const pV = {}, tiV = {}, toV = {}, rV = {};

  dbPurchases
    .filter(r => txnDate(r) === mainDate)
    .forEach(rec => txnItems(rec).forEach(l => {
      if (!l.itemCode || l.isEmptyItem) return;
      const pKey = `${l.itemCode}__${rec.supplier || rec.supplier_id || ""}`;
      pV[pKey] = (pV[pKey] || 0) + (parseFloat(l.qty) || 0);
    }));

  dbTransfers
    .filter(r => txnDate(r) === mainDate && isTransferIn(r, outlet))
    .forEach(rec => txnItems(rec).forEach(l => {
      if (!l.itemCode) return;
        { const k = l.supplier ? `${l.itemCode}__${l.supplier}` : l.itemCode;
        tiV[k] = (tiV[k] || 0) + (parseFloat(l.qty) || 0); }
    }));

  dbTransfers
    .filter(r => txnDate(r) === mainDate && isTransferOut(r, outlet))
    .forEach(rec => txnItems(rec).forEach(l => {
      if (!l.itemCode) return;
      toV[l.itemCode] = (toV[l.itemCode] || 0) + (parseFloat(l.qty) || 0);
    }));

  dbReturns
    .filter(r => txnDate(r) === mainDate)
    .forEach(rec => txnItems(rec).forEach(l => {
      if (!l.itemCode) return;
      rV[l.itemCode] = (rV[l.itemCode] || 0) + (parseFloat(l.qty) || 0);
    }));

    const seq = ++mainLoadSeq.current;
  const loadKey = `${outlet}|${mainDate}`;

  (async () => {
    // New outlet or date: get fresh sales BEFORE filling the table
    if (mainLoadedKey !== loadKey) {
      setLoadError("");
      try {
        const sales = await fetchSales();
        if (seq !== mainLoadSeq.current) return;
        dbSalesRef.current = sales;
        setDbSales(sales);
      } catch (err) {
        console.error("Sales load failed", err);
        if (seq === mainLoadSeq.current) setLoadError("Could not load sales. Check the internet and reload the page.");
        return;
      }
    }
    const opening = await getOpeningStock(outlet, mainDate);
    if (seq !== mainLoadSeq.current) return;   // user already moved to another date
    let mergedMain = opening?.main
      ? { ...baseMain, ...opening.main }
      : baseMain;

           // Walk backward day-by-day (capped at 365 days) until a date with an
    // actual saved sale is found, instead of only checking yesterday.
    // IMPORTANT: trigger this per missing item KEY, not only when the whole
    // day's opening record is empty. Previously, if even one supplier's key
    // already existed for this date (the common case — other suppliers save
    // fine), the whole recovery block was skipped, so a single supplier
    // whose key failed to propagate on one occasion (e.g. UG) stayed stuck
    // at a permanent 0 opening while every other supplier on the same date
    // carried forward correctly.
    const hasMissingMainKey = lsMain.some(
      i => opening?.main?.[`${i.code}__${i.supplier}`] === undefined
    );
    if (hasMissingMainKey) {
      let yDate = prevDate(mainDate);
      let ySale = null;
      for (let i = 0; i < 365; i++) {
        ySale = dbSalesRef.current.find(
          s => s.date === yDate && (s.items || []).some(r => !r.isEmptyItem)
        );
        if (ySale) break;
        yDate = prevDate(yDate);
      }
      if (ySale) {

        const recovered = {};
        (ySale.items || []).forEach(r => {
          if (r.isEmptyItem) return;
          const key = `${r.code}__${r.supplier}`;
          // Never override a key that's already explicitly saved for this date.
          if (opening?.main?.[key] !== undefined) return;
          const es = r.endStock !== "" && r.endStock !== undefined && r.endStock !== null
            ? parseFloat(r.endStock) || 0
            : null;
          if (es !== null) recovered[key] = es;
        });
        mergedMain = { ...mergedMain, ...recovered };
      }
    }
    const resolvedOpening = { main: mergedMain, emp: opening?.emp || {} };
        const todaySale = dbSalesRef.current.find(
    s => s.date === mainDate && (s.items || []).some(r => !r.isEmptyItem)
    );
      const diffKey = `${outlet}|${mainDate}|${todaySale ? 1 : 0}`;
    if (mainDateRef.current === mainDate && saleDiffKeyRef.current !== diffKey) {
      saleDiffKeyRef.current = diffKey;
      if (todaySale) {
        const baseSaved = (todaySale.items || []).filter(r => !r.isEmptyItem)
          .reduce((a, r) => a + (parseFloat(r.sold) || 0) * (Number(r.rate) || Number(r.adminSellingPrice) || 0), 0);
        const d = Math.round(((Number(todaySale.total) || 0) - baseSaved) * 100) / 100;
        setSaleDiffSign(d < 0 ? "-" : "+");
        setSaleDiffAmt(d ? String(Math.abs(d)) : "");
      } else {
        setSaleDiffSign("+");
        setSaleDiffAmt("");
      }
    }
  const savedMap = todaySale
  ? Object.fromEntries(
      (todaySale.items || [])
        .filter(r => !r.isEmptyItem)
        .flatMap(r => {
          const entries = [[r.id, r]];
          if (r.code) entries.push([`${r.code}__${r.supplier}`, r]);
          return entries;
        })
    )
  : {};

    setMR(() => lsMain.map(i => {
      const adminSP     = Number(i.sellingPrice) || 0;
      const key         = i.id || `${i.code}__${i.supplier}`;
      const isKWS = (i.supplier || "").toUpperCase().includes("KASTHURI");
      const legacyKey = isKWS ? `${i.code}_KWS` : i.code;
      const op = resolvedOpening.main?.[`${i.code}__${i.supplier}`]
      ?? resolvedOpening.main?.[legacyKey]
      ?? 0;
      const saved = savedMap[i.id] || savedMap[`${i.code}__${i.supplier}`];
      const purchase    = pV[`${i.code}__${i.supplier}`]  || 0;
      const transferIn  = (tiV[`${i.code}__${i.supplier}`] ?? tiV[i.code]) || 0;
      const transferOut = (toV[`${i.code}__${i.supplier}`] ?? toV[i.code]) || 0;
      const returns     = (rV[`${i.code}__${i.supplier}`]  ?? rV[i.code])  || 0;
      if (saved) {
        return {
          ...i,
          adminSellingPrice: adminSP,
          openingStock:      op,
          purchase,
          transferIn,
          transferOut,
          returns,
          sold:     saved.sold !== undefined && saved.sold !== null ? String(saved.sold) : "",
          rate:     Number(saved.rate) || adminSP,
          endStock: saved.endStockEdited ? saved.endStock : null,
          endStockEdited: saved.endStockEdited || false,
        };
      }
      return {
        ...i,
        adminSellingPrice: adminSP,
        openingStock:      op,
        purchase,
        transferIn,
        transferOut,
        returns,
        sold:     "",
        rate:     adminSP,
        endStock: null,
      };
      }));
    setMainLoadedKey(loadKey);
  })();
}, [outlet, mainDate, masterInv, outletOverridesMain, dbPurchases, dbTransfers, dbReturns, dataReady]); // eslint-disable-line

useEffect(() => {
  if (!dataReady) return;
   if (skipNextEmpReloadRef.current) {
    skipNextEmpReloadRef.current = false;
    if (skipNextEmpReloadDateRef.current === empDate && !empLocked) {
      skipNextEmpReloadDateRef.current = null;
      return;
    }
    // empDate changed since this skip was requested — always reload for
    // the newly selected date so stale data never carries forward.
    skipNextEmpReloadDateRef.current = null;
  }
  const lsEmp = getOutletEmptyInventory(outlet, masterInv, emptyMaster, outletOverridesEmp, empDate);
  const baseEmp = {};
  lsEmp.forEach(e => { baseEmp[e.id] = Number(e.qty) || 0; });

  const prev = new Date(empDate);
  prev.setDate(prev.getDate() - 1);
  const yDate = prev.toISOString().slice(0, 10);

  // ── Build empty purchase maps in the SAME effect ──
  
  const codes = new Set(lsEmp.map(e => e.code));
const pQ = {}, ipQ = {};


   dbPurchases
  .filter(r => txnDate(r) === empDate)
  .forEach(rec => (rec.items || []).forEach(l => {
    const itemCode = l.itemCode || l.code || "";
    if (!itemCode || !codes.has(itemCode)) return;
    const qty = parseFloat(l.qty) || 0;
    if (!qty) return;
    const sid = rec.supplier_id || rec.supplier || "";

    const isEmptyPurchaseSup =
      sid === "EMPTY PURCHASE" ||
      sid === EMPTY_PURCHASE_SUP_ID;

    const isMainSup =
      ["2001-DCSL","2002-LION BREWERY","2003-UG",
       "2006-DCSL BEER","2007-TODDY"].some(s =>
        sid === s || sid.includes(s) || s.includes(sid)
      );

        if (isEmptyPurchaseSup) {
      pQ[itemCode] = (pQ[itemCode] || 0) + qty;
    } else if (isMainSup) {
      ipQ[itemCode] = (ipQ[itemCode] || 0) + qty;
    }
  }));

  // ── Auto Received: sum matching Main-stock purchase qty for empDate ONLY ──
  const autoReceivedByCode = {};
  EMPTY_RECEIVED_AUTO_MAP.forEach(cfg => {
    const srcCodes = new Set(
      seedMain
        .filter(i => i.supplier === cfg.supplier &&
          (cfg.quart ? (i.name || "").trim().endsWith(" Q") : cfg.names.includes(i.name)))
        .map(i => i.code)
    );
    let sum = 0;
    dbPurchases
      .filter(r => txnDate(r) === empDate)
      .forEach(rec => (rec.items || []).forEach(l => {
        const ic = l.itemCode || l.code || "";
        if (srcCodes.has(ic)) sum += parseFloat(l.qty) || 0;
      }));
    autoReceivedByCode[cfg.emptyCode] = sum;
  });

     const seq = ++empLoadSeq.current;
  const loadKey = `${outlet}|${empDate}`;

    (async () => {
    // New outlet or date: get fresh sales BEFORE filling the table
    if (empLoadedKey !== loadKey) {
      setLoadError("");
      try {
        const sales = await fetchSales();
        if (seq !== empLoadSeq.current) return;
        dbSalesRef.current = sales;
        setDbSales(sales);
      } catch (err) {
        console.error("Sales load failed", err);
        if (seq === empLoadSeq.current) setLoadError("Could not load sales. Check the internet and reload the page.");
        return;
      }
    }
        const opening = await getOpeningStock(outlet, empDate);
    if (seq !== empLoadSeq.current) return;   // user already moved to another date
    let mergedEmp = opening?.emp
      ? { ...baseEmp, ...opening.emp }
      : baseEmp;
       // Same backward-walk recovery Main stock already has. IMPORTANT: trigger
    // this per missing item KEY, not only when the whole day's opening
    // record is empty. Previously, if even one supplier's key already
    // existed for this date (the common case — other suppliers save fine),
    // the whole recovery block was skipped, so a single supplier whose key
    // failed to propagate on one occasion (e.g. UG EMP) stayed stuck at a
    // permanent 0 opening — showing 0 instead of 12 the next day — while
    // every other supplier on the same date carried forward correctly.
    const hasMissingEmpKey = lsEmp.some(
      e => opening?.emp?.[`${e.code}__${e.supplier}`] === undefined
        && opening?.emp?.[e.id] === undefined
    );
    if (hasMissingEmpKey) {
      let yDate = prevDate(empDate);
      let ySale = null;
      for (let i = 0; i < 365; i++) {
        ySale = dbSalesRef.current.find(
          s => s.date === yDate && (s.items || []).some(r => r.isEmptyItem)
        );
        if (ySale) break;
        yDate = prevDate(yDate);
      }
      if (ySale) {
        const recovered = {};
        (ySale.items || []).forEach(r => {
          if (!r.isEmptyItem) return;
          const key = `${r.code}__${r.supplier}`;
          // Never override a key that's already explicitly saved for this date.
          const alreadyHasKey =
            opening?.emp?.[key] !== undefined || opening?.emp?.[r.id] !== undefined;
          if (alreadyHasKey) return;
          const es = r.endStock !== "" && r.endStock !== undefined && r.endStock !== null
            ? parseFloat(r.endStock) || 0
            : null;
          if (es !== null) {
            recovered[r.id] = es;
            recovered[key] = es;
          }
        });
        mergedEmp = { ...mergedEmp, ...recovered };
      }
    }

    const resolvedOpening = { main: opening?.main || {}, emp: mergedEmp };
    const todaySale = dbSalesRef.current.find(
    s => s.date === empDate && (s.items || []).some(r => r.isEmptyItem)
    );
     const savedMap = todaySale
      ? Object.fromEntries(
          (todaySale.items || [])
            .filter(r => r.isEmptyItem && r.supplier !== "EMPTY PURCHASE")
            .flatMap(r => {
              const entries = [[r.id, r]];
              if (r.code) entries.push([`${r.code}__${r.supplier}`, r]);
              return entries;
            })
        )
      : {};

      setER(() => lsEmp
      .filter(e => e.supplier !== "EMPTY PURCHASE")
      .map(e => {
        const adminSP = Number(e.sellingPrice) || Number(e.unitCost) || 0;
        const op = resolvedOpening.emp?.[`${e.code}__${e.supplier}`]
        ?? resolvedOpening.emp?.[e.id]
        ?? 0;
       const saved   = savedMap[e.id] || savedMap[`${e.code}__${e.supplier}`];

        if (saved) {
          return {
            ...e,
            adminSellingPrice: adminSP,
            openingStock:      op,
            purchase:    pQ[e.code]  || 0,
            invPurchase: ipQ[e.code] || 0,
            received:    saved.received || "",
            return_:     saved.return_  || "",
            invIssue:    saved.invIssue || "",
            issue:       saved.issue    || "",
            sold:        saved.sold     || "",
            soldEdited:  saved.soldEdited || false,
            rate:        Number(saved.rate) || adminSP,
            endStock: saved.endStockEdited ? saved.endStock : null,
            endStockEdited: saved.endStockEdited || false,
          };
        }
              return {
          ...e,
          adminSellingPrice: adminSP,
          openingStock:      op,
          purchase:    pQ[e.code]  || 0,
          invPurchase: ipQ[e.code] || 0,
          received:    autoReceivedByCode[e.code] ? String(autoReceivedByCode[e.code]) : "",
          return_:     "",
          invIssue:    "",
          issue:       "",
          sold:        "",
          rate:        adminSP,
          endStock: null,
        };
      })
    );
    setEmpLoadedKey(loadKey);
  })();
}, [outlet, empDate, dbPurchases, masterInv, emptyMaster, outletOverridesEmp, dataReady]); // eslint-disable-line

  

  // ─────────────────────────────────────────────────────────
  //  DERIVE FUNCTIONS
  // ─────────────────────────────────────────────────────────

  /**
   * MAIN STOCK derivation 
   *   Total   = Opening + Purchase + TransferIn − TransferOut + Returns
   *   Balance = Total − Sold
   *   Amount  = Sold × Rate
   *   End Stock → defaults to Balance, editable by staff
   *   Stock Short/Ex  = End Stock − Balance
   *   Amount Short/Ex:
   *     if sold=0 → stkSE × adminSellingPrice
   *     if sold>0 → (stkSE × adminSellingPrice) + ((rate − adminSellingPrice) × sold)
   */
function deriveMain(r) {
    const opening     = Number(r.openingStock) || 0;
    const purchase    = Number(r.purchase)     || 0;
    const transferIn  = Number(r.transferIn)   || 0;
    const transferOut = Number(r.transferOut)  || 0;
    const returns     = Number(r.returns)      || 0;
    const total       = opening + purchase + transferIn - transferOut + returns;
    const sold        = parseFloat(r.sold) || 0;
    const balance     = total - sold;
    const amount      = sold * r.rate;
   const endStock = (r.endStock !== null && r.endStock !== "" && r.endStock !== undefined)
  ? parseFloat(r.endStock)
  : balance;
    const stkSE  = endStock - balance;
    const amtSE  = sold === 0
      ? stkSE * r.adminSellingPrice
      : (stkSE * r.adminSellingPrice) + ((r.rate - r.adminSellingPrice) * sold);
    return { total, sold, balance, amount, endStock, amtSE, stkSE, purchase, transferIn, transferOut, returns };
  }

  /**
   * EMPTY STOCK derivation (doc page 5):
   *   Balance = Opening + Purchase + InvPurchase + Received + Return
   *             − InvIssue − Issue − Sold
   *             NOTE: sold IS deducted from balance
   *   Amount  = Sold × Rate
   *   End Stock → defaults to Balance, editable by staff
   */
  function deriveEmp(r) {
    const opening     = Number(r.openingStock) || 0;
    const purchase    = parseFloat(r.purchase)    || 0;
    const invPurchase = parseFloat(r.invPurchase) || 0;
    const received    = parseFloat(r.received)    || 0;
    const return_     = parseFloat(r.return_)     || 0;
    const invIssue    = parseFloat(r.invIssue)    || 0;
    const issue       = parseFloat(r.issue)       || 0;
    const sold        = parseFloat(r.sold)        || 0;
    // ✅ Sold deducted from balance — doc: purchase+invPurchase+received+return−invIssue−issue−sold
    const balance  = opening + purchase + invPurchase + received + return_ - invIssue - issue - sold;
    const amount   = sold * r.rate;
    const endStock = (r.endStock !== null && r.endStock !== "" && r.endStock !== undefined)
  ? parseFloat(r.endStock)
  : balance;
    const stkSE = endStock - balance;
    const amtSE = sold === 0
      ? stkSE * r.adminSellingPrice
      : (stkSE * r.adminSellingPrice) + ((r.rate - r.adminSellingPrice) * sold);
    return { purchase, invPurchase, received, return_, invIssue, issue, sold, balance, amount, endStock, amtSE, stkSE };
  }

  // ─────────────────────────────────────────────────────────
  //  FIELD UPDATERS
  // ─────────────────────────────────────────────────────────
const updM = (id, field, val) => !mainLocked && setMR(prev => prev.map(r => {
  if (r.id !== id) return r;
  autoMain.markDirty();   // real user edit → eligible for auto-save
  // When sold changes, clear endStock so it auto-follows balance
if (field === "sold") {
  return { ...r, sold: val, endStock: null };
}
  // When endStock is manually edited, keep it
if (field === "endStock") {
  return { ...r, endStock: val, endStockEdited: true };
}
  return { ...r, [field]: parseFloat(val) || 0 };
}));

const updE = (id, field, val) => !empLocked && setER(prev => prev.map(r => {
  if (r.id !== id) return r;
  autoEmp.markDirty();
  // Staff typed a sold qty → remember it so the auto total never overwrites it.
  // Clearing the box (empty) hands the row back to the auto total.
  if (field === "sold") {
    return { ...r, sold: val, soldEdited: val !== "", endStock: null };
  }
  // When any balance-affecting field changes, clear endStock so it auto-follows
  if (["received", "return_", "invIssue", "issue"].includes(field)) {
  return { ...r, [field]: val, endStock: null };
}
  if (field === "endStock") {
  return { ...r, endStock: val, endStockEdited: true };
}
return { ...r, [field]: val };
}));
  const autoMain = useAutoSave(mainRows, saveMainSale, outlet);
  const autoEmp  = useAutoSave(empRows,  saveEmpGuarded, outlet);

  // Empty save had no re-entrancy guard (Main already has savingMainRef)
  async function saveEmpGuarded(auto) {
    if (empLocked) { if (auto !== true) toast_("Still loading, please wait", "err"); return false; }
    if (savingEmpRef.current && Date.now() - savingEmpRef.current > 50000) savingEmpRef.current = false;  // stuck save → release
    if (savingEmpRef.current) {
      if (auto !== true) toast_("A save is still running — please wait a moment and try again", "err");
      return false;
    }
    savingEmpRef.current = Date.now();
    try { return await saveEmpSale(auto); }
    catch (err) {
      autoEmp.markDirty();
      if (auto !== true) toast_("Save failed: " + (err?.message || "please try again"), "err");
      throw err;
    }
    finally { savingEmpRef.current = false; }
  }
  // ── Auto Sold Total (DCSL only): Main "Sold" fields → Empty "Sold" field.
  // Same lookup pattern as EMPTY_RECEIVED_AUTO_MAP above, applied to the
  // live Main Sold values instead of saved purchase qty. Only touches the
  // Empty row's "sold" field for DEMP P / DEMP N under DCSL — nothing else.
  const DCSL_EMP_SOLD_MAP = [
    { emptyCode: "DEMP P", supplier: "2001-DCSL", names: ["DES P", "DCA P"] },
    { emptyCode: "DEMP N", supplier: "2001-DCSL", names: ["DES N", "DCA N", "DEC N", "DDB N"] },
  ];
   useEffect(() => {
    if (empDate !== mainDate) return;               // Main total belongs to Main's date only
    setER(prev => prev.map(r => {
      if (r.supplier !== "DCSL") return r;
      if (r.soldEdited) return r;                   // staff changed it → never overwrite
      const cfg = DCSL_EMP_SOLD_MAP.find(c => c.emptyCode === r.code);
      if (!cfg) return r;
      const sum = mainRows
        .filter(m => m.supplier === cfg.supplier && cfg.names.includes(m.name))
        .reduce((a, m) => a + (parseFloat(m.sold) || 0), 0);
      if ((parseFloat(r.sold) || 0) === sum) return r;   // compare as numbers (saved value is a number)
      return { ...r, sold: String(sum), endStock: null };
    }));
  }, [mainRows, empDate, mainDate]);

  // ─────────────────────────────────────────────────────────
  //  SAVE MAIN DAILY SALE
  // ─────────────────────────────────────────────────────────
    async function saveMainSale(auto) {
  if (mainLocked) { if (auto !== true) toast_("Still loading, please wait", "err"); return false; }
  const isAuto = auto === true;          // onClick passes an event object, so compare strictly
   if (savingMainRef.current && Date.now() - savingMainRef.current > 50000) savingMainRef.current = false;  // stuck save → release
  if (savingMainRef.current) {
    if (!isAuto) toast_("A save is still running — please wait a moment and try again", "err");
    return false;
  }
  savingMainRef.current = Date.now();
  if (!isAuto) autoMain.begin();
  try {
  skipNextReloadRef.current = true;
  skipNextReloadDateRef.current = mainDate;
   const baseTotalSale = mainRows.reduce((a, r) => a + deriveMain(r).amount, 0);
  const saleDiff = (saleDiffSign === "-" ? -1 : 1) * Math.abs(parseFloat(saleDiffAmt) || 0);
  const totalSale = baseTotalSale + saleDiff;   // Final Total Sale
  const mainRowsWithDerived = mainRows.map(r => {
    const { stkSE, endStock } = deriveMain(r);
    return { 
      ...r, 
      stkSE, 
      endStock, 
      endStockEdited: r.endStockEdited || false,
      sold: parseFloat(r.sold) || 0,
    };
  });

  const nd = new Date(mainDate);
  nd.setDate(nd.getDate() + 1);
  const nextDay = nd.toISOString().slice(0, 10);
  const om = {};
  mainRowsWithDerived.forEach(r => {
    const key = `${r.code}__${r.supplier}`;
    om[key] = deriveMain(r).endStock;
  });

  openingWriteLockRef.current = openingWriteLockRef.current.catch(() => {}).then(
  () => withTimeout(propagateOpeningForward(outlet, mainDate, om, null))
);
await openingWriteLockRef.current;
   await replaceSaleForDate(outlet, {
    date: mainDate,
    items: mainRowsWithDerived,
    total: totalSale,
    paymentMethod: "cash",
  }, false);
  await deleteCashEntryForDate(outlet, mainDate, "Daily Sale"); 
  await addCashEntry(outlet, {
    date: mainDate,
    description: "Daily Sale",
    type: "in",
    debit: totalSale,
    credit: 0,
  });
  await addGLEntry(outlet, {
    date: mainDate,
    account_id: "4001",
    description: "Sales Revenue",
    debit: 0,
    credit: totalSale,
    source: "sale",
  });

// ── Restore display immediately from local data (no async wait) ──
  const localSavedMap = Object.fromEntries(
    mainRowsWithDerived.map(r => [r.id, r])
  );
  setMR(prev => {
        if (isAuto || mainDateRef.current !== mainDate) return prev;
    return prev.map(r => {
      const sv = localSavedMap[r.id];
      if (!sv) return r;
      return {
        ...r,
        sold:           sv.sold !== undefined && sv.sold !== null ? String(sv.sold) : r.sold,
        rate:           Number(sv.rate) || r.rate,
        endStock:       sv.endStockEdited ? sv.endStock : null,
        endStockEdited: sv.endStockEdited || false,
      };
    });
  });

  // ── Update sales ref AFTER setMR ──
  const freshSales = await getSales(outlet);
skipNextReloadRef.current = true;
skipNextReloadDateRef.current = mainDate;
dbSalesRef.current = freshSales;
setDbSales(freshSales);
  if (!isAuto) { setJustSaved(true); toast_("Main stock daily sale saved ✓"); }
  return true;
  } catch (err) {
      autoMain.markDirty();               // keep the entries eligible for retry
    if (!isAuto) toast_("Save failed: " + (err?.message || "please try again"), "err");
    throw err;
  } finally {
    savingMainRef.current = false;
  }
}
    // ─────────────────────────────────────────────────────────
  //  SAVE EMPTY DAILY SALE
  // ─────────────────────────────────────────────────────────

     async function saveEmpSale(auto) {
  const isAuto = auto === true;
  if (!isAuto) autoEmp.begin();
  skipNextEmpReloadRef.current = true;
  skipNextEmpReloadDateRef.current = empDate;
  const nd = new Date(empDate);
  nd.setDate(nd.getDate() + 1);
  const nextDay = nd.toISOString().slice(0, 10);
  const oe = {};
  empRows.forEach(r => {
    const es = deriveEmp(r).endStock;
    oe[r.id] = es;
    oe[`${r.code}__${r.supplier}`] = es;   // stable key — survives the row's id changing later
  });
   openingWriteLockRef.current = openingWriteLockRef.current.catch(() => {}).then(
  () => withTimeout(propagateOpeningForward(outlet, empDate, null, oe))
);
await openingWriteLockRef.current;
  const empRowsWithDerived = empRows.map(r => {
    const d = deriveEmp(r);
    return { ...r, ...d, isEmptyItem: true };
  });
   await replaceSaleForDate(outlet, { date: empDate, items: empRowsWithDerived, total: 0, paymentMethod: "empty" }, true);

  // Clear any Empty Sold/Return/Purchase cash rows already saved for
  // this date — including stale ones from before the Quarts-only fix —
  // so resaving doesn't leave old incorrect entries sitting alongside
  // the new correct ones.
    await deleteEmptyCashEntriesForDate(outlet, empDate);

  // Actual Purchase-window amount per empty item code for this date
  // (qty × unit cost − discount, as saved in the Purchase window)
  const purchaseAmtByCode = {};
  dbPurchases
    .filter(r => txnDate(r) === empDate)
    .forEach(rec => {
      const sid = rec.supplier_id || rec.supplier || "";
      if (sid !== "EMPTY PURCHASE" && sid !== EMPTY_PURCHASE_SUP_ID) return;
      (rec.items || []).forEach(l => {
        const code = l.itemCode || l.code || "";
        const qty  = parseFloat(l.qty) || 0;
        if (!code || !qty) return;
        const amt = (l.amount !== undefined && l.amount !== null && l.amount !== "")
          ? (Number(l.amount) || 0)
          : qty * (parseFloat(l.unitCost) || 0) - (parseFloat(l.discount) || 0);
        purchaseAmtByCode[code] = (purchaseAmtByCode[code] || 0) + amt;
      });
    });

  for (const e of empRows) {
    const s       = parseFloat(e.sold)    || 0;
    const rr      = parseFloat(e.return_) || 0;
    const p       = parseFloat(e.purchase)|| 0;
    const rate    = parseFloat(e.rate)    || 0;
    // Cash In/Out on In Hand Cash is for Quart empties only — Pints/Nips
    // sold or returned are never posted here (empty codes end " Q"/" P"/" N").
    const isQuart = (e.code || "").trim().endsWith(" Q");
    if (isQuart && s  > 0) await addCashEntry(outlet, { date: empDate, description: `Empty Sold: ${e.name} (${e.supplier})`, debit: s * rate, credit: 0 });
    if (isQuart && rr > 0) await addCashEntry(outlet, { date: empDate, description: `Empty Return: ${e.name} (${e.supplier})`, debit: 0, credit: rr * rate });
        const purAmt = purchaseAmtByCode[e.code] !== undefined ? purchaseAmtByCode[e.code] : p * rate;
    if (p > 0) await addCashEntry(outlet, { date: empDate, description: `Empty Purchase: ${e.name} (${e.supplier})`, debit: 0, credit: purAmt });
  }

setJustSavedEmp(true);
const freshSales = await getSales(outlet);
const updatedSales = [
  ...dbSalesRef.current.filter(s => !(s.date === empDate && s.items?.some(r => r.isEmptyItem))),
  ...freshSales.filter(s => s.date === empDate)
];
dbSalesRef.current = updatedSales;
setDbSales(updatedSales);
if (!isAuto) toast_("Empty stock daily sale saved ✓");
return true;
  }
   
  // ─────────────────────────────────────────────────────────
  //  CURRENT STATUS DATA (Tab 5 logic)
  //  Total Bottle Sale = Opening + Total Purchase + transfer in − transfer out- In Hand Stock
  //  Physical Stock    = In Hand Stock × Unit Cost
  //  Profit            = Margin × Total Bottle Sale
  //  Margin            = Selling Price − Unit Cost
  // ─────────────────────────────────────────────────────────
  
   const computeCsData = useCallback((fromDate, toDate) => {
  const inv = getOutletInventory(outlet, masterInv, outletOverridesMain, toDate);
  return inv.map(item => {
  const uc = Number(item.unitCost)     || 0;
  const sp = Number(item.sellingPrice) || 0;
  const mg = sp - uc;
  

  // ── All daily sales for this item in the date range, sorted by date ──
  const salesInRange = dbSales
  .filter(s => s.date >= fromDate && s.date <= toDate && 
    (s.items || []).some(r => !r.isEmptyItem))
  .sort((a, b) => a.date.localeCompare(b.date));
  
  // ── Last known end stock (= in-hand stock) ──
let lastEndStock = null;

// Collect ALL matching rows from toDate across all sale records
const csToSales = salesInRange.filter(s => s.date === toDate);
const csToRows = [];
for (const sale of csToSales) {
  const row = (sale.items || []).find(
    r => !r.isEmptyItem && (
      (r.id && r.id === item.id) ||
      (r.code && r.code === item.code && r.supplier === item.supplier)
    )
  );
  if (row && row.endStock !== null && row.endStock !== "" && row.endStock !== undefined) {
    csToRows.push(row);
  }
}

if (csToRows.length > 0) {
  // Prefer the row with sold > 0; otherwise take the highest endStock
  const soldRow = csToRows.find(r => parseFloat(r.sold) > 0);
  if (soldRow) {
    lastEndStock = parseFloat(soldRow.endStock);
  } else {
    lastEndStock = Math.max(...csToRows.map(r => parseFloat(r.endStock)));
  }
}

// Fallback: search entire range
if (lastEndStock === null) {
  // Latest saved date with an end stock for this item. Zero is valid.
  let fbDate = null;
  const fbRows = [];
  for (let i = salesInRange.length - 1; i >= 0; i--) {
    const s = salesInRange[i];
    if (fbDate !== null && s.date !== fbDate) break;
    const row = (s.items || []).find(
      r => !r.isEmptyItem && (
        (r.id && r.id === item.id) ||
        (r.code && r.code === item.code && r.supplier === item.supplier)
      )
    );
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

// Check if a saved sale record exists for this item on csTo date
 const hasSavedRecord = salesInRange.some(s =>
  (s.items || []).some(r =>
    !r.isEmptyItem && (
      (r.id && r.id === item.id) ||
      (r.code && r.code === item.code && r.supplier === item.supplier)
    )
  )
);

  // ── First opening in range ──
   let firstOpening = null;
if (salesInRange.length > 0) {
  // Get all records for the earliest date in range
  const firstDate = salesInRange[0].date;
  const firstDateSales = salesInRange.filter(s => s.date === firstDate);
  // Pick the row with the highest openingStock (most reliable save)
  for (const sale of firstDateSales) {
    const row = (sale.items || []).find(
      r => !r.isEmptyItem && (
        (r.id && r.id === item.id) ||
        (r.code && r.code === item.code && r.supplier === item.supplier)
      )
    );
    if (row && row.openingStock !== null && row.openingStock !== undefined) {
      const op = Number(row.openingStock);
      if (firstOpening === null || op > firstOpening) {
        firstOpening = op;
      }
    }
  }
}
   // ── Purchases ──
  let totalPurchase = 0;
  dbPurchases
    .filter(p => p.date >= fromDate && p.date <= toDate)
    .filter(p => (p.supplier || p.supplier_id) === item.supplier)
    .forEach(p => (p.items || []).forEach(l => {
      if (l.itemCode === item.code && !l.isEmptyItem)
        totalPurchase += parseFloat(l.qty) || 0;
    }));

  // ── Transfers In ──
  let transferIn = 0;
  dbTransfers
    .filter(t => txnDate(t) >= fromDate && txnDate(t) <= toDate && isTransferIn(t, outlet))
    .forEach(t => txnItems(t).forEach(l => {
      if (lineMatchesItem(l, item)) transferIn += parseFloat(l.qty) || 0;
    }));

  // ── Transfers Out ──
  let transferOut = 0;
  dbTransfers
    .filter(t => txnDate(t) >= fromDate && txnDate(t) <= toDate && isTransferOut(t, outlet))
    .forEach(t => txnItems(t).forEach(l => {
       if (lineMatchesItem(l, item)) transferOut += parseFloat(l.qty) || 0;
    }));
    

  // ── Returns ──
  let totalReturn = 0;
  dbReturns
    .filter(r => r.date >= fromDate && r.date <= toDate)
    .forEach(r => (r.items || []).forEach(l => {
    if (lineMatchesItem(l, item)) totalReturn += parseFloat(l.qty) || 0;    
    
    }));
  const opening     = firstOpening !== null ? firstOpening : (Number(item.qty) || 0);
  const inHandStock = lastEndStock  !== null ? lastEndStock  : opening;

 
  const totalBottleSale = opening + totalPurchase + transferIn - transferOut - inHandStock;
  const physicalStock   = inHandStock * uc;

  // ── Day-wise Total Sale & Profit ──
  // Each day's sold qty uses the price / margin effective on THAT day.
  const masterItem = masterInv.find(m => m.code === item.code && m.supplier === item.supplier) || item;
  const ovItem     = outletOverridesMain[`${item.code}__${item.supplier}`];
   

  // one sold qty per date (duplicate sale records can exist; keep the larger)
  const soldByDate = {};
  salesInRange.forEach(s => {
    const row = (s.items || []).find(r =>
      !r.isEmptyItem && (
        (r.id && r.id === item.id) ||
        (r.code === item.code && r.supplier === item.supplier)
      )
    );
    if (!row) return;
    const q = parseFloat(row.sold) || 0;
    if (soldByDate[s.date] === undefined || q > soldByDate[s.date]) soldByDate[s.date] = q;
  });

  let totalSaleAmt = 0;
  let profit       = 0;
  let soldTracked  = 0;
   Object.entries(soldByDate).forEach(([date, q]) => {
    const dp = priceOnDate(masterItem, ovItem, date);
    const daySP = Number(dp.sellingPrice) || 0;
    const dayUC = Number(dp.unitCost)     || 0;
    totalSaleAmt += q * daySP;
    profit       += q * (daySP - dayUC);
    soldTracked  += q;
  });

  // Bottles in the stock equation not covered by saved daily "sold"
  // (adjustments / missing saves) fall back to the latest price & margin
  const untracked = totalBottleSale - soldTracked;
  totalSaleAmt += untracked * sp;
  profit       += untracked * mg;

  // ── Adj to stock: total of every day's stock short/excess in the range ──
const stkByDate = {};
salesInRange.forEach(s => {
  const rows = (s.items || []).filter(r =>
    !r.isEmptyItem && (
      (r.id && r.id === item.id) ||
      (r.code === item.code && r.supplier === item.supplier)
    )
  );
  rows.forEach(r => {
    const v = parseFloat(r.stkSE) || 0;
    // duplicate records for a date: keep the one with the larger adjustment
    if (stkByDate[s.date] === undefined || Math.abs(v) > Math.abs(stkByDate[s.date])) {
      stkByDate[s.date] = v;
    }
  });
});
const adjStock = Object.values(stkByDate).reduce((a, v) => a + v, 0);
const pk = `${item.id}_${fromDate}_${toDate}`;

  return {
    ...item,
    opening,
    inHandStock,
    physicalStock,
    physicalStockOverride: physStock[pk] ?? "",
    hasSavedRecord,
    totalBottleSale,
    totalSaleAmt,
    totalPurchase,
    transferIn,
    transferOut,
    totalReturn,
    adjStock,
    profit,
    margin: mg,
    unitCost: uc,
    sellingPrice: sp,
    physKey: pk,
  };
}
  ).filter(r =>
  (r.opening > 0 || r.inHandStock > 0 || r.totalPurchase > 0 || r.transferIn > 0) &&
  (
    r.totalBottleSale > 0 || r.totalPurchase > 0 ||
    r.transferIn > 0 || r.transferOut > 0 || r.totalReturn > 0 ||
    r.hasSavedRecord === true
  )
);
}, [outlet, masterInv, outletOverridesMain, physStock, dbSales, dbPurchases, dbTransfers, dbReturns]);
   async function downloadCsExcel() {
     const allCs = computeCsData(csFrom, csTo);
    const data = csSupFilter === "ALL" ? allCs : allCs.filter(r => r.supplier === csSupFilter); // mirrors exactly what's on screen right now
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Current Status");

    ws.columns = [
      { key: "code",            width: 14 },
      { key: "name",            width: 32 },
      { key: "type",            width: 12 },
      { key: "opening",         width: 12 },
      { key: "totalPurchase",   width: 14 },
      { key: "inHandStock",     width: 13 },
      { key: "totalBottleSale", width: 16 },
      { key: "physicalStock",  width: 16 },
      { key: "totalSaleAmt",   width: 16 },
      { key: "profit",          width: 14 },
      { key: "margin",          width: 12 },
      { key: "transferIn",     width: 11 },
      { key: "transferOut",    width: 11 },
      { key: "totalReturn",    width: 10 },
      { key: "adjStock",       width: 12 },
      { key: "supplier",       width: 20 },
    ];

    ws.mergeCells("A1:P1");
    ws.getCell("A1").value = `Current Status Report  |  ${outlet}  |  ${csFrom} to ${csTo}`;
    ws.getCell("A1").font = { bold: true, size: 13 };
    ws.addRow([]);

    const headerRow = ws.addRow([
      "Item Code","Description","Item Type","Opening Stk","Total Purchase",
      "In Hand Stk","Total Bottle Sale","Phy Stock (Rs.)","Total Sale (Rs.)",
      "Profit (Rs.)","Margin (Rs.)","Trans.In","Trans.Out","Return","Adj to Stock","Supplier",
    ]);
    headerRow.eachCell(cell => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2B2B4A" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = { top:{style:"thin"}, left:{style:"thin"}, bottom:{style:"thin"}, right:{style:"thin"} };
    });

    data.forEach(row => {
      const phys = row.physicalStockOverride !== "" ? Number(row.physicalStockOverride) : row.physicalStock;
      const r = ws.addRow([
        row.code, row.name, row.type,
        Number(row.opening) || 0, Number(row.totalPurchase) || 0, Number(row.inHandStock) || 0,
        Number(row.totalBottleSale) || 0, phys, row.totalSaleAmt, row.profit, row.margin,
        Number(row.transferIn) || 0, Number(row.transferOut) || 0, Number(row.totalReturn) || 0,
        Number(row.adjStock) || 0,
        (row.supplier || "").replace(/^\d{4}-/, ""),
      ]);
      r.eachCell((cell, col) => {
        cell.border = {
          top:{style:"thin",color:{argb:"FFCCCCCC"}}, left:{style:"thin",color:{argb:"FFCCCCCC"}},
          bottom:{style:"thin",color:{argb:"FFCCCCCC"}}, right:{style:"thin",color:{argb:"FFCCCCCC"}},
        };
         if (col === 2 || col === 16) cell.alignment = { horizontal: "left", wrapText: true };
        else if (col === 1 || col === 3) cell.alignment = { horizontal: "center" };
        else {
          cell.alignment = { horizontal: "right" };
          cell.numFmt = (col === 8 || col === 9 || col === 10 || col === 11) ? "#,##0.00" : "#,##0";
        }
      });
    });

    const sum = f => data.reduce((a, r) => a + (f(r) || 0), 0);
    const totalsRow = ws.addRow([
      "", "TOTALS", "",
      sum(r => r.opening), sum(r => r.totalPurchase), sum(r => r.inHandStock),
      sum(r => r.totalBottleSale),
      sum(r => Number(r.physicalStockOverride !== "" ? r.physicalStockOverride : r.physicalStock)),
     sum(r => r.totalSaleAmt), sum(r => r.profit), "",
      sum(r => r.transferIn), sum(r => r.transferOut), sum(r => r.totalReturn), "", "",
    ]);
    totalsRow.eachCell(cell => {
      cell.font = { bold: true };
      cell.border = { top: { style: "double" } };
    });
      totalsRow.getCell(2).alignment = { horizontal: "left" };
    for (let c = 4; c <= 15; c++) {
      if (c !== 11 && c !== 15) totalsRow.getCell(c).alignment = { horizontal: "right" };
    }
    // number formats for the totals row
    [8, 9, 10].forEach(c => { totalsRow.getCell(c).numFmt = "#,##0.00"; });
    [4, 5, 6, 7, 12, 13, 14].forEach(c => { totalsRow.getCell(c).numFmt = "#,##0"; });

    // ── DCSL empty-bottle deduction + Final Profit (same logic as the on-screen footer) ──
    const isDcsl = r => (r.supplier || "").replace(/^\d{4}-/, "").toUpperCase().trim() === "DCSL";
    const nmOf   = r => (r.name || "").toUpperCase().trim().replace(/\s+/g, " ");
    const dcslRows = data.filter(isDcsl);
    const pintsQty = dcslRows.filter(r => DCSL_PINT_ITEMS.includes(nmOf(r)))
      .reduce((a, r) => a + (Number(r.totalBottleSale) || 0), 0);
    const nipsQty  = dcslRows.filter(r => DCSL_NIP_ITEMS.includes(nmOf(r)))
      .reduce((a, r) => a + (Number(r.totalBottleSale) || 0), 0);
    const pintsEmpty = pintsQty * PINTS_EMPTY_RATE;
    const nipsEmpty  = nipsQty  * NIPS_EMPTY_RATE;
    const totalDed   = pintsEmpty + nipsEmpty;
    const totProfit  = sum(r => r.profit);
    const finalProfit = totProfit - totalDed;
    const showDed = dcslRows.some(r =>
      DCSL_PINT_ITEMS.includes(nmOf(r)) || DCSL_NIP_ITEMS.includes(nmOf(r)));

    if (showDed) {
      // label merged across B:I, amount in column J (under "Profit")
      const addDedRow = (label, amount, bold, color) => {
        const row = ws.addRow([]);
        const n = row.number;
        ws.mergeCells(`B${n}:I${n}`);
        const lc = ws.getCell(`B${n}`);
        lc.value = label;
        lc.alignment = { horizontal: "right" };
        lc.font = { bold };
        const ac = ws.getCell(`J${n}`);
        ac.value = amount;
        ac.numFmt = "#,##0.00;(#,##0.00)";
        ac.alignment = { horizontal: "right" };
        ac.font = { bold, color: { argb: color } };
      };
      addDedRow(`Pints Empty — ${pintsQty} pints × Rs.${PINTS_EMPTY_RATE}`, -pintsEmpty, false, "FFC00000");
      addDedRow(`Nips Empty — ${nipsQty} nips × Rs.${NIPS_EMPTY_RATE}`,     -nipsEmpty,  false, "FFC00000");
      addDedRow("Total Empty Deduction", -totalDed, true, "FFC00000");
      addDedRow("Final Profit", finalProfit, true, finalProfit >= 0 ? "FF007A33" : "FFC00000");
    }

    ws.views = [{ state: "frozen", ySplit: 3 }];

    const buf = await wb.xlsx.writeBuffer();
    saveAs(new Blob([buf]), `Current_Status_${csFrom}_to_${csTo}.xlsx`);
  }

  const csData = useMemo(() => {
    const all = computeCsData(csFrom, csTo);
    return csSupFilter === "ALL" ? all : all.filter(r => r.supplier === csSupFilter);
  }, [computeCsData, csFrom, csTo, csSupFilter]);
  // ─────────────────────────────────────────────────────────
  //  FILTERED VIEWS
  // ─────────────────────────────────────────────────────────
  const roStyle  = { background:"var(--s2)", cursor:"not-allowed", opacity:0.75 };
  const iS       = { padding:"4px 8px", background:"var(--s2)", border:"1px solid var(--bdr)", borderRadius:6, fontSize:12, color:"var(--txt)", outline:"none" };
  const lbl      = { fontSize:9, fontWeight:700, letterSpacing:".08em", textTransform:"uppercase", color:"var(--mut)", display:"block", marginBottom:2 };
  const tblWrap  = { flex:1, minHeight:0, overflowX:"auto", overflowY:"auto", maxHeight:"calc(100vh - 180px)" };
    const filteredMain = useMemo(() => {
    let rows = mainRows;
    if (mainSupFilter !== "ALL") {
      rows = rows.filter(r => {
        const sup = (r.supplier || "").replace(/^\d{4}-/, "").trim();
        return sup === mainSupFilter.trim();
      });
    }
    const q = mainSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter(r =>
        (r.name || "").toLowerCase().includes(q) ||
        (r.code || "").toLowerCase().includes(q)
      );
    }
    return rows;
  }, [mainRows, mainSupFilter, mainSearch]);

  const filteredEmp = useMemo(() => {
    let rows = empRows;
    if (empSupFilter !== "ALL") {
      rows = rows.filter(r => {
        const key = (r.supplier || "").trim() || "EMP";
        return key === empSupFilter.trim();
      });
    }
    const q = empSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter(r =>
        (r.name || "").toLowerCase().includes(q) ||
        (r.code || "").toLowerCase().includes(q)
      );
    }
    return rows;
  }, [empRows, empSupFilter, empSearch]);

  
  // ─────────────────────────────────────────────────────────
  //  RENDER
  // ─────────────────────────────────────────────────────────
   return (
  <div className="sinv-root" style={{ display:"flex", flexDirection:"column", height:"100vh", overflow:"hidden", width:"100%" }}>

      <style>{`

        [data-inv-tbl]::-webkit-scrollbar { width: 8px; height: 0px; }
        [data-inv-tbl]::-webkit-scrollbar-thumb { background: #f59e0b; border-radius: 4px; }
        [data-inv-tbl]::-webkit-scrollbar-thumb:hover { background: #fbbf24; }
        [data-inv-tbl]::-webkit-scrollbar-track { background: var(--s2, #1e1e3a); }
        [data-inv-tbl]::-webkit-scrollbar-corner { background: var(--s2, #1e1e3a); }
        [data-inv-tbl] input[type=number]::-webkit-outer-spin-button,
        [data-inv-tbl] input[type=number]::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        [data-inv-tbl] input[type=number] { -moz-appearance: textfield; appearance: textfield; }
        @media print {
          .no-print, button, select, input[type=date] { display:none !important; }
          body, html { background:#fff !important; color:#000 !important; }
          table { width:100% !important; font-size:9px !important; border-collapse:collapse !important; }
          th, td { border:1px solid #ccc !important; padding:3px 5px !important; }
          [data-inv-tbl] { overflow:visible !important; height:auto !important; }
          input[type=number] { border:none !important; background:transparent !important; font-size:9px !important; width:auto !important; }
          .tpill { background:#eee !important; color:#333 !important; border-radius:3px; padding:1px 4px; }
        }
      `}</style>

      {/* ════════════════ DAILY SALE ════════════════ */}
       {(
      <div style={{ display: subTab==="daily" ? "flex" : "none", flexDirection:"column", height:"100vh", overflow:"hidden" }}>
          {/* ── MAIN STOCK TAB ── */}
          {(
          <div style={{ display: dailyTab==="main" ? "flex" : "none", flexDirection:"column", height:"100%", overflow:"hidden" }}>
            
             <CtrlBar
             date={mainDate} setDate={async d => {
             if (!(await autoMain.flush())) { toast_("Could not save yet — date not changed. Click Save Daily Sale to retry."); return; }
             setMainDate(d);
             }}
                supFilter={mainSupFilter} setSupFilter={setMainSupFilter}
                suppliers={mainSuppliers}
                onSave={saveMainSale} saveLabel={mainLocked ? (loadError ? "Not loaded" : "Loading…") : "Save Daily Sale"}
                count={filteredMain.length} supLabel="Supplier"
                search={mainSearch} setSearch={setMainSearch}
              />
            <ScrollArrows scrollBy={mainScrollBy} status={autoMain.status} onRetry={autoMain.retry} />
             {mainLocked && loadError && <div style={{ color:"var(--red)", fontSize:12 }}>{loadError}</div>}
              <div data-inv-tbl ref={mainTableRef} style={{ flex:1, overflowX:"auto", overflowY:"scroll", minHeight:0, height:0 }}>
                <table className="tbl tin" style={{ minWidth:1100, width:"100%" }}>
                  <thead style={{ position:"sticky", top:0, zIndex:5, background:"var(--s2,#1e1e3a)" }}>
                    <tr>
                      <th>Code</th>
                      <th>Item</th>
                      <th>Type</th>
                      <th>Supplier</th>
                      <th>Opening</th>
                      <th>Purchase</th>
                      <th>Trans.In</th>
                      <th>Trans.Out</th>
                      <th>Returns</th>
                      <th>Total</th>
                      <th>Sold</th>
                      <th>Balance</th>
                      <th>Rate</th>
                      <th>Amount</th>
                      <th>Amt ±</th>
                      <th>Stk ±</th>
                      <th>End Stock</th>
                    </tr>
                    </thead>
                  <tbody onKeyDown={navKey} style={mainLocked ? { pointerEvents:"none", opacity:0.45 } : undefined}>
                    {filteredMain.length === 0 && (
                      <tr><td colSpan={17}><div className="empty">No items.</div></td></tr>
                    )}
                    {filteredMain.map(r => {
                      const { total,sold, balance, amount, endStock, amtSE, stkSE, purchase, transferIn, transferOut, returns } = deriveMain(r);
                     
                         return (
                        <tr key={r.id}>
                          <td className="mono" style={{ fontSize:10 }}>{r.code}</td>
                          <td style={{ fontWeight:600 }}>{r.name}</td>
                          <td><span className="tpill">{r.type}</span></td>
                          <td style={{ fontSize:10, whiteSpace:"nowrap", color:"var(--mut)" }}>
                            {r.supplier?.replace(/^\d{4}-/, "") || "—"}
                          </td>
                          <td className="mono" style={{ textAlign:"right" }}>{r.openingStock || "—"}</td>
                          
                         <td className="mono cg" style={{ textAlign:"right", ...roStyle, padding:"3px 6px" }}>{purchase || "—"}</td>
                         <td className="mono cb" style={{ textAlign:"right", ...roStyle, padding:"3px 6px" }}>{transferIn || "—"}</td>
                         <td className="mono ca" style={{ textAlign:"right", ...roStyle, padding:"3px 6px" }}>{transferOut || "—"}</td>
                         <td className="mono cr" style={{ textAlign:"right", ...roStyle, padding:"3px 6px" }}>{returns || "—"}</td>
                          <td className="mono bold" style={{ textAlign:"right" }}>{fmt(total)}</td>
                          <td>
                            <input
                              type="number" value={r.sold}
                              onChange={e => updM(r.id, "sold", e.target.value)}
                              style={{ width:53, borderColor:"var(--gld)" }}
                            />
                          </td>
                          <td className="mono" style={{ textAlign:"right" }}>{fmt(balance)}</td>
                          <td>
                            <input
                              type="number" value={r.rate}
                              onChange={e => updM(r.id, "rate", e.target.value)}
                              style={{ width:63 }}
                            />
                          </td>
                          <td className="mono cg bold">Rs.{fmt(amount)}</td>
                          <td className={`mono bold ${amtSE < 0 ? "cr" : amtSE > 0 ? "cg" : ""}`}>
                            {amtSE !== 0 ? `${amtSE < 0 ? "−" : "+"}Rs.${fmt(Math.abs(amtSE))}` : "—"}
                          </td>
                          <td className={`mono bold ${stkSE < 0 ? "cr" : stkSE > 0 ? "cg" : ""}`}>
                            {stkSE !== 0 ? `${stkSE < 0 ? "−" : "+"}${Math.abs(stkSE)}` : "—"}
                          </td>
                          <td>
                            <input
                              type="number"
                              value={r.endStock !== null && r.endStock !== "" && r.endStock !== undefined ? 
                              r.endStock : balance}
                              onChange={e => updM(r.id, "endStock", e.target.value)}
                              style={{ width:53, borderColor:"var(--acc,#f59e0b)" }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
                </table>
              </div>
              <div style={{ flexShrink:0, background:"var(--s3)", borderTop:"1px solid var(--bdr)", padding:"6px 14px", display:"flex", flexWrap:"wrap", alignItems:"center", justifyContent:"flex-end", gap:24, fontWeight:700, fontSize:12 }}>
                <div>Total Sale: <span className="mono cg">Rs.{fmt(
                filteredMain.reduce((a, r) => a + deriveMain(r).amount, 0)
                + (mainSupFilter === "ALL" && !mainSearch.trim()
                 ? (saleDiffSign === "-" ? -1 : 1) * Math.abs(parseFloat(saleDiffAmt) || 0)
                 : 0)
               )}</span></div>
              <div style={{ display:"flex", alignItems:"center", gap:6 }}>
               Total Sales Difference:
                            <select disabled={mainLocked} value={saleDiffSign} onChange={e => setSaleDiffSign(e.target.value)} style={{ ...iS, width:52 }}>
               <option value="+">+</option>
               <option value="-">−</option>
               </select>
               <input disabled={mainLocked} type="number" min="0" value={saleDiffAmt}
                onChange={e => setSaleDiffAmt(e.target.value)}
               style={{ ...iS, width:100, borderColor:"var(--gld)" }} />
               </div>
              </div>
            </div>
          )}

          {/* ── EMPTY STOCK TAB ── */}
           {(
           <div style={{ display: dailyTab==="empty" ? "flex" : "none", flexDirection:"column", height:"100%", overflow:"hidden" }}>
             <CtrlBar
             date={empDate} setDate={async d => {
              if (!(await autoEmp.flush())) { toast_("Could not save yet — date not changed. Click Save Empty Sale to retry."); return; }
               setEmpDate(d);
              }}
                supFilter={empSupFilter} setSupFilter={setEmpSupFilter}
                suppliers={empSuppliers}
                 onSave={saveEmpGuarded} saveLabel={empLocked ? (loadError ? "Not loaded" : "Loading…") : "Save Empty Sale"}
                count={filteredEmp.length} supLabel="Supplier / Type"
                search={empSearch} setSearch={setEmpSearch}
              />
             <ScrollArrows scrollBy={empScrollBy} status={autoEmp.status} onRetry={autoEmp.retry} />
              {empLocked && loadError && <div style={{ color:"var(--red)", fontSize:12 }}>{loadError}</div>}
               <div data-inv-tbl ref={empTableRef} style={{ flex:1, overflowX:"auto", overflowY:"scroll", minHeight:0, height:0 }}>
                <table className="tbl tin" style={{ minWidth:1200, width:"100%" }}>
                  <thead style={{ position:"sticky", top:0, zIndex:5, background:"var(--s2,#1e1e3a)" }}>
                    <tr>
                      <th>Code</th>
                      <th>Description</th>
                      <th>Supplier</th>
                      <th>Opening</th>
                      <th>Rate</th>
                      <th>Purchase</th>
                      <th>Inv.Purchase</th>
                      <th>Received</th>
                      <th>Return</th>
                      <th>Inv.Issue</th>
                      <th>Issue</th>
                      <th>Sold</th>
                      <th>Balance</th>
                      <th>Amount</th>
                      <th>Amt ±</th>
                      <th>Stk ±</th>
                      <th>End Stock</th>
                    </tr>
                   </thead>
                  <tbody onKeyDown={navKey} style={empLocked ? { pointerEvents:"none", opacity:0.45 } : undefined}>
                    {filteredEmp.length === 0 && (
                      <tr><td colSpan={17}><div className="empty">No empty stock items.</div></td></tr>
                    )}
                    {filteredEmp.map(r => {
                      const { purchase, invPurchase, received, return_, invIssue, issue, sold, balance, amount, endStock, amtSE, stkSE } = deriveEmp(r);
                      return (
                        <tr key={r.id}>
                          <td className="mono" style={{ fontSize:10 }}>{r.code}</td>
                          <td style={{ fontWeight:600, whiteSpace:"nowrap" }}>{r.name}</td>
                          <td><span className="tpill">{r.supplier || "EMP"}</span></td>
                          <td className="mono" style={{ textAlign:"right", ...roStyle, padding:"3px 8px" }}>{r.openingStock || "—"}</td>
                          <td>
                            <input
                              type="number" value={r.rate}
                              onChange={e => updE(r.id, "rate", e.target.value)}
                              style={{ width:60 }}
                            />
                          </td>
                          <td className="mono cg" style={{ textAlign:"right", ...roStyle, padding:"3px 6px" }}>{purchase || "—"}</td>
                          <td className="mono cg" style={{ textAlign:"right", ...roStyle, padding:"3px 6px" }}>{invPurchase || "—"}</td>
                          <td>
                            <input
                              type="number" value={r.received}
                              onChange={e => updE(r.id, "received", e.target.value)}
                              style={{ width:53, borderColor:"var(--cb,#60a5fa)" }}
                            />
                          </td>
                          <td>
                            <input
                              type="number" value={r.return_}
                              onChange={e => updE(r.id, "return_", e.target.value)}
                              style={{ width:53, borderColor:"var(--cr,#f87171)" }}
                            />
                          </td>
                          <td>
                            <input
                              type="number" value={r.invIssue}
                              onChange={e => updE(r.id, "invIssue", e.target.value)}
                              style={{ width:53, borderColor:"var(--ca,#fb923c)" }}
                            />
                          </td>
                          <td>
                            <input
                              type="number" value={r.issue}
                              onChange={e => updE(r.id, "issue", e.target.value)}
                              style={{ width:53, borderColor:"var(--ca,#fb923c)" }}
                            />
                          </td>
                          <td>
                            <input
                              type="number" value={r.sold}
                              onChange={e => updE(r.id, "sold", e.target.value)}
                              style={{ width:53, borderColor:"var(--gld)" }}
                            />
                          </td>
                          <td className="mono bold" style={{ textAlign:"right" }}>{fmt(balance)}</td>
                          <td className="mono cg bold">{amount ? `Rs.${fmt(amount)}` : "—"}</td>
                          <td className={`mono bold ${amtSE < 0 ? "cr" : amtSE > 0 ? "cg" : ""}`}>
                            {amtSE !== 0 ? `${amtSE < 0 ? "−" : "+"}Rs.${fmt(Math.abs(amtSE))}` : "—"}
                          </td>
                          <td className={`mono bold ${stkSE < 0 ? "cr" : stkSE > 0 ? "cg" : ""}`}>
                            {stkSE !== 0 ? `${stkSE < 0 ? "−" : "+"}${Math.abs(stkSE)}` : "—"}
                          </td>
                          <td>
                            <input
                              type="number"
                              value={r.endStock !== null && r.endStock !== "" && r.endStock !== undefined ? 
                              r.endStock : balance}
                              onChange={e => updE(r.id, "endStock", e.target.value)}
                              style={{ width:53, borderColor:"var(--acc,#f59e0b)" }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
           )}

          {/* ── PLASTIC CRATE TAB (reuses existing Crate Ledger) ── */}
           {(
            <div style={{ flex:1, overflowY:"auto", minHeight:0, display: dailyTab==="plastic" ? "block" : "none" }}>
             <S_Crates outlet={outlet} toast_={toast_} />
            </div>
          )}
        </div>
      )}
{/* ════════════════ CURRENT STATUS ════════════════ */}
{(
  <div className="cs-page" style={{ display: subTab==="status" ? "flex" : "none", flexDirection:"column", height:"100vh", overflow:"hidden" }}>

   <style>{`
  @media print {
  @page { size: legal landscape; margin: 5mm; }  /* ← Reduced from 8mm */
  .cs-page[style*="display: none"] { display:none !important; }
  .no-print, button, select, input[type=date] { display:none !important; }
  body, html { background:#fff !important; color:#000 !important; font-size:5.5px !important; }  /* ← Reduced from 6.5px */
   .shell, .main, .page-content, .cs-page, .sinv-root {
    height:auto !important;
    max-height:none !important;
    overflow:visible !important;
    display:block !important;
  }
  .sidebar, .topbar { display:none !important; }
  
    .cs-tbl {
    width:100% !important;
    font-size:5.5px !important;
    border-collapse:collapse !important;
    table-layout:fixed !important;
    page-break-inside:auto !important;   /* was: avoid — table itself must be allowed to break across pages so all rows print */
    break-inside:auto !important;        /* modern equivalent, for browsers that prefer the newer property */
  }
   .cs-tbl thead {
    display:table-row-group !important;   /* was table-header-group — that repeats on every printed page */
    background:#f0f0f0 !important;
  }
  .cs-tbl tbody { display:table-row-group !important; }
  .cs-tbl tfoot { display:table-row-group !important; }   /* was table-footer-group — that repeats a subtotal at the bottom of every page */
  .cs-tbl tr {
    page-break-inside:avoid !important;
    page-break-after:auto !important;
  }
  
  .cs-tbl th, .cs-tbl td { 
    width:auto !important; 
    min-width:0 !important;
    padding:1px 1px !important;  /* ← Reduced from 3px */
  }
  .cs-tbl th {
    background:#f0f0f0 !important;
    color:#000 !important;
    font-weight:700 !important;
    font-size:5px !important;  /* ← Reduced from 6px */
    border:0.5px solid #999 !important;  /* ← Reduced from 1px */
    white-space:normal !important;  /* ← Changed from 'nowrap' */
    word-break:break-word !important;
    line-height:1.2 !important;
  }
  .cs-tbl td {
    border:0.5px solid #bbb !important;  /* ← Reduced from 1px */
    padding:0.5px 1px !important;  /* ← Reduced from 1px 2px */
    white-space:normal !important;  /* ← Changed from 'nowrap' to allow wrapping */
    font-size:5px !important;  /* ← Reduced from 6px */
    word-break:break-word !important;
    line-height:1.15 !important;
  }
  .cs-tbl td.bold {
    word-break:break-word !important;
    max-width:80px !important;  /* ← Reduced from 110px */
  }
  
  .cs-tbl .rt { text-align:right !important; }
  .cs-tbl .mono { font-family:monospace !important; }
  .cs-tbl .bold { font-weight:700 !important; }
  
  .ctag {
    background:#e8e8e8 !important; 
    color:#111 !important;
    border-radius:1px; 
    padding:0px 1px;
    font-family:monospace; 
    font-size:4.5px !important;  /* ← Reduced from 6px */
    display:inline-block;
  }
  .tpill {
    background:#ddd !important; 
    color:#333 !important;
    border-radius:1px; 
    padding:0px 1px; 
    font-size:4.5px !important;  /* ← Reduced from 6px */
    display:inline-block;
  }
  
  [data-cs-tbl] {
    overflow:visible !important;
    height:auto !important;
    max-height:none !important;
    display:block !important;
  }
  
  .cs-print-header {
    display:block !important;
    font-size:9px;  /* ← Reduced from 10px */
    font-weight:700; 
    margin-bottom:2px;  /* ← Reduced from 4px */
  }
  
  /* REMOVED: These rules were hiding columns 9+ */
  /* .cs-tbl-p1 thead tr th:nth-child(n+9) { display:none !important; } */
  /* .cs-tbl-p1 tbody tr td:nth-child(n+9) { display:none !important; } */
  /* .cs-tbl-p1 tfoot tr td:nth-child(n+7) { display:none !important; } */
  
   /* Hide page 2 table during print (all columns on page 1 now) */
  .cs-tbl-p2 { display:none !important; }
  
  .cs-tbl-p1 { width:100% !important; }

  /* Print-only: hide #, Item Code, Item Type, Margin columns */
  .cs-tbl-p1 .col-num,
  .cs-tbl-p1 .col-code,
  .cs-tbl-p1 .col-type,
  .cs-tbl-p1 .col-margin {
    display:none !important;
  }
}

/* Screen styles (not printing) */
.cs-print-header { display:none; }
.cs-tbl-p2 { display:none; }
  [data-cs-tbl]::-webkit-scrollbar { width: 8px; height: 0px; }
  [data-cs-tbl]::-webkit-scrollbar-thumb { background: #f59e0b; border-radius: 4px; }
  [data-cs-tbl]::-webkit-scrollbar-thumb:hover { background: #fbbf24; }
  [data-cs-tbl]::-webkit-scrollbar-track { background: var(--s2, #1e1e3a); }
  [data-cs-tbl]::-webkit-scrollbar-corner { background: var(--s2, #1e1e3a); }

`}</style>

    {/* ── Controls ── */}
    <div style={{ display:"flex", alignItems:"flex-end", gap:8, flexWrap:"wrap", padding:"6px 0" }}>
      <div>
        <label style={lbl}>From Date</label>
        <input type="date" value={csFrom} onChange={e => setCsFrom(e.target.value)} style={iS} />
      </div>
             <div>
        <label style={lbl}>To Date</label>
        <input type="date" value={csTo} onChange={e => setCsTo(e.target.value)} style={iS} />
      </div>
      <div>
        <label style={lbl}>Supplier</label>
        <select value={csSupFilter} onChange={e => setCsSupFilter(e.target.value)} style={{ ...iS, minWidth:150 }}>
          <option value="ALL">All Suppliers</option>
          {supOrder.map(id => (
            <option key={id} value={id}>{id.replace(/^\d{4}-/, "")}</option>
          ))}
        </select>
      </div>
            <button
        className="btn btnd btnsm no-print"
        style={{ marginBottom:0 }}
        onClick={() => window.print()}
      >
        {I.print} Print
      </button>
          <button
        className="btn btng btnsm no-print"
        style={{ marginBottom:0 }}
        onClick={downloadCsExcel}
        title={`Download Current Status for ${csFrom} to ${csTo}`}
      >
        Download Excel
      </button>
      <span style={{ marginLeft:"auto", fontSize:11, color:"var(--mut)", alignSelf:"center" }}>
        {csData.length} items with activity
      </span>
    </div>

    {/* ── Scroll Arrows ── */}
    <div className="no-print" style={{ display:"flex", justifyContent:"space-between", marginBottom:4 }}>
      <button
        onClick={() => csTableRef.current?.scrollBy({ left:-350, behavior:"smooth" })}
        style={{
          width:28, height:24, borderRadius:5,
          border:"1px solid var(--s3,#444)",
          background:"var(--s2,#252540)", color:"var(--txt,#ccc)",
          cursor:"pointer", fontSize:15,
          display:"flex", alignItems:"center", justifyContent:"center",
        }}
      >‹</button>
      <button
        onClick={() => csTableRef.current?.scrollBy({ left:350, behavior:"smooth" })}
        style={{
          width:28, height:24, borderRadius:5,
          border:"1px solid var(--s3,#444)",
          background:"var(--s2,#252540)", color:"var(--txt,#ccc)",
          cursor:"pointer", fontSize:15,
          display:"flex", alignItems:"center", justifyContent:"center",
        }}
      >›</button>
    </div>

    {/* ── Print header (only visible when printing) ── */}
    <div className="cs-print-header">
      Current Status Report &nbsp;|&nbsp; {outlet} &nbsp;|&nbsp; {csFrom} to {csTo}
    </div>

    {/* ── Table ── */}
    <div data-cs-tbl ref={csTableRef} style={{ flex:1, overflowX:"auto", overflowY:"scroll", minHeight:0, height:0 }}>
      <table className="cs-tbl cs-tbl-p1" style={{ width:"100%", minWidth:1100 }}>
      <thead style={{ position:"sticky", top:0, zIndex:5, background:"var(--s2,#1e1e3a)" }}>
      
          <tr>
            <th className="col-num" style={{ width:30 }}>#</th>
            <th className="col-code" style={{ width:72 }}>Item Code</th>
            <th>Description</th>
            <th style={{ width:90 }}>Supplier</th>
            <th className="col-type" style={{ width:70 }}>Item Type</th>
            <th className="rt" style={{ width:82 }}>Opening Stk</th>
            <th className="rt" style={{ width:82 }}>Total Pur</th>
            <th className="rt" style={{ width:82 }}>In Hand Stk</th>
            <th className="rt" style={{ width:90 }}>Total Btle Sale</th>
            <th className="rt" style={{ width:108 }}>Phy Stk (Rs.)</th>
            <th className="rt" style={{ width:100 }}>Total Sale (Rs.)</th>
            <th className="rt" style={{ width:100 }}>Profit (Rs.)</th>
            <th className="rt col-margin" style={{ width:80 }}>Margin</th>
            <th className="rt" style={{ width:76 }}>Trans.In</th>
            <th className="rt" style={{ width:76 }}>Trans.Out</th>
            <th className="rt" style={{ width:70 }}>Return</th>
            <th className="rt" style={{ width:80 }}>Adj. to Stk</th>
          </tr>
        </thead>
        <tbody>
          {csData.length === 0 && (
           
            <tr><td colSpan={17}><div className="empty">No activity for this period.</div></td></tr>
            
          )}
          {csData.map((row, idx) => (
            <tr key={row.id}>
              <td className="col-num" style={{ color:"var(--mut2)", fontSize:11, fontFamily:"monospace" }}>{idx + 1}</td>
              <td className="col-code"><span className="ctag">{row.code}</span></td>
              <td className="bold">{row.name}</td>
              <td style={{ fontSize:10, whiteSpace:"nowrap" }}>{(row.supplier || "").replace(/^\d{4}-/, "")}</td>
              <td className="col-type"><span className="tpill">{row.type}</span></td>
              <td className="rt mono">{row.opening ?? "—"}</td>
              <td className="rt mono">{row.totalPurchase || "—"}</td>
              <td className="rt mono bold" style={{ color: row.inHandStock >= 0 ? "var(--grn)" : "var(--red)" }}>
                {row.inHandStock}
              </td>
              <td className="rt mono">{row.totalBottleSale || "—"}</td>
              <td className="rt mono">
                Rs.{fmt(row.physicalStockOverride !== "" ? row.physicalStockOverride : row.physicalStock)}
              </td>
              <td className="rt mono cg">Rs.{fmt(row.totalSaleAmt)}</td>
              <td className="rt mono cg bold">Rs.{fmt(row.profit)}</td>
              <td className="rt mono col-margin">{row.margin !== undefined ? `Rs.${fmt(row.margin)}` : "—"}</td>
              <td className="rt mono cb">{row.transferIn || "—"}</td>
              <td className="rt mono ca">{row.transferOut || "—"}</td>
              <td className="rt mono cr">{row.totalReturn || "—"}</td>
              <td className={`rt mono bold ${row.adjStock < 0 ? "cr" : row.adjStock > 0 ? "cg" : ""}`}>
                {row.adjStock !== 0 ? `${row.adjStock > 0 ? "+" : ""}${row.adjStock}` : "—"}
              </td>
            </tr> 
          ))}
        </tbody>
        {csData.length > 0 && (
          <CsTotals csData={csData} fmt={fmt} physStock={physStock} />
        )}
      </table>
    </div>

    {/* ── Print-only page 2: financial columns (hidden on screen, shown
         after a page break when printing) ── */}
    <table className="cs-tbl cs-tbl-p2">
      <thead>
        <tr>
          <th style={{ width:30 }}>#</th>
          <th style={{ width:72 }}>Item Code</th>
          <th>Description</th>
          <th className="rt">Phy Stk (Rs.)</th>
          <th className="rt">Total Sale (Rs.)</th>
          <th className="rt">Profit (Rs.)</th>
          <th className="rt">Margin</th>
          <th className="rt">Trans.In</th>
          <th className="rt">Trans.Out</th>
          <th className="rt">Return</th>
          <th className="rt">Adj. to Stk</th>
        </tr>
      </thead>
      <tbody>
        {csData.map((row, idx) => (
          <tr key={row.id}>
            <td style={{ fontFamily:"monospace" }}>{idx + 1}</td>
            <td><span className="ctag">{row.code}</span></td>
            <td className="bold">{row.name}</td>
            <td className="rt mono">
              Rs.{fmt(row.physicalStockOverride !== "" ? row.physicalStockOverride : row.physicalStock)}
            </td>
            <td className="rt mono cg">Rs.{fmt(row.totalSaleAmt)}</td>
            <td className="rt mono cg bold">Rs.{fmt(row.profit)}</td>
            <td className="rt mono">{row.margin !== undefined ? `Rs.${fmt(row.margin)}` : "—"}</td>
            <td className="rt mono cb">{row.transferIn || "—"}</td>
            <td className="rt mono ca">{row.transferOut || "—"}</td>
            <td className="rt mono cr">{row.totalReturn || "—"}</td>
            <td className={`rt mono bold ${row.adjStock < 0 ? "cr" : row.adjStock > 0 ? "cg" : ""}`}>
              {row.adjStock !== 0 ? `${row.adjStock > 0 ? "+" : ""}${row.adjStock}` : "—"}
            </td>
          </tr>
        ))}
      </tbody>
      {csData.length > 0 && (
        <tfoot>
          <tr style={{ fontWeight:700 }}>
            <td colSpan={3} className="rt">Totals:</td>
            <td className="rt mono bold">
              Rs.{fmt(csData.reduce((a, r) => a + Number(r.physicalStockOverride !== "" ? r.physicalStockOverride : r.physicalStock), 0))}
            </td>
            <td className="rt mono cg bold">
              Rs.{fmt(csData.reduce((a, r) => a + r.totalSaleAmt, 0))}
            </td>
            <td className="rt mono cg bold">
              Rs.{fmt(csData.reduce((a, r) => a + r.profit, 0))}
            </td>
            <td colSpan={5} />
          </tr>
        </tfoot>
      )}
    </table>
  </div>
)}
{/* ════════════════ PRICE HISTORY (Tab 3) ════════════════ */}
<div style={{ display: subTab==="priceHistory" ? "block" : "none" }}>
  <S_PriceHistory
    outlet={outlet}
    masterInv={masterInv}
    outletOverridesMain={outletOverridesMain}
  />
</div>
 </div>
  );
}
