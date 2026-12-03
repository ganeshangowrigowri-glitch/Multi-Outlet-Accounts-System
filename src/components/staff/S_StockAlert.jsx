import { useEffect, useState } from "react";
import { fmt } from "../../utils/helpers";
import { getSales, getInventoryMaster } from "../../db";
import { getOutletInventory } from "./S_Inventory";
import { loadOutletOverridesFromDB } from "../admin/InventoryAdmin";

/* ───────── Settings (change here only) ───────── */
const REORDER_QTY  = 2;   // red: at or below this
const LOW_QTY      = 5;   // amber: above reorder, at or below this
const WINDOW_DAYS  = 30;  // sales window for fast sellers and unsold
const TOP_N        = 8;   // rows shown per list

const MONO = "'JetBrains Mono','IBM Plex Mono',ui-monospace,monospace";
const SURF = "var(--s1, #121214)";
const BORD = "var(--bdr, #2a2a30)";
const MUT  = "var(--mut, #9a9aa6)";
const TXT  = "var(--txt, #ececf0)";
const RED  = "#fb7185";
const AMB  = "#fbbf24";
const GRN  = "#34d399";

const ymd = d =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const keyOf = (code) => String(code || "").trim().toUpperCase();
const r2 = v => Math.round((Number(v) || 0) * 100) / 100;

export default function S_StockAlert({ outlet }) {
  const [data, setData]       = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  useEffect(() => {
    if (!outlet || outlet === "ALL") return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const [inv, sales, ov] = await Promise.all([
          getInventoryMaster(),
          getSales(outlet),
          loadOutletOverridesFromDB(outlet, false),
        ]);

               const now      = new Date();
        const todayStr = ymd(now);
        // Reference point = the latest sale date saved for this outlet
        const latestSale = (sales || []).reduce((m, s) => {
          const d = String(s.date).slice(0, 10);
          return d > m ? d : m;
        }, "");
        const refDate = latestSale || todayStr;
        const refDay  = new Date(refDate + "T00:00:00");
        const cutoff  = ymd(new Date(refDay.getTime() - WINDOW_DAYS * 86400000));

        // 1. Latest saved end stock per item (same rule as Current Status)
        // 2. Sold qty per item per day (max per day, so duplicate rows don't double count)
        const seen   = {};   // key -> { date, sold, qty }
        const perDay = {};   // key -> { date: maxSold }

        (sales || []).forEach(s => {
          const date = String(s.date).slice(0, 10);
          (s.items || []).filter(r => !r.isEmptyItem).forEach(r => {
            const k    = keyOf(r.code);
            const sold = parseFloat(r.sold) || 0;

            if (!perDay[k]) perDay[k] = {};
            perDay[k][date] = Math.max(perDay[k][date] ?? -Infinity, sold);

            const cur = seen[k];
            const hasEnd = r.endStock !== null && r.endStock !== undefined && r.endStock !== "";
            if (hasEnd && (!cur || date > cur.date || (date === cur.date && sold > 0 && !cur.sold))) {
              seen[k] = { date, sold: sold > 0, qty: parseFloat(r.endStock) || 0 };
            }
          });
        });

        // 3. Build one row per outlet item
             const items = getOutletInventory(outlet, inv, ov, refDate) || [];
        const list = items.map(it => {
          const k   = keyOf(it.code);
          const qty = seen[k] ? seen[k].qty : (Number(it.qty) || 0);
          const uc  = Number(it.unitCost) || 0;

          let sold = 0, last = null;
          Object.entries(perDay[k] || {}).forEach(([d, q]) => {
            if (q <= 0) return;
            if (d >= cutoff) sold += q;
            if (!last || d > last) last = d;
          });

          const rate  = sold / WINDOW_DAYS;
          const cover = rate > 0 ? qty / rate : null;

          return { key: k, name: it.name || it.code, qty, uc, value: qty * uc, sold, last, cover };
        });

        // 4. Lists
        const active  = list.filter(r => r.sold > 0);
        const reorder = active.filter(r => r.qty <= REORDER_QTY).sort((a, b) => a.qty - b.qty);
        const low     = active.filter(r => r.qty > REORDER_QTY && r.qty <= LOW_QTY).sort((a, b) => a.qty - b.qty);
        const unsold  = list.filter(r => r.qty > 0 && r.sold === 0).sort((a, b) => b.value - a.value);
        const fast    = active.filter(r => r.qty > 0).sort((a, b) => (a.cover ?? Infinity) - (b.cover ?? Infinity));

        const unsoldValue = unsold.reduce((a, r) => a + r.value, 0);
        const totalValue  = list.filter(r => r.qty > 0).reduce((a, r) => a + r.value, 0);

        if (!cancelled) {
        setData({ reorder, low, fast: fast.slice(0, TOP_N), unsold, unsoldValue, totalValue, refDate });
        }
      } catch (e) {
        console.error("S_StockAlert:", e);
        if (!cancelled) setError(e.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [outlet]);

  if (!outlet || outlet === "ALL") return null;

  const Panel = ({ title, color, children }) => (
    <div style={{ background: SURF, border: `1px solid ${BORD}`, borderLeft: `3px solid ${color}`, borderRadius: 12, padding: "12px 14px", minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color, marginBottom: 8 }}>{title}</div>
      {children}
    </div>
  );

  const Lines = ({ rows, head, cols, empty }) =>
    rows.length === 0 ? (
      <div style={{ fontSize: 12, color: MUT }}>{empty}</div>
    ) : (
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} style={{ textAlign: i === 0 ? "left" : "right", fontSize: 10, color: MUT, fontWeight: 600, padding: "3px 4px" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.key} style={{ borderTop: `1px solid ${BORD}` }}>
              {cols.map((get, i) => (
                <td key={i} style={{ padding: "5px 4px", textAlign: i === 0 ? "left" : "right", color: i === 0 ? TXT : MUT, fontFamily: i === 0 ? "inherit" : MONO, whiteSpace: "nowrap" }}>
                  {get(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );

  const metric = (label, value, color) => (
    <div style={{ flex: "1 1 200px", background: "var(--s2, #1a1a1f)", border: `1px solid ${BORD}`, borderRadius: 10, padding: "10px 14px" }}>
      <div style={{ fontSize: 11, color: MUT }}>{label}</div>
      <div style={{ fontFamily: MONO, fontSize: 18, fontWeight: 600, color, marginTop: 4 }}>Rs.{fmt(value)}</div>
    </div>
  );

  return (
    <div style={{ background: SURF, border: `1px solid ${BORD}`, borderRadius: 16, padding: "14px 16px", marginBottom: 12 }}>
      <div style={{ fontFamily: "'Playfair Display',serif", fontSize: 15, fontWeight: 700, color: TXT }}>Stock Alert</div>
      <div style={{ fontSize: 11, color: MUT, marginBottom: 12 }}>
       {outlet} · last sale {data?.refDate || "-"} · window: {WINDOW_DAYS} days to that date
      </div>

      {error && <div style={{ fontSize: 12, color: RED, marginBottom: 10 }}>Stock alert could not be loaded ({error}).</div>}
      {loading && !data && <div style={{ fontSize: 12, color: MUT }}>Loading stock…</div>}

      {data && (
        <>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
            <Panel title={`Items running low (${data.low.length})`} color={AMB}>
              <Lines
                rows={data.low.slice(0, TOP_N)}
                head={["Item", "Stock", "Sold 30d"]}
                cols={[r => r.name, r => r2(r.qty), r => r2(r.sold)]}
                empty="No items running low."
              />
            </Panel>

            <Panel title={`Unsold stock (${data.unsold.length} items)`} color={RED}>
            <div style={{ maxHeight: 320, overflowY: "auto" }}>
                <Lines
                  rows={data.unsold}
                  head={["Item", "Stock", "Value (Rs)"]}
                  cols={[r => r.name, r => r2(r.qty), r => fmt(r.value)]}
                  empty="No unsold stock."
                />
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}