// src/components/staff/S_AP.jsx
import { useState,useEffect, useMemo } from "react";
import { fmt, today } from "../../utils/helpers";
import {supabase} from "../../supabase";
import { I } from "../../utils/icons";
import { addAPInvoice, addAPPayment, addCashEntry, addBankEntry, addCardEntry, addGLEntry } from "../../db";


export default function S_AP({ outlet, user, toast_ }) {

  const [subTab,    setSubTab]   = useState("sup");
  const [invoices,  setInvR]     = useState([]);
  const [payments,  setPayR]     = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  useEffect(() => {
  supabase.from("ap_invoices").select("*").eq("outlet_id", outlet)
    .order("date", { ascending: false })
    .then(({ data }) => { if (data) setInvR(data); });

  supabase.from("ap_payments").select("*").eq("outlet_id", outlet)
    .order("date", { ascending: false })
    .then(({ data }) => { if (data) setPayR(data); });

  supabase.from("suppliers").select("*")
    .then(({ data }) => { if (data) setSuppliers(data); });
}, [outlet]);


 const [pf, setPf] = useState({
    date:    today(),
    supId: "",
    invDate: today(),
    invNo:   "",
    invAmt:  "",
    payType: "Bank",
    bankId:  "",
    cardId:  "",
    payAmt:      "",
    discount:    "",
    checkNo:     "",
    lateCharge:  "",
  });

    const [manualInv, setManualInv] = useState(false); // toggle: dropdown vs typed invoice no
    const [saving, setSaving] = useState(false); // guards against double-submit in savePayment
   
  // ── Transfer Goods In ledger (read only) ──
  const [trInRows,  setTrInRows]  = useState([]);
    const [trInState, setTrInState] = useState("loading");
  const [trInReload, setTrInReload] = useState(0);

  useEffect(() => {
    if (subTab !== "trin" || !outlet) return;
    let cancelled = false;
    async function load() {
      setTrInState("loading");
      setTrInRows([]);
      const all = [];
      while (true) {
        const { data, error } = await supabase
          .from("transfers").select("*")
          .eq("to_outlet_id", outlet)
          .like("notes", "type:in%")
          .order("date", { ascending: false })
          .order("id")
          .range(all.length, all.length + 999);
        if (cancelled) return;
        if (error) { console.error("Transfer In load:", error); setTrInState("error"); return; }
        if (!data.length) break;
        all.push(...data);
      }
      setTrInRows(all);
      setTrInState("ok");
    }
    load();
    return () => { cancelled = true; };
  }, [outlet, subTab, trInReload]);

// The Pay Invoice "Supplier" <select> has no blank/placeholder option, so
// the browser shows the first supplier as visually selected the instant
// the list renders — but pf.supId (React state) stays "" until staff
// actually interact with the dropdown. If a payment is saved without ever
// touching that field, supplier_id gets written blank, and the payment
// becomes invisible to the Supplier Credit Ledger (and anything else
// keyed off supplier_id) even though a supplier appeared selected on
// screen. Mirrors the "aged" default-selection fix directly above.
useEffect(() => {
  if (suppliers.length > 0 && !pf.supId) {
    setPf(p => ({ ...p, supId: suppliers[0].id }));
  }
}, [suppliers]); // eslint-disable-line react-hooks/exhaustive-deps

 const [outletBanks, setOutletBanks] = useState([]);
  useEffect(() => {
  supabase.from("bank_accounts")
    .select("*")
    .eq("outlet_id", outlet)
    .eq("active", true)
    .then(({ data }) => { if (data) setOutletBanks(data); });
}, [outlet]);

  // Visa Card settlement — reuses the same account_type="card" rows as S_Card.jsx
  const [cardAccounts, setCardAccounts] = useState([]);
  useEffect(() => {
  supabase.from("bank_accounts")
    .select("*")
    .eq("outlet_id", outlet)
    .eq("active", true)
    .eq("account_type", "card")
    .then(({ data }) => { if (data) setCardAccounts(data); });
}, [outlet]);
  // ── Invoice numbers filtered by supplier + invDate ──
  const filteredInvoices = useMemo(() => {
    return invoices.filter(inv =>
      inv.supplier_id === pf.supId &&
      inv.date  === pf.invDate
    );
  }, [invoices, pf.supId, pf.invDate]);

  function handleSupChange(supId) {
    setPf(p => ({ ...p, supId, invNo: "", invAmt: "" }));
  }
  function handleInvDateChange(invDate) {
    setPf(p => ({ ...p, invDate, invNo: "", invAmt: "" }));
  }

  // When an invoice is selected → auto-fill amount
  function handleInvNoChange(invNo) {
    if (!invNo) { setPf(p => ({ ...p, invNo: "", invAmt: "" })); return; }
    const matched = filteredInvoices.find(i => i.ref === invNo);
    const amt = matched ? (matched.amount ?? "") : "";
    setPf(p => ({ ...p, invNo, invAmt: amt !== "" ? String(amt) : "" }));
  }
async function savePayment() {
  // Guard against double-submit: if a save is already in flight (e.g. a
  // fast double-click, or the button gets clicked again before the first
  // request resolves), ignore the second call entirely — this was the
  // cause of duplicate rows in ap_payments (and therefore duplicate rows
  // in the Supplier Credit Ledger / Bank Ledger / Card Ledger) from a
  // single intended save.
  if (saving) return;
  setSaving(true);
  try {
    await savePaymentInner();
  } finally {
    setSaving(false);
  }
}

async function savePaymentInner() {
  if (!pf.invNo || !pf.payAmt) { toast_("Fill invoice no & payment amount", "err"); return; }
  if ((pf.payType === "Bank" || pf.payType === "Visa Card") && !pf.bankId) { toast_("Select a bank account", "err"); return; }
  if (pf.payType === "Visa Card" && !pf.cardId) { toast_("Select a card account", "err"); return; }
  const pa   = parseFloat(pf.payAmt)   || 0;
  const disc = parseFloat(pf.discount) || 0;
  const bankAcc = outletBanks.find(b => b.id === pf.bankId);

  // Manually-typed invoices (manualInv toggle) never existed in ap_invoices,
  // so the Supplier Credit Ledger (and Suppliers/Aged Analysis, which are
  // both driven off ap_invoices) had nothing to attach the payment to.
  // Create the missing invoice row here — guarded against duplicates so
  // repeat/partial payments to the same manual invoice don't re-insert it.
  if (manualInv) {
    const alreadyExists = invoices.some(
      inv => inv.supplier_id === pf.supId && inv.ref === pf.invNo && inv.date === pf.invDate
    );
    if (!alreadyExists) {
      await addAPInvoice(outlet, {
        date:       pf.invDate,
        supplierId: pf.supId,
        ref:        pf.invNo,
        amount:     parseFloat(pf.invAmt) || 0,
        grandTotal: parseFloat(pf.invAmt) || 0,
      });
      const { data: invData } = await supabase.from("ap_invoices").select("*")
        .eq("outlet_id", outlet).order("date", { ascending: false });
      if (invData) setInvR(invData);
    }
  }

await addAPPayment(outlet, {
  date:        pf.date,
  invoiceId:   pf.invNo,
  amount:      pa,
  method:      pf.payType,
  ref:         pf.checkNo || "",
  supplierId:  pf.supId,
  invAmt:      parseFloat(pf.invAmt) || 0,
  discount:    disc,
  lateCharge:  parseFloat(pf.lateCharge) || 0,
  bankName:    bankAcc?.bank || "",
  accountNo:   bankAcc?.account_no || "",
});
if (pf.payType === "Cash") {
    await addCashEntry(outlet, {
      date: pf.date,
      description: `AP Payment ${pf.supId} ${pf.invNo}`,
      type: "out", debit: 0, credit: pa,
    });
  }
  if (pf.payType === "Bank") {
    await addBankEntry(outlet, {
      date: pf.date,
      bankId: pf.bankId,
      description: `AP Payment ${pf.supId} ${pf.invNo}`,
      checkNo: pf.checkNo,
      type: "out", debit: 0, credit: pa,
    });
  }
if (pf.payType === "Visa Card") {
    // Card Settlement Ledger → Debit only. No Bank Ledger entry for Visa Card payments.
    await addCardEntry(outlet, {
      date: pf.date,
      cardId: pf.cardId,
      description: `AP Payment ${pf.supId} ${pf.invNo}`,
      txnType: "payment",
      debit: pa, credit: 0,
    });
  }

  await addGLEntry(outlet, {
    date: pf.date,
    account_id: "2000",
    description: `AP Payment ${pf.supId}`,
    debit: pa, credit: 0, source: "ap_payment",
  });

  // Refresh payments
  const { data } = await supabase.from("ap_payments")
    .select("*").eq("outlet_id", outlet)
    .order("date", { ascending: false });
  if (data) setPayR(data);

  toast_("Payment saved ✓");
  setPf(p => ({ ...p, invNo: "", invAmt: "", payAmt: "", discount: "", checkNo: "", lateCharge: "", cardId: "" }));
}
  

    // ── Transfer Goods In lines ──
  const trInLines = trInRows.flatMap(t => {
    const items = (t.items || []).filter(l => l.itemCode || Number(l.stockValue));
    const total = items.reduce((a, l) => a + (Number(l.stockValue) || 0), 0);
    const account = (t.notes || "").split("account:")[1]?.split("|")[0] || "—";
    return items.map((l, i) => ({ ...l, key: `${t.id}-${i}`, date: t.date, account, total, first: i === 0 }));
  });
  const trInTotal = trInLines.reduce((a, l) => a + (Number(l.stockValue) || 0), 0);

  const bal = v => {
    const t = invoices.filter(i => i.supplier_id === v).reduce((a, i) => a + Number(i.amount), 0);
    const p = payments.filter(p => p.supplier_id === v).reduce((a, p) => a + p.amount + p.discount, 0);
    return t - p;
  };



  return (
    <>
      <div className="subtabs">
         {[["sup", "Suppliers"], ["pay", "Pay Invoice"], ["trin", "Transfer Goods In"]].map(([id, lbl]) => (
          <button key={id} className={`subtab ${subTab === id ? "act" : ""}`} onClick={() => setSubTab(id)}>
            {lbl}
          </button>
        ))}
      </div>

      {/* ── TAB 1: Suppliers & Balance ── */}
      {subTab === "sup" && (
        <div className="card">
          <div className="chd"><h3>Suppliers & Balance</h3></div>
          <table className="tbl">
            <thead>
              <tr>
                <th>Account ID</th><th>Supplier</th>
                <th style={{ textAlign: "right" }}>Invoiced</th><th style={{ textAlign: "right" }}>Paid</th>
                <th style={{ textAlign: "right" }}>Outstanding</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map(s => {
                const b = bal(s.id);
                return (
                  <tr key={s.id}>
                    <td className="mono">{s.id}</td>
                    <td className="bold">{s.name}</td>
                    <td className="rt mono">Rs.{fmt(invoices.filter(i => i.supplier_id === s.id).reduce((a, i) => a + i.grandTotal, 0))}</td>
                    <td className="rt mono cg">Rs.{fmt(payments.filter(p => p.supplier_id === s.id).reduce((a, p) => a + p.amount + p.discount, 0))}</td>
                    <td className="rt mono bold" style={{ color: b > 0 ? "var(--red)" : "var(--grn)" }}>Rs.{fmt(b)}</td>
                    <td><span className={`badge ${b > 0 ? "ba" : "bg"}`}>{b > 0 ? "Outstanding" : "Settled"}</span></td>
                  </tr>
                );
              })}
            </tbody>
                    </table>
        </div>
      )}

      {/* ── TAB 2: Pay Invoice ── */}
      {subTab === "pay" && (
        <>
          <div className="card">
            <div className="chd"><h3>Payment to Invoice</h3></div>
            <div style={{ padding: 14 }}>
              <div className="fg">

                {/* Payment Date */}
                <div className="ff">
                  <label>Payment Date</label>
                  <input type="date" value={pf.date} onChange={e => setPf({ ...pf, date: e.target.value })} />
                </div>

                {/* Supplier — step 1 filter */}
                <div className="ff">
                  <label>Supplier</label>
                  <select value={pf.supId} onChange={e => handleSupChange(e.target.value)}>
                    {suppliers.map(s => <option key={s.id} value={s.id}>{s.id}</option>)}
                  </select>
                </div>

                {/* Invoice Date — step 2 filter */}
                <div className="ff">
                  <label>Invoice Date</label>
                  <input type="date" value={pf.invDate} onChange={e => handleInvDateChange(e.target.value)} />
                </div>

               <div className="ff">
                  <label>
                    Invoice No *{" "}
                    <button
                      type="button"
                      className="btn btnsm"
                      style={{ marginLeft: 6, padding: "1px 6px", fontSize: 10 }}
                      onClick={() => setManualInv(m => !m)}
                    >
                      {manualInv ? "Choose from list" : "Type manually"}
                    </button>
                  </label>
                  {manualInv ? (
                    <input
                      value={pf.invNo}
                      onChange={e => setPf({ ...pf, invNo: e.target.value })}
                      placeholder="Type invoice no…"
                      style={{ minWidth: 140 }}
                    />
                  ) : (
                    <select
                      value={pf.invNo}
                      onChange={e => handleInvNoChange(e.target.value)}
                      style={{ minWidth: 140 }}
                    >
                      <option value="">Select invoice…</option>
                      {filteredInvoices.map(inv => (
                        <option key={inv.id} value={inv.ref}>{inv.ref}</option>
                      ))}
                    </select>
                  )}
                  {!manualInv && filteredInvoices.length === 0 && (
                    <div style={{ fontSize: 10.5, color: "var(--mut)", marginTop: 3 }}>
                      No invoices for selected supplier &amp; date
                    </div>
                  )}
                </div>

                {/* Invoice Amount — auto-filled on selection */}
                <div className="ff">
                  <label>Invoice Amount</label>
                  <input
                    type="number"
                    value={pf.invAmt}
                    onChange={e => setPf({ ...pf, invAmt: e.target.value })}
                    placeholder="Auto-filled on selection"
                    style={{ fontWeight: pf.invNo ? 600 : undefined }}
                  />
                </div>

                 <div className="ff">
                  <label>Payment Type</label>
                  <select
                    value={pf.payType}
                    onChange={e => setPf({ ...pf, payType: e.target.value, bankId: "", cardId: "" })}
                  >
                    {["Bank", "Cash", "Visa Card"].map(t => <option key={t}>{t}</option>)}
                  </select>
                </div>
                {/* Bank Account — needed for Bank, and for Visa Card settlement */}
                {(pf.payType === "Bank" || pf.payType === "Visa Card") && (
                  <div className="ff">
                    <label>Bank Account *</label>
                    {outletBanks.length === 0 ? (
                      <div className="nbox nb-a" style={{ fontSize: 11, padding: "6px 10px" }}>
                        ⚠ No bank accounts assigned to this outlet. Ask admin to configure in Admin → Bank Master.
                      </div>
                    ) : (
                      <select
                        value={pf.bankId}
                        onChange={e => setPf({ ...pf, bankId: e.target.value })}
                        style={{ minWidth: 220 }}
                      >
                        <option value="">Select bank account…</option>
                        {outletBanks.map(b => (
                          <option key={b.id} value={b.id}>
                            {b.bank} — {b.account_no} ({b.account_name})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                {/* Card Account — only when payType === "Visa Card" */}
                {pf.payType === "Visa Card" && (
                  <div className="ff">
                    <label>Card Account *</label>
                    {cardAccounts.length === 0 ? (
                      <div className="nbox nb-a" style={{ fontSize: 11, padding: "6px 10px" }}>
                        ⚠ No card accounts set up. Ask admin to configure in Admin → Bank Master (Account Type = Card).
                      </div>
                    ) : (
                      <select
                        value={pf.cardId}
                        onChange={e => setPf({ ...pf, cardId: e.target.value })}
                        style={{ minWidth: 220 }}
                      >
                        <option value="">Select card account…</option>
                        {cardAccounts.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.bank} — {c.account_no}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                {/* Payment Amount */}
                <div className="ff">
                  <label>Payment Amount *</label>
                  <input type="number" value={pf.payAmt} onChange={e => setPf({ ...pf, payAmt: e.target.value })} />
                </div>

                {/* Discount */}
                <div className="ff">
                  <label>Discount</label>
                  <input type="number" value={pf.discount} onChange={e => setPf({ ...pf, discount: e.target.value })} />
                </div>

                {/* Check Number — always visible */}
                <div className="ff">
                  <label>Check Number</label>
                  <input
                    placeholder="e.g. 000123"
                    value={pf.checkNo}
                    onChange={e => setPf({ ...pf, checkNo: e.target.value })}
                  />
                </div>

                {/* Late Payment Charge */}
                <div className="ff">
                  <label>Late Payment Charge</label>
                  <input
                    type="number"
                    placeholder="0.00"
                    value={pf.lateCharge}
                    onChange={e => setPf({ ...pf, lateCharge: e.target.value })}
                  />
                </div>

              </div>

              {/* Totals */}
              <div className="totbox">
                <div className="totr"><span className="totl">Invoice Amount</span><span className="totv">Rs.{fmt(pf.invAmt || 0)}</span></div>
                <div className="totr"><span className="totl">Payment</span><span className="totv cg">- Rs.{fmt(pf.payAmt || 0)}</span></div>
                <div className="totr"><span className="totl">Discount</span><span className="totv cg">- Rs.{fmt(pf.discount || 0)}</span></div>
                {(parseFloat(pf.lateCharge) > 0) && (
                  <div className="totr"><span className="totl">Late Payment Charge</span><span className="totv cr">+ Rs.{fmt(pf.lateCharge || 0)}</span></div>
                )}
                <div className="totr grand">
                  <span>Balance Due</span>
                  <span className="totv" style={{
                    color: (parseFloat(pf.invAmt)||0)-(parseFloat(pf.payAmt)||0)-(parseFloat(pf.discount)||0)+(parseFloat(pf.lateCharge)||0) > 0
                      ? "var(--red)" : "var(--grn)",
                  }}>
                    Rs.{fmt((parseFloat(pf.invAmt)||0)-(parseFloat(pf.payAmt)||0)-(parseFloat(pf.discount)||0)+(parseFloat(pf.lateCharge)||0))}
                  </span>
                </div>
              </div>

              {pf.payType === "Cash" && (
                <div className="nbox nb-a" style={{ marginTop: 8 }}>⚠ Cash payment will auto-deduct from In Hand Cash.</div>
              )}

              {pf.payType === "Visa Card" && (
                <div className="nbox nb-a" style={{ marginTop: 8 }}>💳 Visa Card payment posts to Card Settlement (Debit).</div>
              )}

              {pf.payType === "Bank" && pf.bankId && (() => {
                const b = outletBanks.find(x => x.id === pf.bankId);
                return b ? (
                  <div className="nbox nb-b" style={{ marginTop: 8, fontSize: 11.5 }}>
                    🏦 Payment via <strong>{b.bank}</strong> — A/C {b.accountNo} · {b.branch}
                  </div>
                ) : null;
              })()}
              <button className="btn btng" style={{ marginTop: 12 }} onClick={savePayment} disabled={saving}>
                {saving ? "Saving…" : <>{I.check} Save Payment</>}
              </button>
            </div>
          </div>

        </>
      )}
      {/* ── TAB 3: Transfer Goods In ── */}
            {subTab === "trin" && (
        <div className="card trin-print">
          <style>{`
            @media print {
              .trin-print .chd,
              .trin-print .chd * { background: #fff !important; color: #000 !important; }
            }
          `}</style>
          <div className="chd">
            <div>
              <h3>Transfer Goods In — Ledger</h3>
              <p>From Purchase → Transfer Goods → Transfer In</p>
            </div>
            <div className="no-print" style={{ display: "flex", gap: 8 }}>
              <button className="btn btnd btnsm" disabled={trInState === "loading"}
                onClick={() => setTrInReload(n => n + 1)}>
                ↻ Refresh
              </button>
              <button className="btn btnd btnsm" onClick={() => window.print()}>
                {I.print} Print
              </button>
            </div>
          </div>
          {trInState === "loading" && <div className="empty">Loading…</div>}
          {trInState === "error" && <div className="empty">Could not load Transfer In data. Check the internet and open this tab again.</div>}
          {trInState === "ok" && (
            <div style={{ overflowX: "auto" }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Date</th><th>From / Note</th><th>Item Code</th><th>Description</th><th>Type</th>
                     <th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Unit Cost</th>
                    <th style={{ textAlign: "right" }}>Stock Value</th><th style={{ textAlign: "right" }}>Transfer Total</th>
                  </tr>
                </thead>
                <tbody>
                  {trInLines.length === 0 && (
                    <tr><td colSpan={9}><div className="empty">No Transfer In entries.</div></td></tr>
                  )}
                  {trInLines.map(l => (
                    <tr key={l.key}>
                      <td className="mono">{l.date}</td>
                      <td className="mono">{l.account}</td>
                      <td className="mono">{l.itemCode}</td>
                      <td>{l.itemName}</td>
                      <td>{l.type}</td>
                      <td className="rt mono">{l.qty}</td>
                      <td className="rt mono">Rs.{fmt(l.unitCost || 0)}</td>
                      <td className="rt mono">Rs.{fmt(l.stockValue || 0)}</td>
                      <td className="rt mono bold">{l.first ? `Rs.${fmt(l.total)}` : ""}</td>
                    </tr>
                  ))}
                  <tr style={{ background: "var(--s3)", borderTop: "2px solid var(--bdr)" }}>
                    <td colSpan={8} style={{ textAlign: "right", fontWeight: 700 }}>Total Transfer In:</td>
                    <td className="rt mono bold cg">Rs.{fmt(trInTotal)}</td>
                  </tr>
                </tbody>
               </table>
            </div>
          )}
        </div>
      )}
    </>
  );
}