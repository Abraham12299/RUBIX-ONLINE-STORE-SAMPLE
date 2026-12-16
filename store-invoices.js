'use strict';
/* =================================================================
   RUBIX ONLINE STORE — invoices & clients (admin)
   Invoice list · create/edit · detail (payments, WhatsApp, PDF) · clients
   Collections: invoices · clients · invoiceMeta/settings  (admin only)
   ================================================================= */

const IV = { started: false, unsubs: [], invoices: [], clients: [], cfg: null, loaded: { inv: false, cli: false }, draft: null, selClient: null, sort: 'date' };
const IV_DEFAULT = {
  businessName: 'RUBIX STUDIOS GH', phone: CFG.PHONE_DISPLAY, email: '', address: 'Accra, Ghana',
  vatRate: 0, termsDays: 14, payDetails: `MTN MoMo: ${CFG.MOMO_NUMBER} (${CFG.MOMO_NAME})`, prefix: 'INV', nextNo: 1
};
const ivCfg = () => Object.assign({}, IV_DEFAULT, IV.cfg || {});
const META = () => col('invoiceMeta').doc('settings');
const r2 = v => Math.round(num(v) * 100) / 100;

function startInvoices() {
  if (IV.started || !S.isAdmin || !FB_OK) return;
  IV.started = true;
  const err = n => e => { console.error('[invoices ' + n + ']', e); toast(`Could not load ${n}: ${e.code || e.message}`, 'err'); };
  IV.unsubs.push(col('invoices').orderBy('createdAt', 'desc').limit(800)
    .onSnapshot(s => { IV.invoices = s.docs.map(d => ({ ...d.data(), id: d.id })); IV.loaded.inv = true; adminChanged(); }, err('invoices')));
  IV.unsubs.push(col('clients').limit(1000)
    .onSnapshot(s => { IV.clients = s.docs.map(d => ({ ...d.data(), id: d.id })).sort((a, b) => String(a.name).localeCompare(String(b.name))); IV.loaded.cli = true; adminChanged(); }, err('clients')));
  IV.unsubs.push(META().onSnapshot(s => { IV.cfg = s.exists ? s.data() : {}; adminChanged(); }, () => { IV.cfg = {}; }));
}
function stopInvoices() { IV.unsubs.forEach(f => f()); IV.unsubs = []; IV.started = false; IV.invoices = []; IV.clients = []; IV.cfg = null; IV.loaded = { inv: false, cli: false }; IV.draft = null; }
on('auth', () => { if (!S.isAdmin) stopInvoices(); });

/* ---------------- maths + status ---------------- */
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + num(n)); return d.toISOString().slice(0, 10); };
const fmtISO = iso => iso ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
function invCalc(inv) {
  const sub = r2((inv.items || []).reduce((s, i) => s + num(i.qty) * num(i.price), 0));
  const disc = Math.min(sub, r2(inv.discount));
  const vat = r2((sub - disc) * num(inv.vatRate) / 100);
  const total = r2(sub - disc + vat);
  const paid = r2((inv.payments || []).reduce((s, p) => s + num(p.amount), 0));
  return { sub, disc, vat, total, paid, balance: r2(total - paid) };
}
function invStatus(inv) {
  if (inv.status === 'draft') return 'draft';
  const c = invCalc(inv);
  if (c.total > 0 && c.balance <= 0.004) return 'paid';
  if (inv.dueDate && inv.dueDate < todayISO()) return 'overdue';
  return c.paid > 0 ? 'partial' : 'sent';
}
const IV_LABEL = { draft: 'Draft', sent: 'Sent', paid: 'Paid', overdue: 'Overdue', partial: 'Partial' };
const ivPill = s => `<span class="ipill ipill--${s}">${IV_LABEL[s] || s}</span>`;
const ivAct = text => ({ at: Date.now(), by: S.user?.email || 'admin', text });

async function nextNumber() {
  let out;
  await db.runTransaction(async tx => {
    const s = await tx.get(META());
    const c = Object.assign({}, IV_DEFAULT, s.exists ? s.data() : {});
    const y = new Date().getFullYear();
    let n = Math.max(1, Math.floor(num(c.nextNo)) || 1);
    if (num(c.year) && num(c.year) !== y) n = 1;
    while (IV.invoices.some(i => i.number === `${c.prefix || 'INV'}-${y}-${String(n).padStart(4, '0')}`)) n++;
    out = `${c.prefix || 'INV'}-${y}-${String(n).padStart(4, '0')}`;
    tx.set(META(), { nextNo: n + 1, year: y }, { merge: true });
  });
  return out;
}
function previewNumber() {
  const c = ivCfg(), y = new Date().getFullYear();
  let n = num(c.year) && num(c.year) !== y ? 1 : Math.max(1, Math.floor(num(c.nextNo)) || 1);
  return `${c.prefix || 'INV'}-${y}-${String(n).padStart(4, '0')}`;
}

/* ---------------- shared bits ---------------- */
function blankDraft(extra) {
  const c = ivCfg(), t = todayISO();
  return Object.assign({ id: null, clientId: null, client: { name: '', phone: '', email: '', address: '' }, issueDate: t, dueDate: addDays(t, c.termsDays), items: [{ desc: '', qty: 1, price: 0 }], vatRate: num(c.vatRate), discount: 0, notes: c.payDetails ? 'Payment: ' + c.payDetails : '', status: 'draft' }, extra || {});
}
function clientStats(cl) {
  const mine = IV.invoices.filter(i => i.clientId === cl.id || (!i.clientId && i.client?.name && i.client.name.toLowerCase() === String(cl.name).toLowerCase()));
  const sent = mine.filter(i => i.status !== 'draft');
  return {
    list: mine, invoiced: r2(sent.reduce((s, i) => s + invCalc(i).total, 0)),
    outstanding: r2(sent.reduce((s, i) => s + Math.max(0, invCalc(i).balance), 0)),
    overdue: sent.some(i => invStatus(i) === 'overdue'),
    last: mine.reduce((m, i) => Math.max(m, num(i.createdAt)), 0)
  };
}
const ivBack = (to, label) => `<a href="${to}" class="ivback">${ico('arrowL', 'i--sm')} ${label}</a>`;

/* =================================================================
   INVOICE LIST
   ================================================================= */
function vInvoices(args) {
  const sub = args[1];
  if (sub === 'new' || sub === 'edit') return vInvoiceEdit(args);
  if (sub === 'view') return vInvoiceView(args[2]);
  if (!IV.loaded.inv) return head('Billing', 'Invoices') + loading();
  const f = AD.filter.inv || 'all', q = AD.q.inv || '';
  const base = IV.invoices.filter(i => match(q, i.number, i.client?.name, i.client?.phone, i.sourceRef));
  const list = base.filter(i => f === 'all' || invStatus(i) === f);
  const sorters = { date: (a, b) => num(b.createdAt) - num(a.createdAt), due: (a, b) => String(a.dueDate).localeCompare(String(b.dueDate)), amount: (a, b) => invCalc(b).total - invCalc(a).total };
  list.sort(sorters[IV.sort] || sorters.date);
  const lim = AD.limit.inv || 30;
  const chip = (v, l) => `<button class="chip ${f === v ? 'on' : ''}" data-act="adFilter" data-key="inv" data-v="${v}">${l}<span class="n">${base.filter(i => v === 'all' || invStatus(i) === v).length}</span></button>`;
  const sent = IV.invoices.filter(i => i.status !== 'draft');
  const tot = k => r2(sent.filter(i => !k || invStatus(i) === k).reduce((s, i) => s + (k ? invCalc(i).balance : invCalc(i).total), 0));
  const acts = i => `<button class="btn btn--ghost btn--xs" data-act="go" data-to="#/admin/invoices/view/${esc(i.id)}">View</button>${i.status === 'draft' || invStatus(i) !== 'paid' ? `<button class="btn btn--ghost btn--xs" data-act="go" data-to="#/admin/invoices/edit/${esc(i.id)}">Edit</button>` : ''}<button class="btn btn--wa btn--xs" data-act="ivSend" data-id="${esc(i.id)}" aria-label="Send on WhatsApp">${WA_ICON}</button>${invStatus(i) !== 'paid' && i.status !== 'draft' ? `<button class="btn btn--teal btn--xs" data-act="ivPay" data-id="${esc(i.id)}">Mark paid</button>` : ''}<button class="btn btn--danger btn--xs" data-act="ivDel" data-id="${esc(i.id)}" aria-label="Delete">${ico('trash', 'i--sm')}</button>`;
  return `${head('Billing', 'Invoices', `<button class="btn btn--teal btn--sm" data-act="ivNew">${ico('plus', 'i--sm')} Create invoice</button>`)}
    <div class="kpis" style="margin-bottom:16px">
      <div class="kpi kpi--dark"><p class="kicker">Total invoiced</p><b>${money(tot())}</b><small>${pluralize(sent.length, 'invoice')} sent</small></div>
      <div class="kpi"><p class="kicker">Paid</p><b>${sent.filter(i => invStatus(i) === 'paid').length}</b><small>${money(r2(sent.reduce((s, i) => s + invCalc(i).paid, 0)))} received</small></div>
      <div class="kpi"><p class="kicker">Pending</p><b>${sent.filter(i => ['sent', 'partial'].includes(invStatus(i))).length}</b><small>${money(r2(tot('sent') + tot('partial')))} to collect</small></div>
      <div class="kpi"><p class="kicker">Overdue</p><b class="${tot('overdue') ? 'out' : ''}">${sent.filter(i => invStatus(i) === 'overdue').length}</b><small>${money(tot('overdue'))} late</small></div>
    </div>
    <div class="toolbar">${searchBox('inv', 'Search invoice number, client or order')}<select class="select" style="width:auto;min-height:44px" data-onchange="ivSort" aria-label="Sort">${[['date', 'Sort: newest'], ['due', 'Sort: due date'], ['amount', 'Sort: amount']].map(([v, l]) => `<option value="${v}" ${IV.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="chips" style="margin-bottom:14px">${chip('all', 'All')}${chip('draft', 'Draft')}${chip('sent', 'Sent')}${chip('partial', 'Partial')}${chip('paid', 'Paid')}${chip('overdue', 'Overdue')}</div>
    ${list.length ? `<div class="tscroll"><table class="ftable ftable--cards ivtable">
      <thead><tr><th>Invoice</th><th>Client</th><th>Due date</th><th style="text-align:right">Amount</th><th>Status</th><th style="text-align:right">Actions</th></tr></thead>
      <tbody>${list.slice(0, lim).map(i => `<tr>
        <td><a class="link" href="#/admin/invoices/view/${esc(i.id)}"><b>${esc(i.number || 'Draft')}</b></a>${i.sourceRef ? `<div class="mute2" style="font-size:11.5px">from ${esc(i.sourceRef)}</div>` : ''}</td>
        <td data-l="Client">${esc(i.client?.name || '—')}</td>
        <td data-l="Due">${fmtISO(i.dueDate)}</td>
        <td data-l="Amount" style="text-align:right"><b>${money(invCalc(i).total)}</b></td>
        <td>${ivPill(invStatus(i))}</td>
        <td class="ivacts">${acts(i)}</td></tr>`).join('')}</tbody></table></div>${moreBtn('inv', lim, list.length)}`
      : `<div class="empty">${ico('receipt')}<b>${q || f !== 'all' ? 'No invoices match' : 'No invoices yet'}</b>${q || f !== 'all' ? 'Try another search or filter.' : 'Create one, or turn a shop order into an invoice from Shop orders.'}<div style="margin-top:14px"><button class="btn btn--teal btn--sm" data-act="ivNew">${ico('plus', 'i--sm')} Create invoice</button></div></div>`}`;
}
ACT.ivSort = el => { IV.sort = el.value; rerender(); };
ACT.ivNew = el => { IV.draft = blankDraft(el?.dataset?.client ? clientPrefill(el.dataset.client) : {}); go('#/admin/invoices/new'); };
function clientPrefill(id) { const c = IV.clients.find(x => x.id === id); return c ? { clientId: c.id, client: { name: c.name || '', phone: c.phone || '', email: c.email || '', address: c.address || '' } } : {}; }

/* =================================================================
   CREATE / EDIT
   ================================================================= */
function vInvoiceEdit(args) {
  const editing = args[1] === 'edit' ? IV.invoices.find(i => i.id === args[2]) : null;
  if (args[1] === 'edit') {
    if (!IV.loaded.inv) return head('Billing', 'Edit invoice') + loading();
    if (!editing) return head('Billing', 'Invoice not found') + `<div class="empty">${ico('receipt')}<b>This invoice no longer exists</b><a class="link" href="#/admin/invoices">Back to invoices</a></div>`;
    if (!IV.draft || IV.draft.id !== editing.id) IV.draft = JSON.parse(JSON.stringify({ ...editing, items: editing.items?.length ? editing.items : [{ desc: '', qty: 1, price: 0 }] }));
  } else if (!IV.draft || IV.draft.id) IV.draft = blankDraft();
  const d = IV.draft, c = invCalc(d);
  const num_ = d.number || previewNumber() + ' (auto)';
  return `<div class="ivhead">${ivBack(d.id ? '#/admin/invoices/view/' + esc(d.id) : '#/admin/invoices', d.id ? 'Back to invoice' : 'Invoices')}</div>
  ${head('Billing', d.id ? 'Edit invoice' : 'New invoice', `<span class="ivnum">${esc(num_)}</span>${ivPill(d.id ? invStatus(d) : 'draft')}`)}
  <div class="ivedit">
    <div class="stack">
      <div class="panel"><div class="panel__head"><h3>Client</h3><button class="btn btn--ghost btn--xs" data-act="ivClientNew">${ico('plus', 'i--sm')} Add new client</button></div><div class="panel__body" style="padding-top:14px">
        <select class="select" data-onchange="ivPickClient" aria-label="Choose client"><option value="">— Choose a saved client or type below —</option>${IV.clients.map(cl => `<option value="${esc(cl.id)}" ${d.clientId === cl.id ? 'selected' : ''}>${esc(cl.name)}${cl.phone ? ' · ' + esc(cl.phone) : ''}</option>`).join('')}</select>
        <div class="form-grid" style="margin-top:12px">
          <label class="field full"><span>Bill to (name / business)</span><input id="iv-cn" class="input" value="${esc(d.client.name)}" data-oninput="ivField" data-f="client.name" placeholder="e.g. Osu Streetwear Co."></label>
          <label class="field"><span>Phone / WhatsApp</span><input id="iv-cp" class="input" type="tel" value="${esc(d.client.phone)}" data-oninput="ivField" data-f="client.phone" placeholder="024 412 3456"></label>
          <label class="field"><span>Email</span><input id="iv-ce" class="input" type="email" value="${esc(d.client.email)}" data-oninput="ivField" data-f="client.email" placeholder="optional"></label>
          <label class="field full"><span>Address</span><input id="iv-ca" class="input" value="${esc(d.client.address)}" data-oninput="ivField" data-f="client.address" placeholder="optional"></label>
        </div></div></div>
      <div class="panel"><div class="panel__head"><h3>Dates</h3></div><div class="panel__body" style="padding-top:14px"><div class="form-grid">
        <label class="field"><span>Invoice date</span><input id="iv-di" class="input" type="date" value="${esc(d.issueDate)}" data-oninput="ivField" data-f="issueDate"></label>
        <label class="field"><span>Due date</span><input id="iv-dd" class="input" type="date" value="${esc(d.dueDate)}" data-oninput="ivField" data-f="dueDate"></label>
      </div></div></div>
      <div class="panel"><div class="panel__head"><h3>Line items</h3><button class="btn btn--ghost btn--xs" data-act="ivAddItem">${ico('plus', 'i--sm')} Add item</button></div><div class="panel__body" style="padding-top:12px">
        <div class="ivitems">${d.items.map((it, i) => `<div class="ivitem">
          <label class="field ivitem__d"><span>Description</span><input id="iv-i${i}d" class="input" value="${esc(it.desc)}" data-oninput="ivField" data-f="items.${i}.desc" placeholder="e.g. 260gsm Plain Shirt (Black · L)"></label>
          <label class="field"><span>Qty</span><input id="iv-i${i}q" class="input" type="number" min="0" step="1" value="${num(it.qty)}" data-oninput="ivField" data-f="items.${i}.qty"></label>
          <label class="field"><span>Unit (GH₵)</span><input id="iv-i${i}p" class="input" type="number" min="0" step="0.01" value="${num(it.price)}" data-oninput="ivField" data-f="items.${i}.price"></label>
          <div class="ivitem__t"><span class="kicker">Line total</span><b id="iv-lt${i}">${money(num(it.qty) * num(it.price))}</b></div>
          <button class="line__x" data-act="ivRmItem" data-i="${i}" aria-label="Remove item" ${d.items.length < 2 ? 'disabled' : ''}>${ico('trash', 'i--sm')}</button>
        </div>`).join('')}</div>
      </div></div>
      <label class="field"><span>Notes (shown on the invoice)</span><textarea id="iv-notes" class="textarea" data-oninput="ivField" data-f="notes" placeholder="Payment details, terms…">${esc(d.notes || '')}</textarea></label>
    </div>
    <aside class="ivside">
      <div class="panel"><div class="panel__head"><h3>Summary</h3></div><div class="panel__body" style="padding-top:12px">
        <div class="totals">
          <div><span class="muted">Subtotal</span><b id="iv-sub">${money(c.sub)}</b></div>
          <div><span class="muted">Discount (GH₵)</span><input id="iv-disc" class="input input--sm" type="number" min="0" step="0.01" value="${num(d.discount)}" data-oninput="ivField" data-f="discount" style="width:110px;text-align:right"></div>
          <div><span class="muted">VAT / tax (%)</span><input id="iv-vatr" class="input input--sm" type="number" min="0" max="100" step="0.5" value="${num(d.vatRate)}" data-oninput="ivField" data-f="vatRate" style="width:110px;text-align:right"></div>
          <div><span class="muted">Tax amount</span><b id="iv-vat">${money(c.vat)}</b></div>
          <div class="grand"><span>Total</span><span id="iv-total">${money(c.total)}</span></div>
        </div>
        <button class="btn btn--ghost btn--block" style="margin-top:14px" data-act="ivSave" data-send="0">Save${d.id && d.status !== 'draft' ? ' changes' : ' as draft'}</button>
        <button class="btn btn--teal btn--block" style="margin-top:8px" data-act="ivSave" data-send="1">${WA_ICON} Save and send on WhatsApp</button>
        <p class="hint" style="text-align:center">The invoice number is given when you first save.</p>
      </div></div>
    </aside>
  </div>`;
}
function ivPaintTotals() {
  const d = IV.draft; if (!d) return;
  const c = invCalc(d);
  d.items.forEach((it, i) => { const el = $('#iv-lt' + i); if (el) el.textContent = money(num(it.qty) * num(it.price)); });
  [['#iv-sub', c.sub], ['#iv-vat', c.vat], ['#iv-total', c.total]].forEach(([s, v]) => { const el = $(s); if (el) el.textContent = money(v); });
}
ACT.ivField = el => {
  if (!IV.draft) return;
  const v = el.type === 'number' ? num(el.value) : el.value;
  setPath(IV.draft, el.dataset.f, v);
  ivPaintTotals();
};
ACT.ivPickClient = el => { if (!IV.draft) return; const p = clientPrefill(el.value); if (p.clientId) Object.assign(IV.draft, p); else IV.draft.clientId = null; rerender(); };
ACT.ivAddItem = () => { IV.draft.items.push({ desc: '', qty: 1, price: 0 }); rerender(); setTimeout(() => $('#iv-i' + (IV.draft.items.length - 1) + 'd')?.focus(), 60); };
ACT.ivRmItem = el => { if (IV.draft.items.length < 2) return; IV.draft.items.splice(num(el.dataset.i), 1); rerender(); };
ACT.ivSave = async el => {
  const d = IV.draft; if (!d) return;
  const send = el.dataset.send === '1';
  const items = d.items.map(i => ({ desc: String(i.desc || '').trim(), qty: Math.max(0, num(i.qty)), price: Math.max(0, r2(i.price)) })).filter(i => i.desc && i.qty > 0);
  if (String(d.client.name || '').trim().length < 2) { toast('Enter who the invoice is for', 'err'); $('#iv-cn')?.focus(); return; }
  if (!items.length) { toast('Add at least one line item with a description and quantity', 'err'); return; }
  if (d.dueDate && d.issueDate && d.dueDate < d.issueDate) { toast('The due date is before the invoice date', 'err'); return; }
  if (send && !validPhone(d.client.phone || '')) { toast('Add the client\'s WhatsApp number to send it', 'err'); $('#iv-cp')?.focus(); return; }
  // open the WhatsApp tab now, while the tap still counts — browsers block pop-ups opened after a wait
  const win = send ? window.open('', '_blank') : null;
  const calc = invCalc({ ...d, items });
  const client = { name: d.client.name.trim(), phone: String(d.client.phone || '').trim(), email: String(d.client.email || '').trim(), address: String(d.client.address || '').trim() };
  const data = { client, clientId: d.clientId || null, issueDate: d.issueDate || todayISO(), dueDate: d.dueDate || '', items, vatRate: num(d.vatRate), discount: calc.disc, notes: String(d.notes || '').trim().slice(0, 1500), subtotal: calc.sub, vat: calc.vat, total: calc.total, status: send ? 'sent' : (d.status === 'sent' ? 'sent' : 'draft'), updatedAt: Date.now() };
  Busy.show('Saving invoice…');
  try {
    if (!data.clientId) {
      const same = IV.clients.find(c => String(c.name).toLowerCase() === client.name.toLowerCase());
      data.clientId = same ? same.id : (await col('clients').add({ ...client, createdAt: Date.now() })).id;
    }
    let id = d.id;
    if (!id) {
      data.number = await nextNumber();
      id = (await col('invoices').add({ ...data, payments: [], sourceRef: d.sourceRef || null, createdAt: Date.now(), createdBy: S.user?.email || 'admin', activity: [ivAct('Created' + (d.sourceRef ? ' from order ' + d.sourceRef : ''))] })).id;
    } else {
      await col('invoices').doc(id).update({ ...data, activity: firebase.firestore.FieldValue.arrayUnion(ivAct('Edited')) });
    }
    Busy.hide();
    IV.draft = null;
    toast(send ? 'Saved — opening WhatsApp' : 'Invoice saved');
    if (send) await sendInvoice({ ...data, id, number: data.number || d.number, payments: d.payments || [] }, win);
    go('#/admin/invoices/view/' + id);
  } catch (e) { Busy.hide(); if (win) try { win.close(); } catch { } console.error('[invoice save]', e); toast(e.code === 'permission-denied' ? 'Permission denied — publish the new Firestore rules' : e.message, 'err'); }
};

/* =================================================================
   DETAIL
   ================================================================= */
function vInvoiceView(id) {
  if (!IV.loaded.inv) return head('Billing', 'Invoice') + loading();
  const i = IV.invoices.find(x => x.id === id);
  if (!i) return `<div class="ivhead">${ivBack('#/admin/invoices', 'Invoices')}</div>` + head('Billing', 'Invoice not found') + `<div class="empty">${ico('receipt')}<b>This invoice no longer exists</b></div>`;
  const c = invCalc(i), st = invStatus(i), cfg = ivCfg();
  return `<div class="ivhead">${ivBack('#/admin/invoices', 'Invoices')}</div>
  ${head(`Issued ${fmtISO(i.issueDate)} · Due ${fmtISO(i.dueDate)}`, esc(i.number || 'Draft'), ivPill(st))}
  <div class="ivedit">
    <div class="stack">
      <div class="panel ivdoc"><div class="panel__body" style="padding:20px">
        <div class="ivparties">
          <div><p class="kicker">From</p><b>${esc(cfg.businessName)}</b><div class="muted">${esc(cfg.address)}</div><div class="muted">${esc(cfg.phone)}${cfg.email ? ' · ' + esc(cfg.email) : ''}</div></div>
          <div><p class="kicker">Bill to</p><b>${esc(i.client?.name)}</b>${i.client?.address ? `<div class="muted">${esc(i.client.address)}</div>` : ''}<div class="muted">${esc(i.client?.phone || '')}${i.client?.email ? ' · ' + esc(i.client.email) : ''}</div></div>
        </div>
        <div class="ivlines">${(i.items || []).map(it => `<div class="ivline"><div class="grow"><b>${esc(it.desc)}</b><div class="muted" style="font-size:12.5px">${num(it.qty)} × ${money(it.price)}</div></div><b>${money(num(it.qty) * num(it.price))}</b></div>`).join('')}</div>
        <div class="totals" style="margin-top:12px">
          <div><span class="muted">Subtotal</span><b>${money(c.sub)}</b></div>
          ${c.disc ? `<div class="ok"><span>Discount</span><b>−${money(c.disc)}</b></div>` : ''}
          ${num(i.vatRate) ? `<div><span class="muted">VAT / tax (${num(i.vatRate)}%)</span><b>${money(c.vat)}</b></div>` : ''}
          <div class="grand"><span>Total</span><span>${money(c.total)}</span></div>
          ${c.paid ? `<div class="ok"><span>Paid</span><b>−${money(c.paid)}</b></div><div class="grand"><span>Balance due</span><span>${money(Math.max(0, c.balance))}</span></div>` : ''}
        </div>
        ${i.notes ? `<div class="note" style="margin-top:14px">${ico('info')}<div style="white-space:pre-wrap">${esc(i.notes)}</div></div>` : ''}
      </div></div>
      <div class="panel"><div class="panel__head"><h3>Payment history</h3>${st !== 'paid' && i.status !== 'draft' ? `<button class="btn btn--ghost btn--xs" data-act="ivPay" data-id="${esc(i.id)}" data-partial="1">${ico('plus', 'i--sm')} Record payment</button>` : ''}</div><div class="panel__body">
        ${(i.payments || []).length ? i.payments.map((p, k) => `<div class="mini"><span class="ipill ipill--paid">${esc(p.method || 'Payment')}</span><div class="grow"><b>${money(p.amount)}</b><div class="muted" style="font-size:12px">${fmtISO(p.date)}${p.note ? ' · ' + esc(p.note) : ''}</div></div><button class="line__x" data-act="ivPayDel" data-id="${esc(i.id)}" data-k="${k}" aria-label="Remove payment">${ico('x', 'i--sm')}</button></div>`).join('') : `<p class="muted" style="padding:12px 0;font-size:13px">No payments recorded yet.</p>`}
      </div></div>
      <div class="panel"><div class="panel__head"><h3>Activity</h3></div><div class="panel__body">
        ${[...(i.activity || [])].reverse().map(a => `<div class="mini"><span class="ivdot"></span><div class="grow">${esc(a.text)}<div class="muted" style="font-size:12px">${fmtDate(a.at)} · ${esc(a.by || '')}</div></div></div>`).join('') || '<p class="muted" style="padding:12px 0">—</p>'}
      </div></div>
    </div>
    <aside class="ivside"><div class="panel"><div class="panel__head"><h3>Actions</h3></div><div class="panel__body ivbtns">
      ${st !== 'paid' && i.status !== 'draft' ? `<button class="btn btn--teal btn--block" data-act="ivPay" data-id="${esc(i.id)}">${ico('check', 'i--sm')} Mark as paid</button>` : ''}
      <button class="btn btn--wa btn--block" data-act="ivSend" data-id="${esc(i.id)}">${WA_ICON} ${i.status === 'draft' ? 'Send' : 'Resend'} on WhatsApp</button>
      <button class="btn btn--ghost btn--block" data-act="ivPdf" data-id="${esc(i.id)}">${ico('download', 'i--sm')} Download PDF / print</button>
      <button class="btn btn--ghost btn--block" data-act="ivCopy" data-id="${esc(i.id)}">${ico('copy', 'i--sm')} Copy summary</button>
      ${st !== 'paid' ? `<a class="btn btn--ghost btn--block" href="#/admin/invoices/edit/${esc(i.id)}">${ico('edit', 'i--sm')} Edit</a>` : ''}
      <button class="btn btn--ghost btn--block" data-act="ivDup" data-id="${esc(i.id)}">${ico('copy', 'i--sm')} Duplicate</button>
      <button class="btn btn--danger btn--block" data-act="ivDel" data-id="${esc(i.id)}" data-back="1">${ico('trash', 'i--sm')} Delete</button>
      ${i.sourceRef ? `<p class="hint">Made from order <b>${esc(i.sourceRef)}</b></p>` : ''}
    </div></div></aside>
  </div>`;
}
const getInv = id => IV.invoices.find(i => i.id === id);
function invMessage(i) {
  const c = invCalc(i), cfg = ivCfg();
  const L = [`Hello ${i.client?.name || ''}, here is your invoice from *${cfg.businessName}*.`, '', `*Invoice:* ${i.number}`, `*Date:* ${fmtISO(i.issueDate)}`, i.dueDate ? `*Due:* ${fmtISO(i.dueDate)}` : null, ''];
  (i.items || []).forEach(it => L.push(`• ${it.desc} × ${num(it.qty)} = ${money(num(it.qty) * num(it.price))}`));
  L.push('', `Subtotal: ${money(c.sub)}`);
  if (c.disc) L.push(`Discount: −${money(c.disc)}`);
  if (num(i.vatRate)) L.push(`VAT / tax (${num(i.vatRate)}%): ${money(c.vat)}`);
  L.push(`*TOTAL: ${money(c.total)}*`);
  if (c.paid) L.push(`Paid: ${money(c.paid)}`, `*Balance due: ${money(Math.max(0, c.balance))}*`);
  if (cfg.payDetails) L.push('', `*Payment:* ${cfg.payDetails}`, `Please use ${i.number} as the reference.`);
  L.push('', 'Thank you!');
  return L.filter(x => x != null).join('\n');
}
async function sendInvoice(i, win) {
  const to = i.client?.phone ? intlPhone(i.client.phone) : '';
  const url = to ? waLink(invMessage(i), to) : `https://wa.me/?text=${encodeURIComponent(invMessage(i))}`;
  if (win) { try { win.opener = null; win.location.href = url; } catch { openUrl(url); } } else openUrl(url);
  try { await col('invoices').doc(i.id).update({ ...(i.status === 'draft' ? { status: 'sent' } : {}), sentAt: Date.now(), activity: firebase.firestore.FieldValue.arrayUnion(ivAct('Sent on WhatsApp' + (to ? ' to +' + to : ''))) }); } catch (e) { console.warn('[send]', e); }
}
ACT.ivSend = el => { const i = getInv(el.dataset.id); if (i) sendInvoice(i); };
ACT.ivCopy = el => { const i = getInv(el.dataset.id); if (i) copyText(invMessage(i), 'Invoice summary copied'); };
ACT.ivPay = el => {
  const i = getInv(el.dataset.id); if (!i) return;
  const c = invCalc(i), partial = el.dataset.partial === '1';
  modal({
    title: partial ? 'Record a payment' : 'Mark as paid', size: 'sm',
    body: `<div class="stack"><p class="muted" style="font-size:14px">${esc(i.number)} · balance <b>${money(Math.max(0, c.balance))}</b></p>
      <div class="form-grid"><label class="field"><span>Amount (GH₵)</span><input id="pay-amt" class="input" type="number" min="0" step="0.01" value="${Math.max(0, c.balance)}"></label>
      <label class="field"><span>Date</span><input id="pay-date" class="input" type="date" value="${todayISO()}"></label></div>
      <label class="field"><span>Method</span><select id="pay-m" class="select"><option>Mobile Money</option><option>Bank transfer</option><option>Cash</option><option>Other</option></select></label>
      <label class="field"><span>Note (optional)</span><input id="pay-note" class="input" placeholder="e.g. MoMo ref 3829…"></label></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Save payment', cls: 'btn--teal', onClick: async root => {
      const amt = r2($('#pay-amt', root).value);
      if (amt <= 0) { toast('Enter the amount received', 'err'); return false; }
      const p = { amount: amt, date: $('#pay-date', root).value || todayISO(), method: $('#pay-m', root).value, note: $('#pay-note', root).value.trim().slice(0, 140), at: Date.now() };
      try {
        await col('invoices').doc(i.id).update({ payments: firebase.firestore.FieldValue.arrayUnion(p), updatedAt: Date.now(), activity: firebase.firestore.FieldValue.arrayUnion(ivAct(`Payment of ${money(amt)} recorded (${p.method})`)) });
        toast(amt >= c.balance ? `${i.number} paid in full` : `${money(amt)} recorded`);
      } catch (e) { toast(e.code === 'permission-denied' ? 'Permission denied — publish the new Firestore rules' : e.message, 'err'); return false; }
    } }]
  });
};
ACT.ivPayDel = async el => {
  const i = getInv(el.dataset.id); if (!i) return;
  const p = (i.payments || [])[num(el.dataset.k)]; if (!p) return;
  if (!(await confirmBox('Remove payment?', `${money(p.amount)} on ${fmtISO(p.date)} will be removed from ${esc(i.number)}.`, 'Remove', true))) return;
  await safely('remove payment', () => col('invoices').doc(i.id).update({ payments: i.payments.filter((_, k) => k !== num(el.dataset.k)), activity: firebase.firestore.FieldValue.arrayUnion(ivAct(`Payment of ${money(p.amount)} removed`)) }));
};
ACT.ivDel = async el => {
  const i = getInv(el.dataset.id); if (!i) return;
  if (!(await confirmBox('Delete invoice?', `${esc(i.number || 'This draft')} for ${esc(i.client?.name || '')} will be permanently deleted.`, 'Delete', true))) return;
  await safely('delete invoice', async () => { await col('invoices').doc(i.id).delete(); toast('Invoice deleted'); if (el.dataset.back) go('#/admin/invoices'); });
};
ACT.ivDup = el => {
  const i = getInv(el.dataset.id); if (!i) return;
  IV.draft = blankDraft({ clientId: i.clientId || null, client: { ...i.client }, items: JSON.parse(JSON.stringify(i.items || [])), vatRate: num(i.vatRate), discount: num(i.discount), notes: i.notes || '' });
  go('#/admin/invoices/new'); toast('Copy ready — check it and save');
};
ACT.ivPdf = el => {
  const i = getInv(el.dataset.id); if (!i) return;
  const c = invCalc(i), cfg = ivCfg(), st = invStatus(i);
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to download the invoice', 'err');
  const rows = (i.items || []).map(it => `<tr><td>${esc(it.desc)}</td><td>${num(it.qty)}</td><td>${money(it.price)}</td><td>${money(num(it.qty) * num(it.price))}</td></tr>`).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(i.number)} — ${esc(cfg.businessName)}</title>
  <style>@page{margin:16mm}body{font-family:Inter,Arial,Helvetica,sans-serif;color:#1C1C1C;max-width:780px;margin:0 auto;padding:24px}
  .top{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;border-bottom:3px solid #0F1B2D;padding-bottom:16px}
  h1{font-size:26px;margin:0;color:#0F1B2D}.num{font-size:15px;font-weight:700;letter-spacing:.06em;margin-top:6px}.st{display:inline-block;margin-top:8px;padding:3px 10px;border-radius:99px;font-size:11px;font-weight:700;text-transform:uppercase;background:${st === 'paid' ? '#DCFCE7;color:#14532D' : st === 'overdue' ? '#FEE2E2;color:#7F1D1D' : '#D7E3FC;color:#101C2E'}}
  .biz{text-align:right;font-size:13px;color:#5C5F61;line-height:1.5}.biz b{color:#1C1C1C;font-size:15px}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin:20px 0;font-size:13px;line-height:1.5}.k{font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:#6B6B6B;font-weight:700;margin-bottom:4px}
  table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:#6B6B6B;border-bottom:1px solid #C4C7C9;padding:8px 6px}td{padding:9px 6px;border-bottom:1px solid #E0E3E5}th:nth-child(n+2),td:nth-child(n+2){text-align:right}
  .tot{margin-left:auto;width:280px;margin-top:14px;font-size:13.5px}.tot div{display:flex;justify-content:space-between;padding:4px 0}.tot .g{border-top:2px solid #0F1B2D;margin-top:6px;padding-top:8px;font-size:17px;font-weight:800}
  .notes{margin-top:22px;padding:12px 14px;background:#F4F6F8;border-radius:10px;font-size:12.5px;white-space:pre-wrap}.foot{margin-top:26px;text-align:center;font-size:11px;color:#6B6B6B}</style></head><body>
  <div class="top"><div><h1>INVOICE</h1><div class="num">${esc(i.number)}</div><span class="st">${IV_LABEL[st]}</span></div>
  <div class="biz"><b>${esc(cfg.businessName)}</b><br>${esc(cfg.address)}<br>${esc(cfg.phone)}${cfg.email ? '<br>' + esc(cfg.email) : ''}</div></div>
  <div class="grid"><div><div class="k">Bill to</div><b>${esc(i.client?.name)}</b><br>${esc(i.client?.address || '')}${i.client?.address ? '<br>' : ''}${esc(i.client?.phone || '')}${i.client?.email ? '<br>' + esc(i.client.email) : ''}</div>
  <div style="text-align:right"><div class="k">Invoice date</div>${fmtISO(i.issueDate)}<div class="k" style="margin-top:8px">Due date</div>${fmtISO(i.dueDate)}</div></div>
  <table><thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="tot"><div><span>Subtotal</span><span>${money(c.sub)}</span></div>${c.disc ? `<div><span>Discount</span><span>−${money(c.disc)}</span></div>` : ''}${num(i.vatRate) ? `<div><span>VAT / tax (${num(i.vatRate)}%)</span><span>${money(c.vat)}</span></div>` : ''}
  <div class="g"><span>Total</span><span>${money(c.total)}</span></div>${c.paid ? `<div><span>Paid</span><span>−${money(c.paid)}</span></div><div class="g"><span>Balance due</span><span>${money(Math.max(0, c.balance))}</span></div>` : ''}</div>
  ${i.notes || cfg.payDetails ? `<div class="notes">${esc(i.notes || 'Payment: ' + cfg.payDetails)}</div>` : ''}
  <div class="foot">Thank you for your business · ${esc(cfg.businessName)}</div>
  <script>setTimeout(function(){window.print()},350)<\/script></body></html>`);
  w.document.close();
};

/* ---------------- invoice from a shop order / print job ---------------- */
ACT.ivFromOrder = el => {
  const kind = el.dataset.kind, id = el.dataset.id;
  const o = kind === 'order' ? AD.orders.find(x => x.id === id) : AD.requests.find(x => x.id === id);
  if (!o) return;
  const existing = IV.invoices.find(i => i.sourceRef === id);
  if (existing) return go('#/admin/invoices/view/' + existing.id);
  const cust = kind === 'order' ? { name: o.customer?.name || '', phone: o.customer?.phone || '', address: o.customer?.location || '' } : { name: o.name || '', phone: o.phone || '', address: o.address || '' };
  const same = IV.clients.find(c => (c.phone && digits(c.phone) === digits(cust.phone)) || String(c.name).toLowerCase() === String(cust.name).toLowerCase());
  let items;
  if (kind === 'order') items = (o.items || []).map(l => ({ desc: `${l.name}${l.variant ? ' (' + l.variant + ')' : ''} — ${l.tier || ''}`.replace(/ — $/, ''), qty: num(l.qty), price: num(l.unit) }));
  else if (o.type === 'shirt-print') items = [{ desc: `${o.printType} on ${o.item || o.garment}${o.placement?.length ? ' · ' + o.placement.join(', ') : ''}`, qty: num(o.qty) || 1, price: 0 }];
  else items = (o.items || []).flatMap(l => [{ desc: l.name, qty: num(l.qty), price: num(l.price) }, ...(num(l.fee) ? [{ desc: `Setup fee — ${l.name}`, qty: 1, price: num(l.fee) }] : [])]);
  IV.draft = blankDraft({ clientId: same?.id || null, client: { email: '', ...cust, ...(same ? { name: same.name, email: same.email || '', address: same.address || cust.address } : {}) }, items: items.length ? items : [{ desc: '', qty: 1, price: 0 }], discount: kind === 'order' ? num(o.discount) : 0, sourceRef: id });
  go('#/admin/invoices/new');
  if (o.type === 'shirt-print') toast('Enter the quoted unit price, then save');
};

/* =================================================================
   CLIENTS
   ================================================================= */
function vClients() {
  if (!IV.loaded.cli || !IV.loaded.inv) return head('Billing', 'Clients') + loading();
  const q = AD.q.cli || '';
  const list = IV.clients.filter(c => match(q, c.name, c.phone, c.email, c.address));
  const sel = IV.clients.find(c => c.id === IV.selClient);
  const card = c => { const s = clientStats(c); return `<div class="rcard ${sel?.id === c.id ? 'sel' : ''}">
    <div class="rcard__head"><div class="grow"><b style="font-size:15.5px">${esc(c.name)}</b><div class="muted" style="font-size:12.5px">${esc(c.phone || '')}${c.email ? ' · ' + esc(c.email) : ''}</div></div>${s.overdue ? ivPill('overdue') : '<span class="ipill ipill--paid">Active</span>'}</div>
    <div class="clstats"><div><span class="kicker">Total invoiced</span><b>${money(s.invoiced)}</b></div><div><span class="kicker">Outstanding</span><b class="${s.outstanding ? 'low' : ''}">${money(s.outstanding)}</b></div></div>
    <div class="rcard__acts"><span class="muted" style="font-size:12px">${s.last ? 'Last invoice: ' + fmtDate(s.last) : 'No invoices yet'}</span><span class="sp"></span>
      <button class="btn btn--ghost btn--xs" data-act="clSel" data-id="${esc(c.id)}">View client</button>
      <button class="btn btn--teal btn--xs" data-act="ivNew" data-client="${esc(c.id)}">${ico('plus', 'i--sm')} Invoice</button></div></div>`; };
  const s = sel ? clientStats(sel) : null;
  return `${head('Billing', 'Clients', `<button class="btn btn--teal btn--sm" data-act="clEdit">${ico('plus', 'i--sm')} Add client</button>`)}
    <div class="toolbar">${searchBox('cli', 'Search name, phone or email')}</div>
    <div class="clgrid ${sel ? 'has-sel' : ''}">
      <div>${list.length ? list.map(card).join('') : `<div class="empty">${ico('user')}<b>${q ? 'No clients match' : 'No clients yet'}</b>${q ? 'Try another search.' : 'Clients are saved automatically when you create an invoice, or add one here.'}</div>`}</div>
      ${sel ? `<aside class="panel clside"><div class="panel__head"><h3>${esc(sel.name)}</h3><button class="btn btn--icon btn--soft" data-act="clSel" data-id="" aria-label="Close">${ico('x', 'i--sm')}</button></div><div class="panel__body" style="padding-top:12px">
        <div class="muted" style="font-size:13px">${esc(sel.phone || '—')}${sel.email ? ' · ' + esc(sel.email) : ''}${sel.address ? '<br>' + esc(sel.address) : ''}</div>
        <div class="row row--wrap" style="margin:12px 0"><button class="btn btn--teal btn--sm" data-act="ivNew" data-client="${esc(sel.id)}">${ico('plus', 'i--sm')} Create invoice</button>${sel.phone ? `<button class="btn btn--wa btn--sm" data-act="waCustomer" data-phone="${esc(sel.phone)}" data-ref="your account">${WA_ICON} WhatsApp</button>` : ''}<button class="btn btn--ghost btn--sm" data-act="clEdit" data-id="${esc(sel.id)}">${ico('edit', 'i--sm')} Edit</button></div>
        ${s.list.length ? s.list.map(i => `<a class="mini" href="#/admin/invoices/view/${esc(i.id)}"><div class="grow"><b>${esc(i.number || 'Draft')}</b><div class="muted" style="font-size:12px">${fmtISO(i.issueDate)}</div></div><b>${money(invCalc(i).total)}</b>${ivPill(invStatus(i))}</a>`).join('') : '<p class="muted" style="font-size:13px">No invoices for this client yet.</p>'}
      </div></aside>` : ''}
    </div>`;
}
ACT.clSel = el => { IV.selClient = el.dataset.id || null; rerender(); if (IV.selClient && innerWidth < 961) setTimeout(() => $('.clside')?.scrollIntoView({ behavior: 'smooth' }), 80); };
ACT.clEdit = el => {
  const c = el.dataset.id ? IV.clients.find(x => x.id === el.dataset.id) : null;
  modal({
    title: c ? 'Edit client' : 'Add client', size: 'sm',
    body: `<div class="stack"><label class="field"><span>Name / business</span><input id="cl-n" class="input" value="${esc(c?.name || '')}" autofocus></label>
      <label class="field"><span>Phone / WhatsApp</span><input id="cl-p" class="input" type="tel" value="${esc(c?.phone || '')}"></label>
      <label class="field"><span>Email</span><input id="cl-e" class="input" type="email" value="${esc(c?.email || '')}"></label>
      <label class="field"><span>Address</span><input id="cl-a" class="input" value="${esc(c?.address || '')}"></label></div>`,
    buttons: [...(c ? [{ label: 'Delete', cls: 'btn--danger', onClick: async () => {
      if (!(await confirmBox('Delete client?', `${esc(c.name)} will be removed. Their invoices are kept.`, 'Delete', true))) return false;
      await safely('delete client', () => col('clients').doc(c.id).delete()); IV.selClient = null; toast('Client deleted');
    } }] : []), { label: 'Cancel' }, { label: 'Save client', cls: 'btn--teal', onClick: async root => {
      const d = { name: $('#cl-n', root).value.trim(), phone: $('#cl-p', root).value.trim(), email: $('#cl-e', root).value.trim(), address: $('#cl-a', root).value.trim() };
      if (d.name.length < 2) { toast('Enter the client name', 'err'); return false; }
      if (d.phone && !validPhone(d.phone)) { toast('Check the phone number', 'err'); return false; }
      try { if (c) await col('clients').doc(c.id).update(d); else { const r = await col('clients').add({ ...d, createdAt: Date.now() }); IV.selClient = r.id; if (IV.draft && location.hash.includes('/invoices/')) { Object.assign(IV.draft, clientPrefill(r.id), { clientId: r.id, client: { ...d } }); } } toast(c ? 'Client updated' : 'Client added'); }
      catch (e) { toast(e.code === 'permission-denied' ? 'Permission denied — publish the new Firestore rules' : e.message, 'err'); return false; }
    } }]
  });
};
ACT.ivClientNew = () => ACT.clEdit({ dataset: {} });

/* =================================================================
   OVERVIEW + SETTINGS PANELS (used by store-admin.js)
   ================================================================= */
function ivOverview() {
  if (!IV.loaded.inv) return '';
  const sent = IV.invoices.filter(i => i.status !== 'draft');
  const months = [...Array(6)].map((_, k) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - (5 - k)); return d; });
  const rev = months.map(m => r2(IV.invoices.reduce((s, i) => s + (i.payments || []).filter(p => { const d = new Date(p.date + 'T00:00:00'); return d.getMonth() === m.getMonth() && d.getFullYear() === m.getFullYear(); }).reduce((a, p) => a + num(p.amount), 0), 0)));
  const max = Math.max(1, ...rev);
  return `<div class="grid2" style="margin-top:16px">
    <div class="panel"><div class="panel__head"><h3>Invoice payments · 6 months</h3><b>${money(rev.reduce((a, b) => a + b, 0))}</b></div><div class="panel__body">
      <svg viewBox="0 0 280 120" width="100%" height="150" role="img" aria-label="Invoice payments chart">${rev.map((v, k) => { const h = Math.max(2, v / max * 90); return `<rect x="${k * 46 + 10}" y="${100 - h}" width="28" height="${h}" rx="6" fill="${k === 5 ? '#00A88F' : '#0F1B2D'}"><title>${months[k].toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}: ${money(v)}</title></rect><text x="${k * 46 + 24}" y="116" text-anchor="middle" font-size="9" fill="#6B6B6B">${months[k].toLocaleDateString('en-GB', { month: 'short' })}</text>`; }).join('')}</svg>
    </div></div>
    <div class="panel"><div class="panel__head"><h3>Recent invoices</h3><a href="#/admin/invoices" class="link" style="font-size:13px">View all</a></div><div class="panel__body">
      ${IV.invoices.slice(0, 5).map(i => `<a class="mini" href="#/admin/invoices/view/${esc(i.id)}"><div class="grow"><b>${esc(i.client?.name || '—')}</b><div class="muted" style="font-size:12px">${esc(i.number || 'Draft')} · ${fmtISO(i.issueDate)}</div></div><b>${money(invCalc(i).total)}</b>${ivPill(invStatus(i))}</a>`).join('') || `<div class="empty" style="border:0;padding:20px">${ico('receipt')}<b>No invoices yet</b><button class="btn btn--teal btn--sm" style="margin-top:10px" data-act="ivNew">Create invoice</button></div>`}
      ${sent.some(i => invStatus(i) === 'overdue') ? `<div class="note" style="margin-top:10px;background:#FEE2E2;color:#7F1D1D">${ico('alert')}<div><b>${sent.filter(i => invStatus(i) === 'overdue').length} overdue</b> · <button class="link" data-act="ivOverdue">see them</button></div></div>` : ''}
    </div></div></div>`;
}
function ivSettingsPanel() {
  const c = ivCfg();
  if (!FORM.ivcfg) FORM.ivcfg = {};
  const v = k => esc(FORM.ivcfg[k] ?? c[k] ?? '');
  return `<div class="panel" style="grid-column:1/-1"><div class="panel__head"><h3>Business profile &amp; invoice defaults</h3><span class="muted" style="font-size:12.5px">Shown on invoices and PDFs</span></div><div class="panel__body" style="padding-top:14px">
    <div class="form-grid">
      <label class="field"><span>Business name</span><input id="ic-name" class="input" value="${v('businessName')}" data-bind="ivcfg.businessName"></label>
      <label class="field"><span>Phone</span><input id="ic-phone" class="input" value="${v('phone')}" data-bind="ivcfg.phone"></label>
      <label class="field"><span>Email</span><input id="ic-email" class="input" type="email" value="${v('email')}" data-bind="ivcfg.email"></label>
      <label class="field"><span>Address</span><input id="ic-addr" class="input" value="${v('address')}" data-bind="ivcfg.address"></label>
      <label class="field"><span>Default VAT / tax (%)</span><input id="ic-vat" class="input" type="number" min="0" max="100" step="0.5" value="${v('vatRate')}" data-bind="ivcfg.vatRate"></label>
      <label class="field"><span>Payment terms (days)</span><input id="ic-terms" class="input" type="number" min="0" max="365" value="${v('termsDays')}" data-bind="ivcfg.termsDays"></label>
      <label class="field"><span>Number prefix</span><input id="ic-prefix" class="input" value="${v('prefix')}" data-bind="ivcfg.prefix" maxlength="8"></label>
      <label class="field"><span>Next number</span><input id="ic-next" class="input" type="number" min="1" value="${v('nextNo')}" data-bind="ivcfg.nextNo"></label>
      <label class="field full"><span>Payment details (shown on invoices)</span><textarea id="ic-pay" class="textarea" style="min-height:70px" data-bind="ivcfg.payDetails">${v('payDetails')}</textarea></label>
    </div>
    <div class="row" style="margin-top:14px;justify-content:flex-end"><span class="hint grow" style="margin:0">Next invoice will be <b>${esc(previewNumber())}</b></span><button class="btn btn--teal" data-act="ivSaveCfg">Save changes</button></div>
  </div></div>`;
}
ACT.ivOverdue = () => { AD.filter.inv = 'overdue'; go('#/admin/invoices'); };
ACT.ivSaveCfg = () => safely('invoice settings', async () => {
  const f = { ...ivCfg(), ...(FORM.ivcfg || {}) };
  const data = { businessName: String(f.businessName).trim() || IV_DEFAULT.businessName, phone: String(f.phone).trim(), email: String(f.email).trim(), address: String(f.address).trim(), vatRate: Math.min(100, Math.max(0, num(f.vatRate))), termsDays: Math.max(0, Math.floor(num(f.termsDays))), prefix: (String(f.prefix).trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'INV'), nextNo: Math.max(1, Math.floor(num(f.nextNo))), payDetails: String(f.payDetails).trim(), year: num(IV.cfg?.year) || new Date().getFullYear() };
  await META().set(data, { merge: true });
  FORM.ivcfg = {}; toast('Invoice settings saved');
});
