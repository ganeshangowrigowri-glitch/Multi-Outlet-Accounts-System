// src/components/staff/S_Expenses.jsx
import { useState, useEffect } from "react";
import { fmt, today, monthOf } from "../../utils/helpers";
import { I } from "../../utils/icons";
import {
  addCashEntry, addBankEntry, addCardEntry, addGLEntry,
} from "../../db";
import { supabase } from "../../supabase";

export default function S_Expenses({ outlet, user, toast_ }) {

  const [accounts, setAccounts] = useState([]);
  const expAccs  = accounts.filter(a => a.id >= "5500" && a.id <= "5999" && a.id !=="5500");
  useEffect(() => {
  supabase.from("coa_accounts").select("*").then(({ data }) => {
    if (data) setAccounts(data);
  });
}, []);

  const [date,      setDate]      = useState(today());
  const [accId,     setAccId]     = useState(expAccs[0]?.id || "5651");
  const [desc,      setDesc]      = useState("");
  const [amount,    setAmount]    = useState("");
  const [payMethod, setPayMethod] = useState("Cash");
  const [chequeNo,  setChequeNo]  = useState("");
  const [records, setRec] = useState([]);
   const [deletingId, setDeletingId] = useState(null);
    const [tab, setTab] = useState("expense");
  const [catSearch, setCatSearch] = useState("");
  useEffect(() => {
  supabase.from("expenses")
    .select("*")
    .eq("outlet_id", outlet)
    .order("date", { ascending: false })
    .then(({ data }) => { if (data) setRec(data); });
}, [outlet]);

  // ── Bank accounts assigned/allowed by Admin for this outlet ──
  // Same query shape as S_Bank.jsx's outletBanks: active, not hidden,
  // and excludes account_type = "card" (those are Card Settlement accounts).
  const [outletBanks, setOutletBanks] = useState([]);
  useEffect(() => {
    supabase.from("bank_accounts")
      .select("*")
      .eq("outlet_id", outlet)
      .eq("active", true)
      .eq("hidden", false)
      .neq("account_type", "card")
      .order("bank")
      .then(({ data }) => setOutletBanks(data || []));
  }, [outlet]);

  // ── Card Settlement accounts assigned/allowed by Admin for this outlet ──
  // Same query shape as S_Card.jsx's cardAccounts (account_type = "card").
  const [cardAccounts, setCardAccounts] = useState([]);
  useEffect(() => {
    supabase.from("bank_accounts")
      .select("*")
      .eq("outlet_id", outlet)
      .eq("active", true)
      .eq("hidden", false)
      .eq("account_type", "card")
      .order("bank")
      .then(({ data }) => setCardAccounts(data || []));
  }, [outlet]);

  // Split card accounts by network so "Visa Card" only offers Visa
  // accounts and "Amex Card" only offers Amex accounts — keeps card
  // transactions card-wise as required.
  // Admin assigns card accounts with a bank name (e.g. "Sampath Bank"), so
  // "visa" never appears in `bank`. Amex accounts are identified by "AMEX"
  // in the bank name; every other assigned card account is a Visa account.
  
  const vizaCards = cardAccounts.filter(c => !/amex/i.test(c.bank || ""));
  const amexCards = cardAccounts.filter(c => /amex/i.test(c.bank || ""));
  const [bankId, setBankId] = useState("");
  const [cardId, setCardId] = useState("");

  // Default the Bank Account field once outlet banks load / method switches to Bank.
  useEffect(() => {
    if (payMethod === "Bank" && !outletBanks.find(b => b.id === bankId)) {
      setBankId(outletBanks[0]?.id || "");
    }
  }, [payMethod, outletBanks]); // eslint-disable-line react-hooks/exhaustive-deps

  // Default the Card Account field to the right network's list once it
  // loads / method switches between Visa Card and Amex Card.
  useEffect(() => {
  
    const list = payMethod === "Viza Card" ? vizaCards : payMethod === "Amex Card" ? amexCards : [];
    if (!list.find(c => c.id === cardId)) {
      setCardId(list[0]?.id || "");
    }
  }, [payMethod, cardAccounts]); // eslint-disable-line react-hooks/exhaustive-deps

    // Category search: filters the dropdown only
  const matchCats = text => expAccs.filter(a => `${a.id} ${a.name}`.toLowerCase().includes(text.trim().toLowerCase()));
  const catMatches = matchCats(catSearch);
  function searchCategory(text) {
    setCatSearch(text);
    const found = matchCats(text);
    // keep the saved category the same as the one shown in the dropdown
    if (found.length && !found.some(a => a.id === accId)) setAccId(found[0].id);
  }

  async function submit() {
  if (!amount || parseFloat(amount) <= 0) { toast_("Enter valid amount", "err"); return; }
  if (payMethod === "Bank" && !bankId) { toast_("Select a bank account", "err"); return; }
  if (payMethod === "Viza Card" && !cardId) { toast_("Select a Viza card account", "err"); return; }
  if (payMethod === "Amex Card" && !cardId) { toast_("Select an Amex card account", "err"); return; }

  const amt = parseFloat(amount);
  const acc = accounts.find(a => a.id === accId);
    const ref = `EXP-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const baseRec = {
    ref,
    date, account_id: accId,
    description: desc, amount: amt, paid_via: payMethod,
    outlet_id: outlet
  };
  // Extra columns (bank/card/cheque reference) are only attached to the
  // expense row itself if the schema already has them — falls back to the
  // base row so this never breaks saving on an older schema. The cheque
  // number and bank/card link are always recorded on the ledger entry
  // below regardless of whether these columns exist on `expenses`.
  const extraRec = {
    ...(payMethod === "Bank" ? { bank_id: bankId } : {}),
    ...((payMethod === "Viza Card" || payMethod === "Amex Card") ? { card_id: cardId } : {}),
    ...(chequeNo ? { cheque_no: chequeNo } : {}),
  };

 let { data, error } = await supabase.from("expenses").insert([{ ...baseRec, ...extraRec }]).select();
  if (error && Object.keys(extraRec).length) {
    // Column(s) not present on this schema yet — retry with the base fields only.
    ({ data, error } = await supabase.from("expenses").insert([baseRec]).select());
  }
  if (error) { toast_("Save failed: " + error.message, "err"); return; }

  // Some schemas/RLS setups don't hand back the inserted row on select-after-insert
  // for every payment method (seen with Bank/Card rows) — fall back to the record
  // we just sent so it appears immediately instead of only after a refresh.
  const savedRec = data?.[0] || { ...baseRec, ...extraRec, id: `tmp_${Date.now()}` };
  setRec(prev => [savedRec, ...prev]);

  const payeeDesc = `Expense: ${acc?.name || accId}`;

  // Cash/Bank/Card ledger — routed by payment method, mutually exclusive
  // so an expense only ever hits ONE of Cash / Bank / Visa / Amex.
  if (payMethod === "Cash") {
    // Unchanged — In Hand Cash Ledger, Cash Out (credit) side.
    await addCashEntry(outlet, {
        date, ref, description: payeeDesc,
      type: "out", debit: 0, credit: amt,
    });
  } else if (payMethod === "Bank") {
    // Selected Bank Account only — Bank Ledger, Debit/money-out side.
    // Stored convention (see S_Bank.jsx BankLedgerView): credit = money out.
    await addBankEntry(outlet, {
      date, ref, bankId,
      description: payeeDesc,
      checkNo: chequeNo,
      type: "out", debit: 0, credit: amt,
    });
  } else if (payMethod === "Viza Card" || payMethod === "Amex Card") {
    // Selected Visa/Amex card account only — Card Settlement Ledger,
    // Debit side (same pattern as the Card → Bank transfer in S_Card.jsx,
    // which also reduces a card account's balance via debit).
    await addCardEntry(outlet, {
      date, ref, cardId,
      description: payeeDesc,
      txnType: "expense",
      debit: amt, credit: 0,
    });
  }

  // GL entry — unchanged, independent of payment method.
  await addGLEntry(outlet, {
        date, ref, account_id: accId,
    description: acc?.name || accId,
    debit: amt, credit: 0, source: "expense",
  });

  toast_("Expense saved ✓");
  setDesc(""); setAmount(""); setChequeNo("");
}

  async function deleteExpense(r) {
    // Safety: never delete by an empty ref
    if (deletingId || !r.ref?.startsWith("EXP-")) return;
    if (!window.confirm(`Delete this expense?\n${r.date} - Rs.${fmt(r.amount)} (${r.paid_via})`)) return;
    setDeletingId(r.id);
    try {
      // Ledgers first, so a failed delete stays visible and can be retried
      for (const table of ["cash_ledger", "bank_ledger", "card_ledger", "general_ledger"]) {
        const { error } = await supabase.from(table).delete().eq("outlet_id", outlet).eq("ref", r.ref);
        const { data: left, error: checkErr } = await supabase.from(table).select("id").eq("outlet_id", outlet).eq("ref", r.ref);
        if (error || checkErr || left.length) { toast_("Delete failed. Try again or contact Admin.", "err"); return; }
      }
      const { data, error } = await supabase.from("expenses").delete().eq("outlet_id", outlet).eq("ref", r.ref).select("id");
      if (error || !data?.length) { toast_("Delete failed. Try again or contact Admin.", "err"); return; }
      setRec(prev => prev.filter(x => x.ref !== r.ref));
      toast_("Expense deleted ✓");
    } finally {
      setDeletingId(null);
    }
  }
    const [sumMonth, setSumMonth] = useState(today().slice(0, 7));
  const monthRecords = records.filter(r => monthOf(r.date) === sumMonth);
  const mTotal = monthRecords.reduce((a, r) => a + r.amount, 0);
  const selectedBank = outletBanks.find(b => b.id === bankId);
  const selectedCard = cardAccounts.find(c => c.id === cardId);

 
  // PAYEMENT sheet categories. "CUSTOM" reveals a free-text field so
  // staff can still type something not on the list.
  const OCP_PRESETS = [
  "BB CASH",
  "BBB",
  "UBB",
  "DBB",
  "MR.KK LOAN",
  "UG DISCOUNT",
  "IDL DISCOUNT",
  "DCSL BEER DISCOUNT",
  "ROCKLAND DISCOUNT",
  "OTHER",
];

  const [ocpDate, setOcpDate] = useState(today());
  const [ocpType, setOcpType] = useState("drawing"); // "drawing" | "other_cash"
  const [ocpPreset, setOcpPreset] = useState(OCP_PRESETS[0]);
  const [ocpDesc, setOcpDesc] = useState("");
  const [ocpAmt,  setOcpAmt]  = useState("");
  const [ocpRecords, setOcpRecords] = useState([]);
  const [ocpViewMonth, setOcpViewMonth] = useState(today().slice(0, 7));
  const ocpMonthRecords = ocpRecords.filter(r => monthOf(r.date) === ocpViewMonth);
  const ocpTotal = ocpMonthRecords.reduce((a, r) => a + Number(r.credit), 0);
    useEffect(() => {
    Promise.all([
      supabase.from("cash_ledger").select("*").eq("outlet_id", outlet)
        .in("balance_type", ["drawing", "other_cash", "other_payment"]),
      supabase.from("bank_ledger").select("*").eq("outlet_id", outlet).like("ref", "OCP-%"),
      supabase.from("card_ledger").select("*").eq("outlet_id", outlet).like("ref", "OCP-%"),
    ]).then(([cash, bank, card]) => {
      setOcpRecords([
        ...(cash.data || []).map(r => ({ ...r, table: "cash_ledger" })),
        ...(bank.data || []).map(r => ({ ...r, table: "bank_ledger", balance_type: "drawing" })),
        ...(card.data || []).map(r => ({ ...r, table: "card_ledger", balance_type: "drawing", credit: r.debit })),
      ].sort((a, b) => String(b.date).localeCompare(String(a.date))));
    });
  }, [outlet]);
  

   
   const [ocpSaving, setOcpSaving] = useState(false);
   const [ocpMethod, setOcpMethod] = useState("Cash"); // "Cash" | "Bank" (Personal Drawing only)
      const [ocpBankId, setOcpBankId] = useState("");
   useEffect(() => {
     if (ocpMethod === "Bank" && !outletBanks.find(b => b.id === ocpBankId)) {
       setOcpBankId(outletBanks[0]?.id || "");
     }
   }, [ocpMethod, outletBanks]); // eslint-disable-line react-hooks/exhaustive-deps

   const [ocpCardId, setOcpCardId] = useState("");
   useEffect(() => {
     const list = ocpMethod === "Viza Card" ? vizaCards : ocpMethod === "Amex Card" ? amexCards : [];
     if (!list.find(c => c.id === ocpCardId)) {
       setOcpCardId(list[0]?.id || "");
     }
   }, [ocpMethod, cardAccounts]); // eslint-disable-line react-hooks/exhaustive-deps
      async function deleteOtherPayment(r) {
    if (deletingId || !r.ref?.startsWith("OCP-")) return;
    if (!window.confirm(`Delete this payment?\n${r.date} - Rs.${fmt(r.credit)} (${r.description})`)) return;
    setDeletingId(r.ref);
    try {
      const { data, error } = await supabase.from(r.table).delete()
        .eq("outlet_id", outlet).eq("ref", r.ref).select("id");
      if (error || !data?.length) { toast_("Delete failed. Try again or contact Admin.", "err"); return; }
      setOcpRecords(prev => prev.filter(x => x.ref !== r.ref));
      toast_("Payment deleted ✓");
    } finally {
      setDeletingId(null);
    }
  }
      async function submitOtherCashPayment() {
    if (ocpSaving) return;
    if (!ocpAmt || parseFloat(ocpAmt) <= 0) { toast_("Enter valid amount", "err"); return; }
    if (ocpType === "other_payment" && !ocpDesc.trim()) {
      toast_("Enter a description for this payment", "err"); return;
    }
    if (ocpType === "drawing" && ocpMethod === "Bank" && !ocpBankId) {
      toast_("Select a bank account", "err"); return;
    }
    if (ocpType === "other_cash" && ocpPreset === "OTHER" && !ocpDesc.trim()) {
      toast_("Enter a description for this payment", "err"); return;
    }
    if (ocpType === "drawing" && (ocpMethod === "Viza Card" || ocpMethod === "Amex Card") && !ocpCardId) {
      toast_("Select a card account", "err"); return;
    }
    setOcpSaving(true);
    try {
      const amt = parseFloat(ocpAmt);
      const ref = `OCP-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const label = ocpType === "drawing" ? "Personal Drawing"
        : ocpType === "other_cash" ? ocpPreset
        : "Other Payment";
      const finalDesc = ocpType === "drawing" ? (ocpDesc || label)
        : ocpType === "other_cash" ? (ocpPreset === "OTHER" ? `OTHER - ${ocpDesc.trim()}` : ocpPreset)
        : ocpDesc.trim();
      const drawingDesc = `Personal Drawing${ocpDesc ? " - " + ocpDesc : ""}`;
      let table = "cash_ledger";
      if (ocpType === "drawing" && ocpMethod === "Bank") {
        table = "bank_ledger";
        await addBankEntry(outlet, {
          date: ocpDate, ref, bankId: ocpBankId, description: drawingDesc,
          checkNo: "", type: "out", debit: 0, credit: amt,
        });
      } else if (ocpType === "drawing" && (ocpMethod === "Viza Card" || ocpMethod === "Amex Card")) {
        table = "card_ledger";
        await addCardEntry(outlet, {
          date: ocpDate, ref, cardId: ocpCardId, description: drawingDesc,
          txnType: "drawing", debit: amt, credit: 0,
        });
      } else {
        await addCashEntry(outlet, {
          date: ocpDate, ref, description: finalDesc,
          type: ocpType, debit: 0, credit: amt,
        });
      }
      setOcpRecords(prev => [{
        id: ref, ref, table, date: ocpDate, credit: amt, balance_type: ocpType,
        description: table === "cash_ledger" ? finalDesc : drawingDesc,
      }, ...prev]);
      toast_(`${label} saved ✓`);
      setOcpDesc(""); setOcpAmt("");
    } finally {
      setOcpSaving(false);
    }
  }
  
  return (
    <>
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <button className={tab === "expense" ? "btn btng" : "btn"} onClick={() => setTab("expense")}>Record Expense</button>
        <button className={tab === "other" ? "btn btng" : "btn"} onClick={() => setTab("other")}>Other Cash Payments</button>
      </div>

      {tab === "expense" && (<>
      {/* ── Record Expense ── */}
      <div className="card">
        <div className="chd"><h3>Record Expense</h3></div>
        <div style={{ padding: 14 }}>

          <div className="fg">
            <div className="ff">
              <label>Date</label>
              <input type="date" value={date} onChange={e => setDate(e.target.value)} />
            </div>
            <div className="ff">
              <label>Account / Category</label>
              <input placeholder="Search category…" value={catSearch} onChange={e => searchCategory(e.target.value)} />
              <select value={accId} onChange={e => setAccId(e.target.value)}>
                {(catMatches.length ? catMatches : expAccs.filter(a => a.id === accId)).map(a => <option key={a.id} value={a.id}>{a.id} — {a.name}</option>)}
              </select>
              {catSearch && !catMatches.length && <small>No matching category.</small>}
            </div>
            <div className="ff">
              <label>Amount (Rs.) *</label>
              <input type="number" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} />
            </div>
            <div className="ff">
              <label>Payment Method</label>
              <select value={payMethod} onChange={e => setPayMethod(e.target.value)}>
                {["Cash", "Bank", "Viza Card", "Amex Card","Pending"].map(m => <option key={m}>{m}</option>)}
              </select>
            </div>
            <div className="ff full">
              <label>Description</label>
              <input placeholder="Details…" value={desc} onChange={e => setDesc(e.target.value)} />
            </div>

            {/* ── Bank Account — Bank only, required, admin-assigned accounts only ── */}
            {payMethod === "Bank" && (
              <div className="ff">
                <label>Bank Account *</label>
                <select value={bankId} onChange={e => setBankId(e.target.value)}>
                  <option value="">Select bank account…</option>
                  {outletBanks.map(b => (
                    <option key={b.id} value={b.id}>{b.bank} — {b.account_no || b.accountNo}</option>
                  ))}
                </select>
              </div>
            )}

            {/* ── Card Account — Visa/Amex only, required, admin-assigned accounts only ── */}
              {(payMethod === "Viza Card" || payMethod === "Amex Card") && (
              <div className="ff">
                <label>{payMethod} Account *</label>
                <select value={cardId} onChange={e => setCardId(e.target.value)}>
                  <option value="">Select card account…</option>
                  {(payMethod === "Viza Card" ? vizaCards : amexCards).map(c => (
                    <option key={c.id} value={c.id}>{c.bank} — {c.account_no || c.accountNo}</option>
                  ))}
                </select>
              </div>
            )}

            {/* ── Cheque No — optional, all methods ── */}
            <div className="ff">
              <label>Cheque No</label>
              <input placeholder="Optional" value={chequeNo} onChange={e => setChequeNo(e.target.value)} />
            </div>
          </div>

          {payMethod === "Cash" && (
            <div className="nbox nb-a" style={{ marginBottom: 10 }}>
              ⚠ Cash expense will auto-deduct from In Hand Cash.
            </div>
          )}
          {payMethod === "Bank" && (
            <div className="nbox nb-a" style={{ marginBottom: 10 }}>
              ⚠ {selectedBank ? <>Will deduct from <strong>{selectedBank.bank} — {selectedBank.account_no || selectedBank.accountNo}</strong> and appear on the Debit side of its Bank Ledger.</> : "Select a bank account — the expense will deduct from that account's Bank Ledger."}
            </div>
          )}
         
           {(payMethod === "Viza Card" || payMethod === "Amex Card") && (
            <div className="nbox nb-a" style={{ marginBottom: 10 }}>
              ⚠ {selectedCard ? <>Will deduct from <strong>{selectedCard.bank} — {selectedCard.account_no || selectedCard.accountNo}</strong> and appear on the Debit side of the Card Settlement Ledger.</> : `Select a ${payMethod} account — the expense will deduct from that card's Settlement Ledger.`}
            </div>
          )}
          {payMethod === "Pending" && (
          <div className="nbox nb-a" style={{ marginBottom: 10 }}>
          ℹ Pending expenses are recorded for reporting only — no Cash, Bank, Visa, or Amex account will be deducted.
          </div>
          )}

          <button className="btn btng" onClick={submit}>{I.check} Save Expense</button>
        </div>
      </div>



        {/* ── Monthly Summary ── */}
      {records.length > 0 && (
        <div className="card">
          <div className="chd">
            <h3>Monthly Summary</h3>
            <p>Total: Rs.{fmt(mTotal)}</p>
          </div>
          <div style={{ padding: 14 }}>
            <div className="ff" style={{ maxWidth: 220, marginBottom: 10 }}>
              <label>Month</label>
             <input type="month" value={sumMonth} onChange={e => setSumMonth(e.target.value)} />
            </div>
          </div>
          <table className="tbl">
            <thead><tr><th>Date</th><th>Category</th><th>Method</th><th>Description</th><th className="rt">Amount</th><th></th></tr></thead>
            <tbody>
              {monthRecords.length === 0 && <tr><td colSpan={6}><div className="empty">No entries for this month.</div></td></tr>}
              {monthRecords.map(r => (
                <tr key={r.id}>
                  <td className="mono">{r.date}</td>
                  <td>{accounts.find(a => a.id === r.account_id)?.name || r.account_id}</td>
                  <td>{r.paid_via}</td>
                  <td>{r.description || "—"}</td>
                  <td className="rt mono cr bold">Rs.{fmt(r.amount)}</td>
                  <td>
                    {r.ref?.startsWith("EXP-") && (
                      <button className="btn btnsm" title="Delete" disabled={!!deletingId} onClick={() => deleteExpense(r)}>🗑</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </>)}

  {/* ── Other Cash Payments / Personal Drawings ── */}
      {tab === "other" && (
      <div className="card">
        <div className="chd"><h3>Other Cash Payments</h3></div>
        <div style={{ padding: 14 }}>
          <div className="fg">
            <div className="ff">
              <label>Date</label>
              <input type="date" value={ocpDate} onChange={e => setOcpDate(e.target.value)} />
             </div>
             <div className="ff">
              <label>Type</label>
             <select value={ocpType} onChange={e => setOcpType(e.target.value)}>
            <option value="drawing">Personal Drawing</option>
            <option value="other_cash">Other Cash Payment</option>
            <option value="other_payment">Other (In Hand Cash only)</option>
           </select>
              
            </div>
            {ocpType === "drawing" && (
              <div className="ff">
                <label>Method</label>
                  <select value={ocpMethod} onChange={e => setOcpMethod(e.target.value)}>
                  <option value="Cash">Cash</option>
                  <option value="Bank">Bank</option>
                  <option value="Viza Card">Viza Card</option>
                  <option value="Amex Card">Amex Card</option>
                </select>
              </div>
            )}
                        {ocpType === "drawing" && ocpMethod === "Bank" && (
              <div className="ff">
                <label>Bank Account *</label>
                <select value={ocpBankId} onChange={e => setOcpBankId(e.target.value)}>
                  <option value="">Select bank account…</option>
                     {outletBanks.map(b => (
                    <option key={b.id} value={b.id}>{b.bank} — {b.account_no || b.accountNo}</option>
                  ))}
                </select>
              </div>
            )}

            {ocpType === "drawing" && (ocpMethod === "Viza Card" || ocpMethod === "Amex Card") && (
              <div className="ff">
                <label>{ocpMethod} Account *</label>
                <select value={ocpCardId} onChange={e => setOcpCardId(e.target.value)}>
                  <option value="">Select card account…</option>
                  {(ocpMethod === "Viza Card" ? vizaCards : amexCards).map(c => (
                    <option key={c.id} value={c.id}>{c.bank} — {c.account_no || c.accountNo}</option>
                  ))}
                </select>
              </div>
            )}
            {ocpType === "other_cash" && (
              <div className="ff">
                <label>Category *</label>
                <select value={ocpPreset} onChange={e => setOcpPreset(e.target.value)}>
                  {OCP_PRESETS.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
            )}

            <div className="ff">
              <label>Amount (Rs.) *</label>
              <input type="number" placeholder="0.00" value={ocpAmt} onChange={e => setOcpAmt(e.target.value)} />
            </div>
            {/* Personal Drawing: free-text description as before.
                Other Cash Payment: free-text only shown/required when
                CUSTOM is selected in the Category dropdown above. */}
              {(ocpType === "drawing" || ocpType === "other_payment" || (ocpType === "other_cash" && ocpPreset === "OTHER")) && (
  <div className="ff full">
    <label>Description{(ocpType === "other_payment" || (ocpType === "other_cash" && ocpPreset === "OTHER")) ? " *" : ""}</label>
                <input placeholder="Details…" value={ocpDesc} onChange={e => setOcpDesc(e.target.value)} />
              </div>
            )}
          </div>
           <div className="nbox nb-a" style={{ marginBottom: 10 }}>
           {ocpType === "other_payment"
           ? "⚠ Deducts from In Hand Cash only. NOT shown in the Capital Sheet."
           : ocpType === "drawing" && ocpMethod === "Bank"
           ? "⚠ Deducts from the selected bank account and appears in the Capital Sheet."
           : ocpType === "drawing" && (ocpMethod === "Viza Card" || ocpMethod === "Amex Card")
           ? "⚠ Deducts from the selected card account's Settlement Ledger (Debit side)."
           : "⚠ Deducts from In Hand Cash and appears in the Capital Sheet (Drawings)."}
          </div>
           <button className="btn btng" onClick={submitOtherCashPayment} disabled={ocpSaving}>
                    {I.check} {ocpSaving ? "Saving…" : "Save"}
          </button> 
          <div className="ff" style={{ maxWidth: 220, marginTop: 14 }}>
            <label>Month</label>
            <input type="month" value={ocpViewMonth} onChange={e => setOcpViewMonth(e.target.value)} />
          </div>
          <p style={{ marginTop: 8 }}>Total: Rs.{fmt(ocpTotal)}</p>
        </div>
               <table className="tbl">
          <thead><tr><th>Date</th><th>Type</th><th>Description</th><th className="rt">Amount</th><th></th></tr></thead>
          <tbody>
           {ocpMonthRecords.length === 0 && <tr><td colSpan={5}><div className="empty">No entries for this month.</div></td></tr>}
            {ocpMonthRecords.map(r => (
              <tr key={`${r.table}-${r.id}`}>
                <td className="mono">{r.date}</td>
                <td>
                  <span className="badge ba">
                    {r.balance_type === "drawing" ? "Personal Drawing"
                      : r.balance_type === "other_payment" ? "Other Payment" : "Other Cash"}
                  </span>
                </td>
                <td style={{ fontSize: 11, color: "var(--mut)" }}>{r.description || "—"}</td>
                <td className="rt mono cr bold">Rs.{fmt(r.credit)}</td>
                <td>
                  {r.ref?.startsWith("OCP-") && (
                    <button className="btn btnsm" title="Delete" disabled={!!deletingId} onClick={() => deleteOtherPayment(r)}>🗑</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
      </table>
      </div>
           )}
       </>
  );
}