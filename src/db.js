import { supabase } from "./supabase";
import { hashPassword, isHashed } from "./utils/authcrypto"; 
// ─── OUTLETS ────────────────────────────────────────────────
const outletLabel = (o) => String(o?.id || o?.name || "").trim();

/** Keep your original shop list order; new outlets go at the end. */
export const sortOutletsByOrder = (names, canonicalOrder = []) => {
  const seen = new Set();
  const result = [];
  for (const n of canonicalOrder) {
    if (names.includes(n) && !seen.has(n)) { result.push(n); seen.add(n); }
  }
  for (const n of names) {
    if (!seen.has(n)) { result.push(n); seen.add(n); }
  }
  return result;
};

async function fetchOutletRows() {
  const { data, error } = await supabase.from("outlets").select("*");
  if (error) { console.error("fetchOutletRows:", error); return []; }
  return data || [];
}

async function insertOutletRow(name) {
  const id = String(name || "").trim();
  if (!id) return { ok: false, message: "Outlet name is required" };

  // Table needs id (shop code). Some schemas also require name — try both.
  const attempts = [{ id, name: id }, { id }];
  let lastError = null;
  for (const row of attempts) {
    const { error } = await supabase.from("outlets").insert(row);
    if (!error) return { ok: true };
    if (error.code === "23505") return { ok: true }; // already exists
    lastError = error;
    // Unknown column (e.g. no name column) — try next shape
    if (error.code === "PGRST204") continue;
  }
  console.error("insertOutletRow:", id, lastError);
  const msg = lastError?.message || "Could not save outlet";
  const detail = lastError?.details ? ` (${lastError.details})` : "";
  return { ok: false, message: msg + detail };
}

export const getOutlets = async (canonicalOrder = []) => {
  const rows = await fetchOutletRows();
  const names = rows.map(outletLabel).filter(Boolean);
  return sortOutletsByOrder(names, canonicalOrder);
};

export const ensureOutlets = async (fallbackNames = []) => {
  let rows = await fetchOutletRows();
  if (!rows.length && fallbackNames.length) {
    for (const n of fallbackNames) {
      await insertOutletRow(n);
    }
    rows = await fetchOutletRows();
  }
  const names = rows.map(outletLabel).filter(Boolean);
  return sortOutletsByOrder(names.length ? names : fallbackNames, fallbackNames);
};

export const addOutlet = async (name) => insertOutletRow(name);

export const deleteOutlet = async (name) => {
  const id = String(name || "").trim();
  const { error } = await supabase.from("outlets").delete().eq("id", id);
  if (error) {
    console.error("deleteOutlet:", error);
    return { ok: false, message: error.message };
  }
  return { ok: true };
};
 
// ─── CLERKS ─────────────────────────────────────────────────
export const getClerks = async () => {
  const { data, error } = await supabase.from("clerks").select("*").order("username");
  if (error) { console.error("getClerks:", error); return []; }
  return data.map(c => ({
    ...c,
    password: c.password_hash || "",
    outlets: c.outlet_ids?.length ? c.outlet_ids : (c.outlet ? [c.outlet] : []),
    outlet:  c.outlet_ids?.[0] || c.outlet || "",
  }));
};
 
export const saveClerks = async (clerks) => {
  for (const c of clerks) {
    const rawPw = c.password || c.password_hash;
    const row = {
      username:      c.username,
      password_hash: isHashed(rawPw) ? rawPw : await hashPassword(rawPw),
      designation:   c.designation,
      access:        c.access,
      outlet_ids:    Array.isArray(c.outlets) ? c.outlets : c.outlet ? [c.outlet] : [],
    };
    if (c.id && typeof c.id === "string" && c.id.length > 10) {
      await supabase.from("clerks").update(row).eq("id", c.id);
    } else {
      await supabase.from("clerks").insert(row);
    }
  }
};
 
export const addClerk = async (clerk) => {
  const { data, error } = await supabase.from("clerks").insert({
    username:      clerk.username,
    password_hash: isHashed(clerk.password) ? clerk.password : await hashPassword(clerk.password),
    designation:   clerk.designation,
    access:        clerk.access,
    outlet_ids:    Array.isArray(clerk.outlets) ? clerk.outlets : clerk.outlet ? [clerk.outlet] : [],
  }).select().single();
  if (error) { console.error("addClerk:", error); return null; }
  return data;
};
 
export const updateClerk = async (id, clerk) => {
  const { error } = await supabase.from("clerks").update({
    username:      clerk.username,
    password_hash: isHashed(clerk.password) ? clerk.password : await hashPassword(clerk.password),
    designation:   clerk.designation,
    access:        clerk.access,
    outlet_ids:    Array.isArray(clerk.outlets) ? clerk.outlets : clerk.outlet ? [clerk.outlet] : [],
  }).eq("id", id);
  if (error) console.error("updateClerk:", error);
};
 
export const deleteClerk = async (id) => {
  const { error } = await supabase.from("clerks").delete().eq("id", id);
  if (error) console.error("deleteClerk:", error);
};

// ─── ADMIN ACCOUNTS ─────────────────────────────────────────
// Replaces the old hardcoded admin/admin123 check. First-run setup:
// if app_admins has zero rows, the login screen offers to create one.
export const getAdminCount = async () => {
  const { data, error } = await supabase.rpc("admin_exists");
  if (error) { console.error("getAdminCount:", error); return 1; }
  return data ? 1 : 0;
};

export const createAdmin = async (username, password) => {
  const password_hash = await hashPassword(password);
  const { error } = await supabase.from("app_admins")
    .insert({ username: username.trim().toLowerCase(), password_hash });
  if (error) { console.error("createAdmin:", error); return false; }
  return true;
};
export const signInAdminAuth = async (email, password) => {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return null;
  return data.session;
};

export const verifyAdminLogin = async (username, password) => {
  const { data, error } = await supabase.rpc("verify_admin_login", {
    p_username: username, p_password: password,
  });
  if (error) { console.error("verifyAdminLogin:", error); return false; }
  return !!data;
};

// Safe outlet lookup for the login dropdown — returns ONLY the
// outlets for the one username typed, never a password hash and
// never the whole clerks table.
export const getUsernameOutlets = async (username) => {
  if (!username?.trim()) return [];
  const { data, error } = await supabase.rpc("get_username_outlets", {
    p_username: username,
  });
  if (error) { console.error("getUsernameOutlets:", error); return []; }
  return data || [];
};


// Real Supabase Auth sign-in for clerks — succeeds only for clerks
// already migrated via scripts/migrate-clerk-to-auth.mjs. This is
// what gives the app a genuine auth.uid() session for staff, same
// as signInAdminAuth does for admins.
export const signInClerkAuth = async (email, password) => {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return null;
  return data.session;
};

// Profile lookup for an already-authenticated clerk (real Auth session
// already proved the password) — no password check here, so this stays
// safe to call even after Phase 5 retires password_hash entirely.
export const getClerkProfile = async (username, outlet) => {
  const { data, error } = await supabase.rpc("get_clerk_profile", {
    p_username: username, p_outlet: outlet,
  });
  if (error) { console.error("getClerkProfile:", error); return null; }
  return data || null;
};

// Clerk login check runs entirely inside the database — the
// password hash never crosses the wire, and the comparison never
// happens in the browser.
export const verifyClerkLogin = async (username, outlet, password) => {
  const { data, error } = await supabase.rpc("verify_clerk_login", {
    p_username: username, p_outlet: outlet, p_password: password,
  });
  if (error) { console.error("verifyClerkLogin:", error); return null; }
  return data || null;
};
 
// ─── SUPPLIERS ──────────────────────────────────────────────
// AFTER
export const getSuppliers = async () => {
  const { data, error } = await supabase
    .from("suppliers").select("*").order("sort_order", { ascending: true });
  if (error) { console.error("getSuppliers:", error); return []; }
  return data;
}; 
// ─── CHART OF ACCOUNTS ──────────────────────────────────────
export const getCOA = async () => {
  const { data, error } = await supabase.from("coa_accounts").select("*").order("id");
  if (error) { console.error("getCOA:", error); return []; }
  return data.map(a => ({ id: a.id, name: a.name, type: a.type, stmt: a.statement }));
};
 
export const saveCOA = async (accounts) => {
  for (const a of accounts) {
    await supabase.from("coa_accounts").upsert({
      id: a.id, name: a.name, type: a.type, statement: a.stmt,
    });
  }
};
 
// ─── INVENTORY MASTER ────────────────────────────────────────
export const getInventoryMaster = async () => {
  const { data, error } = await supabase.from("inventory_master").select("*");
  if (error) { console.error("getInventoryMaster:", error); return []; }
  return data.map(i => ({
    id: i.id, code: i.code, name: i.name, type: i.type,
    description: i.description, supplier: i.supplier_id,
    unitCost: Number(i.unit_cost), sellingPrice: Number(i.selling_price),
    priceHistory: i.price_history || [],
  }));
};
 
export const saveInventoryMaster = async (items) => {
  const rows = items.map(i => ({
    id: i.id, code: i.code, name: i.name, type: i.type,
    description: i.description, supplier_id: i.supplier,
    unit_cost: i.unitCost, selling_price: i.sellingPrice,
    price_history: i.priceHistory || [],
  }));
  const { error } = await supabase.from("inventory_master").upsert(rows);
  if (error) console.error("saveInventoryMaster:", error);
};
 
// ─── OUTLET INVENTORY ────────────────────────────────────────
export const getOutletInventory = async (outlet) => {
  const { data, error } = await supabase
    .from("outlet_inventory").select("*, inventory_master(*)")
    .eq("outlet_id", outlet);
  if (error) { console.error("getOutletInventory:", error); return []; }
  return data.map(r => ({
    id:           r.item_id,
    code:         r.inventory_master.code,
    name:         r.inventory_master.name,
    type:         r.inventory_master.type,
    description:  r.inventory_master.description,
    supplier:     r.inventory_master.supplier_id,
    unitCost:     Number(r.unit_cost),
    sellingPrice: Number(r.selling_price),
    qty:          Number(r.qty),
  }));
};
 
export const saveOutletInventory = async (outlet, items) => {
  const rows = items.map(i => ({
    outlet_id:     outlet,
    item_id:       i.id,
    qty:           i.qty || 0,
    unit_cost:     i.unitCost || 0,
    selling_price: i.sellingPrice || 0,
    updated_at:    new Date().toISOString(),
  }));
  const { error } = await supabase.from("outlet_inventory").upsert(rows, {
    onConflict: "outlet_id,item_id",
  });
  if (error) console.error("saveOutletInventory:", error);
};
 
export const updateOutletInventoryQty = async (outlet, itemId, qty) => {
  const { error } = await supabase.from("outlet_inventory")
    .upsert({ outlet_id: outlet, item_id: itemId, qty, updated_at: new Date().toISOString() },
   { onConflict: "outlet_id,item_id" });
  if (error) console.error("updateOutletInventoryQty:", error);
};
// ─── OUTLET PRICE OVERRIDES (Tab 3 / Tab 4 — hide flag + date-effective pricing) ──
// item_key = "code__supplier", identical to the composite key already used
// throughout InventoryAdmin.jsx / S_Inventory.jsx, so nothing downstream changes.
export const getOutletItemFlags = async (outlet, isEmpty = false) => {
  const { data, error } = await supabase
    .from("outlet_item_flags").select("item_key,hidden")
    .eq("outlet_id", outlet).eq("is_empty", isEmpty);
  if (error) { console.error("getOutletItemFlags:", error); return {}; }
  const map = {};
  (data || []).forEach(r => { map[r.item_key] = { hidden: r.hidden }; });
  return map;
};


export const setOutletItemHidden = async (outlet, itemKey, isEmpty, hidden) => {
  const { error } = await supabase.from("outlet_item_flags").upsert({
    outlet_id: outlet, item_key: itemKey, is_empty: isEmpty,
    hidden, updated_at: new Date().toISOString(),
  }, { onConflict: "outlet_id,item_key,is_empty" });
  if (error) { console.error("setOutletItemHidden:", error); throw error; }
};
export const getOutletPriceHistory = async (outlet, isEmpty = false) => {
  const { data, error } = await supabase
    .from("outlet_price_history").select("item_key,effective_date,unit_cost,selling_price")
    .eq("outlet_id", outlet).eq("is_empty", isEmpty)
    .order("effective_date", { ascending: true });
  if (error) { console.error("getOutletPriceHistory:", error); return {}; }
  const map = {};
  (data || []).forEach(r => {
    if (!map[r.item_key]) map[r.item_key] = [];
    map[r.item_key].push({
      date: r.effective_date,
      unitCost: Number(r.unit_cost),
      sellingPrice: Number(r.selling_price),
    });
  });
  return map;
};


export const upsertOutletPrice = async (outlet, itemKey, isEmpty, effectiveDate, unitCost, sellingPrice) => {
  const { error } = await supabase.from("outlet_price_history").upsert({
    outlet_id: outlet, item_key: itemKey, is_empty: isEmpty,
    effective_date: effectiveDate, unit_cost: unitCost, selling_price: sellingPrice,
    updated_at: new Date().toISOString(),
  }, { onConflict: "outlet_id,item_key,is_empty,effective_date" });
  if (error) { console.error("upsertOutletPrice:", error); throw error; }
};

export const deleteOutletPriceOverride = async (outlet, itemKey, isEmpty) => {
  const { error: e1 } = await supabase.from("outlet_price_history").delete()
  .eq("outlet_id", outlet).eq("item_key", itemKey).eq("is_empty", isEmpty);
  if (e1) console.error("deleteOutletPriceOverride (history):", e1);
  const { error: e2 } = await supabase.from("outlet_item_flags").delete()
    .eq("outlet_id", outlet).eq("item_key", itemKey).eq("is_empty", isEmpty);
  if (e2) console.error("deleteOutletPriceOverride (flags):", e2);
};

// ─── PRICE HISTORY TAB — Stock field only (Tab 3, staff Stock/Inventory) ───
// Isolated table: this Stock value is used ONLY for the Price History
// MARGIN × STOCK = VALUE calculation. It never touches outlet_inventory,
// daily_sale, opening/closing stock, purchases, or any other stock figure.
export const getPriceHistoryStock = async (outlet) => {
  const { data, error } = await supabase
    .from("price_history_stock").select("item_key,effective_date,stock")
    .eq("outlet_id", outlet);
  if (error) { console.error("getPriceHistoryStock:", error); return {}; }
  const map = {};
  (data || []).forEach(r => { map[`${r.item_key}__${r.effective_date}`] = Number(r.stock); });
  return map;
};

export const upsertPriceHistoryStock = async (outlet, itemKey, effectiveDate, stock) => {
  const { error } = await supabase.from("price_history_stock").upsert({
    outlet_id: outlet, item_key: itemKey, effective_date: effectiveDate,
    stock, updated_at: new Date().toISOString(),
  }, { onConflict: "outlet_id,item_key,effective_date" });
  if (error) { console.error("upsertPriceHistoryStock:", error); throw error; }
};
 
// ─── SALES ──────────────────────────────────────────────────
export const getSales = async (outlet) => {
  const { data, error } = await supabase
    .from("sales").select("*").eq("outlet_id", outlet).order("date", { ascending: false });
  if (error) { console.error("getSales:", error); return []; }
  return data.map(r => ({ ...r, outlet: r.outlet_id }));
};
// Same data as getSales, but reports an error instead of an empty list
export const getSalesStrict = async (outlet) => {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { data, error } = await supabase
      .from("sales").select("*").eq("outlet_id", outlet).order("date", { ascending: false });
    if (!error) return data.map(r => ({ ...r, outlet: r.outlet_id }));
    lastError = error;
    if (attempt < 3) await new Promise(res => setTimeout(res, attempt * 2000));
  }
  throw lastError;
};
// Only the selected dates; reports an error instead of an empty list
export const getSalesRangeStrict = async (outlet, from, to) => {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { data, error } = await supabase
      .from("sales").select("*").eq("outlet_id", outlet)
      .gte("date", from).lte("date", to)
      .order("date", { ascending: false });
    if (!error) return data.map(r => ({ ...r, outlet: r.outlet_id }));
    lastError = error;
    if (attempt < 3) await new Promise(res => setTimeout(res, attempt * 2000));
  }
  throw lastError;
};

// One month of sales totals for all outlets (read only)
export const getSalesTotalsForMonth = async (month) => {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const all = [];
  while (true) {
    const { data, error } = await supabase
      .from("sales").select("id, outlet_id, date, total")
      .gte("date", `${month}-01`).lt("date", next)
      .order("id")
      .range(all.length, all.length + 999);
    if (error) throw error;
    if (!data.length) return all;
    all.push(...data);
  }
}
export const getSalesRange = async (outlet, from, to) => {
  let q = supabase.from("sales").select("*").eq("outlet_id", outlet).order("date", { ascending: false });
  if (from) q = q.gte("date", from);
  if (to)   q = q.lte("date", to);
  const { data, error } = await q;
  if (error) { console.error("getSalesRange:", error); return []; }
  return data.map(r => ({ ...r, outlet: r.outlet_id }));
};

export const addSale = async (outlet, sale) => {
  const { error } = await supabase.from("sales").insert({
    outlet_id:      outlet,
    date:           sale.date,
    items:          sale.items,
    total:          sale.total,
    payment_method: sale.paymentMethod || "cash",
    notes:          sale.notes || "",
  });
  if (error) console.error("addSale:", error);
};
 
// ─── PURCHASES ──────────────────────────────────────────────
export const getPurchases = async (outlet) => {
  const { data, error } = await supabase
    .from("purchases").select("*").eq("outlet_id", outlet).order("date", { ascending: false });
  if (error) { console.error("getPurchases:", error); return []; }
  return data.map(r => ({ ...r, outlet: r.outlet_id, supplier: r.supplier_id }));
};
 
export const addPurchase = async (outlet, purchase) => {
  const { error } = await supabase.from("purchases").insert({
    outlet_id:   outlet,
    date:        purchase.date,
    supplier_id: purchase.supplier,
    items:       purchase.items,
    total:       purchase.total,
    status:      purchase.status || "received",
    notes:       purchase.notes || "",
  });
  if (error) console.error("addPurchase:", error);
};
export const deleteSaleForDate = async (outlet, date, isEmptyBatch) => {
  const { data, error } = await supabase
    .from("sales").select("id, items")
    .eq("outlet_id", outlet).eq("date", date);
  if (error) { console.error("deleteSaleForDate (select):", error); return; }
  const idsToDelete = (data || [])
    .filter(r => (r.items || []).some(i => !!i.isEmptyItem) === !!isEmptyBatch)
    .map(r => r.id);
  if (idsToDelete.length === 0) return;
  const { error: delErr } = await supabase.from("sales").delete().in("id", idsToDelete);
  if (delErr) console.error("deleteSaleForDate (delete):", delErr);
};
// Saves the new sales record FIRST, then removes the old one(s).
export const replaceSaleForDate = async (outlet, sale, isEmptyBatch) => {
  const { data: old, error: selErr } = await supabase
    .from("sales").select("id, items")
    .eq("outlet_id", outlet).eq("date", sale.date);
  if (selErr) throw selErr;

  const oldIds = (old || [])
    .filter(r => (r.items || []).some(i => !!i.isEmptyItem) === !!isEmptyBatch)
    .map(r => r.id);

  const { error: insErr } = await supabase.from("sales").insert({
    outlet_id:      outlet,
    date:           sale.date,
    items:          sale.items,
    total:          sale.total,
    payment_method: sale.paymentMethod || "cash",
    notes:          sale.notes || "",
  });
  if (insErr) throw insErr;   // nothing has been deleted

  if (oldIds.length) {
    const { error: delErr } = await supabase.from("sales").delete().in("id", oldIds);
    if (delErr) throw delErr;
  }
};
 
// ─── RETURNS ────────────────────────────────────────────────
export const getReturns = async (outlet) => {
  const { data, error } = await supabase
    .from("returns").select("*").eq("outlet_id", outlet).order("date", { ascending: false });
  if (error) { console.error("getReturns:", error); return []; }
  return data;
};
 
export const addReturn = async (outlet, ret) => {
  const { error } = await supabase.from("returns").insert({
    outlet_id:   outlet,
    date:        ret.date,
    supplier_id: ret.supplier,
    items:       ret.items,
    total:       ret.total,
    notes:       ret.notes || "",
  });
  if (error) console.error("addReturn:", error);
};
 
// ─── TRANSFERS ──────────────────────────────────────────────
export const getTransfers = async (outlet) => {
  const [fromRes, toRes] = await Promise.all([
    supabase.from("transfers").select("*").eq("from_outlet_id", outlet).order("date", { ascending: false }),
    supabase.from("transfers").select("*").eq("to_outlet_id", outlet).order("date", { ascending: false }),
  ]);
  if (fromRes.error) console.error("getTransfers from:", fromRes.error);
  if (toRes.error)   console.error("getTransfers to:", toRes.error);
  const byId = new Map();
  [...(fromRes.data || []), ...(toRes.data || [])].forEach(r => byId.set(r.id, r));
  return [...byId.values()].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
};

export const addTransfer = async (transfer) => {
  const notes = transfer.notes || (transfer.type ? `type:${transfer.type}` : "");
  const { error } = await supabase.from("transfers").insert({
    from_outlet_id: transfer.from,
    to_outlet_id:   transfer.to,
    date:           transfer.date,
    items:          transfer.items,
    status:         transfer.status || "completed",
    notes,
  });
  if (error) { console.error("addTransfer:", error); return { ok: false, message: error.message }; }
  return { ok: true };
};
 
// ─── AP INVOICES ─────────────────────────────────────────────
export const getAPInvoices = async (outlet) => {
  const { data, error } = await supabase
    .from("ap_invoices").select("*").eq("outlet_id", outlet).order("date", { ascending: false });
  if (error) { console.error("getAPInvoices:", error); return []; }
  return data.map(r => ({
    ...r, supplier: r.supplier_id,
    amount: Number(r.amount), paid: Number(r.paid),
  }));
};
 
export const addAPInvoice = async (outlet, invoice) => {
  const { error } = await supabase.from("ap_invoices").insert({
    outlet_id:   outlet,
    supplier_id: invoice.supplier,
    date:        invoice.date,
    due_date:    invoice.dueDate || null,
    amount:      invoice.amount,
    paid:        invoice.paid || 0,
    status:      invoice.status || "unpaid",
    ref:         invoice.ref || "",
  });
  if (error) console.error("addAPInvoice:", error);
};
 
export const updateAPInvoice = async (id, updates) => {
  const { error } = await supabase.from("ap_invoices").update(updates).eq("id", id);
  if (error) console.error("updateAPInvoice:", error);
};
 
// ─── AP PAYMENTS ─────────────────────────────────────────────
export const getAPPayments = async (outlet) => {
  const { data, error } = await supabase
    .from("ap_payments").select("*").eq("outlet_id", outlet).order("date", { ascending: false });
  if (error) { console.error("getAPPayments:", error); return []; }
  return data;
};
 
export const addAPPayment = async (outlet, payment) => {
  const { error } = await supabase.from("ap_payments").insert({
    outlet_id:   outlet,
    invoice_id:  null,
    date:        payment.date,
    amount:      payment.amount,
    method:      payment.method,
    ref:         payment.ref || "",
    notes:       payment.invoiceId || "",
    supplier_id: payment.supplierId || "",
    inv_amt:     payment.invAmt || 0,
    discount:    payment.discount || 0,
    late_charge: payment.lateCharge || 0,
    bank_name:   payment.bankName || "",
    account_no:  payment.accountNo || "",
  });
  if (error) console.error("addAPPayment:", error);
};
 
// ─── AR LEDGER ───────────────────────────────────────────────
export const getARLedger = async (outlet) => {
  const { data, error } = await supabase
    .from("ar_ledger").select("*").eq("outlet_id", outlet).order("date");
  if (error) { console.error("getARLedger:", error); return []; }
  return data;
};
 
export const addAREntry = async (outlet, entry) => {
  const { error } = await supabase.from("ar_ledger").insert({
    outlet_id:   outlet,
    date:        entry.date,
    description: entry.description || "",
    debit:       entry.debit || 0,
    credit:      entry.credit || 0,
    ref:         entry.ref || "",
    account_id:  entry.ref || "", 
  });
  if (error) console.error("addAREntry:", error);
};
 
// ─── CASH LEDGER ─────────────────────────────────────────────
export const getCashLedger = async (outlet) => {
  const { data, error } = await supabase
    .from("cash_ledger").select("*").eq("outlet_id", outlet).order("date");
  if (error) { console.error("getCashLedger:", error); return []; }
  return data;
};
 
export const addCashEntry = async (outlet, entry) => {
  const { error } = await supabase.from("cash_ledger").insert({
    outlet_id:    outlet,
    date:         entry.date,
    description:  entry.description || "",
    debit:        entry.debit || 0,
    credit:       entry.credit || 0,
    ref:          entry.ref || "",
    balance_type: entry.type || "",
  });
  if (error) console.error("addCashEntry:", error);
};
export const deleteCashEntryForDate = async (outlet, date, description) => {
  const { error } = await supabase
    .from("cash_ledger")
    .delete()
    .eq("outlet_id", outlet)
    .eq("date", date)
      .eq("description", description);
  if (error) console.error("deleteCashEntryForDate:", error);
};

// Idempotent insert keyed on cash_ledger.ref. Returns "inserted" | "exists" | "error".
export const addCashEntryOnce = async (outlet, entry) => {
  if (!entry.ref) return "error";
  const { data: found, error: selErr } = await supabase
    .from("cash_ledger").select("id")
    .eq("outlet_id", outlet).eq("ref", entry.ref).limit(1);
  if (selErr) { console.error("addCashEntryOnce (check):", selErr); return "error"; }
  if (found && found.length) return "exists";
  const { error } = await supabase.from("cash_ledger").insert({
    outlet_id:    outlet,
    date:         entry.date,
    description:  entry.description || "",
    debit:        entry.debit || 0,
    credit:       entry.credit || 0,
    ref:          entry.ref,
    balance_type: entry.type || "",
  });
  if (error) { console.error("addCashEntryOnce (insert):", error); return "error"; }
  return "inserted";
};

// Removes the cash_ledger + general_ledger rows linked to a recovery by ref.
export const deleteCashEntryByRef = async (outlet, ref) => {
  if (!ref) return;
  const { error } = await supabase.from("cash_ledger").delete().eq("outlet_id", outlet).eq("ref", ref);
  if (error) console.error("deleteCashEntryByRef (cash):", error);
  const { error: glErr } = await supabase.from("general_ledger").delete().eq("outlet_id", outlet).eq("ref", ref);
  if (glErr) console.error("deleteCashEntryByRef (gl):", glErr);
};
// Deletes all "Empty Sold / Empty Return / Empty Purchase" cash rows
// for a given outlet+date, so re-saving the Empty tab clears stale
// entries (e.g. from before the Quarts-only fix) instead of just
// stacking correct ones on top of incorrect leftovers.
export const deleteEmptyCashEntriesForDate = async (outlet, date) => {
  const { error } = await supabase
    .from("cash_ledger")
    .delete()
    .eq("outlet_id", outlet)
    .eq("date", date)
    .like("description", "Empty %");
  if (error) console.error("deleteEmptyCashEntriesForDate:", error);
};
// Month key of a cash B/F row: its stored period, else derived from its date
// (existing rows saved before this fix have no period).
const cashBFPeriod = (r) => r.period || String(r.date || "").slice(0, 7);

const fetchCashBFRows = async (outlet) => {
  const { data, error } = await supabase
    .from("cash_ledger").select("id,date,period,debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "bf")
    .order("date", { ascending: true });
  if (error) { console.error("fetchCashBFRows:", error); return null; }
  return data || [];
};

// period = "YYYY-MM" → that month's B/F only (0 if none saved).
// no period → the opening B/F of the books (earliest B/F row), exactly the
// value every existing caller (calculations, reports) got before.
export const getCashBF = async (outlet, period) => {
  const rows = await fetchCashBFRows(outlet);
  if (!rows || !rows.length) return 0;
  const net = (r) => Number(r.debit) - Number(r.credit);
  const target = period || cashBFPeriod(rows[0]);
  return rows.filter(r => cashBFPeriod(r) === target).reduce((s, r) => s + net(r), 0);
};

export const getCashBFDate = async (outlet, period) => {
  const rows = await fetchCashBFRows(outlet);
  if (!rows || !rows.length) return null;
  if (!period) return rows[0].date;
  const hit = rows.find(r => cashBFPeriod(r) === period);
  return hit ? hit.date : null;
};

// Writes ONLY the month of `date`. Inserts the new row first, then removes
// that same month's older row(s), so a failure can never leave the month empty.
export const setCashBF = async (outlet, amount, date) => {
  const d = date || new Date().toISOString().split("T")[0];
  const period = d.slice(0, 7);
  const existing = await fetchCashBFRows(outlet);
  if (existing === null) return false;
  const oldIds = existing.filter(r => cashBFPeriod(r) === period).map(r => r.id);

  const { error } = await supabase.from("cash_ledger").insert({
    outlet_id: outlet, date: d, period,
    description: "Opening Balance", debit: amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0, balance_type: "bf",
  });
  if (error) { console.error("setCashBF:", error); return false; }

  if (oldIds.length) {
    const { error: delErr } = await supabase.from("cash_ledger").delete().in("id", oldIds);
    if (delErr) console.error("setCashBF (remove old same-month row):", delErr);
  }
  return true;
};
// ─── Cash Ledger — Day Sheet Balance (staff-entered actual cash count for
// one specific date). Same delete-then-insert pattern as setCashBF, but
// scoped per date instead of a single running B/F, so each day's physical
// count is stored independently. Excluded from the ledger display and
// balance totals via balance_type "daysheet" (see App.jsx's dedupedLedger).
export const getCashDaySheetBalance = async (outlet, date) => {
  const { data, error } = await supabase
    .from("cash_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "daysheet").eq("date", date);
  if (error) { console.error("getCashDaySheetBalance:", error); return null; }
  if (!data || !data.length) return null; // null = nothing entered for this date yet
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const setCashDaySheetBalance = async (outlet, amount, date) => {
  await supabase.from("cash_ledger")
    .delete().eq("outlet_id", outlet).eq("balance_type", "daysheet").eq("date", date);
  const { error } = await supabase.from("cash_ledger").insert({
    outlet_id: outlet,
    date,
    description: "Day Sheet Balance",
    debit:  amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0,
    balance_type: "daysheet",
  });
  if (error) { console.error("setCashDaySheetBalance:", error); return false; }
  return true;
};

// ─── Cash Ledger — Month-wise Petty Cash, Coins, Total Pending, and
// Different — mirrors the Bank Ledger's period-scoped reconciliation
// pattern (bf_monthly/pending/cd_manual/different) so the Cash Flow
// Statement's "Cash Balance Detail" block can show the same breakdown
// as Excel's CASHFLOW STATEMENT sheet.
// NOTE: requires a `period` text column on cash_ledger (same column
// already used on bank_ledger) — run once:
//   ALTER TABLE cash_ledger ADD COLUMN IF NOT EXISTS period text;
export const getCashPettyCash = async (outlet, period) => {
  const { data } = await supabase
    .from("cash_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "petty_cash").eq("period", period);
  if (!data || !data.length) return 0;
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const setCashPettyCash = async (outlet, amount, period) => {
  await supabase.from("cash_ledger")
    .delete().eq("outlet_id", outlet).eq("balance_type", "petty_cash").eq("period", period);
  const amt = Math.abs(Number(amount) || 0);
  const { error } = await supabase.from("cash_ledger").insert({
    outlet_id: outlet, date: new Date().toISOString().split("T")[0], period,
    description: "Petty Cash", debit: amt, credit: 0, balance_type: "petty_cash",
  });
  if (error) { console.error("setCashPettyCash:", error); return false; }
  return true;
};

export const getCashCoins = async (outlet, period) => {
  const { data } = await supabase
    .from("cash_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "coins").eq("period", period);
  if (!data || !data.length) return 0;
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const setCashCoins = async (outlet, amount, period) => {
  await supabase.from("cash_ledger")
    .delete().eq("outlet_id", outlet).eq("balance_type", "coins").eq("period", period);
  const amt = Math.abs(Number(amount) || 0);
  const { error } = await supabase.from("cash_ledger").insert({
    outlet_id: outlet, date: new Date().toISOString().split("T")[0], period,
    description: "Coins", debit: amt, credit: 0, balance_type: "coins",
  });
  if (error) { console.error("setCashCoins:", error); return false; }
  return true;
};

export const getCashPending = async (outlet, period) => {
  const { data } = await supabase
    .from("cash_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "pending").eq("period", period);
  if (!data || !data.length) return 0;
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const getCashPendingDate = async (outlet, period) => {
  const { data } = await supabase
    .from("cash_ledger").select("date")
    .eq("outlet_id", outlet).eq("balance_type", "pending").eq("period", period).limit(1);
  if (!data || !data.length) return null;
  return data[0].date;
};

export const setCashPending = async (outlet, amount, date, period) => {
  await supabase.from("cash_ledger")
    .delete().eq("outlet_id", outlet).eq("balance_type", "pending").eq("period", period);
  const { error } = await supabase.from("cash_ledger").insert({
    outlet_id: outlet, date: date || new Date().toISOString().split("T")[0], period,
    description: "Total Pending", debit: amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0, balance_type: "pending",
  });
  if (error) { console.error("setCashPending:", error); return false; }
  return true;
};

export const getCashDifferent = async (outlet, period) => {
  const { data } = await supabase
    .from("cash_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "different").eq("period", period);
  if (!data || !data.length) return { amount: 0, sign: "+" };
  const r = data[0];
  return Number(r.credit) > 0
    ? { amount: Number(r.credit), sign: "+" }
    : { amount: Number(r.debit), sign: "-" };
};

export const setCashDifferent = async (outlet, amount, sign, period) => {
  await supabase.from("cash_ledger")
    .delete().eq("outlet_id", outlet).eq("balance_type", "different").eq("period", period);
  const amt = Math.abs(Number(amount) || 0);
  const { error } = await supabase.from("cash_ledger").insert({
    outlet_id: outlet, date: new Date().toISOString().split("T")[0], period,
    description: "Different (Manual Adjustment)",
    debit: sign === "-" ? amt : 0,
    credit: sign === "+" ? amt : 0,
    balance_type: "different",
  });
  if (error) { console.error("setCashDifferent:", error); return false; }
  return true;
};

// ─── BANK LEDGER ─────────────────────────────────────────────
export const getBankLedger = async (outlet) => {
  const { data, error } = await supabase
    .from("bank_ledger").select("*").eq("outlet_id", outlet).order("date");
  if (error) { console.error("getBankLedger:", error); return []; }
  return data;
};
 
export const addBankEntry = async (outlet, entry) => {
  const { error } = await supabase.from("bank_ledger").insert({
    outlet_id:    outlet,
    date:         entry.date,
    description:  entry.description || "",
    debit:        entry.debit || 0,
    credit:       entry.credit || 0,
    ref:          entry.ref || "",
    bank_id:      entry.bankId || null,
    check_no:     entry.checkNo || "",
    balance_type: entry.type || "",
  });
  if (error) console.error("addBankEntry:", error);
  return !error;
};
 
export const getBankBF = async (outlet, bankId) => {
  let q = supabase.from("bank_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "bf");
  if (bankId) q = q.eq("bank_id", bankId);
  const { data } = await q;
  if (!data || !data.length) return 0;
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

// Returns the date stored against a bank account's Opening Balance (B/F) row.
export const getBankBFDate = async (outlet, bankId) => {
  let q = supabase.from("bank_ledger").select("date")
    .eq("outlet_id", outlet).eq("balance_type", "bf");
  if (bankId) q = q.eq("bank_id", bankId);
  const { data } = await q.limit(1);
  if (!data || !data.length) return null;
  return data[0].date;
};
export const setBankBF = async (outlet, amount, bankId, date) => {
  let del = supabase.from("bank_ledger").delete()
    .eq("outlet_id", outlet).eq("balance_type", "bf");
  if (bankId) del = del.eq("bank_id", bankId);
  await del;
  await supabase.from("bank_ledger").insert({
    outlet_id: outlet, date: date || new Date().toISOString().split("T")[0],
    description: "Opening Balance", debit: amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0, balance_type: "bf",
    bank_id: bankId || null,
  });
};

// ─── Bank Ledger — Month-wise Balance B/F, Last Month Pending Amount,
// Balance C/D (manual), and Different — mirrors Card Settlement
// Ledger's month-scoped pattern exactly, but uses balance_type values
// distinct from the plain "bf" above, so existing Reports/Balance
// Sheet and Bank Deposit flows are unaffected.
export const getBankBFMonthly = async (outlet, bankId, period) => {
  let q = supabase.from("bank_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "bf_monthly");
  if (bankId) q = q.eq("bank_id", bankId);
  if (period) q = q.eq("period", period);
  const { data } = await q;
  if (!data || !data.length) return null;
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const getBankBFMonthlyDate = async (outlet, bankId, period) => {
  let q = supabase.from("bank_ledger").select("date")
    .eq("outlet_id", outlet).eq("balance_type", "bf_monthly");
  if (bankId) q = q.eq("bank_id", bankId);
  if (period) q = q.eq("period", period);
  const { data } = await q.limit(1);
  if (!data || !data.length) return null;
  return data[0].date;
};

export const setBankBFMonthly = async (outlet, amount, bankId, date, period) => {
  let del = supabase.from("bank_ledger").delete()
    .eq("outlet_id", outlet).eq("balance_type", "bf_monthly");
  if (bankId) del = del.eq("bank_id", bankId);
  if (period) del = del.eq("period", period);
  await del;
  const { error } = await supabase.from("bank_ledger").insert({
    outlet_id: outlet, date: date || new Date().toISOString().split("T")[0],
    bank_id: bankId || null, period: period || null,
    description: "Balance B/F", debit: amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0, balance_type: "bf_monthly",
  });
  if (error) { console.error("setBankBFMonthly:", error); return false; }
  return true;
};

export const getBankPending = async (outlet, bankId, period) => {
  let q = supabase.from("bank_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "pending");
  if (bankId) q = q.eq("bank_id", bankId);
  if (period) q = q.eq("period", period);
  const { data } = await q;
  if (!data || !data.length) return null;
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const getBankPendingDate = async (outlet, bankId, period) => {
  let q = supabase.from("bank_ledger").select("date")
    .eq("outlet_id", outlet).eq("balance_type", "pending");
  if (bankId) q = q.eq("bank_id", bankId);
  if (period) q = q.eq("period", period);
  const { data } = await q.limit(1);
  if (!data || !data.length) return null;
  return data[0].date;
};

export const setBankPending = async (outlet, amount, bankId, date, period) => {
  let del = supabase.from("bank_ledger").delete()
    .eq("outlet_id", outlet).eq("balance_type", "pending");
  if (bankId) del = del.eq("bank_id", bankId);
  if (period) del = del.eq("period", period);
  await del;
  const { error } = await supabase.from("bank_ledger").insert({
    outlet_id: outlet, date: date || new Date().toISOString().split("T")[0],
    bank_id: bankId || null, period: period || null,
    description: "Last Month Pending Amount", debit: amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0, balance_type: "pending",
  });
  if (error) { console.error("setBankPending:", error); return false; }
  return true;
};

export const getBankCD = async (outlet, bankId, period) => {
  let q = supabase.from("bank_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "cd_manual");
  if (bankId) q = q.eq("bank_id", bankId);
  if (period) q = q.eq("period", period);
  const { data } = await q;
  if (!data || !data.length) return 0;
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const getBankCDDate = async (outlet, bankId, period) => {
  let q = supabase.from("bank_ledger").select("date")
    .eq("outlet_id", outlet).eq("balance_type", "cd_manual");
  if (bankId) q = q.eq("bank_id", bankId);
  if (period) q = q.eq("period", period);
  const { data } = await q.limit(1);
  if (!data || !data.length) return null;
  return data[0].date;
};

export const setBankCD = async (outlet, amount, bankId, date, period) => {
  let del = supabase.from("bank_ledger").delete()
    .eq("outlet_id", outlet).eq("balance_type", "cd_manual");
  if (bankId) del = del.eq("bank_id", bankId);
  if (period) del = del.eq("period", period);
  await del;
  const { error } = await supabase.from("bank_ledger").insert({
    outlet_id: outlet, date: date || new Date().toISOString().split("T")[0],
    bank_id: bankId || null, period: period || null,
    description: "Balance C/D (Manual)", debit: amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0, balance_type: "cd_manual",
  });
  if (error) { console.error("setBankCD:", error); return false; }
  return true;
};

export const getBankDifferent = async (outlet, bankId, period) => {
  let q = supabase.from("bank_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "different");
  if (bankId) q = q.eq("bank_id", bankId);
  if (period) q = q.eq("period", period);
  const { data } = await q;
  if (!data || !data.length) return { amount: 0, sign: "+" };
  const r = data[0];
  return Number(r.credit) > 0
    ? { amount: Number(r.credit), sign: "+" }
    : { amount: Number(r.debit), sign: "-" };
};

export const setBankDifferent = async (outlet, amount, sign, bankId, period) => {
  let del = supabase.from("bank_ledger").delete()
    .eq("outlet_id", outlet).eq("balance_type", "different");
  if (bankId) del = del.eq("bank_id", bankId);
  if (period) del = del.eq("period", period);
  await del;
  const amt = Math.abs(Number(amount) || 0);
  const { error } = await supabase.from("bank_ledger").insert({
    outlet_id: outlet, date: new Date().toISOString().split("T")[0],
    bank_id: bankId || null, period: period || null,
    description: "Different (Manual Adjustment)",
    debit: sign === "-" ? amt : 0,
    credit: sign === "+" ? amt : 0,
    balance_type: "different",
  });
  if (error) { console.error("setBankDifferent:", error); return false; }
  return true;
};

// ─── CAPITAL LEDGER (partner contributions / drawings) ──────────

// Mirrors Excel CAPITAL sheet's "BY MR.K.K/K.J/K.M" (contributions)
// and "TO MR.K.K.Personal/K.J/K.M/Building Owner/Licensee/Manager Loan"
// (drawings) lines. direction: 'in' = contribution (BY), 'out' = drawing (TO).
export const getCapitalLedger = async (outlet) => {
  const { data, error } = await supabase
    .from("capital_ledger").select("*").eq("outlet_id", outlet).order("date");
  if (error) { console.error("getCapitalLedger:", error); return []; }
  return data;
};

export const addCapitalEntry = async (outlet, entry) => {
  const { error } = await supabase.from("capital_ledger").insert({
    outlet_id: outlet,
    date:      entry.date,
    party:     entry.party,
    direction: entry.direction, // 'in' | 'out'
    amount:    entry.amount || 0,
    notes:     entry.notes || "",
  });
  if (error) console.error("addCapitalEntry:", error);
};

export const deleteCapitalEntry = async (id) => {
  const { error } = await supabase.from("capital_ledger").delete().eq("id", id);
  if (error) console.error("deleteCapitalEntry:", error);
};

// ─── POSITION LEDGER (Other Credits Outstanding / Liabilities / extra Assets) ──
// Generic running-balance ledger — same shape/convention as capital_ledger
// (direction 'in' raises the balance, 'out' lowers it; balance as of any
// date = sum of all rows up to that date). Feeds Stock Summary's "Other
// Credits Outstanding", "Liabilities", and the two extra Asset lines that
// don't have a dedicated module (Staff Loan Receivable, Damage Receivable).
// NOTE: requires a new table — run once in Supabase:
//   CREATE TABLE position_ledger (
//     id bigint generated always as identity primary key,
//     outlet_id text not null,
//     date date not null,
//     category_group text not null,   -- 'asset' | 'other_credit' | 'liability'
//     category text not null,         -- one of POSITION_CATEGORIES[group][].key
//     direction text not null,        -- 'in' | 'out'
//     amount numeric not null default 0,
//     notes text,
//     created_at timestamptz default now()
//   );
export const POSITION_CATEGORIES = {
  asset: [
    { key: "staff_loan",        label: "Staff Loan Receivable" },
    { key: "damage_receivable", label: "Damage Receivable" },
  ],
  other_credit: [
    { key: "transfer_goods",    label: "Damage" },
    { key: "due_deposit",       label: "Due Deposit" },
    { key: "empty_credits",     label: "Empty Credits" },
    { key: "other_credit_misc", label: "Others" },
  ],
  liability: [
    { key: "bank_pending",      label: "Bank Pending" },
    { key: "visa_pending",      label: "Visa Card Pending" },
    { key: "unapproved_exp",    label: "Unapproved Expenses" },
    { key: "damage_payable",    label: "Damage Payable" },
    { key: "liability_misc",    label: "Others" },
  ],

 // NEW — Stock/Excess Tab 2
  stock_se: [
    { key: "short_bf",        label: "Short B/F" },
    { key: "excess_bf",       label: "Excess B/F" },
    { key: "short_recover",   label: "Short Recover" },
    { key: "excess_recover",  label: "Excess Recover" },
  ],
};

export const getPositionLedger = async (outlet, groups) => {
  let q = supabase.from("position_ledger").select("*")
    .eq("outlet_id", outlet).order("date");
  if (groups?.length) q = q.in("category_group", groups);
  const { data, error } = await q;
  if (error) { console.error("getPositionLedger:", error); return []; }
  return data;
};

  export const addPositionEntry = async (outlet, entry) => {
  const { data, error } = await supabase.from("position_ledger").insert({
    outlet_id:      outlet,
    date:           entry.date,
    category_group: entry.categoryGroup, // 'asset' | 'other_credit' | 'liability'
    category:       entry.category,      // POSITION_CATEGORIES[group][].key
    direction:      entry.direction,     // 'in' | 'out'
    amount:         entry.amount || 0,
    notes:          entry.notes || "",
   }).select("id").single();
  if (error) { console.error("addPositionEntry:", error); return null; }
  return data?.id ?? null; // existing callers ignore the return value
};

export const deletePositionEntry = async (id) => {
  const { error } = await supabase.from("position_ledger").delete().eq("id", id);
  if (error) console.error("deletePositionEntry:", error);
};

// ─── CRATE LEDGER (plastic & wood crates) ────────────────────────
// Mirrors Excel's PLASTIC CRATES / WOOD CRATES blocks on the EMPTY PL
// sheet. One row per (outlet, date, crate_type); balance is computed
// at read time from B/F + purchase + received − returned − ex − issued − sold − short.
export const getCrateLedger = async (outlet) => {
  const { data, error } = await supabase
    .from("crate_ledger").select("*").eq("outlet_id", outlet).order("date");
  if (error) { console.error("getCrateLedger:", error); return []; }
  return data;
};

// Upsert one day's movement row for a given crate type (date+type is unique).
export const upsertCrateEntry = async (outlet, entry) => {
  const { error } = await supabase.from("crate_ledger").upsert({
    outlet_id:  outlet,
    date:       entry.date,
    crate_type: entry.crateType,
    purchase:   entry.purchase || 0,
    received:   entry.received || 0,
    returned:   entry.returned || 0,
    ex:         entry.ex       || 0,
    issued:     entry.issued   || 0,
    sold:       entry.sold     || 0,
    short:      entry.short    || 0,
    notes:      entry.notes    || "",
  }, { onConflict: "outlet_id,date,crate_type" });
  if (error) console.error("upsertCrateEntry:", error);
};

export const deleteCrateEntry = async (id) => {
  const { error } = await supabase.from("crate_ledger").delete().eq("id", id);
  if (error) console.error("deleteCrateEntry:", error);
};

export const getCrateBF = async (outlet, crateType) => {
  const { data } = await supabase
    .from("crate_ledger").select("bf")
    .eq("outlet_id", outlet).eq("crate_type", crateType).eq("balance_type", "bf");
  if (!data || !data.length) return 0;
  return data.reduce((s, r) => s + Number(r.bf || 0), 0);
};

export const setCrateBF = async (outlet, crateType, amount) => {
  await supabase.from("crate_ledger")
    .delete().eq("outlet_id", outlet).eq("crate_type", crateType).eq("balance_type", "bf");
  await supabase.from("crate_ledger").insert({
    outlet_id: outlet, crate_type: crateType,
    date: "1970-01-01", // fixed sentinel date so BF row never collides with a real day's upsert
    bf: amount || 0, balance_type: "bf",
  });
};

// ─── CARD SETTLEMENT LEDGER ────────────────────────────────────
// Tracks card/POS sales as a receivable (debit) until the acquiring
// bank settles the batch to a real bank account (credit). Mirrors
// the Bank Ledger shape 1:1 so Reports.jsx can consume it the same
// way. card_id references bank_accounts.id where account_type='card'.
export const getCardLedger = async (outlet) => {
  const { data, error } = await supabase
    .from("card_ledger").select("*").eq("outlet_id", outlet).order("date");
  if (error) { console.error("getCardLedger:", error); return []; }
  return data;
};

export const addCardEntry = async (outlet, entry) => {
  const { error } = await supabase.from("card_ledger").insert({
    outlet_id:    outlet,
    date:         entry.date,
    card_id:      entry.cardId || null,
    description:  entry.description || "",
    txn_type:     entry.txnType || "sale",
    debit:        entry.debit || 0,
    credit:       entry.credit || 0,          // gross amount collected
    fee_pct:      entry.feePct || 0,          // admin's rate at time of entry
    interest:     entry.interest || 0,        // interest/commission actually deducted
    net:          entry.net ?? (Number(entry.credit || 0) - Number(entry.interest || 0)),
    ref:          entry.ref || "",
    balance_type: entry.type || "",
  });
  if (error) console.error("addCardEntry:", error);
  return !error;
};
export const getCardBF = async (outlet, cardId, period) => {
  let q = supabase.from("card_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "bf");
  if (cardId) q = q.eq("card_id", cardId);
  if (period) q = q.eq("period", period);
  const { data } = await q;
  if (!data || !data.length) return null; // null = nothing saved for this month yet
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const getCardBFDate = async (outlet, cardId, period) => {
  let q = supabase.from("card_ledger").select("date")
    .eq("outlet_id", outlet).eq("balance_type", "bf");
  if (cardId) q = q.eq("card_id", cardId);
  if (period) q = q.eq("period", period);
  const { data } = await q.limit(1);
  if (!data || !data.length) return null;
  return data[0].date;
};

export const setCardBF = async (outlet, amount, cardId, date, period) => {
  let del = supabase.from("card_ledger").delete()
    .eq("outlet_id", outlet).eq("balance_type", "bf");
  if (cardId) del = del.eq("card_id", cardId);
  if (period) del = del.eq("period", period);
  await del;
  const { error } = await supabase.from("card_ledger").insert({
    outlet_id: outlet, date: date || new Date().toISOString().split("T")[0],
    card_id: cardId || null, period: period || null,
    description: "Opening Balance", debit: amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0, balance_type: "bf",
    txn_type: "bf", fee_pct: 0, interest: 0, net: 0,
  });
  if (error) { console.error("setCardBF:", error); return false; }
  return true;
};

// ─── Last Month Pending Amount — stored per card account, same
// delete-then-insert pattern as B/F above, so editing updates the
// existing value instead of creating duplicate rows. ────────────
export const getCardPending = async (outlet, cardId, period) => {
  let q = supabase.from("card_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "pending");
  if (cardId) q = q.eq("card_id", cardId);
  if (period) q = q.eq("period", period);
  const { data } = await q;
  if (!data || !data.length) return null; // null = nothing saved for this month yet
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const getCardPendingDate = async (outlet, cardId, period) => {
  let q = supabase.from("card_ledger").select("date")
    .eq("outlet_id", outlet).eq("balance_type", "pending");
  if (cardId) q = q.eq("card_id", cardId);
  if (period) q = q.eq("period", period);
  const { data } = await q.limit(1);
  if (!data || !data.length) return null;
  return data[0].date;
};
export const setCardPending = async (outlet, amount, cardId, date, period) => {
  let del = supabase.from("card_ledger").delete()
    .eq("outlet_id", outlet).eq("balance_type", "pending");
  if (cardId) del = del.eq("card_id", cardId);
  if (period) del = del.eq("period", period);
  await del;
  const { error } = await supabase.from("card_ledger").insert({
    outlet_id: outlet, date: date || new Date().toISOString().split("T")[0],
    card_id: cardId || null, period: period || null,
    description: "Last Month Pending Amount", debit: amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0, balance_type: "pending",
    txn_type: "pending", fee_pct: 0, interest: 0, net: 0,
  });
  if (error) { console.error("setCardPending:", error); return false; }
  return true;
};
// ─── Manually-set Balance C/D — stored per card account, same
// delete-then-insert pattern as B/F and Pending above. This is purely
// a persisted display value; it does NOT feed into the existing
// calculated `cd` (Balance C/D) used elsewhere in the ledger. ────────
export const getCardCD = async (outlet, cardId, period) => {
  let q = supabase.from("card_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "cd_manual");
  if (cardId) q = q.eq("card_id", cardId);
  if (period) q = q.eq("period", period);
  const { data } = await q;
  if (!data || !data.length) return 0;
  return data.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};

export const getCardCDDate = async (outlet, cardId, period) => {
  let q = supabase.from("card_ledger").select("date")
    .eq("outlet_id", outlet).eq("balance_type", "cd_manual");
  if (cardId) q = q.eq("card_id", cardId);
  if (period) q = q.eq("period", period);
  const { data } = await q.limit(1);
  if (!data || !data.length) return null;
  return data[0].date;
};

export const setCardCD = async (outlet, amount, cardId, date, period) => {
  let del = supabase.from("card_ledger").delete()
    .eq("outlet_id", outlet).eq("balance_type", "cd_manual");
  if (cardId) del = del.eq("card_id", cardId);
  if (period) del = del.eq("period", period);
  await del;
  const { error } = await supabase.from("card_ledger").insert({
    outlet_id: outlet, date: date || new Date().toISOString().split("T")[0],
    card_id: cardId || null, period: period || null,
    description: "Balance C/D (Manual)", debit: amount > 0 ? amount : 0,
    credit: amount < 0 ? Math.abs(amount) : 0, balance_type: "cd_manual",
    txn_type: "cd_manual", fee_pct: 0, interest: 0, net: 0,
  });
  if (error) { console.error("setCardCD:", error); return false; }
  return true;
};

// ─── Different (manual +/− adjustment to Pending Balance) — stored per
// card account, same delete-then-insert pattern as above. Sign is encoded
// via which column is used: credit = "+", debit = "−" (amount itself is
// always stored positive; getCardDifferent returns amount + sign back out).
export const getCardDifferent = async (outlet, cardId, period) => {
  let q = supabase.from("card_ledger").select("debit,credit")
    .eq("outlet_id", outlet).eq("balance_type", "different");
  if (cardId) q = q.eq("card_id", cardId);
  if (period) q = q.eq("period", period);
  const { data } = await q;
  if (!data || !data.length) return { amount: 0, sign: "+" };
  const r = data[0];
  return Number(r.credit) > 0
    ? { amount: Number(r.credit), sign: "+" }
    : { amount: Number(r.debit), sign: "-" };
};

export const setCardDifferent = async (outlet, amount, sign, cardId, period) => {
  let del = supabase.from("card_ledger").delete()
    .eq("outlet_id", outlet).eq("balance_type", "different");
  if (cardId) del = del.eq("card_id", cardId);
  if (period) del = del.eq("period", period);
  await del;
  const amt = Math.abs(Number(amount) || 0);
  const { error } = await supabase.from("card_ledger").insert({
    outlet_id: outlet, date: new Date().toISOString().split("T")[0],
    card_id: cardId || null, period: period || null,
    description: "Different (Manual Adjustment)",
    debit: sign === "-" ? amt : 0,
    credit: sign === "+" ? amt : 0,
    balance_type: "different", txn_type: "different", fee_pct: 0, interest: 0, net: 0,
  });
  if (error) { console.error("setCardDifferent:", error); return false; }
  return true;
};
// REMOVED — this is what wrote card settlement/fee rows into bank_ledger,
// which caused card details to leak onto the Bank page. Card Settlement
// and Bank Deposit are now fully independent: addCardEntry writes only
// to card_ledger, addBankEntry writes only to bank_ledger.
 
// ─── GENERAL LEDGER ──────────────────────────────────────────
export const getGL = async (outlet) => {
  const { data, error } = await supabase
    .from("general_ledger").select("*").eq("outlet_id", outlet).order("date");
  if (error) { console.error("getGL:", error); return []; }
  return data.map(r => ({ ...r, acc: r.account_id }));
};
 
export const addGLEntry = async (outlet, entry) => {
  const { error } = await supabase.from("general_ledger").insert({
    outlet_id:   outlet,
    date:        entry.date,
    account_id:  entry.acc || entry.account_id,
    description: entry.description || "",
    debit:       entry.debit || 0,
    credit:      entry.credit || 0,
    ref:         entry.ref || "",
    source:      entry.source || "manual",
  });
  if (error) console.error("addGLEntry:", error);
};
 
// ─── EXPENSES ────────────────────────────────────────────────
export const getExpenses = async (outlet) => {
  const { data, error } = await supabase
    .from("expenses").select("*").eq("outlet_id", outlet).order("date", { ascending: false });
  if (error) { console.error("getExpenses:", error); return []; }
  return data.map(r => ({
    ...r, acc: r.account_id, amount: Number(r.amount),
  }));
};
 
export const addExpense = async (outlet, expense) => {
  const { error } = await supabase.from("expenses").insert({
    outlet_id:   outlet,
    date:        expense.date,
    account_id:  expense.acc || expense.account_id,
    description: expense.description || "",
    amount:      expense.amount,
    paid_via:    expense.paidVia || "cash",
    ref:         expense.ref || "",
  });
  if (error) console.error("addExpense:", error);
};
// ─── DAILY OPENING STOCK ─────────────────────────────────────

export const getOpeningStock = async (outlet, date) => {
  const { data, error } = await supabase
    .from("outlet_daily_opening")
    .select("*")
    .eq("outlet_id", outlet)
    .eq("date", date);
  
  if (error) { 
    console.error("getOpeningStock error:", error); 
    return null; 
  }
  
  if (!data || data.length === 0) {
    console.log(`No opening stock found for ${outlet} on ${date}`);
    return null;
  }
  
  const main = {}, emp = {};
  data.forEach(r => {
    // Store by composite key: code__supplier (or just item_code if already composite)
    if (r.type === "emp") {
      emp[r.item_code] = Number(r.qty);
    } else {
      main[r.item_code] = Number(r.qty);
    }
  });
  
  console.log("✓ getOpeningStock loaded:", { main, emp });
  return { main, emp };
};

export const saveOpeningStock = async (outlet, date, mainMap, empMap) => {
  const rows = [];
  
  // mainMap keys are like "D0001__DCSL"
  Object.entries(mainMap || {}).forEach(([code, qty]) => {
    rows.push({
      outlet_id: outlet,
      date: date,
      item_code: code,  // ← Store the full composite key
      qty: Number(qty) || 0,
      type: "main"
    });
  });
  
  // empMap keys are like "DCSL__DEMP_Q" or item id
  Object.entries(empMap || {}).forEach(([id, qty]) => {
    rows.push({
      outlet_id: outlet,
      date: date,
      item_code: id,    // ← Store the full composite key or id
      qty: Number(qty) || 0,
      type: "emp"
    });
  });
  
  if (rows.length === 0) {
    console.log("saveOpeningStock: no rows to save");
    return;
  }
  
  console.log("Saving opening stock:", rows);
  
  const { error } = await supabase
    .from("outlet_daily_opening")
    .upsert(rows, { onConflict: "outlet_id,date,item_code,type" });
  
  if (error) {
    console.error("saveOpeningStock error:", error);
  } else {
    console.log("✓ Opening stock saved for", outlet, date);
  }
};
export const addSupplier = async (supplier) => {
  const { error } = await supabase.from("suppliers").insert({
    id:    supplier.id,
    name:  supplier.name,
    color: supplier.color || "#94a3b8",
  });
  if (error) console.error("addSupplier:", error);
};

const EMPTY_SUP_MAP = {
  "DCSL":         "2001-DCSL",
  "LION BREWERY": "2002-LION BREWERY",
  "UG":           "2003-UG",
  "DCSL BEER":    "2006-DCSL BEER",
  "TODDY":        "2007-TODDY",
};
// REPLACE WITH:
export async function saveEmptyInventoryMaster(items) {
  if (!items || items.length === 0) return;
  const { error } = await supabase
    .from("inventory_empty")
    .upsert(
      items.map(i => ({
        id:            i.id,
        code:          i.code,
        name:          i.name,
        supplier_id:   i.supplier,
        type:          "EMP",
        unit_cost:     Number(i.unitCost)     || 0,
        selling_price: Number(i.sellingPrice) || 0,
        qty:           Number(i.qty)          || 0,
        price_history: i.priceHistory || [],
      })),
      { onConflict: "id" }
    );
  if (error) console.error("saveEmptyInventoryMaster:", error);
  else console.log("Empty saved to inventory_empty ✓");
}

export async function getEmptyInventoryMaster() {
  const { data, error } = await supabase
    .from("inventory_empty")
    .select("*");
  if (error) { console.error("getEmptyInventoryMaster:", error); return []; }
  return data.map(i => ({
    id:           i.id,
    code:         i.code,
    name:         i.name,
    type:         i.type || "EMP",
    supplier:     i.supplier_id,
    unitCost:     Number(i.unit_cost)     || 0,
    sellingPrice: Number(i.selling_price) || 0,
    qty:          Number(i.qty)           || 0,
    priceHistory: i.price_history || [],
  }));
}
// ─── EMPTY / CRATE LOAN REGISTER ────────────────────────────────────────
// Table: empty_loan_bf
//   columns: outlet_id (text), item_key (text), period (text 'YYYY-MM'),
//            bf_loan (numeric, default 0), rate (numeric, nullable),
//            updated_at (timestamptz), unique (outlet_id, item_key, period)
//
// Mirrors the Excel STOCK sheet's "EMPTIES STOCK / P/L LOAN DETAILS" box:
//   LOAN   = bf_loan (carried forward from last period) + this period's
//            movement (Received − Issued, computed elsewhere from the
//            existing Empty Bottles / Crate ledgers — never stored here)
//   ACTUAL = PHYSICAL (the item's already-computed running stock balance)
//            + LOAN
//   AMOUNT = ACTUAL × RATE
//
// item_key is "Supplier::Code" for bottles (matches empItemMeta keys built
// in Reports.jsx) or "CRATE::type" for crates (matches S_Crates.jsx's
// CRATE_TYPES values, e.g. "CRATE::plastic_wh").
export const getEmptyLoanRegister = async (outlet, period) => {
  const { data, error } = await supabase
    .from("empty_loan_bf").select("item_key,bf_loan,rate,actual_override")
    .eq("outlet_id", outlet).eq("period", period);
  if (error) { console.error("getEmptyLoanRegister:", error); return {}; }
  const map = {};
  (data || []).forEach(r => {
    map[r.item_key] = {
      bfLoan: Number(r.bf_loan) || 0,
      rate: r.rate === null || r.rate === undefined ? null : Number(r.rate),
      actualOverride: r.actual_override === null || r.actual_override === undefined ? null : Number(r.actual_override),
    };
  });
  return map;
};

// Upserts bf_loan and/or rate for one item/period. Merges with whatever is
// already stored so saving just one field never clobbers the other.
export const upsertEmptyLoanEntry = async (outlet, itemKey, period, { bfLoan, rate, actualOverride } = {}) => {
  const { data: existing } = await supabase
    .from("empty_loan_bf").select("bf_loan,rate,actual_override")
    .eq("outlet_id", outlet).eq("item_key", itemKey).eq("period", period)
    .maybeSingle();
  const row = {
    outlet_id: outlet, item_key: itemKey, period,
    bf_loan: bfLoan !== undefined ? (Number(bfLoan) || 0) : (existing?.bf_loan ?? 0),
    rate: rate !== undefined ? (rate === "" || rate === null ? null : Number(rate)) : (existing?.rate ?? null),
    actual_override: actualOverride !== undefined
      ? (actualOverride === "" || actualOverride === null ? null : Number(actualOverride))
      : (existing?.actual_override ?? null),
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from("empty_loan_bf")
    .upsert(row, { onConflict: "outlet_id,item_key,period" });
  if (error) console.error("upsertEmptyLoanEntry:", error);
};

export async function getSupplierBF(supplierId, outlet = "ALL", period = null) {
  // Scoped to the exact month (period) it was entered for — a B/F set for
  // June must NOT be returned when viewing July or any later month. Rows
  // with no period (pre-migration legacy) are matched only when no period
  // is requested, so nothing changes for callers that don't pass one.
  let q = supabase
    .from("supplier_bf")
    .select("bf_date, bf_amount, period")
    .eq("supplier_id", supplierId)
    .eq("outlet", outlet);
  q = period ? q.eq("period", period) : q.is("period", null);

  const { data, error } = await q.order("updated_at", { ascending: false }).limit(1);
  if (error) { console.error("getSupplierBF error:", error); return null; }
  if (!data || !data.length) return null;
  return { date: data[0].bf_date, amount: Number(data[0].bf_amount) || 0, period: data[0].period };
}
export async function setSupplierBF(supplierId, outlet = "ALL", date, amount, period = null) {
  const { data, error } = await supabase
    .from("supplier_bf")
    .upsert({
      supplier_id: supplierId,
      outlet,
      period: period || null,
      bf_date: date,
      bf_amount: Number(amount) || 0,
      updated_at: new Date().toISOString(),
    }, { onConflict: "supplier_id,outlet,period" })
    .select()
    .maybeSingle();
  if (error) { console.error("setSupplierBF error:", error); return null; }
  if (!data) { console.error("setSupplierBF: no row returned — check RLS SELECT policy on supplier_bf"); return null; }
  return { date: data.bf_date, amount: Number(data.bf_amount) || 0, period: data.period };
}
// ─── SUPPLIER CREDIT LEDGER — Amount Different / Payment Different ────────
// Persists the two manual reconciliation fields on SupplierCreditLedger
// (Reports.jsx) per supplier/outlet/month, same scoping pattern as
// supplier_bf above, so they survive reloads and reappear when the same
// month is reselected later instead of resetting to 0 every time.
export async function getSupplierDiff(supplierId, outlet = "ALL", period = null) {
  const { data, error } = await supabase
    .from("supplier_diff")
     // AFTER
    .select("amount_diff, payment_diff, apply_discount, damage_amount, damage_payment, period")
    .eq("supplier_id", supplierId)
    .eq("outlet", outlet)
    .eq("period", period)
    .maybeSingle();
  if (error) { console.error("getSupplierDiff error:", error); return null; }
  if (!data) return null;
  return {
    amountDiff: Number(data.amount_diff) || 0,
    paymentDiff: Number(data.payment_diff) || 0,
    damageAmount: Number(data.damage_amount) || 0,
    damagePayment: Number(data.damage_payment) || 0,
    // null/undefined means "never saved for this outlet+supplier+month" —
    // callers use this to fall back to the default-supplier-list rule.
    applyDiscount: data.apply_discount === null || data.apply_discount === undefined ? null : !!data.apply_discount,
    period: data.period,
  };
}
// AFTER
export async function setSupplierDiff(supplierId, outlet = "ALL", period = null, amountDiff, paymentDiff, applyDiscount, damageAmount, damagePayment) {
  const payload = {
    supplier_id: supplierId,
    outlet,
    period,
    amount_diff: Number(amountDiff) || 0,
    payment_diff: Number(paymentDiff) || 0,
    updated_at: new Date().toISOString(),
  };
  // Only include apply_discount in the write when the caller actually
  // passed something — so existing callers that still call this with
  // just (supplierId, outlet, period, amountDiff, paymentDiff) behave
  // exactly as before and never blank out a previously saved value.
  
  // AFTER
  if (applyDiscount !== undefined) payload.apply_discount = !!applyDiscount;
  // Same guard as apply_discount: callers that don't pass damage values
  // never blank out previously saved ones.
  if (damageAmount  !== undefined) payload.damage_amount  = Number(damageAmount)  || 0;
  if (damagePayment !== undefined) payload.damage_payment = Number(damagePayment) || 0;

  const { data, error } = await supabase
    .from("supplier_diff")
    .upsert(payload, { onConflict: "supplier_id,outlet,period" })
    .select()
    .maybeSingle();
  if (error) { console.error("setSupplierDiff error:", error); return null; }
  // AFTER
  return data ? {
    amountDiff: Number(data.amount_diff) || 0,
    paymentDiff: Number(data.payment_diff) || 0,
    damageAmount: Number(data.damage_amount) || 0,
    damagePayment: Number(data.damage_payment) || 0,
    applyDiscount: data.apply_discount === null || data.apply_discount === undefined ? null : !!data.apply_discount,
    period: data.period,
  } : null;
}
// NEW — Owners' Capital, scoped per outlet + month (mirrors getSupplierBF/setSupplierBF)
export async function getOwnersCapital(outlet, month) {
  const { data, error } = await supabase
    .from("owners_capital")
    .select("*")
    .eq("outlet_id", outlet)
    .eq("month", month)
    .maybeSingle();
  if (error || !data) return null;
  return { date: data.date, amount: Number(data.amount) || 0 };
}

export async function setOwnersCapital(outlet, date, amount, month) {
  const payload = { outlet_id: outlet, month, date, amount: parseFloat(amount) || 0 };
  const { data, error } = await supabase
    .from("owners_capital")
    .upsert(payload, { onConflict: "outlet_id,month" })
    .select()
    .maybeSingle();
  if (error) { console.error("setOwnersCapital failed:", error); return null; }
  return { date: data.date, amount: Number(data.amount) || 0 };
}
// Deletes a main-stock item and all its outlet overrides, so a deleted
// item cannot come back on the next admin save or on staff screens.
export async function deleteInventoryItem(id, itemKey) {
  const { data, error: e1 } = await supabase
    .from("inventory_master").delete().eq("id", id).select("id");
  if (e1) { console.error("deleteInventoryItem (master):", e1); throw e1; }
  if (!data || data.length === 0) {
    const msg = `Not deleted: no database row matched id "${id}" (check permissions or the id)`;
    console.error(msg);
    throw new Error(msg);
  }

  const { error: e2 } = await supabase.from("outlet_price_history").delete().eq("item_key", itemKey);
  if (e2) console.error("deleteInventoryItem (price history):", e2);

  const { error: e3 } = await supabase.from("outlet_item_flags").delete().eq("item_key", itemKey);
  if (e3) console.error("deleteInventoryItem (flags):", e3);
}
// Saves ONE main-stock item. Never writes the whole list, so a stale
// browser copy can no longer overwrite other items' price history.
export async function upsertInventoryItem(item) {
  const row = {
    id:            item.id,
    code:          item.code,
    name:          item.name,
    description:   item.description || null,
    type:          item.type || null,
    supplier_id:   item.supplier,
    unit_cost:     Number(item.unitCost) || 0,
    selling_price: Number(item.sellingPrice) || 0,
    qty:           Number(item.qty) || 0,
    price_history: item.priceHistory || [],
  };
  const { error } = await supabase
    .from("inventory_master")
    .upsert(row, { onConflict: "id" });
  if (error) { console.error("upsertInventoryItem:", error); throw error; }
}
export async function getCrateOpenings(outlet, crateType) {
  const { data, error } = await supabase
    .from("crate_opening")
    .select("effective_date, qty")
    .eq("outlet_id", outlet)
    .eq("crate_type", crateType)
    .order("effective_date");
  if (error) throw error;
  return data || [];
}

export async function saveCrateOpening(outlet, crateType, date, qty) {
  const { error } = await supabase
    .from("crate_opening")
    .upsert(
      { outlet_id: outlet, crate_type: crateType, effective_date: date, qty },
      { onConflict: "outlet_id,crate_type,effective_date" }
    );
  if (error) throw error;
}