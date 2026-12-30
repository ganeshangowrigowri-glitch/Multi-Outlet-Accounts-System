import { useState } from "react";
import { supabase } from "../../supabase";

const num = v => parseFloat(v) || 0;
const nextDay = d => {
  const x = new Date(d);
  x.setDate(x.getDate() + 1);
  return x.toISOString().slice(0, 10);
};

async function buildPlan(outlet, item, fromDate, opening) {
  const { data, error } = await supabase.from("sales").select("id,date,items")
    .eq("outlet_id", outlet).gte("date", fromDate).order("date");
  if (error) throw error;
  const main = (data || []).filter(s => (s.items || []).some(r => !r.isEmptyItem));
  const match = r => !r.isEmptyItem && r.code === item.code && r.supplier === item.supplier;

  const updates = [], lines = [], openings = { [fromDate]: opening };
  let open = opening;
  for (const date of [...new Set(main.map(s => s.date))]) {
    const records = main.filter(s => s.date === date);
    const row = records.flatMap(s => s.items).find(match);
    if (!row) {
      lines.push({ date, missing: true });
      openings[nextDay(date)] = open;
      continue;
    }
    const balance = open + num(row.purchase) + num(row.transferIn)
      - num(row.transferOut) + num(row.returns) - num(row.sold);
    const typed = row.endStockEdited && row.endStock !== null && row.endStock !== "";
    const end = typed ? num(row.endStock) : balance;
    records.forEach(s => updates.push({
      id: s.id,
      items: s.items.map(r => match(r)
        ? { ...r, openingStock: open, endStock: end, stkSE: end - balance }
        : r),
    }));
    lines.push({ date, oldOpen: num(row.openingStock), open, sold: num(row.sold), end, diff: end - balance, typed });
    openings[nextDay(date)] = end;
    open = end;
  }
  return { updates, lines, openings };
}

export default function OpeningCarryForward({ inv, outlets, toast_ }) {
  const [outlet, setOutlet] = useState("");
  const [text, setText]     = useState("");
  const [date, setDate]     = useState("");
  const [qty, setQty]       = useState("");
  const [plan, setPlan]     = useState(null);
  const [busy, setBusy]     = useState(false);

  const label = i => `${i.code} | ${i.name} | ${i.supplier}`;
  const item = inv.find(i => label(i) === text);
  const ready = outlet && item && date && qty !== "";
  const change = set => e => { set(e.target.value); setPlan(null); };

  async function preview() {
    setBusy(true);
    try { setPlan(await buildPlan(outlet, item, date, num(qty))); }
    catch (err) { toast_("Preview failed: " + err.message, "err"); }
    finally { setBusy(false); }
  }

  async function apply() {
    if (!confirm(`Apply to ${outlet}, ${item.code}, from ${date}?`)) return;
    setBusy(true);
    try {
      const fresh = await buildPlan(outlet, item, date, num(qty));
      if (JSON.stringify(fresh) !== JSON.stringify(plan)) {
        setPlan(fresh);
        toast_("Data changed. Check the new preview, then Apply again.", "err");
        return;
      }
      for (const u of fresh.updates) {
        const { data, error } = await supabase.from("sales")
          .update({ items: u.items }).eq("id", u.id).select("id");
        if (error) throw error;
        if (!data?.length) throw new Error("A sales record was not updated");
      }
      const key = `${item.code}__${item.supplier}`;
      const rows = Object.entries(fresh.openings).map(([d, q]) => (
        { outlet_id: outlet, date: d, item_code: key, qty: q, type: "main" }));
      const { error } = await supabase.from("outlet_daily_opening")
        .upsert(rows, { onConflict: "outlet_id,date,item_code,type" });
      if (error) throw error;
      toast_("Opening stock carried forward ✓");
      setPlan(null);
    } catch (err) {
      toast_("Stopped: " + err.message + ". Run Preview and Apply again.", "err");
    } finally { setBusy(false); }
  }

  return (
    <div className="card" style={{ padding: 12, marginBottom: 12 }}>
      <strong>Carry opening stock forward</strong>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <select value={outlet} onChange={change(setOutlet)}>
          <option value="">Outlet…</option>
          {outlets.map(o => <option key={o}>{o}</option>)}
        </select>
        <input list="ocf-items" value={text} onChange={change(setText)}
          placeholder="Item code or name" style={{ minWidth: 260 }} />
        <datalist id="ocf-items">
          {inv.map(i => <option key={label(i)} value={label(i)} />)}
        </datalist>
        <input type="date" value={date} onChange={change(setDate)} />
        <input type="number" value={qty} onChange={change(setQty)} placeholder="Opening qty" />
        <button className="btn btnd" disabled={!ready || busy} onClick={preview}>Preview</button>
        <button className="btn btng" disabled={!plan || busy} onClick={apply}>Apply</button>
      </div>
      {plan && (
        <table className="tbl" style={{ marginTop: 8 }}>
          <thead><tr><th>Date</th><th>Old opening</th><th>New opening</th><th>Sold</th><th>End stock</th><th>Short / Excess</th></tr></thead>
          <tbody>
            {plan.lines.length === 0 && <tr><td colSpan={6}>No saved sales from this date. Only the opening will be saved.</td></tr>}
            {plan.lines.map(l => l.missing
              ? <tr key={l.date}><td>{l.date}</td><td colSpan={5}>Item not in this day's sales (not changed)</td></tr>
              : <tr key={l.date}>
                  <td>{l.date}</td><td>{l.oldOpen}</td><td>{l.open}</td><td>{l.sold}</td>
                  <td>{l.end}{l.typed ? " (typed)" : ""}</td><td>{l.diff || "—"}</td>
                </tr>)}
          </tbody>
        </table>
      )}
    </div>
  );
}