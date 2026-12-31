import { useState, useEffect } from "react";
import Reports from "./components/Reports";
import { I } from "./utils/icons";
import { OUTLETS, COA_DEF, uid, today, oKey } from "./data/seeds";
import { initOutletSeeds, loadOutletOverridesFromDB, resolveOutletPrice } from "./components/admin/InventoryAdmin";
import AdminDashboard from "./components/admin/AdminDashboard";
import Toast from "./components/shared/Toast";
import Ledger from "./components/shared/Ledger";
import ChartOfAccounts from "./components/ChartOfAccounts";
import S_Dashboard from "./components/staff/S_Dashboard";
import S_AR from "./components/staff/S_AR";
import S_AP from "./components/staff/S_AP";
import S_Inventory from "./components/staff/S_Inventory";
import S_Purchase from "./components/staff/S_Purchase";
import S_Expenses from "./components/staff/S_Expenses";
import S_Bank from "./components/staff/S_Bank";
import S_Card from "./components/staff/S_Card";
import S_Capital from "./components/staff/S_Capital";
import S_PositionTabs from "./components/staff/S_PositionTabs";
import S_Crates from "./components/staff/S_Crates";
import "../src/styles/global.css";
import { supabase } from "./supabase";
import {
  getCOA,
  getCashLedger, addCashEntry, addCashEntryOnce, deleteCashEntryByRef, getCashBF, getCashBFDate, setCashBF,
  getCashDaySheetBalance, setCashDaySheetBalance,
  addGLEntry, getGL,
  getAdminCount, createAdmin, verifyAdminLogin, signInAdminAuth,
  getUsernameOutlets, verifyClerkLogin, signInClerkAuth, getClerkProfile,
    getSales, getSalesRange, getInventoryMaster,
  getPositionLedger, addPositionEntry, deletePositionEntry, POSITION_CATEGORIES,
} from "./db";
const fmt = n => Number(n||0).toLocaleString("en-LK",{minimumFractionDigits:2,maximumFractionDigits:2});

// ═══════════════════════════════════════════
// LOGIN
// ═══════════════════════════════════════════
function LoginScreen({ onLogin }) {
  const [tab,      setTab]    = useState("admin");
  const [form,     setForm]   = useState({ outlet:"", username:"", password:"" });
  const [showPw,   setShowPw] = useState(false);
  const [err,      setErr]    = useState("");
  const [clerkOutlets, setClerkOutlets] = useState([]);
  const [loading,  setLoading] = useState(false);

  // First-run setup: if no admin account exists yet, offer to create one
  // instead of showing the (now removed) hardcoded admin/admin123 login.
  const [needsBootstrap, setNeedsBootstrap] = useState(null); // null = checking
  const [bsForm, setBsForm] = useState({ username: "", password: "", confirm: "" });
  const [bsErr, setBsErr] = useState("");
  const [bsLoading, setBsLoading] = useState(false);

  useEffect(() => {
    getAdminCount().then(n => setNeedsBootstrap(n === 0));
  }, []);

  async function submitBootstrap() {
    setBsErr("");
    const u = bsForm.username.trim();
    if (!u) { setBsErr("Choose a username."); return; }
    if (bsForm.password.length < 8) { setBsErr("Password must be at least 8 characters."); return; }
    if (bsForm.password !== bsForm.confirm) { setBsErr("Passwords don't match."); return; }
    setBsLoading(true);
    const ok = await createAdmin(u, bsForm.password);
    setBsLoading(false);
    if (ok) { setNeedsBootstrap(false); setTab("admin"); }
    else setBsErr("Could not create admin account — check your connection and try again.");
  }

 async function submit() {
    setErr("");
    setLoading(true);
    const u = (form.username||"").trim().toLowerCase();
    const p = (form.password||"").trim();
     if (tab === "admin") {
      
      const authEmail = `${u}@internal.myaccounts.local`;
      const session = await signInAdminAuth(authEmail, p);
      if (session) {
        onLogin({ role:"admin", username:u, authUserId: session.user.id });
      } else {
        
        const ok = await verifyAdminLogin(u, p);
        if (ok) onLogin({ role:"admin", username:u });
        else setErr("Wrong username or password.");
      }
      } else {
      if (!form.outlet) { setErr("Select your outlet first."); setLoading(false); return; }
      const authEmail = `${u}@internal.myaccounts.local`;
      const session = await signInClerkAuth(authEmail, p);
      if (session) {
        const profile = await getClerkProfile(u, form.outlet);
        if (profile) {
          onLogin({ role:"staff", ...profile, authUserId: session.user.id });
        } else {
          setErr("Signed in, but no profile found for that outlet. Contact admin.");
        }
      } else {
        const clerk = await verifyClerkLogin(u, form.outlet, p);
        if (clerk) onLogin({ role:"staff", ...clerk });
        else setErr("No match. Check outlet, username and password.");
      }
    }

      
  
    setLoading(false);
  }

  function handleUsernameChange(val) {
    setForm({ ...form, username: val, outlet: "" });
    setClerkOutlets([]);
    const u = val.trim();
    if (u) getUsernameOutlets(u).then(setClerkOutlets);
  }


  if (needsBootstrap === null) {
    return <div className="lwrap"><div className="lcard"><p style={{textAlign:"center",padding:20}}>Loading…</p></div></div>;
  }

  if (needsBootstrap) {
    return (
      <div className="lwrap">
        <div className="lcard">
          <div className="llogo">
            <div className="lmark">{I.shield}</div>
            <h1>Accounts Manager</h1>
            <p>First-time setup — create your admin account</p>
          </div>
          {bsErr && <div className="errbox">{bsErr}</div>}
          <div className="lf">
            <label>Admin Username</label>
            <div className="lfw">
              <span className="lfic">{I.user}</span>
              <input value={bsForm.username} onChange={e=>setBsForm({...bsForm,username:e.target.value})} placeholder="e.g. admin" />
            </div>
          </div>
          <div className="lf">
            <label>Password (min 8 characters)</label>
            <div className="lfw">
              <span className="lfic">{I.lock}</span>
              <input type={showPw?"text":"password"} value={bsForm.password} onChange={e=>setBsForm({...bsForm,password:e.target.value})} placeholder="••••••••" />
              <button className="eyebtn" onClick={()=>setShowPw(!showPw)}>{showPw?I.eyeOff:I.eye}</button>
            </div>
          </div>
          <div className="lf">
            <label>Confirm Password</label>
            <div className="lfw">
              <span className="lfic">{I.lock}</span>
              <input type={showPw?"text":"password"} value={bsForm.confirm} onChange={e=>setBsForm({...bsForm,confirm:e.target.value})} placeholder="••••••••" onKeyDown={e=>e.key==="Enter"&&submitBootstrap()} />
            </div>
          </div>
          <button className="btnlogin" onClick={submitBootstrap} disabled={bsLoading}>
            {bsLoading ? "Creating…" : "Create Admin Account →"}
          </button>
          <p style={{fontSize:10.5,color:"var(--mut2)",textAlign:"center",marginTop:9}}>
            This runs once. Choose a real password — there's no hardcoded fallback anymore.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="lwrap">
      <div className="lcard">
        <div className="llogo">
          <div className="lmark">{I.shield}</div>
          <h1>Accounts Manager</h1>
          <p>Multi-Outlet Financial System</p>
        </div>
        <div className="ltabs">
          <button className={`ltab ${tab==="admin"?"act":""}`} onClick={()=>{setTab("admin");setErr("");}}>Admin</button>
          <button className={`ltab ${tab==="staff"?"act":""}`} onClick={()=>{setTab("staff");setErr("");}}>Staff / Clerk</button>
        </div>
        {err && <div className="errbox">{err}</div>}

        <div className="lf">
          <label>Username</label>
          <div className="lfw">
            <span className="lfic">{I.user}</span>
            <input value={form.username}
              onChange={e => tab==="staff" ? handleUsernameChange(e.target.value) : setForm({...form,username:e.target.value})}
              placeholder={tab==="admin"?"admin":"username"}
              onKeyDown={e=>e.key==="Enter"&&submit()}/>
          </div>
        </div>

        <div className="lf">
          <label>Password</label>
          <div className="lfw">
            <span className="lfic">{I.lock}</span>
            <input type={showPw?"text":"password"} value={form.password}
              onChange={e=>setForm({...form,password:e.target.value})}
              placeholder="••••••••"
              onKeyDown={e=>e.key==="Enter"&&submit()}/>
            <button className="eyebtn" onClick={()=>setShowPw(!showPw)}>{showPw?I.eyeOff:I.eye}</button>
          </div>
        </div>

        {tab==="staff" && (
          <div className="lf">
            <label>Select Outlet</label>
            <div className="lfw">
              <span className="lfic">{I.bldg}</span>
              <select value={form.outlet} onChange={e=>setForm({...form,outlet:e.target.value})}>
                <option value="">
                  {form.username.trim()
                    ? clerkOutlets.length > 0
                      ? "Select your outlet…"
                      : "Enter username first / no outlets assigned"
                    : "Enter username above first…"}
                </option>
                {clerkOutlets.map(o=><option key={o}>{o}</option>)}
              </select>
            </div>
            {form.username.trim() && clerkOutlets.length === 0 && (
              <div style={{fontSize:10.5,color:"var(--mut2)",marginTop:3}}>
                No outlets found — check username or ask admin.
              </div>
            )}
          </div>
        )}

        <button className="btnlogin" onClick={submit} disabled={loading}>
          {loading ? "Signing in…" : "Sign In →"}
        </button>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════
// GENERAL LEDGER (staff)
// ═══════════════════════════════════════════
function S_GL({ outlet }) {
  const [accounts, setAccounts] = useState([]);
  const [selAcc,   setSelAcc]   = useState("1001");
  const [gl,       setGL]       = useState([]);

  useEffect(() => { getCOA().then(setAccounts); }, []);
  useEffect(() => {
    getGL(outlet).then(rows => setGL(rows.filter(e => e.account_id === selAcc)));
  }, [outlet, selAcc]);

  const acc = accounts.find(a => a.id === selAcc);
  let runBal = 0;

  return (<>
    <div style={{display:"flex",gap:9,alignItems:"center",marginBottom:12,flexWrap:"wrap"}}>
      <label style={{fontSize:11,fontWeight:600,color:"var(--mut)"}}>Account:</label>
      <select style={{padding:"6px 10px",background:"var(--s2)",border:"1px solid var(--bdr)",borderRadius:6,fontSize:12.5,color:"var(--txt)",outline:"none",width:300}}
        value={selAcc} onChange={e=>setSelAcc(e.target.value)}>
        {accounts.map(a=><option key={a.id} value={a.id}>{a.id} — {a.name}</option>)}
      </select>
      {acc&&<span className={`badge ${acc.stmt==="P&L"?"bb":"ba"}`}>{acc.type}</span>}
      <button className="btn btnd btnsm no-print" onClick={()=>window.print()}>{I.print} Print</button>
    </div>
    <div className="card">
      <div className="chd">
        <div><h3>{selAcc} — {acc?.name||"Account"}</h3><p>General Ledger</p></div>
      </div>
      <div style={{padding:12}}>
        <div className="lhd"><div className="lhc">Date</div><div className="lhc">Description</div><div className="lhc rt">Debit</div><div className="lhc rt">Credit</div><div className="lhc rt">Balance</div></div>
        <div className="lrow lbf"><div className="lc mono">{today()}</div><div className="lc">Balance B/F</div><div className="lc"/><div className="lc"/><div className="lc lbal">Rs.0.00</div></div>
        {gl.length===0&&<div className="empty">No entries for this account.</div>}
        {gl.map(e=>{
          runBal+=(e.debit||0)-(e.credit||0);
          return <div className="lrow" key={e.id}>
            <div className="lc mono">{e.date}</div>
            <div className="lc">{e.description}</div>
            <div className="lc lin">{e.debit?`Rs.${fmt(e.debit)}`:""}</div>
            <div className="lc lout">{e.credit?`Rs.${fmt(e.credit)}`:""}</div>
            <div className="lc lbal">Rs.{fmt(runBal)}</div>
          </div>;
        })}
        <div className="lrow lcd"><div className="lc mono">{today()}</div><div className="lc">Balance C/D</div><div className="lc"/><div className="lc"/><div className="lc lbal cg">Rs.{fmt(runBal)}</div></div>
      </div>
    </div>
  </>);
}

// ═══════════════════════════════════════════
// CASH LEDGER (staff)
// ═══════════════════════════════════════════
 function S_Cash({ outlet, toast_, active }) {
  const [ledger,  setL]    = useState([]);
  const [bfBal,   setBF]   = useState(0);
  const [bfDate,  setBFD]  = useState(today());
  const [manDate, setMD]   = useState(today());
  const [manDesc, setMDesc]= useState("");
  const [manType, setMT]   = useState("in");
  const [manAmt,  setMA]   = useState("");
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo,   setFilterTo]   = useState("");
  const [cashTab, setCashTab] = useState("ledger"); // NEW — Stock/Excess Tab 2

    // Editor state for the "Opening Balance (B/F)" card. Kept separate from
  // bfBal/bfDate (the books' opening B/F used by the balance calculations),
  // so browsing/editing a month never changes Cash Balance or Balance C/D.
   const [bfEditAmt,  setBfEditAmt]  = useState("0");
  const [bfEditDate, setBfEditDate] = useState(today());
  const [fromMonthBF, setFromMonthBF] = useState(null); // saved B/F of the "From Date" month (null = none)
  const [bfVersion,   setBfVersion]   = useState(0);    // bumps after Set so the ledger re-reads it

  const loadBaseBF = () =>
    Promise.all([getCashBF(outlet), getCashBFDate(outlet)]).then(([b, d]) => {
      setBF(b); setBFD(d || today()); setBfEditDate(d || today());
    });

    useEffect(() => {
    getCashLedger(outlet).then(setL);
    loadBaseBF();
  }, [outlet]);

  // Reload ledger rows only. If it fails, keep the rows already on screen.
  const [refreshing, setRefreshing] = useState(false);

  async function refreshLedger(showMsg) {
    setRefreshing(true);
    const { data, error } = await supabase
      .from("cash_ledger").select("*").eq("outlet_id", outlet).order("date");
    setRefreshing(false);
    if (error) { toast_("Refresh failed — check connection", "err"); return; }
    setL(data || []);
    if (showMsg) toast_("Ledger refreshed ✓");
  }

  // Auto refresh every time In Hand Cash is opened
  useEffect(() => {
    if (active) refreshLedger(false);
  }, [active]);

  // Load the B/F saved for the selected month (0 if none).
  useEffect(() => {
    if (!bfEditDate) return;
    let cancelled = false;
    getCashBF(outlet, bfEditDate.slice(0, 7)).then(v => { if (!cancelled) setBfEditAmt(String(v)); });
       return () => { cancelled = true; };
  }, [outlet, bfEditDate]);

  // B/F saved for the month of the ledger's "From Date" (used for the opening row)
  useEffect(() => {
    if (!filterFrom) { setFromMonthBF(null); return; }
    let cancelled = false;
    getCashBF(outlet, filterFrom.slice(0, 7)).then(v => {
      if (!cancelled) setFromMonthBF(Number(v) ? Number(v) : null);
    });
    return () => { cancelled = true; };
  }, [outlet, filterFrom, bfVersion]);

  async function saveBF() {
    const ok = await setCashBF(outlet, parseFloat(bfEditAmt) || 0, bfEditDate);
    if (!ok) { toast_("Failed to save B/F — check connection", "err"); return; }
    const [b, d] = await Promise.all([getCashBF(outlet), getCashBFDate(outlet)]);
       setBF(b); setBFD(d || today());
    setBfVersion(v => v + 1);
    toast_("B/F updated ✓");
  }
  async function saveManual() {
    if (!manAmt || parseFloat(manAmt)<=0) { toast_("Enter valid amount","err"); return; }
    const amt = parseFloat(manAmt);
    await addCashEntry(outlet, {
      date: manDate,
      description: manDesc || "Manual Entry",
      type: manType,
      debit:  manType==="in"  ? amt : 0,
      credit: manType==="out" ? amt : 0,
    });
    await addGLEntry(outlet, {
      date: manDate, account_id: "1001",
      description: manDesc || "Manual Entry",
      debit:  manType==="in"  ? amt : 0,
      credit: manType==="out" ? amt : 0,
      source: "manual",
    });
    const updated = await getCashLedger(outlet);
    setL(updated);
    toast_("Entry saved ✓");
    setMDesc(""); setMA("");
  }

    const dedupedLedger = (() => {
    const lastAutoIndexForDate = {};
    ledger.forEach((e, idx) => {
      if (e.description === "Daily Sale") lastAutoIndexForDate[e.date] = idx;
    });
    return ledger.filter((e, idx) =>
      e.balance_type !== "bf" &&
      e.balance_type !== "daysheet" &&
      (e.description !== "Daily Sale" || lastAutoIndexForDate[e.date] === idx)
    );
  })();
       const balance = bfBal + dedupedLedger.reduce((a,t) => a + (t.debit||0) - (t.credit||0), 0);
    // Top-card balance: restart from the latest Day Sheet count (same rule as the ledger)

  // Date-range filter for the ledger view only — does not affect Cash Balance above.
  const rangedLedger = dedupedLedger.filter(e =>
    (!filterFrom || e.date >= filterFrom) && (!filterTo || e.date <= filterTo)
  );
  // Fold any entries dated before "From" into the opening balance shown,
  // so the running balance in the filtered view stays correct.
  // Staff-entered Day Sheet Balances (one per date, ascending)
  const daySheetRows = ledger
    .filter(e => e.balance_type === "daysheet")
    .map(e => ({ date: e.date, amt: (Number(e.debit)||0) - (Number(e.credit)||0) }))
    .sort((a, b) => a.date.localeCompare(b.date));
      const lastDS = daySheetRows[daySheetRows.length - 1];
  const cashBalanceNow = lastDS
    ? lastDS.amt + dedupedLedger.filter(e => e.date > lastDS.date).reduce((a,t) => a + (t.debit||0) - (t.credit||0), 0)
    : balance;

  // Opening balance at the start of `date`: latest EARLIER Day Sheet wins,
  // otherwise the normal B/F behaviour.
    // B/F only applies on/after its own date; earlier periods start from 0.
  const bfFor = (date) => (!bfDate || date >= bfDate) ? (Number(bfBal) || 0) : 0;

  const openingOn = (date) => {
    const prev = [...daySheetRows].reverse().find(d => d.date < date);
    return (prev ? prev.amt : bfFor(date)) + dedupedLedger
      .filter(e => e.date < date && (!prev || e.date > prev.date))
      .reduce((a,t) => a + (t.debit||0) - (t.credit||0), 0);
  };

   const displayBF = (() => {
    if (!filterFrom) return bfBal;
    // If a B/F was saved for this month, open from it (unless a Day Sheet
    // inside the month before From Date takes over, as before).
    const monthStart = filterFrom.slice(0, 7) + "-01";
    const dsInMonthBefore = daySheetRows.some(d => d.date >= monthStart && d.date < filterFrom);
    if (fromMonthBF !== null && !dsInMonthBefore) {
      return fromMonthBF + dedupedLedger
        .filter(e => e.date >= monthStart && e.date < filterFrom)
        .reduce((a, t) => a + (t.debit || 0) - (t.credit || 0), 0);
    }
    return openingOn(filterFrom);
  })();

  // Display-only rows so the ledger's running balance restarts from the
  // Day Sheet Balance on the next day. Not used for Cash In/Out totals.
  const ledgerView = (() => {
    const out = []; let run = displayBF;
    const pending = daySheetRows.filter(d =>
      (!filterFrom || d.date >= filterFrom) && (!filterTo || d.date <= filterTo));
    const flush = (before) => {
      while (pending.length && (before === null || pending[0].date < before)) {
        const d = pending.shift();
        const adj = d.amt - run;
        if (adj) out.push({ id:`ds-adj-${d.date}`, date:d.date,
          description:"Day Sheet Different",
          debit: adj > 0 ? adj : 0, credit: adj < 0 ? -adj : 0 });
        run = d.amt;
      }
    };
     // Display order within each date:
    // Cash In  → Sales, Other Cash In
    // Cash Out → Bank, Card Settlement, Expenses, Other Cash Out
    const cashRank = (e) => {
      const txt = `${e.description || ""} ${e.ref || ""} ${e.source || ""}`.toLowerCase();
      if ((Number(e.debit) || 0) > 0) {
        return e.description === "Daily Sale" ? 0 : 1;      // Sales, then other cash in
      }
      if (txt.includes("bank"))                              return 2;
      if (txt.includes("card"))                              return 3;
      if (txt.includes("expense") || txt.includes("exp-"))   return 4;
      return 5;                                              // other cash out
    };
    const orderedLedger = [...rangedLedger].sort((a, b) =>
      a.date.localeCompare(b.date) || cashRank(a) - cashRank(b)
    );

    orderedLedger.forEach(e => { flush(e.date); out.push(e); run += (e.debit||0) - (e.credit||0); });
    flush(null);
    return out;
  })();

  // ── Cash In / Cash Out totals for the currently filtered period ──
  const cashInTotal  = rangedLedger.reduce((a, e) => a + (Number(e.debit)  || 0), 0);
  const cashOutTotal = rangedLedger.reduce((a, e) => a + (Number(e.credit) || 0), 0);
  const periodBalanceCD = displayBF + ledgerView.reduce((a,t) => a + (t.debit||0) - (t.credit||0), 0);

   // ── Day Sheet Balance: staff-entered actual cash count for one date ──
  const [daySheetDate, setDaySheetDate] = useState(today());
  const [daySheetAmt,  setDaySheetAmt]  = useState("");
    const [daySheetSaved, setDaySheetSaved] = useState(null); // null = not entered yet
  const [daySheetMonthBF, setDaySheetMonthBF] = useState(null); // saved B/F of the Day Sheet date's month

  // When the ledger shows a single date (From = To), use it as the Day Sheet date
  useEffect(() => {
    if (filterFrom && filterFrom === filterTo) setDaySheetDate(filterFrom);
  }, [filterFrom, filterTo]);

  useEffect(() => {
    if (!daySheetDate) { setDaySheetMonthBF(null); return; }
    let cancelled = false;
    getCashBF(outlet, daySheetDate.slice(0, 7)).then(v => {
      if (!cancelled) setDaySheetMonthBF(Number(v) ? Number(v) : null);
    });
    return () => { cancelled = true; };
  }, [outlet, daySheetDate, bfVersion]);

  useEffect(() => {
    getCashDaySheetBalance(outlet, daySheetDate).then(v => {
      setDaySheetSaved(v);
      setDaySheetAmt(v !== null ? String(v) : "");
    });
  }, [outlet, daySheetDate]);

  async function saveDaySheet() {
    const amt = parseFloat(daySheetAmt) || 0;
    const ok = await setCashDaySheetBalance(outlet, amt, daySheetDate);
    if (ok) { setDaySheetSaved(amt); getCashLedger(outlet).then(setL); toast_("Day Sheet Balance saved ✓"); }
    else toast_("Failed to save — check connection", "err");
  }

  // Running Balance C/D as of the Day Sheet date specifically (not the
  // From/To filter range) — this is what "Different" compares against.
  const prevDS = [...daySheetRows].reverse().find(d => d.date < daySheetDate);
const dsMonthStart = daySheetDate.slice(0, 7) + "-01";
// Month B/F applies unless a Day Sheet inside this same month (before the date) takes over
const useMonthBF = daySheetMonthBF !== null && (!prevDS || prevDS.date < dsMonthStart);
const balanceAsOfDaySheetDate = useMonthBF
  ? daySheetMonthBF + dedupedLedger
      .filter(e => e.date >= dsMonthStart && e.date <= daySheetDate)
      .reduce((a, t) => a + (t.debit || 0) - (t.credit || 0), 0)
  : (prevDS ? prevDS.amt : bfBal) + dedupedLedger
      .filter(e => e.date <= daySheetDate && (!prevDS || e.date > prevDS.date))
      .reduce((a, t) => a + (t.debit || 0) - (t.credit || 0), 0);
         return (<>
    <div className="no-print" style={{display:"flex",gap:8,marginBottom:14}}>
      <button className={`btn btnsm ${cashTab==="ledger"?"btng":"btnd"}`} onClick={()=>setCashTab("ledger")}>In Hand Cash Ledger</button>
      <button className={`btn btnsm ${cashTab==="se"?"btng":"btnd"}`} onClick={()=>setCashTab("se")}>Stock/Excess</button>
    </div>
        <div style={{display: cashTab==="se" ? "block" : "none"}}>
      <StockExcessTab outlet={outlet} toast_={toast_} ledger={ledger} bfBal={bfBal} dedupedLedger={dedupedLedger} onCashChanged={() => getCashLedger(outlet).then(setL)}/>
    </div>
    <div style={{display: cashTab==="se" ? "none" : "block"}}>
    <></>
    <div className="sg3">
      <div className="sc"><div className="sl">Account</div><div className="sv">1001</div></div>
      <div className="sc"><div className="sl">Entries</div><div className="sv">{dedupedLedger.filter(e => Number(e.debit) || Number(e.credit)).length}</div></div>
      <div className="sc"><div className="sl">Cash Balance</div><div className="sa" style={{color:cashBalanceNow>=0?"var(--grn)":"var(--red)"}}>Rs.{fmt(cashBalanceNow)}</div></div>
    </div>
    <div className="sg2">
      <div className="card">
       <div className="chd"><h3>Opening Balance (B/F)</h3></div>
        <div style={{padding:14,display:"flex",gap:8,alignItems:"flex-end"}}>
            <div className="ff" style={{marginBottom:0,flex:1}}>
            <label>Date</label>
            <input type="date" value={bfEditDate} onChange={e=>setBfEditDate(e.target.value)}/>
          </div>
          <div className="ff" style={{marginBottom:0,flex:1}}>
            <label>Balance B/F (Rs.)</label>
            <input type="number" value={bfEditAmt} onChange={e=>setBfEditAmt(e.target.value)}/>
          </div>
          <button className="btn btnd btnsm" onClick={saveBF}>{I.check} Set</button>
        </div>
      </div>
      <div className="card">
        <div className="chd"><h3>Manual Entry</h3></div>
        <div style={{padding:14}}>
          <div className="fg">
            <div className="ff"><label>Date</label><input type="date" value={manDate} onChange={e=>setMD(e.target.value)}/></div>
            <div className="ff"><label>Type</label><select value={manType} onChange={e=>setMT(e.target.value)}><option value="in">Cash In</option><option value="out">Cash Out</option></select></div>
            <div className="ff"><label>Amount</label><input type="number" value={manAmt} onChange={e=>setMA(e.target.value)}/></div>
            <div className="ff"><label>Description</label><input placeholder="e.g. Bank Deposit" value={manDesc} onChange={e=>setMDesc(e.target.value)}/></div>
          </div>
          <button className="btn btng" onClick={saveManual}>{I.check} Add Entry</button>
        </div>
      </div>
    </div>
    <div className="card cash-print-area">
  <div className="chd">
    <div><h3>In Hand Cash Ledger (1001)</h3><p>Auto-linked from Sales, Expenses, Returns</p></div>
       <div className="no-print" style={{display:"flex",gap:8}}>
      <button className="btn btnd btnsm" onClick={()=>refreshLedger(true)} disabled={refreshing}>
        {refreshing ? "Refreshing…" : "↻ Refresh"}
      </button>
      <button className="btn btnd btnsm" onClick={()=>window.print()}>{I.print} Print</button>
    </div>
  </div>
      <div className="no-print" style={{padding:"10px 14px 0",display:"flex",gap:8,alignItems:"flex-end",flexWrap:"wrap"}}>
        <div className="ff" style={{marginBottom:0}}>
          <label>From Date</label>
          <input type="date" value={filterFrom} onChange={e=>setFilterFrom(e.target.value)}/>
        </div>
        <div className="ff" style={{marginBottom:0}}>
          <label>To Date</label>
          <input type="date" value={filterTo} onChange={e=>setFilterTo(e.target.value)}/>
        </div>
        {(filterFrom || filterTo) &&
          <button className="btn btnd btnsm" onClick={()=>{setFilterFrom("");setFilterTo("");}}>Clear</button>}
      </div>
       <div style={{padding:12}}><Ledger rows={ledgerView} bfBal={displayBF} bfDate={filterFrom || bfDate} cdDate={filterTo || today()}/></div>

      {/* ── Totals + Day Sheet Balance / Different ── */}
      <div style={{ padding:"0 14px 14px" }}>
        <div className="sg3" style={{ marginBottom:14 }}>
          <div className="sc"><div className="sl">Cash In Total</div><div className="sa cg">Rs.{fmt(cashInTotal)}</div></div>
          <div className="sc"><div className="sl">Cash Out Total</div><div className="sa cr">Rs.{fmt(cashOutTotal)}</div></div>
          <div className="sc"><div className="sl">Balance C/D</div><div className="sa">Rs.{fmt(periodBalanceCD)}</div></div>
        </div>

            <div style={{ display:"flex", gap:8, alignItems:"flex-end", flexWrap:"wrap", borderTop:"1px solid var(--bdr)", paddingTop:14 }}>
            <div className="ff no-print" style={{ marginBottom:0 }}>
            <label>Day Sheet Date</label>
            <input type="date" value={daySheetDate} onChange={e=>setDaySheetDate(e.target.value)} />
          </div>
         <div className="ff no-print" style={{ marginBottom:0 }}>
          <label>Day Sheet Balance (Rs.)</label>
            <input type="number" placeholder="Enter actual cash counted" value={daySheetAmt} onChange={e=>setDaySheetAmt(e.target.value)} />
          </div>
          <button className="btn btnd btnsm no-print" onClick={saveDaySheet}>{I.check} Set</button>

          {daySheetSaved !== null && (
            <div style={{ marginLeft:"auto", display:"flex", gap:24 }}>
              <div>
                <div style={{ fontSize:9, fontWeight:700, letterSpacing:".08em", textTransform:"uppercase", color:"var(--mut)" }}>Balance C/D (as of date)</div>
                <div style={{ fontSize:15, fontWeight:700 }}>Rs.{fmt(balanceAsOfDaySheetDate)}</div>
              </div>
              <div>
                <div style={{ fontSize:9, fontWeight:700, letterSpacing:".08em", textTransform:"uppercase", color:"var(--mut)" }}>Different</div>
                <div style={{
                  fontSize:15, fontWeight:700,
                  color: (daySheetSaved - balanceAsOfDaySheetDate) < 0 ? "var(--red)"
                       : (daySheetSaved - balanceAsOfDaySheetDate) > 0 ? "var(--grn)"
                       : "var(--txt)"
                }}>
                    {(() => {
                     const d = Math.round((balanceAsOfDaySheetDate - daySheetSaved) * 100) / 100;
                     return d > 0 ? `SHORT: Rs.${fmt(d)}`
                     : d < 0 ? `EXCESS: Rs.${fmt(-d)}`
                     : `Rs.${fmt(0)}`;
                     })()}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
    </div>
  </>);
}
// ═══════════════════════════════════════════
// NEW — Stock/Excess Tab 2 (In Hand Cash window)
// ═══════════════════════════════════════════
  function StockExcessTab({ outlet, toast_, ledger, bfBal, dedupedLedger, onCashChanged }) {
  const [salesData, setSalesData] = useState([]);
  const [posEntries, setPosEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [periodFrom, setPeriodFrom] = useState(() => today().slice(0,7)+"-01");
  const [periodTo,   setPeriodTo]   = useState(today());
  const [shortBfInput, setShortBfInput]   = useState("0");
  const [excessBfInput, setExcessBfInput] = useState("0");
  const [manualForm, setManualForm] = useState({ date: today(), kind:"empty", description:"", short:"", excess:"" });
  const [savingEmpty, setSavingEmpty] = useState(false);
  const [savingBf, setSavingBf] = useState(false);
  const [savingRec, setSavingRec] = useState(false);
  const [recForm, setRecForm] = useState({ kind:"short", date: today(), amount:"" });
    // Price History lookup, so Short/Excess uses the price effective on each sale date
  const [masterInv, setMasterInv] = useState([]);
  const [ovMain, setOvMain] = useState({});
  useEffect(() => {
    getInventoryMaster().then(m => setMasterInv(m || []));
    loadOutletOverridesFromDB(outlet, false).then(o => setOvMain(o || {}));
  }, [outlet]);
  const masterByKey = {};
  masterInv.forEach(m => { masterByKey[`${m.code}__${m.supplier}`] = m; });
  const priceOnDate = (masterItem, ov, date) => {
    const base = resolveOutletPrice(masterItem, date, masterItem.unitCost, masterItem.sellingPrice);
    return resolveOutletPrice(ov, date, base.unitCost, base.sellingPrice);
  };

   function reload(silent) {
    if (!silent) setLoading(true);
    Promise.all([getSalesRange(outlet, periodFrom, periodTo), getPositionLedger(outlet, ["stock_se"])]).then(([s, p]) => {
      setSalesData(s || []); setPosEntries(p || []); setLoading(false);
    });
  }
  useEffect(() => { reload(true); }, [outlet, periodFrom, periodTo]);

  const stockSeEntries = posEntries.filter(e => e.category_group === "stock_se");
  const shortBfRow   = stockSeEntries.find(e => e.category === "short_bf"  && e.date === periodFrom);
  const excessBfRow  = stockSeEntries.find(e => e.category === "excess_bf" && e.date === periodFrom);

    useEffect(() => {
    setShortBfInput(String(shortBfRow?.amount ?? 0));
    setExcessBfInput(String(excessBfRow?.amount ?? 0));
  }, [periodFrom, shortBfRow?.amount, excessBfRow?.amount]);

     // TCR / Different entries: shown in the report and added into the totals
  const manualRows = stockSeEntries
    .filter(e => (e.category === "manual_short" || e.category === "manual_excess") && e.date >= periodFrom && e.date <= periodTo)
    .sort((a, b) => a.date.localeCompare(b.date));
  // Empty entries: shown in the Capital Sheet details only, NOT in the report totals
  const emptyRows = stockSeEntries
        .filter(e => (e.category === "empty_short" || e.category === "empty_excess" || e.category === "lastmonth_short" || e.category === "lastmonth_excess" || e.category === "others_short" || e.category === "others_excess") && e.date >= periodFrom && e.date <= periodTo)
    .sort((a, b) => a.date.localeCompare(b.date));

    // ── Source A: Inventory Short/Excess (main stock only — see report) ──
  const inventorySE = {};
  salesData.forEach(sale => {
    if (!sale.date || sale.date < periodFrom || sale.date > periodTo) return;
    (sale.items || []).forEach(r => {
      if (r.isEmptyItem) return;
      const stkSE = Number(r.stkSE) || 0;
      // price effective on the sale date (same as the Daily Sale screen); falls back to the saved price
      const mk = `${r.code}__${r.supplier}`;
      const dated = masterByKey[mk] ? priceOnDate(masterByKey[mk], ovMain[mk], sale.date) : null;
      const adminSP = dated ? (Number(dated.sellingPrice) || 0) : (Number(r.adminSellingPrice) || 0);
      const rate = Number(r.rate) || adminSP;
      const sold = parseFloat(r.sold) || 0;
           const amtSE = sold === 0 ? stkSE * adminSP : (stkSE * adminSP) + ((rate - adminSP) * sold);
      if (!amtSE) return;
      if (!inventorySE[sale.date]) inventorySE[sale.date] = { short:0, excess:0 };
      if (amtSE < 0) inventorySE[sale.date].short += Math.abs(amtSE);
      else inventorySE[sale.date].excess += amtSE;
    });
  });
  
  // ── Source B: Day Sheet Short/Excess (read-only, uses Tab 1's own data) ──
  // "Different" in Tab 1 is cumulative, so only the CHANGE since the previous
  // day-sheet date is counted; otherwise one shortfall would repeat every day.
  const daySheetSE = {};
  {
    let prevDS = null; // previous Day Sheet {date, amt} - same chain as Tab 1
    ledger.filter(e => e.balance_type === "daysheet")
      .sort((a, b) => a.date.localeCompare(b.date))
      .forEach(row => {
        const dsAmt = Number(row.debit) - Number(row.credit);
        const balanceAsOf = (prevDS ? prevDS.amt : bfBal) + dedupedLedger
          .filter(e => e.date <= row.date && (!prevDS || e.date > prevDS.date))
          .reduce((a, t) => a + (t.debit || 0) - (t.credit || 0), 0);
        // Same formula as Tab 1: Balance C/D - Day Sheet Balance
        const diff = Math.round((balanceAsOf - dsAmt) * 100) / 100;
        prevDS = { date: row.date, amt: dsAmt };
        if (row.date < periodFrom || row.date > periodTo || !diff) return;
        if (!daySheetSE[row.date]) daySheetSE[row.date] = { short:0, excess:0 };
        if (diff > 0) daySheetSE[row.date].short  += diff;   // C/D > Day Sheet → SHORT
        else          daySheetSE[row.date].excess += -diff;  // C/D < Day Sheet → EXCESS
      });
  }

    // ── Source C: Total Sales Difference (Daily Sale screen) ──
  // saved total − Σ(sold × rate). (−) → Short, (+) → Excess, on the sale's own date.
  const salesDiffSE = {};
  {
    const lastSaleByDate = {};
    salesData.forEach(sale => {
      if (!sale.date || sale.date < periodFrom || sale.date > periodTo) return;
      if (sale.total === undefined || sale.total === null || sale.total === "") return;
      const items = (sale.items || []).filter(r => !r.isEmptyItem);
      if (!items.length) return;               // skip Empty-stock sale records
      lastSaleByDate[sale.date] = sale;         // one record per date, last saved wins
    });
    Object.entries(lastSaleByDate).forEach(([date, sale]) => {
      const base = (sale.items || []).filter(r => !r.isEmptyItem)
        .reduce((a, r) => a + (parseFloat(r.sold) || 0) * (parseFloat(r.rate) || 0), 0);
      const diff = Math.round(((Number(sale.total) || 0) - base) * 100) / 100;
      if (!diff) return;
      salesDiffSE[date] = diff < 0 ? { short: -diff, excess: 0 } : { short: 0, excess: diff };
    });
  }
  // ── Manual Short Recover / Excess Recover (position_ledger, in range) ──
  const shortRecoverRows  = stockSeEntries.filter(e => e.category === "short_recover"  && e.date >= periodFrom && e.date <= periodTo);
  const excessRecoverRows = stockSeEntries.filter(e => e.category === "excess_recover" && e.date >= periodFrom && e.date <= periodTo);

  // ── Combine into one Date-ordered row set ──
   const allDates = new Set([
    ...Object.keys(inventorySE), ...Object.keys(daySheetSE), ...Object.keys(salesDiffSE),
    ...shortRecoverRows.map(e=>e.date), ...excessRecoverRows.map(e=>e.date),
  ]);
  const rows = [...allDates].sort().map(date => ({
    date,
    short:  (inventorySE[date]?.short||0)  + (daySheetSE[date]?.short||0)  + (salesDiffSE[date]?.short||0),
    excess: (inventorySE[date]?.excess||0) + (daySheetSE[date]?.excess||0) + (salesDiffSE[date]?.excess||0),
    shortRecover:  shortRecoverRows.filter(e=>e.date===date).reduce((a,e)=>a+(Number(e.amount)||0),0),
    excessRecover: excessRecoverRows.filter(e=>e.date===date).reduce((a,e)=>a+(Number(e.amount)||0),0),
  }));
  
  const manualShort  = manualRows.filter(e => e.category === "manual_short").reduce((a,e)=>a+(Number(e.amount)||0),0);
  const manualExcess = manualRows.filter(e => e.category === "manual_excess").reduce((a,e)=>a+(Number(e.amount)||0),0);
  const totalShort         = rows.reduce((a,r)=>a+r.short,0) + manualShort;
  const totalShortRecover  = rows.reduce((a,r)=>a+r.shortRecover,0);
  const totalExcess        = rows.reduce((a,r)=>a+r.excess,0) + manualExcess;
  const totalExcessRecover = rows.reduce((a,r)=>a+r.excessRecover,0);
  const shortBf  = parseFloat(shortBfInput)  || 0;
  const excessBf = parseFloat(excessBfInput) || 0;
  const shortBalanceCD  = shortBf  + totalShort  - totalShortRecover;
  const excessBalanceCD = excessBf + totalExcess - totalExcessRecover;

  async function saveBf() {
    setSavingBf(true);
    const existingShort  = stockSeEntries.find(e => e.category === "short_bf"  && e.date === periodFrom);
    const existingExcess = stockSeEntries.find(e => e.category === "excess_bf" && e.date === periodFrom);
    if (existingShort)  await deletePositionEntry(existingShort.id);
    if (existingExcess) await deletePositionEntry(existingExcess.id);
    await addPositionEntry(outlet, { date: periodFrom, categoryGroup:"stock_se", category:"short_bf",  direction:"in", amount: shortBf,  notes:"" });
    await addPositionEntry(outlet, { date: periodFrom, categoryGroup:"stock_se", category:"excess_bf", direction:"in", amount: excessBf, notes:"" });
    toast_("B/F saved ✓");
    reload(true);
    setSavingBf(false);
  }

   async function saveEmpty() {
    if (savingEmpty) return;
    const s = parseFloat(manualForm.short)  || 0;
    const x = parseFloat(manualForm.excess) || 0;
    const notes = manualForm.description.trim();
    const isEmpty = manualForm.kind === "empty";
    const isLastMonth = manualForm.kind === "lastmonth";
    if (!notes) { toast_("Enter a description","err"); return; }
    // Last Month Excess Recover allows + (add) and − (deduct); other types stay positive only
         const isOthers = manualForm.kind === "others";
    const allowSigned = isLastMonth || isEmpty || isOthers;   // + adds, − deducts
    if (allowSigned ? (s === 0 && x === 0) : (s <= 0 && x <= 0)) { toast_("Enter valid amount","err"); return; }
    setSavingEmpty(true);
    const catShort  = isLastMonth ? "lastmonth_short"  : isEmpty ? "empty_short"  : isOthers ? "others_short"  : "manual_short";
    const catExcess = isLastMonth ? "lastmonth_excess" : isEmpty ? "empty_excess" : isOthers ? "others_excess" : "manual_excess";
        const dirOf = v => (allowSigned && v < 0) ? "out" : "in";   // out = deduct, in = add
    if (allowSigned ? s !== 0 : s > 0) await addPositionEntry(outlet, { date: manualForm.date, categoryGroup:"stock_se", category: catShort,  direction: dirOf(s), amount: Math.abs(s), notes });
        if (allowSigned ? x !== 0 : x > 0) await addPositionEntry(outlet, { date: manualForm.date, categoryGroup:"stock_se", category: catExcess, direction: dirOf(x), amount: Math.abs(x), notes });
       toast_(isLastMonth ? "Last Month Excess Recover saved (Capital Sheet) ✓" : isEmpty ? "Empty entry saved (Capital Sheet) ✓" : isOthers ? "Others entry saved (Capital Sheet) ✓" : "Manual entry saved ✓");
    setManualForm(f => ({ ...f, description:"", short:"", excess:"" }));
    reload();
    setSavingEmpty(false);
}
  async function removeManual(id) {
    if (!window.confirm("Delete this manual entry?")) return;
    await deletePositionEntry(id);
    reload();
  }

   async function saveRecover() {
    if (savingRec) return;
    if (!recForm.amount || parseFloat(recForm.amount) <= 0) { toast_("Enter valid amount","err"); return; }
    setSavingRec(true);
    const amt = parseFloat(recForm.amount);
    const isShort = recForm.kind === "short";
    const label = isShort ? "BY SHORT" : "TO EXCESS";
    const recId = await addPositionEntry(outlet, {
      date: recForm.date,
      categoryGroup: "stock_se",
      category: isShort ? "short_recover" : "excess_recover",
      direction: "in",
      amount: amt,
      notes: label,
    });
    if (!recId) { toast_("Failed to save recovery — check connection","err"); setSavingRec(false); return; }
    const ref = `SE-REC-${recId}`;
    const res = await addCashEntryOnce(outlet, {
      date: recForm.date,
      description: label,
      type: isShort ? "in" : "out",
      debit:  isShort ? amt : 0,
      credit: isShort ? 0 : amt,
      ref,
    });
    if (res === "inserted") {
      await addGLEntry(outlet, {
        date: recForm.date, account_id: "1001",
        description: label,
        debit:  isShort ? amt : 0,
        credit: isShort ? 0 : amt,
        source: "stock_se_recover",
        ref,
      });
    }
    toast_("Recovery entry saved ✓");
    setRecForm(f => ({ ...f, amount:"" }));
    reload();
    if (onCashChanged) onCashChanged();
    setSavingRec(false);
  }
  async function removeEntry(id) {
    if (!window.confirm("Delete this entry?")) return;
    await deletePositionEntry(id);
    await deleteCashEntryByRef(outlet, `SE-REC-${id}`);
    reload();
    if (onCashChanged) onCashChanged();
  }

   function printReport() {
    const el = document.getElementById("se-report-print");
    if (!el) return;
    const w = window.open("", "_blank", "width=900,height=700");
    if (!w) { toast_("Allow pop-ups to print","err"); return; }
    w.document.write(
      `<!doctype html><html><head><title>Stock/Excess ${outlet} ${periodFrom} to ${periodTo}</title><style>
        :root{--s3:#eeeeee;--bdr:#bbbbbb;--bdr2:#555555;--mut:#444444;--mut2:#444444;--txt:#000000}
        *{-webkit-print-color-adjust:exact;print-color-adjust:exact;overflow:visible!important}
        body{font-family:Arial,Helvetica,sans-serif;color:#000;margin:16px}
        h3{margin:0 0 2px;font-size:16px} p{margin:0 0 10px;font-size:12px;color:#444}
        table{width:100%;border-collapse:collapse}
        button,.no-print{display:none!important}
      </style></head><body>${el.innerHTML}</body></html>`
    );
    w.document.close();
    w.focus();
    setTimeout(() => { w.print(); w.close(); }, 300);
  }

  const th = { padding:"6px 10px", fontSize:10, fontWeight:700, letterSpacing:".04em", textTransform:"uppercase", color:"var(--mut2,var(--mut))", background:"var(--s3)", borderBottom:"1px solid var(--bdr)", textAlign:"right" };
  const td = { padding:"6px 10px", fontSize:12, textAlign:"right", borderBottom:"1px solid rgba(63,63,70,.15)" };

  if (loading) return <div style={{padding:24,color:"var(--mut)"}}>Loading…</div>;

  return (<>
    <div className="card" style={{marginBottom:14}}>
      <div className="chd"><h3>Period</h3></div>
      <div style={{padding:14,display:"flex",gap:8,alignItems:"flex-end",flexWrap:"wrap"}}>
        <div className="ff" style={{marginBottom:0}}><label>Period From</label><input type="date" value={periodFrom} onChange={e=>setPeriodFrom(e.target.value)}/></div>
        <div className="ff" style={{marginBottom:0}}><label>Period To</label><input type="date" value={periodTo} onChange={e=>setPeriodTo(e.target.value)}/></div>
      </div>
      </div>

       <div className="card" style={{marginBottom:14}}>
      <div className="chd"><h3>Manual Entry</h3><p>Empty / TCR / Different Short or Excess</p></div>
      <div style={{padding:14}}>
                <div className="fg">
          <div className="ff"><label>Type</label>
           <select value={manualForm.kind} onChange={e=>setManualForm(f=>({...f,kind:e.target.value}))}>
            <option value="empty">Empty (Capital Sheet only)</option>
            <option value="lastmonth">Last Month Excess Recover (Capital Sheet only)</option>
            <option value="other">TCR (added to report)</option>
            <option value="others">Others (Capital Sheet only)</option>
            </select>
          </div>
          <div className="ff"><label>Date</label><input type="date" value={manualForm.date} onChange={e=>setManualForm(f=>({...f,date:e.target.value}))}/></div>
          <div className="ff"><label>Description</label><input placeholder="e.g. Empty short / TCR short / Different" value={manualForm.description} onChange={e=>setManualForm(f=>({...f,description:e.target.value}))}/></div>
          <div className="ff"><label>Short (Rs.)</label><input type="number" value={manualForm.short} onChange={e=>setManualForm(f=>({...f,short:e.target.value}))}/></div>
          <div className="ff"><label>Excess (Rs.)</label><input type="number" value={manualForm.excess} onChange={e=>setManualForm(f=>({...f,excess:e.target.value}))}/></div>
        </div>
        <button className="btn btng" onClick={saveEmpty} disabled={savingEmpty}>{I.check} Add Manual Entry</button>
      </div>
    </div>

    <div className="sg2">
      <div className="card">
        <div className="chd"><h3>Short B/F</h3><p>as of {periodFrom}</p></div>
        <div style={{padding:14,display:"flex",gap:8,alignItems:"flex-end"}}>
          <div className="ff" style={{marginBottom:0,flex:1}}><label>Short B/F (Rs.)</label><input type="number" value={shortBfInput} onChange={e=>setShortBfInput(e.target.value)}/></div>
          <div className="ff" style={{marginBottom:0,flex:1}}><label>Excess B/F (Rs.)</label><input type="number" value={excessBfInput} onChange={e=>setExcessBfInput(e.target.value)}/></div>
          <button className="btn btnd btnsm" onClick={saveBf} disabled={savingBf}>{I.check} Set</button>
        </div>
      </div>
      <div className="card">
        <div className="chd"><h3>Add Recovery</h3></div>
        <div style={{padding:14}}>
          <div className="fg">
            <div className="ff"><label>Type</label>
              <select value={recForm.kind} onChange={e=>setRecForm(f=>({...f,kind:e.target.value}))}>
                <option value="short">Short Recover (BY SHORT)</option>
                <option value="excess">Excess Recover (TO EXCESS)</option>
              </select>
            </div>
            <div className="ff"><label>Date</label><input type="date" value={recForm.date} onChange={e=>setRecForm(f=>({...f,date:e.target.value}))}/></div>
            <div className="ff"><label>Amount (Rs.)</label><input type="number" value={recForm.amount} onChange={e=>setRecForm(f=>({...f,amount:e.target.value}))}/></div>
          </div>
          <button className="btn btng" onClick={saveRecover} disabled={savingRec}>{I.check} {recForm.kind==="short" ? "Add Short Recover" : "Add Excess Recover"}</button>
        </div>
      </div>
    </div>

       <div className="card" id="se-report-print" style={{marginTop:14}}>
      <div className="chd">
        <div><h3>Stock/Excess</h3><p>{outlet} &nbsp;|&nbsp; {periodFrom} to {periodTo}</p></div>
        <button className="btn btnd btnsm no-print" onClick={printReport}>{I.print} Print</button>
      </div>
      <div style={{padding:12,overflowX:"auto"}}>
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
          <thead>
            <tr>
              <th style={{...th,textAlign:"left"}}>Date</th>
              <th style={th}>Short</th>
              <th style={th}>Short Recover</th>
              <th style={th}>Excess</th>
              <th style={th}>Excess Recover</th>
            </tr>
          </thead>
          <tbody>
            <tr style={{background:"var(--s3)"}}>
              <td style={{...td,textAlign:"left",fontWeight:700}}>B/F ({periodFrom})</td>
              <td style={td}>{shortBf ? fmt(shortBf) : "-"}</td>
              <td style={td}>-</td>
              <td style={td}>{excessBf ? fmt(excessBf) : "-"}</td>
              <td style={td}>-</td>
            </tr>
            {rows.length === 0 && (
              <tr><td colSpan={5} style={{padding:20,textAlign:"center",color:"var(--mut)"}}>No Short/Excess activity in this period.</td></tr>
            )}
            {rows.map(r => (
              <tr key={r.date}>
                <td style={{...td,textAlign:"left"}}>{r.date}</td>
                <td style={td}>{r.short ? fmt(r.short) : "-"}</td>
                <td style={td}>{r.shortRecover ? fmt(r.shortRecover) : "-"}</td>
                <td style={td}>{r.excess ? fmt(r.excess) : "-"}</td>
                <td style={td}>{r.excessRecover ? fmt(r.excessRecover) : "-"}</td>
              </tr>
              ))}
             {manualRows.map(e => (
              <tr key={e.id}>
                <td style={{...td,textAlign:"left"}}>
                  {e.date} · {e.notes || "Manual entry"}{" "}
                  <button className="btndel no-print" onClick={()=>removeManual(e.id)}>{I.trash}</button>
                </td>
                <td style={td}>{e.category === "manual_short" ? fmt(e.amount) : "-"}</td>
                <td style={td}>-</td>
                <td style={td}>{e.category === "manual_excess" ? fmt(e.amount) : "-"}</td>
                <td style={td}>-</td>
              </tr>
            ))}
            <tr style={{background:"var(--s3)",borderTop:"2px solid var(--bdr2)"}}>
              <td style={{...td,textAlign:"left",fontWeight:700}}>Total</td>
              <td style={{...td,fontWeight:700}}>{fmt(totalShort)}</td>
              <td style={{...td,fontWeight:700}}>{fmt(totalShortRecover)}</td>
              <td style={{...td,fontWeight:700}}>{fmt(totalExcess)}</td>
              <td style={{...td,fontWeight:700}}>{fmt(totalExcessRecover)}</td>
            </tr>
            <tr style={{background:"var(--s3)",borderTop:"2px solid var(--bdr2)"}}>
              <td style={{...td,textAlign:"left",fontWeight:700}}>Balance C/D</td>
              <td style={{...td,fontWeight:700}} colSpan={2}>Short Balance C/D: Rs.{fmt(shortBalanceCD)}</td>
              <td style={{...td,fontWeight:700}} colSpan={2}>Excess Balance C/D: Rs.{fmt(excessBalanceCD)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    {(shortRecoverRows.length > 0 || excessRecoverRows.length > 0) && (
      <div className="card" style={{marginTop:14}}>
        <div className="chd"><h3>Manual Recovery Entries</h3><p>Edit/Delete</p></div>
        <div style={{padding:12,overflowX:"auto"}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
            <thead>
              <tr><th style={{...th,textAlign:"left"}}>Date</th><th style={{...th,textAlign:"left"}}>Type</th><th style={{...th,textAlign:"left"}}>Details</th><th style={th}>Amount</th><th style={th}></th></tr>
            </thead>
            <tbody>
              {[...shortRecoverRows, ...excessRecoverRows].sort((a,b)=>a.date.localeCompare(b.date)).map(e => (
                <tr key={e.id}>
                  <td style={{...td,textAlign:"left"}}>{e.date}</td>
                  <td style={{...td,textAlign:"left"}}>{e.category==="short_recover"?"Short Recover":"Excess Recover"}</td>
                  <td style={{...td,textAlign:"left"}}>{e.notes}</td>
                  <td style={td}>{fmt(e.amount)}</td>
                            <td style={td}><button className="btndel" onClick={()=>removeEntry(e.id)}>{I.trash}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )}

    {emptyRows.length > 0 && (
      <div className="card" style={{marginTop:14}}>
        <div className="chd"><h3>Manual Entries (Empty)</h3><p>Shown in Capital Sheet only · Edit/Delete</p></div>
        <div style={{padding:12,overflowX:"auto"}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
            <thead>
              <tr><th style={{...th,textAlign:"left"}}>Date</th><th style={{...th,textAlign:"left"}}>Description</th><th style={th}>Short</th><th style={th}>Excess</th><th style={th}></th></tr>
            </thead>
            <tbody>
              {emptyRows.map(e => (
                <tr key={e.id}>
                  <td style={{...td,textAlign:"left"}}>{e.date}</td>
                  <td style={{...td,textAlign:"left"}}>{e.notes || "Empty"}</td>
                  <td style={td}>{(e.category === "empty_short" || e.category === "lastmonth_short" || e.category === "others_short") ? (e.direction === "out" ? `(${fmt(e.amount)})` : fmt(e.amount)) : "-"}</td>
                  <td style={td}>{(e.category === "empty_excess" || e.category === "lastmonth_excess" || e.category === "others_excess") ? (e.direction === "out" ? `(${fmt(e.amount)})` : fmt(e.amount)) : "-"}</td>
                  <td style={td}><button className="btndel" onClick={()=>removeManual(e.id)}>{I.trash}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )}
  </>);
}
// ═══════════════════════════════════════════
// STAFF PORTAL
// ═══════════════════════════════════════════
function StaffPortal({ user, onLogout }) {
  const outlet = user.outlet;
  const [page,        setPage]        = useState("dash");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [seen, setSeen] = useState({ dash: true });
  const keep = (id, el) => seen[id] && (
    <div style={{display: page===id ? (id==="inv"?"flex":"block") : "none", flexDirection:"column", flex: id==="inv"?1:undefined, minHeight: id==="inv"?0:undefined}}>{el}</div>
  );
  const [toast,       setToast]       = useState(null);
  const [invSubTab,   setInvSubTab]   = useState("daily");
  const [invDailyTab, setInvDailyTab] = useState("main");

  const toast_ = (msg, type="ok") => setToast({ msg, type });

  const nav = [
    { id:"dash",    label:"Dashboard",           icon:I.dash  },
    { id:"ar",      label:"Accounts Receivable",  icon:I.ar   },
    { id:"ap",      label:"Accounts Payable",     icon:I.ap   },
    { id:"inv",     label:"Stock / Inventory",    icon:I.pkg  },
    { id:"pur",     label:"Purchase",             icon:I.pur  },
    { id:"exp",     label:"Expenses",             icon:I.exp  },
    { id:"cash",    label:"In Hand Cash",         icon:I.cash },
    { id:"bank",    label:"Bank",                 icon:I.bank },
    { id:"card",    label:"Card Settlement",      icon:I.bank },
    { id:"capital", label:"Capital Ledger",       icon:I.users },
    { id:"position", label:"Other Credits / Liabilities", icon:I.users },
    { id:"reports", label:"Reports",              icon:I.print},
    { id:"coa",     label:"Chart of Accounts",    icon:I.coa  },
  ];

  const pgTitle = {
    dash:"Dashboard", ar:"Accounts Receivable", ap:"Accounts Payable",
    gl:"General Ledger", inv:"Stock / Inventory", pur:"Purchase",
    exp:"Expenses", cash:"In Hand Cash", bank:"Bank", card:"Card Settlement",
    reports:"Reports", coa:"Chart of Accounts"
  };

  return (
    <div className="shell shell--drawer" style={{display:"flex",height:"100vh",overflow:"hidden",position:"relative"}}>
      <div className={`sb-backdrop ${sidebarOpen?"visible":""}`} onClick={()=>setSidebarOpen(false)} aria-hidden="true"/>

      <aside className={`sidebar ${sidebarOpen?"open":""}`} style={{display:"flex",flexDirection:"column",height:"100%",overflow:"hidden"}}>
        <div style={{flexShrink:0}}>
          <button type="button" className="sb-close" onClick={()=>setSidebarOpen(false)} aria-label="Close menu">{I.x}</button>
          <div className="sbbrand">
            <div className="sblogo">{I.shield}</div>
            <div className="sbtxt"><h2>Accounts</h2><p>{outlet}</p></div>
          </div>
        </div>

        <nav className="sbnav" style={{flex:1,minHeight:0,overflowY:"auto",overflowX:"hidden",scrollbarWidth:"thin",scrollbarColor:"var(--s3,#2a2a45) transparent"}}>
          <div className="sbgrp">
            <span className="sbglbl">Modules</span>
            {nav.map(n=>(
              <button key={n.id} className={`ni ${page===n.id?"act":""}`}
                onClick={()=>{setPage(n.id);setSeen(s=>s[n.id]?s:{...s,[n.id]:true});setSidebarOpen(false);}}>
                {n.icon}{n.label}
              </button>
            ))}
          </div>
        </nav>

        <div style={{flexShrink:0,borderTop:"1px solid var(--s3,#2a2a45)",padding:"8px 10px",display:"flex",alignItems:"center",gap:8}}>
          <div className="uav staff" style={{width:28,height:28,fontSize:10,borderRadius:7,flexShrink:0}}>
            {user.username.slice(0,2).toUpperCase()}
          </div>
          <div style={{flex:1,minWidth:0,lineHeight:1.3}}>
            <div style={{fontSize:11.5,fontWeight:700,color:"var(--txt)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{user.username}</div>
            <div style={{fontSize:9.5,color:"var(--mut)"}}>{outlet}</div>
          </div>
          <button type="button" onClick={onLogout} title="Sign Out"
            style={{flexShrink:0,width:30,height:30,display:"flex",alignItems:"center",justifyContent:"center",background:"var(--s3,#1e1e38)",border:"1px solid var(--bdr,#2e2e50)",borderRadius:7,cursor:"pointer",color:"var(--mut)",fontSize:15,transition:"background .15s,color .15s"}}
            onMouseEnter={e=>{e.currentTarget.style.background="var(--red-dim,#3a1a1a)";e.currentTarget.style.color="var(--red,#f87171)";}}
            onMouseLeave={e=>{e.currentTarget.style.background="var(--s3,#1e1e38)";e.currentTarget.style.color="var(--mut)";}}>
            {I.logout||"⎋"}
          </button>
        </div>
      </aside>

      <div className="main" style={{display:"flex",flexDirection:"column",flex:1,minWidth:0,height:"100vh",overflow:"hidden"}}>
        <header className="topbar" style={{display:"flex",alignItems:"center",gap:0,padding:"0 12px 0 4px",minHeight:44,height:44,borderBottom:"1px solid var(--s3,#2a2a45)",background:"var(--s1,#0d0d1a)",flexShrink:0}}>
          <button type="button" className="menu-toggle" onClick={()=>setSidebarOpen(o=>!o)} aria-label="Toggle menu" style={{flexShrink:0,marginRight:6}}>{I.menu}</button>
          <span style={{fontSize:13,fontWeight:700,color:"var(--txt)",whiteSpace:"nowrap",marginRight:16,flexShrink:0}}>{pgTitle[page]}</span>

          {page==="inv" && (
            <div style={{display:"flex",alignItems:"stretch",height:"100%",gap:0}}>
               {[["daily","Daily Sale"],["status","Current Status"],["priceHistory","💰 Price History"]].map(([id,lbl])=>(
                <button key={id} onClick={()=>setInvSubTab(id)}
                  style={{height:"100%",padding:"0 14px",fontSize:12,fontWeight:600,background:"transparent",color:invSubTab===id?"var(--gld,#f59e0b)":"var(--mut)",border:"none",borderBottom:invSubTab===id?"2px solid var(--gld,#f59e0b)":"2px solid transparent",cursor:"pointer",whiteSpace:"nowrap",transition:"color .15s,border-color .15s"}}
                >{lbl}</button>
              ))}
              {invSubTab==="daily" && (<>
                <div style={{width:1,background:"var(--s3)",margin:"8px 8px"}}/>
                {[["main","📦 Main"],["empty","🧴 Empty"],["plastic","🧺 Plastic Crate"]].map(([id,lbl])=>(
                  <button key={id} onClick={()=>setInvDailyTab(id)}
                    style={{height:"100%",padding:"0 12px",fontSize:11.5,fontWeight:600,background:invDailyTab===id?"var(--s2,#1a1a30)":"transparent",color:invDailyTab===id?"var(--acc,#f59e0b)":"var(--mut2)",border:"none",borderBottom:invDailyTab===id?"2px solid var(--acc,#f59e0b)":"2px solid transparent",cursor:"pointer",whiteSpace:"nowrap",transition:"all .15s"}}
                  >{lbl}</button>
                ))}
              </>)}
            </div>
          )}

          <div style={{marginLeft:"auto",flexShrink:0,display:"flex",alignItems:"center",gap:8}}>
            <span style={{fontSize:10.5,color:"var(--mut)",background:"var(--s2)",padding:"3px 9px",borderRadius:20,border:"1px solid var(--s3)",whiteSpace:"nowrap"}}>
              {outlet} · {new Date().toLocaleDateString("en-LK",{day:"numeric",month:"short"})}
            </span>
          </div>
        </header>

        <div className="page page-content" style={{overflowY:page==="inv"?"hidden":"auto",overflowX:"hidden",padding:page==="inv"?"8px 12px 0":"16px 20px 24px",boxSizing:"border-box",...(page==="inv"?{display:"flex",flexDirection:"column",flex:1,minHeight:0}:{})}}>
          {keep("dash",     <S_Dashboard outlet={outlet} user={user}/>)}
          {keep("ar",       <S_AR outlet={outlet}/>)}
          {keep("ap",       <S_AP outlet={outlet} user={user} toast_={toast_}/>)}
          {keep("inv",      <S_Inventory outlet={outlet} user={user} toast_={toast_} subTab={invSubTab} setSubTab={setInvSubTab} dailyTab={invDailyTab} setDailyTab={setInvDailyTab}/>)}
          {keep("pur",      <S_Purchase outlet={outlet} user={user} toast_={toast_}/>)}
          {keep("exp",      <S_Expenses outlet={outlet} user={user} toast_={toast_}/>)}
          {keep("cash",     <S_Cash outlet={outlet} toast_={toast_} active={page==="cash"}/>)}
          {keep("bank",     <S_Bank outlet={outlet} toast_={toast_}/>)}
          {keep("card",     <S_Card outlet={outlet} toast_={toast_}/>)}
          {keep("capital",  <S_Capital outlet={outlet} toast_={toast_}/>)}
          {keep("position", <S_PositionTabs outlet={outlet} toast_={toast_}/>)}
          {keep("coa",      <ChartOfAccounts user={user}/>)}
          {keep("reports",  <Reports user={user}/>)}
        </div>
      </div>

      {toast && <Toast msg={toast.msg} type={toast.type} onDone={()=>setToast(null)}/>}
    </div>
  );
}

// ═══════════════════════════════════════════
// ROOT
// ═══════════════════════════════════════════
export default function App() {
  const [session, setSession] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem("session")); } catch { return null; }
  });

  function login(u)  {
    setSession(u);
    sessionStorage.setItem("session", JSON.stringify(u));
  }
  function logout()  {
    setSession(null);
    sessionStorage.removeItem("session");
  }

  return (
    <>
      {!session                && <LoginScreen onLogin={login}/>}
      {session?.role==="admin" && <AdminDashboard user={session} onLogout={logout}/>}
      {session?.role==="staff" && <StaffPortal    user={session} onLogout={logout}/>}
    </>
  );
}

