'use strict';
/* =================================================================
   RUBIX ONLINE STORE — admin console
   Overview · Shop orders · Print jobs · Files · Stock · Price list · Settings
   ================================================================= */

const AD = {
  started: false, unsubs: [],
  orders: [], requests: [], files: [], admins: null,
  loaded: { orders: false, requests: false, files: false },
  q: {}, filter: {}, limit: {}, sel: new Set(), fileAge: 'all', pcEdits: {}, pcCat: 'all', autoCleaned: false
};
const sv = () => firebase.firestore.FieldValue.serverTimestamp();
const adminChanged = () => { if (currentRoute().name === 'admin') rerender(); };

function startAdmin() {
  if (AD.started || !S.isAdmin || !FB_OK) return;
  AD.started = true;
  const since = Date.now() - CFG.ADMIN_WINDOW_DAYS * DAY;
  const err = n => e => { console.error('[admin ' + n + ']', e.code, e.message); toast(`Could not load ${n}: ${e.code || e.message}`, 'err'); };
  AD.unsubs.push(col('orders').where('createdAt', '>=', since).orderBy('createdAt', 'desc').limit(CFG.ADMIN_MAX_DOCS)
    .onSnapshot(s => { AD.orders = s.docs.map(d => ({ ...d.data(), id: d.id })); AD.loaded.orders = true; adminChanged(); }, err('orders')));
  AD.unsubs.push(col('printRequests').where('createdAt', '>=', since).orderBy('createdAt', 'desc').limit(CFG.ADMIN_MAX_DOCS)
    .onSnapshot(s => { AD.requests = s.docs.map(d => ({ status: 'new', ...d.data(), id: d.id })); AD.loaded.requests = true; adminChanged(); }, err('print jobs')));
  AD.unsubs.push(col('files').orderBy('createdAt', 'desc').limit(1500)
    .onSnapshot(s => { AD.files = s.docs.map(d => ({ ...d.data(), id: d.id })); AD.loaded.files = true; adminChanged(); autoClean(); }, err('files')));
}
function stopAdmin() { AD.unsubs.forEach(f => f()); AD.unsubs = []; AD.started = false; AD.orders = []; AD.requests = []; AD.files = []; AD.admins = null; AD.loaded = { orders: false, requests: false, files: false }; }
on('auth', () => { if (!S.isAdmin) stopAdmin(); });

/* all client files, including old-style uploads stored only as a URL on the request */
function allFiles() {
  const legacy = AD.requests.filter(r => r.fileUrl).map(r => ({ id: 'legacy:' + r.id, legacy: true, url: r.fileUrl, name: r.fileName || 'design', ref: r.id, customer: r.name, phone: r.phone, size: 0, createdAt: tsMs(r.createdAt), backend: 'storage' }));
  return [...AD.files, ...legacy].sort((a, b) => b.createdAt - a.createdAt);
}

/* ---------------- catalog writes (transactional so concurrent edits don't clash) ---------------- */
async function mutateCatalog(fn) {
  await db.runTransaction(async tx => {
    const snap = await tx.get(CATALOG());
    const d = snap.exists ? snap.data() : {};
    const data = JSON.parse(JSON.stringify({ products: d.products || S.products, printProducts: d.printProducts || S.printProducts, settings: Object.assign({}, S.settings, d.settings || {}), brands: d.brands || S.brands || [] }));
    fn(data);
    tx.set(CATALOG(), { ...data, updatedAt: sv(), updatedBy: S.user?.email || 'admin' }, { merge: true });
  });
}
async function safely(label, fn) {
  try { await fn(); } catch (e) { console.error('[' + label + ']', e); toast((e.code === 'permission-denied' ? 'Permission denied — publish the new Firestore rules' : e.message || 'Something went wrong'), 'err'); }
}

/* ---------------- order + job status ----------------
   The order / job document is the source of truth and is written first.
   The public /status doc (what guests track by reference) is written separately afterwards,
   so a missing or refused status doc can never block the studio from moving an order on. */
async function writeStatus(id, patch) {
  try { await col('status').doc(id).set({ ...patch, updatedAt: Date.now() }, { merge: true }); return true; }
  catch (e) { console.warn('[status doc]', id, e.code || e); toast(`Saved, but customers tracking ${id} by reference won't see it yet — publish the new Firestore rules`, 'err'); return false; }
}
const logEntry = (s) => firebase.firestore.FieldValue.arrayUnion({ s, at: Date.now(), by: S.user?.email || 'admin' });
const stockLines = o => (o.items || []).filter(l => l.productId);
/* take stock for an order and move it to `target` (Confirmed, Packing, …) */
async function confirmOrder(id, target = 'sold') {
  const run = force => db.runTransaction(async tx => {
    const cat = await tx.get(CATALOG()), oref = col('orders').doc(id), od = await tx.get(oref);
    if (!od.exists) throw new Error('This order was deleted');
    const o = od.data();
    if ((o.status || 'pending') !== 'pending') throw Object.assign(new Error('This order was already confirmed'), { code: 'moved' });
    const prods = JSON.parse(JSON.stringify((cat.exists && cat.data().products) || S.products));
    const need = {};
    stockLines(o).forEach(l => { need[l.productId] = (need[l.productId] || 0) + num(l.qty); });
    const short = Object.entries(need).map(([pid, q]) => { const p = prods.find(x => x.id === pid); return { pid, q, have: p ? num(p.stock) : 0, name: p ? p.name : (o.items.find(l => l.productId === pid) || {}).name || 'a removed product', gone: !p }; }).filter(x => x.have < x.q);
    if (short.length && !force) throw Object.assign(new Error('short'), { code: 'short', short });
    const taken = {};   // what was really taken, so cancelling gives back exactly that
    Object.entries(need).forEach(([pid, q]) => { const p = prods.find(x => x.id === pid); if (p) { taken[pid] = Math.min(q, Math.max(0, num(p.stock))); p.stock = num(p.stock) - taken[pid]; } });
    tx.set(CATALOG(), { products: prods, updatedAt: sv() }, { merge: true });
    tx.update(oref, { status: target, soldAt: Date.now(), updatedAt: Date.now(), statusLog: logEntry(target), stockTaken: taken, ...(short.length ? { stockShort: short.map(x => `${x.name}: needed ${x.q}, had ${x.have}`) } : {}) });
  });
  let ok = false;
  try { await run(false); ok = true; }
  catch (e) {
    if (e.code === 'short') {
      const list = e.short.map(x => `<li><b>${esc(x.name)}</b> — needs ${x.q}, stock shows ${x.have}</li>`).join('');
      if (await confirmBox('Stock count is lower than this order', `<ul style="margin:0 0 10px;padding-left:18px">${list}</ul>If you have the pieces (the stock number may be out of date), confirm anyway. Stock goes down to 0 for these items — fix it later in Stock.`, 'Confirm anyway')) {
        try { await run(true); ok = true; } catch (e2) { console.error('[confirm]', e2); toast(e2.code === 'permission-denied' ? 'Permission denied — publish the new Firestore rules' : e2.message, 'err'); }
      }
    } else { console.error('[confirm]', e); toast(e.code === 'permission-denied' ? 'Permission denied — publish the new Firestore rules' : e.message, 'err'); }
  }
  if (!ok) return false;
  await writeStatus(id, { order: target });
  toast(`${id} → ${statusLabel('order', target)} · stock deducted`);
  return true;
}
/* move a shop order to any step. Taking/returning stock happens automatically:
   leaving "Received" takes stock, going back to "Received" or cancelling puts it back. */
async function setOrderStatus(id, status) {
  const o = AD.orders.find(x => x.id === id); if (!o) return;
  const cur = o.status || 'pending';
  if (status === cur) return;
  if (cur === 'pending' && ORDER_STOCKED.includes(status)) return confirmOrder(id, status);
  const giveBack = ORDER_STOCKED.includes(cur) && (status === 'cancelled' || status === 'pending');
  if (status === 'cancelled' && !(await confirmBox('Cancel order?', `${id} will be marked as cancelled${giveBack ? ' and its pieces returned to stock' : ''}. The customer sees this under My orders.`, 'Cancel order', true))) return rerender();
  if (status === 'pending' && giveBack && !(await confirmBox('Move back to Received?', `${id}'s pieces go back into stock. Confirm it again later to take them.`, 'Move back'))) return rerender();
  if (cur === 'cancelled' && status !== 'pending' && !(await confirmBox('Re-open a cancelled order?', `${id} goes back to <b>${statusLabel('order', status, o.fulfilment)}</b>. Stock is not taken again — move it to Received and confirm if you need that.`, 'Re-open'))) return rerender();
  let ok = false;
  await safely('order status', async () => {
    const patch = { status, updatedAt: Date.now(), statusLog: logEntry(status), ...(status === 'delivered' ? { deliveredAt: Date.now() } : {}), ...(status === 'packing' ? { packedAt: Date.now() } : {}), ...(status === 'dispatched' ? { dispatchedAt: Date.now() } : {}) };
    if (giveBack) {
      await db.runTransaction(async tx => {
        const cat = await tx.get(CATALOG());
        const prods = JSON.parse(JSON.stringify((cat.exists && cat.data().products) || S.products));
        const back = o.stockTaken || stockLines(o).reduce((m, l) => (m[l.productId] = (m[l.productId] || 0) + num(l.qty), m), {});
        Object.entries(back).forEach(([pid, q]) => { const p = prods.find(x => x.id === pid); if (p) p.stock = num(p.stock) + num(q); });
        tx.set(CATALOG(), { products: prods, updatedAt: sv() }, { merge: true });
        tx.update(col('orders').doc(id), { ...patch, stockTaken: firebase.firestore.FieldValue.delete(), stockShort: firebase.firestore.FieldValue.delete() });
      });
    } else await col('orders').doc(id).update(patch);
    ok = true;
  });
  if (!ok) return rerender();
  await writeStatus(id, { order: status });
  toast(`${id} → ${statusLabel('order', status, o.fulfilment)}${giveBack ? ' · stock returned' : ''}`);
}
async function setJobStatus(id, status) {
  let ok = false;
  await safely('job status', async () => {
    await col('printRequests').doc(id).update({ status, updatedAt: Date.now(), statusLog: logEntry(status) });
    ok = true;
  });
  if (!ok) return rerender();
  await writeStatus(id, { print: status });
  toast(`${id} → ${statusLabel('print', status)}`);
}

/* ---------------- files ---------------- */
async function getFileUrl(f) {
  if (f.legacy) return f.url;
  if (f.backend === 'storage') return storage.ref(f.path).getDownloadURL();
  return null;
}
async function downloadFile(f) {
  Busy.show('Preparing download…', f.name);
  try {
    if (f.backend === 'firestore' && !f.legacy) {
      const snap = await col('files').doc(f.id).collection('chunks').orderBy('i').get();
      const parts = snap.docs.map(d => d.data().d.toUint8Array());
      if (!parts.length) throw new Error('File data is missing');
      saveBlob(new Blob(parts, { type: f.type || 'application/octet-stream' }), f.name);
      Busy.hide(); return;
    }
    const url = await getFileUrl(f);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      saveBlob(await res.blob(), f.name);
      Busy.hide();
    } catch {
      Busy.hide();
      modal({ title: 'File ready', size: 'sm', body: `<p class="muted" style="font-size:14px">${esc(f.name)}</p><a class="btn btn--dark btn--block" style="margin-top:14px" href="${esc(url)}" target="_blank" rel="noopener" data-mclose>${ico('download', 'i--sm')} Open / download</a><p class="hint">On phones, long-press the opened file to save it.</p>` });
    }
  } catch (e) { Busy.hide(); console.error('[download]', e); toast('Download failed: ' + (e.code || e.message), 'err'); }
}
async function deleteFileFully(f) {
  if (f.legacy) {
    if (storage) try { await storage.refFromURL(f.url).delete(); } catch (e) { if (e.code !== 'storage/object-not-found') console.warn('[legacy delete]', e.code); }
    await col('printRequests').doc(f.ref).update({ fileUrl: null, fileName: null }).catch(() => { });
    return;
  }
  if (f.backend === 'storage' && f.path && storage) {
    try { await storage.ref(f.path).delete(); } catch (e) { if (e.code !== 'storage/object-not-found') throw e; }
  } else if (f.backend === 'firestore') {
    const snap = await col('files').doc(f.id).collection('chunks').get();
    if (snap.size) { const b = db.batch(); snap.docs.forEach(d => b.delete(d.ref)); await b.commit(); }
  }
  await col('files').doc(f.id).delete();
  const req = AD.requests.find(r => r.id === f.ref);
  if (req && Array.isArray(req.files)) await col('printRequests').doc(req.id).update({ files: req.files.filter(x => x.id !== f.id), filesRemoved: num(req.filesRemoved) + 1 }).catch(() => { });
}
async function deleteFiles(list, quiet) {
  let ok = 0;
  if (!quiet) Busy.show('Deleting files…');
  for (let i = 0; i < list.length; i++) {
    try { await deleteFileFully(list[i]); ok++; } catch (e) { console.error('[delete file]', list[i].name, e); }
    if (!quiet) Busy.progress((i + 1) / list.length, `${i + 1} of ${list.length}`);
  }
  if (!quiet) Busy.hide();
  return ok;
}
async function autoClean() {
  const days = num(S.settings.autoDeleteFilesDays);
  if (AD.autoCleaned || !days || !AD.loaded.files || !AD.loaded.requests) return;
  AD.autoCleaned = true;
  const old = allFiles().filter(f => f.createdAt && f.createdAt < Date.now() - days * DAY).slice(0, 60);
  if (!old.length) return;
  const n = await deleteFiles(old, true);
  if (n) toast(`Auto-clean removed ${pluralize(n, 'file')} older than ${days} days`);
}
async function deleteRecord(kind, id) {
  const related = allFiles().filter(f => f.ref === id);
  const other = kind === 'order' ? AD.requests.find(r => r.id === id) : AD.orders.find(o => o.id === id);
  if (!(await confirmBox('Delete record?', `This permanently deletes ${id}${related.length ? ` and ${pluralize(related.length, 'uploaded file')}` : ''}. The customer will no longer see it.`, 'Delete', true))) return;
  await safely('delete record', async () => {
    Busy.show('Deleting…');
    if (related.length) await deleteFiles(related, true);
    await col(kind === 'order' ? 'orders' : 'printRequests').doc(id).delete();
    if (other) await writeStatus(id, { [kind === 'order' ? 'order' : 'print']: null });
    else await col('status').doc(id).delete().catch(e => console.warn('[status delete]', e.code));
    Busy.hide(); toast(`${id} deleted`);
  });
  Busy.hide();
}

/* ---------------- shell ---------------- */
const TABS = [
  ['overview', 'Overview', 'chart'], ['orders', 'Shop orders', 'bag'], ['jobs', 'Print jobs', 'printer'],
  ['invoices', 'Invoices', 'receipt'], ['clients', 'Clients', 'user'],
  ['files', 'Client files', 'folder'], ['stock', 'Stock', 'box'], ['brands', 'Brands', 'star'], ['prices', 'Price list', 'tag'], ['settings', 'Settings', 'settings']
];
function badges() {
  return {
    orders: AD.orders.filter(o => o.status === 'pending').length,
    jobs: AD.requests.filter(r => r.status === 'new').length,
    files: allFiles().length,
    invoices: typeof IV !== 'undefined' ? IV.invoices.filter(i => i.status !== 'draft' && invStatus(i) === 'overdue').length : 0
  };
}
function adminGate() {
  const box = (title, text, btn) => `<main class="wrap wrap--sm" style="min-height:100vh;display:grid;place-items:center"><div class="card" style="text-align:center;max-width:420px;padding:30px">
    <span class="brand__mark" style="margin:0 auto">${ico('lock')}</span><h2 style="margin-top:16px;font-size:22px;font-weight:900">${title}</h2><p class="muted" style="margin-top:6px">${text}</p>
    <div class="row row--wrap" style="justify-content:center;margin-top:18px">${btn}<a href="#/shop" class="btn btn--ghost">Back to store</a></div></div></main>`;
  if (!S.authReady) return `<div class="boot"><span class="spin"></span></div>`;
  if (!S.user) return box('Admin sign-in', 'Sign in with the Google account that has admin access.', googleBtn({ act: 'adminSignIn' }));
  if (!S.isAdmin) return box('No admin access', `${esc(S.user.email)} isn't an admin. Ask an existing admin to add you under Settings → Admins.`, `<button class="btn btn--dark" data-act="signOut">Switch account</button>`);
  return null;
}
ACT.adminSignIn = () => signIn('#/admin');
ROUTES.admin = {
  html: args => {
    if (!adminUnlocked()) { setTimeout(() => location.replace('#/'), 0); return ROUTES.home.html(); }
    const gate = adminGate(); if (gate) return gate;
    startAdmin(); if (typeof startInvoices === 'function') startInvoices();
    const tab = TABS.find(t => t[0] === args[0]) ? args[0] : 'overview';
    const b = badges();
    const views = { overview: vOverview, orders: vOrders, jobs: vJobs, invoices: vInvoices, clients: vClients, files: vFiles, stock: vStock, brands: vBrands, prices: vPrices, settings: vSettings };
    return `<div class="adm">
      <aside class="adm__side">
        <a href="#/admin" class="brand"><img class="brand__logo" src="rubix-logo-sm.png" alt="" width="38" height="38"><span class="brand__name" style="color:#fff">RUBIX <em>ADMIN</em><small>Studio · Invoices</small></span></a>
        <nav class="adm__nav">${TABS.map(([k, l, i]) => `<a href="#/admin/${k}" class="${tab === k ? 'on' : ''}">${ico(i)}${l}${b[k] ? `<span class="badge">${b[k]}</span>` : ''}</a>`).join('')}</nav>
        <div class="adm__me">Signed in as<b>${esc(S.user.email)}</b><div class="row"><a href="#/shop" class="btn btn--xs">${ico('bag', 'i--sm')} Store</a><button class="btn btn--xs" data-act="signOut">${ico('logout', 'i--sm')} Out</button></div></div>
      </aside>
      <div class="adm__mtop"><div class="in"><img class="brand__logo" src="rubix-logo-sm.png" alt="" width="34" height="34"><b class="grow">RUBIX Admin</b><a href="#/shop" class="btn btn--xs" style="background:rgba(255,255,255,.1);color:#fff">Store</a><button class="btn btn--xs" style="background:rgba(255,255,255,.1);color:#fff" data-act="signOut" aria-label="Sign out">${ico('logout', 'i--sm')}</button></div>
        <div class="chips">${TABS.map(([k, l]) => `<a href="#/admin/${k}" class="chip ${tab === k ? 'on' : ''}">${l}${b[k] && k !== 'files' ? `<span class="badge">${b[k]}</span>` : ''}</a>`).join('')}</div></div>
      <main class="adm__main">${views[tab](args)}</main>
    </div>`;
  }
};
const loading = () => `<div class="empty"><span class="spin"></span></div>`;
const head = (kicker, title, right = '') => `<div class="adm__head"><div><p class="kicker">${kicker}</p><h1>${title}</h1></div><div class="row row--wrap">${right}</div></div>`;
const searchBox = (key, ph) => `<div class="searchbar">${ico('search')}<input id="ad-q-${key}" class="input" type="search" placeholder="${ph}" value="${esc(AD.q[key] || '')}" data-oninput="adSearch" data-key="${key}" autocomplete="off"></div>`;
ACT.adSearch = debounce(el => { AD.q[el.dataset.key] = el.value; AD.limit[el.dataset.key] = 30; rerender(); }, 150);
ACT.adFilter = el => { AD.filter[el.dataset.key] = el.dataset.v; AD.limit[el.dataset.key] = 30; rerender(); };
ACT.adMore = el => { AD.limit[el.dataset.key] = (AD.limit[el.dataset.key] || 30) + 30; rerender(); };
const match = (q, ...fields) => !q || fields.join(' ').toLowerCase().includes(q.toLowerCase().trim());
const telLink = p => p ? `<a href="tel:${esc(digits(p))}" class="link">${esc(p)}</a>` : '—';
const moreBtn = (key, shown, total) => shown < total ? `<div class="more"><button class="btn btn--ghost btn--sm" data-act="adMore" data-key="${key}">Show more (${total - shown} left)</button></div>` : '';

/* =================================================================
   OVERVIEW
   ================================================================= */
function revenueOf(o) { return ORDER_STOCKED.includes(o.status) ? num(o.total) : 0; }
function vOverview() {
  const today = new Date().toDateString();
  const soldToday = AD.orders.filter(o => revenueOf(o) && o.soldAt && new Date(o.soldAt).toDateString() === today);
  const pend = AD.orders.filter(o => o.status === 'pending');
  const openJobs = AD.requests.filter(r => ['new', 'quoted', 'production'].includes(r.status));
  const files = allFiles();
  const bytes = files.reduce((s, f) => s + num(f.size), 0);
  const low = S.products.filter(p => p.stock <= 20);
  // last 7 days revenue
  const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (6 - i)); return d; });
  const rev = days.map(d => AD.orders.filter(o => revenueOf(o) && o.soldAt && new Date(o.soldAt).toDateString() === d.toDateString()).reduce((s, o) => s + num(o.total), 0));
  const max = Math.max(1, ...rev);
  const loaded = AD.loaded.orders && AD.loaded.requests;
  return `${head('RUBIX control room', 'Overview', `<a href="#/admin/orders" class="btn btn--ghost btn--sm">${ico('bag', 'i--sm')} Orders</a><button class="btn btn--teal btn--sm" data-act="ivNew">${ico('plus', 'i--sm')} Create invoice</button>`)}
  ${!loaded ? loading() : `
  <div class="kpis">
    <div class="kpi kpi--dark"><p class="kicker">Today's revenue</p><b>${money(soldToday.reduce((s, o) => s + num(o.total), 0))}</b><small>${pluralize(soldToday.length, 'confirmed order')} · ${soldToday.reduce((s, o) => s + num(o.shirtCount), 0)} pcs</small></div>
    <div class="kpi"><p class="kicker">Shop orders waiting</p><b>${pend.length}</b><small>need confirming</small></div>
    <div class="kpi"><p class="kicker">Open print jobs</p><b>${openJobs.length}</b><small>${AD.requests.filter(r => r.status === 'new').length} new · ${AD.requests.filter(r => r.status === 'production').length} printing</small></div>
    <div class="kpi"><p class="kicker">Client files</p><b>${files.length}</b><small>${fmtBytes(bytes)} stored</small></div>
  </div>
  <div class="grid2" style="margin-top:16px">
    <div class="panel"><div class="panel__head"><h3>Waiting for you</h3><a href="#/admin/orders" class="link" style="font-size:13px">All orders</a></div><div class="panel__body">
      ${pend.length || AD.requests.some(r => r.status === 'new') ? [...pend.slice(0, 5).map(o => `<div class="mini"><span class="pill pill--amber">Order</span><div class="grow"><b>${esc(o.id)}</b> · ${esc(o.customer?.name)}<div class="muted" style="font-size:12px">${ago(o.createdAt)} · ${pluralize(o.shirtCount || 0, 'pc')}</div></div><b>${money(o.total)}</b><button class="btn btn--dark btn--xs" data-act="ordConfirm" data-id="${esc(o.id)}">Confirm</button></div>`),
        ...AD.requests.filter(r => r.status === 'new').slice(0, 5).map(r => `<div class="mini"><span class="pill pill--violet">${r.type === 'shirt-print' ? 'Shirt' : 'Print'}</span><div class="grow"><b>${esc(r.id)}</b> · ${esc(r.name)}<div class="muted" style="font-size:12px">${ago(tsMs(r.createdAt))}${(r.files?.length || r.fileUrl) ? ` · ${ico('file', 'i--sm')} ${r.files?.length || 1}` : ''}</div></div><a href="#/admin/jobs" class="btn btn--ghost btn--xs">Open</a></div>`)].join('')
        : `<div class="empty" style="border:0;padding:24px">${ico('check')}<b>All caught up</b>No new orders or print jobs.</div>`}
    </div></div>
    <div class="panel"><div class="panel__head"><h3>Revenue · last 7 days</h3><b>${money(rev.reduce((a, b) => a + b, 0))}</b></div><div class="panel__body">
      <svg viewBox="0 0 280 120" width="100%" height="150" role="img" aria-label="Revenue chart">${rev.map((v, i) => { const h = Math.max(2, v / max * 90); return `<rect x="${i * 40 + 8}" y="${100 - h}" width="24" height="${h}" rx="5" fill="${i === 6 ? '#00A88F' : '#0F1B2D'}"><title>${days[i].toDateString()}: ${money(v)}</title></rect><text x="${i * 40 + 20}" y="116" text-anchor="middle" font-size="9" fill="#8A8A82" font-family="Nunito">${days[i].toLocaleDateString('en-GB', { weekday: 'short' })}</text>`; }).join('')}</svg>
    </div></div>
    <div class="panel"><div class="panel__head"><h3>Low stock</h3><a href="#/admin/stock" class="link" style="font-size:13px">Manage stock</a></div><div class="panel__body">
      ${low.length ? low.map(p => `<div class="mini"><span class="inv__img" style="width:36px;height:36px;padding:3px">${photosOf(p).length ? imgTag(photosOf(p)[0]) : teeSVG(p.color)}</span><div class="grow"><b>${esc(p.name)}</b><div class="muted" style="font-size:12px">${esc(p.restock || '')}</div></div><span class="pill ${p.stock <= 0 ? 'pill--red' : 'pill--amber'}">${p.stock} left</span></div>`).join('') : `<p class="muted" style="padding:14px 0">Every product has more than 20 pieces.</p>`}
    </div></div>
    <div class="panel"><div class="panel__head"><h3>File storage</h3><a href="#/admin/files" class="link" style="font-size:13px">Manage files</a></div><div class="panel__body" style="padding-top:14px">
      <div class="row row--between" style="font-size:13px"><span>${fmtBytes(bytes)} used</span><span class="muted">Firestore free tier: 1 GB</span></div>
      <div class="meter" style="margin-top:8px"><i style="width:${Math.min(100, bytes / (1024 ** 3) * 100)}%"></i></div>
      <p class="muted" style="font-size:12.5px;margin-top:10px">${files.filter(f => f.createdAt < Date.now() - 30 * DAY).length} files are older than 30 days. ${num(S.settings.autoDeleteFilesDays) ? `Auto-delete after ${S.settings.autoDeleteFilesDays} days is on.` : 'Turn on auto-delete in Settings to keep storage tidy.'}</p>
      <div class="row row--wrap" style="margin-top:12px"><a href="#/admin/files" class="btn btn--ghost btn--sm" data-act="filesOld" data-days="30">Review old files</a></div>
    </div></div>
  </div>${typeof ivOverview === 'function' ? ivOverview() : ''}`}`;
}

/* =================================================================
   SHOP ORDERS
   ================================================================= */
function orderCard(o) {
  const s = o.status || 'pending';
  const items = (o.items || []).map(l => `<div class="row row--between" style="gap:8px;padding:2px 0"><span class="trunc">${esc(l.name)}${l.variant ? ` <span class="pill">${esc(l.variant)}</span>` : ''} <span class="mute2">× ${l.qty}</span> ${l.tier === 'Wholesale' ? '<span class="pill pill--moss">W</span>' : ''}</span><b>${money(l.lineTotal)}</b></div>`).join('');
  const next = { pending: ['sold', `${ico('check', 'i--sm')} Confirm &amp; deduct stock`], sold: ['packing', `${ico('box', 'i--sm')} Start packing`], packing: ['dispatched', `${ico('truck', 'i--sm')} ${o.fulfilment === 'Pickup' ? 'Ready for pickup' : 'On the way'}`], dispatched: ['delivered', `${ico('check', 'i--sm')} Mark completed`] }[s];
  const acts = `${next ? `<button class="btn btn--dark btn--sm" data-act="ordStatus" data-s="${next[0]}" data-id="${esc(o.id)}">${next[1]}</button>` : ''}
    <label class="row" style="gap:8px"><span class="kicker">Status</span><select class="select input--sm" style="min-height:36px;width:auto;padding-right:34px" data-onchange="ordStatusSel" data-id="${esc(o.id)}">${[...ORDER_FLOW, ['cancelled', 'Cancelled']].map(([v]) => `<option value="${v}" ${v === s ? 'selected' : ''}>${statusLabel('order', v, o.fulfilment)}</option>`).join('')}</select></label>`;
  return `<div class="rcard">
    <div class="rcard__head"><div class="grow">
      <div class="row row--wrap" style="gap:6px"><span class="rcard__ref">${esc(o.id)}</span>${statusPill('order', s, o.fulfilment)}${(o.items || []).some(l => l.brandId) ? '<span class="pill pill--gold">Brand merch</span>' : ''}${o.rubix ? '<span class="pill pill--moss">RUBIX</span>' : ''}${o.hasPrint ? '<span class="pill pill--violet">+ Print job</span>' : ''}<span class="pill">${o.userId ? 'Registered' : 'Guest'}</span></div>
      <div class="muted" style="font-size:12px;margin-top:4px">${fmtDate(tsMs(o.createdAt))} · ${o.payment === 'momo' ? 'Mobile Money' : 'Pay on delivery'} · ${esc(o.fulfilment || 'Delivery')}</div></div>
      <div style="text-align:right"><b style="font-size:19px">${money(o.total)}</b><div class="kicker" style="font-size:9.5px">${pluralize(num(o.shirtCount), 'piece')}</div></div></div>
    <div class="rcard__grid">
      <div class="rbox"><p class="kicker">Customer</p><b>${esc(o.customer?.name)}</b><div>${telLink(o.customer?.phone)}</div><div class="muted">${esc(o.customer?.location || '')}</div></div>
      <div class="rbox"><p class="kicker">Items</p>${items}${o.discount ? `<div class="row row--between ok" style="padding-top:4px;border-top:1px solid var(--line);margin-top:4px"><span>RUBIX discount</span><b>−${money(o.discount)}</b></div>` : ''}</div>
    </div>
    ${o.notes ? `<div class="note" style="margin-top:10px">${ico('info')}<div>${esc(o.notes)}</div></div>` : ''}
    ${o.stockShort ? `<div class="note" style="margin-top:10px;background:var(--amber-bg);color:var(--amber)">${ico('alert')}<div>Confirmed with low stock: ${esc(o.stockShort.join(' · '))}</div></div>` : ''}
    ${o.statusLog?.length ? `<p class="muted" style="font-size:11.5px;margin-top:8px">${o.statusLog.slice(-4).map(x => `${statusLabel('order', x.s, o.fulfilment)} ${ago(x.at)}`).join(' → ')}</p>` : ''}
    <div class="rcard__acts">${acts}<span class="sp"></span>
      <button class="btn btn--ghost btn--sm" data-act="ivFromOrder" data-kind="order" data-id="${esc(o.id)}" title="Create invoice">${ico('receipt', 'i--sm')}<span class="hide-sm">Invoice</span></button>
      <button class="btn btn--wa btn--sm" data-act="waCustomer" data-phone="${esc(o.customer?.phone || '')}" data-ref="${esc(o.id)}" title="WhatsApp customer">${WA_ICON}<span class="hide-sm">Customer</span></button>
      <button class="btn btn--ghost btn--icon" style="width:34px;min-height:34px" data-act="delRecord" data-kind="order" data-id="${esc(o.id)}" title="Delete record" aria-label="Delete record">${ico('trash', 'i--sm')}</button></div>
  </div>`;
}
function vOrders() {
  if (!AD.loaded.orders) return head('Store', 'Shop orders') + loading();
  const f = AD.filter.orders || 'open', q = AD.q.orders || '';
  const groups = { open: ORDER_OPEN, pending: ['pending'], sold: ['sold'], packing: ['packing'], dispatched: ['dispatched'], delivered: ['delivered'], cancelled: ['cancelled'], all: null };
  const base = AD.orders.filter(o => match(q, o.id, o.customer?.name, o.customer?.phone, o.customer?.location));
  const list = base.filter(o => !groups[f] || groups[f].includes(o.status || 'pending'));
  const lim = AD.limit.orders || 30;
  const chip = (v, l) => `<button class="chip ${f === v ? 'on' : ''}" data-act="adFilter" data-key="orders" data-v="${v}">${l}<span class="n">${base.filter(o => !groups[v] || groups[v].includes(o.status || 'pending')).length}</span></button>`;
  return `${head('Store', 'Shop orders', `<button class="btn btn--ghost btn--sm" data-act="csvOrders">${ico('download', 'i--sm')} Export CSV</button>`)}
    <div class="toolbar">${searchBox('orders', 'Search by reference, name, phone or location')}</div>
    <div class="chips" style="margin-bottom:14px">${chip('open', 'Open')}${chip('pending', 'Received')}${chip('sold', 'Confirmed')}${chip('packing', 'Packing')}${chip('dispatched', 'On the way / pickup')}${chip('delivered', 'Completed')}${chip('cancelled', 'Cancelled')}${chip('all', 'All')}</div>
    ${list.length ? list.slice(0, lim).map(orderCard).join('') + moreBtn('orders', lim, list.length) : `<div class="empty">${ico('bag')}<b>No orders here</b>${q ? 'Try a different search.' : `Orders from the last ${CFG.ADMIN_WINDOW_DAYS} days show here.`}</div>`}`;
}
ACT.ordConfirm = el => confirmOrder(el.dataset.id);
ACT.ordStatusSel = el => setOrderStatus(el.dataset.id, el.value);
ACT.ordStatus = el => setOrderStatus(el.dataset.id, el.dataset.s);
ACT.delRecord = el => deleteRecord(el.dataset.kind, el.dataset.id);
ACT.waCustomer = el => { if (!el.dataset.phone) return toast('No phone number on this record', 'err'); openUrl(waLink(`Hello! This is RUBIX ONLINE STORE about your order ${el.dataset.ref}.`, intlPhone(el.dataset.phone))); };

/* =================================================================
   PRINT JOBS
   ================================================================= */
function jobFiles(r) {
  const list = (r.files || []).map(x => ({ ...(AD.files.find(f => f.id === x.id) || { ...x, missing: true }), ref: r.id }));
  if (r.fileUrl) list.push({ id: 'legacy:' + r.id, legacy: true, url: r.fileUrl, name: r.fileName || 'design', ref: r.id, size: 0 });
  return list;
}
function fileRow(f, compact) {
  return `<div class="file"><div class="file__ic">${ico(fileIcon(f.type, f.name))}</div>
    <div class="grow" style="min-width:0"><b class="trunc" style="display:block">${esc(f.name)}</b><small>${f.missing ? 'Removed' : `${f.size ? fmtBytes(f.size) : 'Size unknown'}${compact ? '' : ' · ' + (f.legacy ? 'old upload' : f.backend === 'firestore' ? 'database' : 'cloud storage')}`}</small></div>
    ${f.missing ? '' : `<button class="btn btn--ghost btn--xs" data-act="fileDl" data-id="${esc(f.id)}">${ico('download', 'i--sm')}<span class="hide-sm">Download</span></button>
    <button class="line__x" data-act="fileDel" data-id="${esc(f.id)}" title="Delete file" aria-label="Delete file">${ico('trash', 'i--sm')}</button>`}</div>`;
}
function jobCard(r) {
  const s = r.status || 'new', shirt = r.type === 'shirt-print';
  const files = jobFiles(r);
  const brief = shirt
    ? `<b>${esc(r.printType)} · ${esc(r.item || r.garment)}</b><div>${num(r.qty)} pcs${r.placement?.length ? ' · ' + esc(r.placement.join(', ')) : ''}</div>${r.deadline ? `<div class="low">Needed by ${fmtDay(new Date(r.deadline).getTime())}</div>` : ''}${r.notes ? `<div class="muted" style="white-space:pre-wrap;margin-top:4px">${esc(r.notes)}</div>` : ''}`
    : `${(r.items || []).map(i => `<div class="row row--between" style="gap:8px;padding:2px 0"><span class="trunc">${esc(i.name)} <span class="mute2">× ${i.qty}</span></span><b>${money(num(i.total ?? i.price * i.qty) + num(i.fee))}</b></div>`).join('')}${r.notes ? `<div class="muted" style="white-space:pre-wrap;margin-top:4px">${esc(r.notes)}</div>` : ''}`;
  return `<div class="rcard">
    <div class="rcard__head"><div class="grow">
      <div class="row row--wrap" style="gap:6px"><span class="rcard__ref">${esc(r.id)}</span>${statusPill('print', s)}<span class="pill ${shirt ? 'pill--dark' : 'pill--gold'}">${shirt ? 'Shirt print' : 'Print order'}</span>${r.hasShop ? '<span class="pill pill--blue">+ Blanks order</span>' : ''}<span class="pill">${r.userId ? 'Registered' : 'Guest'}</span></div>
      <div class="muted" style="font-size:12px;margin-top:4px">${fmtDate(tsMs(r.createdAt))}${r.fulfilment ? ' · ' + esc(r.fulfilment) : ''}${r.payment ? ' · ' + (r.payment === 'momo' ? 'Mobile Money' : 'Pay on delivery') : ''}</div></div>
      ${shirt ? '<span class="pill">Quote</span>' : `<div style="text-align:right"><b style="font-size:19px">${money(r.total)}</b>${num(r.totalFees) ? `<div class="kicker low" style="font-size:9.5px">incl. ${money(r.totalFees)} fees</div>` : ''}</div>`}</div>
    <div class="rcard__grid">
      <div class="rbox"><p class="kicker">Customer</p><b>${esc(r.name)}</b><div>${telLink(r.phone)}</div><div class="muted">${esc(r.address || '')}</div></div>
      <div class="rbox"><p class="kicker">${shirt ? 'Brief' : 'Items'}</p>${brief}</div>
    </div>
    ${r.statusLog?.length ? `<p class="muted" style="font-size:11.5px;margin-top:8px">${r.statusLog.slice(-4).map(x => `${statusLabel('print', x.s)} ${ago(x.at)}`).join(' → ')}</p>` : ''}
    ${files.length ? `<div class="files">${files.map(f => fileRow(f, true)).join('')}</div>` : r.filesRemoved ? `<p class="muted" style="font-size:12px;margin-top:8px">${pluralize(r.filesRemoved, 'file')} deleted</p>` : ''}
    <div class="rcard__acts">
      <label class="row" style="gap:8px"><span class="kicker">Status</span><select class="select input--sm" style="min-height:36px;width:auto;padding-right:34px" data-onchange="jobStatus" data-id="${esc(r.id)}">${[...PRINT_FLOW, ['cancelled', 'Cancelled']].map(([v, l]) => `<option value="${v}" ${v === s ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <span class="sp"></span>
      <button class="btn btn--ghost btn--sm" data-act="ivFromOrder" data-kind="job" data-id="${esc(r.id)}" title="Create invoice">${ico('receipt', 'i--sm')}<span class="hide-sm">Invoice</span></button>
      <button class="btn btn--wa btn--sm" data-act="waCustomer" data-phone="${esc(r.phone || '')}" data-ref="${esc(r.id)}">${WA_ICON}<span class="hide-sm">Customer</span></button>
      <button class="btn btn--ghost btn--icon" style="width:34px;min-height:34px" data-act="delRecord" data-kind="job" data-id="${esc(r.id)}" title="Delete record" aria-label="Delete record">${ico('trash', 'i--sm')}</button></div>
  </div>`;
}
function vJobs() {
  if (!AD.loaded.requests) return head('Studio', 'Print jobs') + loading();
  const f = AD.filter.jobs || 'open', t = AD.filter.jobType || 'all', q = AD.q.jobs || '';
  const groups = { open: ['new', 'quoted', 'production', 'ready'], new: ['new'], production: ['quoted', 'production'], ready: ['ready'], done: ['done'], cancelled: ['cancelled'], all: null };
  const base = AD.requests.filter(r => (t === 'all' || (t === 'shirt') === (r.type === 'shirt-print')) && match(q, r.id, r.name, r.phone, r.item, r.printType, (r.items || []).map(i => i.name).join(' ')));
  const list = base.filter(r => !groups[f] || groups[f].includes(r.status));
  const lim = AD.limit.jobs || 30;
  const chip = (v, l) => `<button class="chip ${f === v ? 'on' : ''}" data-act="adFilter" data-key="jobs" data-v="${v}">${l}<span class="n">${base.filter(r => !groups[v] || groups[v].includes(r.status)).length}</span></button>`;
  const tchip = (v, l) => `<button class="chip ${t === v ? 'on' : ''}" data-act="adFilter" data-key="jobType" data-v="${v}">${l}</button>`;
  return `${head('Studio', 'Print jobs', `<button class="btn btn--ghost btn--sm" data-act="csvJobs">${ico('download', 'i--sm')} Export CSV</button>`)}
    <div class="toolbar">${searchBox('jobs', 'Search reference, name, phone or item')}<div class="chips">${tchip('all', 'All types')}${tchip('print', 'Print orders')}${tchip('shirt', 'Shirt print')}</div></div>
    <div class="chips" style="margin-bottom:14px">${chip('open', 'Open')}${chip('new', 'New')}${chip('production', 'Quoted / printing')}${chip('ready', 'Ready')}${chip('done', 'Completed')}${chip('cancelled', 'Cancelled')}${chip('all', 'All')}</div>
    ${list.length ? list.slice(0, lim).map(jobCard).join('') + moreBtn('jobs', lim, list.length) : `<div class="empty">${ico('printer')}<b>No print jobs here</b>${q ? 'Try a different search.' : 'New print orders and shirt print requests show here.'}</div>`}`;
}
ACT.jobStatus = el => setJobStatus(el.dataset.id, el.value);

/* =================================================================
   CLIENT FILES
   ================================================================= */
const findFile = id => allFiles().find(f => f.id === id) || AD.requests.flatMap(jobFiles).find(f => f.id === id);
function fileAgeOk(f) { const d = { '30': 30, '60': 60, '90': 90 }[AD.fileAge]; return !d || (f.createdAt && f.createdAt < Date.now() - d * DAY); }
function vFiles() {
  if (!AD.loaded.files || !AD.loaded.requests) return head('Storage', 'Client files') + loading();
  const q = AD.q.files || '';
  const all = allFiles();
  const list = all.filter(f => fileAgeOk(f) && match(q, f.name, f.ref, f.customer, f.phone));
  AD.sel.forEach(id => { if (!all.some(f => f.id === id)) AD.sel.delete(id); });
  const sel = all.filter(f => AD.sel.has(f.id));
  const total = all.reduce((s, f) => s + num(f.size), 0);
  const lim = AD.limit.files || 60;
  const allSel = list.length && list.every(f => AD.sel.has(f.id));
  const ageChip = (v, l) => `<button class="chip ${AD.fileAge === v ? 'on' : ''}" data-act="fileAge" data-v="${v}">${l}<span class="n">${all.filter(f => { const d = { '30': 30, '60': 60, '90': 90 }[v]; return !d || (f.createdAt && f.createdAt < Date.now() - d * DAY); }).length}</span></button>`;
  return `${head('Storage', 'Client files', `<button class="btn btn--ghost btn--sm" data-act="csvFiles">${ico('download', 'i--sm')} Export list</button>`)}
    <div class="kpis" style="margin-bottom:16px">
      <div class="kpi"><p class="kicker">Files</p><b>${all.length}</b><small>uploaded by clients</small></div>
      <div class="kpi"><p class="kicker">Space used</p><b>${fmtBytes(total)}</b><small>${Math.min(100, total / (1024 ** 3) * 100).toFixed(1)}% of 1 GB free tier</small></div>
      <div class="kpi"><p class="kicker">Older than 30 days</p><b>${all.filter(f => f.createdAt < Date.now() - 30 * DAY).length}</b><small>${fmtBytes(all.filter(f => f.createdAt < Date.now() - 30 * DAY).reduce((s, f) => s + num(f.size), 0))}</small></div>
      <div class="kpi"><p class="kicker">Auto-delete</p><b>${num(S.settings.autoDeleteFilesDays) ? S.settings.autoDeleteFilesDays + ' days' : 'Off'}</b><small><a href="#/admin/settings" class="link">Change in Settings</a></small></div>
    </div>
    <div class="toolbar">${searchBox('files', 'Search file name, reference or customer')}</div>
    <div class="row row--wrap" style="margin-bottom:14px;gap:8px"><div class="chips grow">${ageChip('all', 'All files')}${ageChip('30', 'Older than 30 days')}${ageChip('60', 'Older than 60 days')}${ageChip('90', 'Older than 90 days')}</div>${list.length ? `<button class="btn btn--ghost btn--sm" data-act="fileSelAll" data-all="${allSel ? '0' : '1'}">${allSel ? 'Clear selection' : `Select all ${list.length}`}</button>` : ''}</div>
    ${list.length ? `<div class="tscroll"><table class="ftable ftable--cards">
      <thead><tr><th style="width:36px"><input type="checkbox" class="check" data-act="fileSelAll" ${allSel ? 'checked' : ''} aria-label="Select all"></th><th>File</th><th>Order</th><th class="hide-sm">Customer</th><th>Size</th><th>Uploaded</th><th style="text-align:right">Actions</th></tr></thead>
      <tbody>${list.slice(0, lim).map(f => `<tr class="${AD.sel.has(f.id) ? 'sel' : ''}">
        <td><input type="checkbox" class="check" data-act="fileSel" data-id="${esc(f.id)}" ${AD.sel.has(f.id) ? 'checked' : ''} aria-label="Select ${esc(f.name)}"></td>
        <td style="min-width:0"><div class="row" style="gap:10px;min-width:0"><span class="file__ic">${ico(fileIcon(f.type, f.name))}</span><b class="trunc" style="max-width:260px">${esc(f.name)}</b></div></td>
        <td data-l="Order"><b>${esc(f.ref || '—')}</b></td>
        <td class="hide-sm">${esc(f.customer || '—')}</td>
        <td data-l="Size">${f.size ? fmtBytes(f.size) : '—'}</td>
        <td data-l="Uploaded">${f.createdAt ? ago(f.createdAt) : '—'}</td>
        <td style="text-align:right;white-space:nowrap"><button class="btn btn--ghost btn--xs" data-act="fileDl" data-id="${esc(f.id)}" aria-label="Download">${ico('download', 'i--sm')}</button> <button class="btn btn--danger btn--xs" data-act="fileDel" data-id="${esc(f.id)}" aria-label="Delete">${ico('trash', 'i--sm')}</button></td>
      </tr>`).join('')}</tbody></table></div>${moreBtn('files', lim, list.length)}`
      : `<div class="empty">${ico('folder')}<b>No files ${AD.fileAge !== 'all' ? 'that old' : 'yet'}</b>Artwork uploaded with orders and shirt print requests shows here.</div>`}
    ${sel.length ? `<div class="selbar"><span><b>${pluralize(sel.length, 'file')}</b> selected · ${fmtBytes(sel.reduce((s, f) => s + num(f.size), 0))}</span>
      <div class="row"><button class="btn btn--ghost btn--sm" data-act="fileSelClear">Clear</button><button class="btn btn--danger-solid btn--sm" data-act="fileDelSel">${ico('trash', 'i--sm')} Delete selected</button></div></div>` : ''}`;
}
ACT.fileAge = el => { AD.fileAge = el.dataset.v; AD.sel.clear(); rerender(); };
ACT.filesOld = el => { AD.fileAge = el.dataset.days; AD.sel.clear(); go('#/admin/files'); };
ACT.fileSel = el => { el.checked ? AD.sel.add(el.dataset.id) : AD.sel.delete(el.dataset.id); rerender(); };
ACT.fileSelAll = el => {
  const q = AD.q.files || '', on = el.type === 'checkbox' ? el.checked : el.dataset.all === '1';
  allFiles().filter(f => fileAgeOk(f) && match(q, f.name, f.ref, f.customer, f.phone)).forEach(f => on ? AD.sel.add(f.id) : AD.sel.delete(f.id));
  rerender();
};
ACT.fileSelClear = () => { AD.sel.clear(); rerender(); };
ACT.fileDl = el => { const f = findFile(el.dataset.id); f && downloadFile(f); };
ACT.fileDel = async el => {
  const f = findFile(el.dataset.id); if (!f) return;
  if (!(await confirmBox('Delete file?', `“${esc(f.name)}” from ${esc(f.ref)} will be permanently deleted.`, 'Delete', true))) return;
  await safely('delete file', async () => { Busy.show('Deleting…'); await deleteFileFully(f); Busy.hide(); toast('File deleted'); });
  Busy.hide();
};
ACT.fileDelSel = async () => {
  const list = allFiles().filter(f => AD.sel.has(f.id));
  if (!list.length) return;
  if (!(await confirmBox(`Delete ${pluralize(list.length, 'file')}?`, `This frees ${fmtBytes(list.reduce((s, f) => s + num(f.size), 0))} and can't be undone. The orders themselves are kept.`, 'Delete files', true))) return;
  const n = await deleteFiles(list);
  AD.sel.clear(); toast(`${pluralize(n, 'file')} deleted${n < list.length ? ` · ${list.length - n} failed` : ''}`, n < list.length ? 'err' : undefined);
  rerender();
};

/* =================================================================
   STOCK
   ================================================================= */
function vStock() {
  const show = S.settings.showStockInfo !== false;
  return `${head('Shop catalog', 'Stock', `<button class="btn btn--dark btn--sm" data-act="prodEdit">${ico('plus', 'i--sm')} Add product</button>`)}
    <div class="panel" style="padding:4px 18px;margin-bottom:16px"><div class="setting"><div><b>Show stock count &amp; restock timeline</b><small>Turn off to hide how many pieces are left from customers. Sold-out items stay disabled either way.</small></div>
      <label class="switch"><input type="checkbox" data-onchange="stockToggle" ${show ? 'checked' : ''}><i></i></label></div></div>
    ${S.products.some(p => p.brandId) ? `<p class="hint" style="margin:-4px 0 12px">Brand merch is listed after the blanks. Add or edit brand pieces under <a class="link" href="#/admin/brands">Brands</a>.</p>` : ''}
    <div class="stack">${[...blanks(), ...S.products.filter(p => p.brandId)].map(p => {
      const pct = p.initial > 0 ? Math.max(0, Math.min(100, p.stock / p.initial * 100)) : 0;
      return `<div class="rcard" style="margin:0">
        <div class="inv">
          <div class="inv__img">${photosOf(p).length ? imgTag(photosOf(p)[0], p.name) : teeSVG(p.color)}</div>
          <div style="min-width:0"><b>${p.brandId ? `<span class="pill pill--gold" style="margin-right:6px">${esc((getBrand(p.brandId) || {}).name || 'Brand')}</span>` : ''}${esc(p.name)}</b><div class="muted" style="font-size:12.5px">${p.brandId ? `${money(p.retail ?? p.wholesale)} each${p.wholesale != null && p.retail != null ? ` · ${money(p.wholesale)} at 12+` : ''}` : `${p.wholesaleOnly ? 'Wholesale only' : `Retail ${p.retail != null ? money(p.retail) : '—'}`} · Wholesale ${money(p.wholesale)}`}</div>
            <div class="bar" style="max-width:240px"><i class="${p.stock <= 0 ? 'bg-out' : pct <= 15 || p.stock <= 20 ? 'bg-low' : 'bg-ok'}" style="width:${pct}%"></i></div></div>
          <div class="row"><span class="pill ${p.stock <= 0 ? 'pill--red' : p.stock <= 20 ? 'pill--amber' : 'pill--moss'}">${p.stock} / ${p.initial}</span><button class="btn btn--ghost btn--sm" data-act="prodEdit" data-id="${esc(p.id)}">${ico('edit', 'i--sm')} Edit</button></div>
        </div>
        <div class="inv__ctl">
          <div class="row"><input id="rs-${esc(p.id)}" type="number" min="1" placeholder="Qty" class="input input--sm" style="width:90px"><button class="btn btn--dark btn--sm" data-act="invRestock" data-id="${esc(p.id)}">+ Restock</button></div>
          <div class="row"><input id="ss-${esc(p.id)}" type="number" min="0" value="${p.stock}" class="input input--sm" style="width:90px"><button class="btn btn--ghost btn--sm" data-act="invSet" data-id="${esc(p.id)}">Set stock</button></div>
          <input id="rt-${esc(p.id)}" class="input input--sm" value="${esc(p.restock || '')}" placeholder="Restock timeline" data-onchange="invText" data-id="${esc(p.id)}">
        </div></div>`;
    }).join('')}</div>`;
}
ACT.stockToggle = el => safely('toggle', async () => { await mutateCatalog(d => { d.settings.showStockInfo = el.checked; }); toast(el.checked ? 'Stock info visible to customers' : 'Stock info hidden'); });
ACT.invRestock = el => {
  const id = el.dataset.id, q = Math.floor(num($('#rs-' + CSS.escape(id))?.value));
  if (q <= 0) return toast('Enter how many pieces arrived', 'err');
  safely('restock', async () => { await mutateCatalog(d => { const p = d.products.find(x => x.id === id); p.stock = num(p.stock) + q; p.initial = Math.max(num(p.initial), 0) + q; }); toast(`+${q} pcs restocked`); });
};
ACT.invSet = el => {
  const id = el.dataset.id, v = Math.max(0, Math.floor(num($('#ss-' + CSS.escape(id))?.value)));
  safely('set stock', async () => { await mutateCatalog(d => { const p = d.products.find(x => x.id === id); p.stock = v; if (v > num(p.initial)) p.initial = v; }); toast(`Stock set to ${v}`); });
};
ACT.invText = el => safely('restock text', async () => { await mutateCatalog(d => { const p = d.products.find(x => x.id === el.dataset.id); p.restock = el.value.trim() || 'Restock date to be announced'; }); toast('Restock timeline saved'); });

/* product editor */
ACT.prodEdit = el => {
  const p = el.dataset.id ? getProduct(el.dataset.id) : null;
  if (p && p.brandId) return ACT.bItemEdit(el);
  const d = p || { name: '', tag: '', retail: 60, wholesale: 55, wholesaleOnly: false, initial: 100, stock: 100, restock: 'Next shipment in 7 days', color: '#1C1C1C', swatches: ['#1C1C1C', '#F2F0EA'], sizes: SIZES_DEFAULT, image: '' };
  let image = d.image || '';
  const preview = root => { $('#pe-prev', root).innerHTML = image ? imgTag(image) : teeSVG($('#pe-color', root).value); hydrateMedia(root); };
  modal({
    title: p ? 'Edit product' : 'New product',
    body: `<div class="form-grid">
      <div class="full row" style="align-items:flex-start;gap:16px"><div id="pe-prev" class="inv__img" style="width:110px;height:110px;flex:none;border-radius:18px;padding:10px"></div>
        <div class="grow stack" style="min-width:0"><label class="btn btn--ghost btn--sm" style="cursor:pointer">${ico('upload', 'i--sm')} Upload image<input id="pe-file" type="file" accept="image/*" hidden></label>
        <input id="pe-url" class="input input--sm" placeholder="…or paste an image URL" value="${/^https?:/.test(image) ? esc(image) : ''}"><button type="button" class="link" id="pe-clear" style="font-size:12px">Remove image</button></div></div>
      <label class="field"><span>Name</span><input id="pe-name" class="input" value="${esc(d.name)}" autofocus></label>
      <label class="field"><span>Tagline</span><input id="pe-tag" class="input" value="${esc(d.tag || '')}"></label>
      <label class="field"><span>Retail price (GH₵)</span><input id="pe-retail" class="input" type="number" min="0" step="0.5" value="${d.retail ?? ''}" ${d.wholesaleOnly ? 'disabled' : ''}></label>
      <label class="field"><span>Wholesale price (GH₵)</span><input id="pe-whole" class="input" type="number" min="0" step="0.5" value="${d.wholesale ?? ''}"></label>
      <label class="full row" style="font-weight:800;font-size:14px"><input id="pe-wo" type="checkbox" class="check" ${d.wholesaleOnly ? 'checked' : ''}> Wholesale only (minimum 12 pieces)</label>
      <label class="field"><span>Stock now</span><input id="pe-stock" class="input" type="number" min="0" value="${d.stock}"></label>
      <label class="field"><span>Batch size (for the stock bar)</span><input id="pe-init" class="input" type="number" min="0" value="${d.initial}"></label>
      <label class="field"><span>Main colour</span><input id="pe-color" class="input" type="color" value="${/^#[0-9a-f]{6}$/i.test(d.color || '') ? d.color : '#1C1C1C'}" style="padding:4px;height:48px"></label>
      <label class="field"><span>Colours (name + hex, comma separated)</span><input id="pe-sw" class="input" placeholder="Black #1C1C1C, Off-white #F2F0EA" value="${esc((d.swatches || []).map(h => `${colourName(d, h) !== h ? colourName(d, h) + ' ' : ''}${h}`).join(', '))}"></label>
      <label class="field full"><span>Sizes (comma separated)</span><input id="pe-sizes" class="input" placeholder="S, M, L, XL, XXL" value="${esc(sizesOf(d).join(', '))}"></label>
      <label class="field full"><span>Restock timeline</span><input id="pe-restock" class="input" value="${esc(d.restock || '')}"></label>
    </div>`,
    buttons: [
      ...(p ? [{ label: 'Delete', cls: 'btn--danger', onClick: async () => {
        if (!(await confirmBox('Delete product?', `“${esc(p.name)}” will be removed from the shop.`, 'Delete', true))) return false;
        await safely('delete product', () => mutateCatalog(c => { c.products = c.products.filter(x => x.id !== p.id); }));
        toast('Product deleted');
      } }] : []),
      { label: 'Cancel', value: null },
      { label: 'Save product', cls: 'btn--dark', onClick: async root => {
        const g = id => $('#' + id, root);
        const name = g('pe-name').value.trim(), wholesale = num(g('pe-whole').value), wo = g('pe-wo').checked;
        if (name.length < 2) { toast('Enter a product name', 'err'); return false; }
        if (wholesale <= 0) { toast('Enter a wholesale price', 'err'); return false; }
        const retail = wo || g('pe-retail').value === '' ? null : num(g('pe-retail').value);
        if (retail !== null && retail <= 0) { toast('Retail price must be above zero', 'err'); return false; }
        const stock = Math.max(0, Math.floor(num(g('pe-stock').value)));
        const initial = Math.max(stock, Math.floor(num(g('pe-init').value)), 1);
        const colorNames = {}, sw = [];
        g('pe-sw').value.split(',').map(x => x.trim()).forEach(x => { const m = x.match(/^(.*?)\s*(#(?:[0-9a-f]{3}|[0-9a-f]{6}))$/i); if (!m) return; const hex = m[2].toUpperCase(); sw.push(hex); if (m[1].trim()) colorNames[hex] = m[1].trim(); });
        const sizes = g('pe-sizes').value.split(',').map(x => x.trim().toUpperCase()).filter(Boolean).slice(0, 12);
        const payload = { name, tag: g('pe-tag').value.trim() || 'Blank apparel', retail, wholesale, wholesaleOnly: wo, stock, initial, restock: g('pe-restock').value.trim() || 'Restock date to be announced', color: g('pe-color').value, swatches: sw.length ? sw : [g('pe-color').value.toUpperCase()], colorNames, sizes: sizes.length ? sizes : SIZES_DEFAULT, image };
        Busy.show('Saving…');
        try { await mutateCatalog(c => { if (p) Object.assign(c.products.find(x => x.id === p.id) || {}, payload); else c.products.push({ id: 'p' + Date.now().toString(36), ...payload }); }); }
        catch (e) { Busy.hide(); toast(e.code === 'permission-denied' ? 'Permission denied' : e.message, 'err'); return false; }
        Busy.hide(); toast(p ? 'Product updated' : 'Product added');
      } }
    ],
    onOpen: root => {
      preview(root);
      $('#pe-wo', root).onchange = e => { const r = $('#pe-retail', root); r.disabled = e.target.checked; if (e.target.checked) r.value = ''; };
      $('#pe-color', root).oninput = () => preview(root);
      $('#pe-url', root).oninput = e => { image = e.target.value.trim(); preview(root); };
      $('#pe-clear', root).onclick = () => { image = ''; $('#pe-url', root).value = ''; preview(root); };
      $('#pe-file', root).onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        if (!f.type.startsWith('image/')) return toast('Choose an image file', 'err');
        Busy.show('Uploading image…');
        try { image = await uploadProductImage(f); $('#pe-url', root).value = /^https?:/.test(image) ? image : ''; preview(root); toast('Image uploaded — now save'); }
        catch (err) { toast('Image upload failed: ' + (err.code || err.message), 'err'); }
        Busy.hide();
      };
    }
  });
};

/* =================================================================
   BRANDS (branded shop: clothes we printed for other brands)
   Brands live in the catalog doc's `brands` list. Their pieces are products with a brandId,
   so stock, the bag, checkout and Confirm & deduct stock work exactly like blanks.
   ================================================================= */
function vBrands() {
  const list = [...S.brands].sort((a, b) => num(a.order) - num(b.order) || String(a.name).localeCompare(b.name));
  return `${head('Branded shop', 'Brands', `<a href="#/brands" target="_blank" class="btn btn--ghost btn--sm">${ico('eye', 'i--sm')} View shop</a><button class="btn btn--dark btn--sm" data-act="brandEdit">${ico('plus', 'i--sm')} Add brand</button>`)}
    <p class="hint" style="margin:-6px 0 14px">Add the brands you've printed for, then their pieces. Customers see them under <b>Brands</b> and order like any other item; orders arrive in Shop orders with a “Brand merch” tag. The ${CFG.RUBIX_CODE} code doesn't discount brand merch.</p>
    ${list.length ? `<div class="stack">${list.map(b => {
      const items = brandItems(b.id, true);
      return `<div class="panel"><div class="panel__head">
        <div class="row" style="min-width:0">${brandLogo(b, 'blogo--sm')}<div style="min-width:0"><h3 class="trunc">${esc(b.name)}</h3><div class="muted" style="font-size:12.5px">${esc(b.tagline || '')}</div></div>
          ${b.active === false ? '<span class="pill">Hidden</span>' : '<span class="pill pill--moss">Live</span>'}</div>
        <div class="row row--wrap"><a class="btn btn--ghost btn--sm" href="#/brand/${esc(b.id)}" target="_blank">${ico('eye', 'i--sm')}<span class="hide-sm">Page</span></a><button class="btn btn--ghost btn--sm" data-act="brandEdit" data-id="${esc(b.id)}">${ico('edit', 'i--sm')} Edit brand</button><button class="btn btn--teal btn--sm" data-act="bItemEdit" data-brand="${esc(b.id)}">${ico('plus', 'i--sm')} Add piece</button></div></div>
        <div class="panel__body">${items.length ? items.map(p => `<div class="mini"><span class="inv__img" style="width:48px;height:48px;padding:3px">${photosOf(p).length ? imgTag(photosOf(p)[0], p.name) : teeSVG(p.color)}</span>
          <div class="grow" style="min-width:0"><b>${esc(p.name)}</b>${p.active === false ? ' <span class="pill">Hidden</span>' : ''}<div class="muted" style="font-size:12px">${money(p.retail ?? p.wholesale)} · ${esc(sizesOf(p).join(' '))} · ${pluralize((p.swatches || []).length || 1, 'colour')}</div></div>
          <span class="pill ${p.stock <= 0 ? 'pill--red' : p.stock <= 5 ? 'pill--amber' : 'pill--moss'}">${p.stock} in stock</span>
          <button class="btn btn--ghost btn--xs" data-act="bItemEdit" data-id="${esc(p.id)}">${ico('edit', 'i--sm')}<span class="hide-sm">Edit</span></button></div>`).join('')
          : `<p class="muted" style="padding:14px 0;font-size:13px">No pieces yet. <button class="link" data-act="bItemEdit" data-brand="${esc(b.id)}">Add the first one</button></p>`}</div></div>`;
    }).join('')}</div>` : `<div class="empty">${ico('star')}<b>No brands yet</b>Add a brand you've printed for, then add its pieces.<div style="margin-top:14px"><button class="btn btn--dark btn--sm" data-act="brandEdit">${ico('plus', 'i--sm')} Add brand</button></div></div>`}`;
}
const slugify = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'brand';
async function pickImage(root, inputSel, done) {
  const f = $(inputSel, root).files[0]; if (!f) return;
  if (!f.type.startsWith('image/')) return toast('Choose an image file', 'err');
  Busy.show('Uploading image…');
  try { done(await uploadProductImage(f)); } catch (e) { toast('Image upload failed: ' + (e.code || e.message), 'err'); }
  Busy.hide(); $(inputSel, root).value = '';
}
ACT.brandEdit = el => {
  const b = el.dataset.id ? getBrand(el.dataset.id) : null;
  const d = b || { name: '', tagline: '', about: '', instagram: '', website: '', color: '#111111', logo: '', cover: '', active: true };
  let logo = d.logo || '', cover = d.cover || '';
  const prev = root => { $('#be-logo', root).innerHTML = brandLogo({ name: $('#be-name', root).value || '?', logo }, 'blogo--sm'); $('#be-cover', root).innerHTML = cover ? imgTag(cover) : '<span class="muted" style="font-size:12px">No cover photo</span>'; hydrateMedia(root); };
  modal({
    title: b ? 'Edit brand' : 'Add brand',
    body: `<div class="form-grid">
      <div class="full row" style="gap:14px;align-items:center"><div id="be-logo"></div><label class="btn btn--ghost btn--sm" style="cursor:pointer">${ico('upload', 'i--sm')} Logo<input id="be-logo-f" type="file" accept="image/*" hidden></label><button type="button" class="link" id="be-logo-x" style="font-size:12px">Remove</button></div>
      <label class="field"><span>Brand name</span><input id="be-name" class="input" maxlength="50" value="${esc(d.name)}" autofocus></label>
      <label class="field"><span>Tagline</span><input id="be-tag" class="input" maxlength="80" placeholder="e.g. Streetwear from Osu" value="${esc(d.tagline || '')}"></label>
      <label class="field full"><span>About the brand (optional)</span><textarea id="be-about" class="textarea" maxlength="600" style="min-height:80px">${esc(d.about || '')}</textarea></label>
      <label class="field"><span>Instagram (optional)</span><input id="be-ig" class="input" placeholder="@brandname" value="${esc(d.instagram || '')}"></label>
      <label class="field"><span>Website (optional)</span><input id="be-web" class="input" placeholder="https://…" value="${esc(d.website || '')}"></label>
      <label class="field"><span>Brand colour</span><input id="be-color" class="input" type="color" value="${/^#[0-9a-f]{6}$/i.test(d.color || '') ? d.color : '#111111'}" style="padding:4px;height:48px"></label>
      <label class="field"><span>Show in the shop</span><select id="be-active" class="select"><option value="1" ${d.active !== false ? 'selected' : ''}>Yes, live</option><option value="0" ${d.active === false ? 'selected' : ''}>No, hidden</option></select></label>
      <div class="full"><p class="field" style="margin-bottom:6px"><span>Cover photo (optional)</span></p><div class="row" style="gap:12px;align-items:center"><div id="be-cover" class="be-cover"></div><div class="stack"><label class="btn btn--ghost btn--sm" style="cursor:pointer">${ico('upload', 'i--sm')} Upload<input id="be-cover-f" type="file" accept="image/*" hidden></label><button type="button" class="link" id="be-cover-x" style="font-size:12px">Remove</button></div></div></div>
    </div>`,
    buttons: [
      ...(b ? [{ label: 'Delete', cls: 'btn--danger', onClick: async () => {
        const n = brandItems(b.id, true).length;
        if (!(await confirmBox('Delete brand?', `“${esc(b.name)}”${n ? ` and its ${pluralize(n, 'piece')}` : ''} will be removed from the shop. Past orders are kept.`, 'Delete', true))) return false;
        await safely('delete brand', () => mutateCatalog(c => { c.brands = (c.brands || []).filter(x => x.id !== b.id); c.products = c.products.filter(p => p.brandId !== b.id); }));
        toast('Brand deleted');
      } }] : []),
      { label: 'Cancel', value: null },
      { label: 'Save brand', cls: 'btn--dark', onClick: async root => {
        const g = id => $('#' + id, root);
        const name = g('be-name').value.trim();
        if (name.length < 2) { toast('Enter the brand name', 'err'); return false; }
        const web = g('be-web').value.trim();
        if (web && !/^https?:\/\//i.test(web)) { toast('Website must start with https://', 'err'); return false; }
        const payload = { name, tagline: g('be-tag').value.trim(), about: g('be-about').value.trim(), instagram: g('be-ig').value.trim(), website: web, color: g('be-color').value, logo, cover, active: g('be-active').value === '1' };
        Busy.show('Saving…');
        try {
          await mutateCatalog(c => {
            c.brands = c.brands || [];
            if (b) Object.assign(c.brands.find(x => x.id === b.id) || {}, payload);
            else { let id = slugify(name); while (c.brands.some(x => x.id === id)) id += '-' + rand(2).toLowerCase(); c.brands.push({ id, order: c.brands.length + 1, createdAt: Date.now(), ...payload }); }
          });
        } catch (e) { Busy.hide(); toast(e.code === 'permission-denied' ? 'Permission denied' : e.message, 'err'); return false; }
        Busy.hide(); toast(b ? 'Brand updated' : 'Brand added — now add its pieces');
      } }
    ],
    onOpen: root => {
      prev(root);
      $('#be-name', root).oninput = () => prev(root);
      $('#be-logo-f', root).onchange = () => pickImage(root, '#be-logo-f', u => { logo = u; prev(root); });
      $('#be-cover-f', root).onchange = () => pickImage(root, '#be-cover-f', u => { cover = u; prev(root); });
      $('#be-logo-x', root).onclick = () => { logo = ''; prev(root); };
      $('#be-cover-x', root).onclick = () => { cover = ''; prev(root); };
    }
  });
};
ACT.bItemEdit = el => {
  const p = el.dataset.id ? getProduct(el.dataset.id) : null;
  const brandId = p ? p.brandId : el.dataset.brand;
  if (!S.brands.length) return toast('Add a brand first', 'err');
  const d = p || { name: '', tag: '', retail: 150, wholesale: null, stock: 20, swatches: ['#1C1C1C'], color: '#1C1C1C', sizes: SIZES_DEFAULT, images: [], active: true, restock: '' };
  let images = photosOf(d).slice(0, 6);
  const gallery = root => { $('#bi-gal', root).innerHTML = images.map((im, i) => `<div class="bi-ph">${imgTag(im)}<span class="bi-ph__acts">${i ? `<button type="button" data-bi-first="${i}" title="Make main photo">★</button>` : '<b>Main</b>'}<button type="button" data-bi-rm="${i}" aria-label="Remove">✕</button></span></div>`).join('') || '<p class="muted" style="font-size:12.5px">No photos yet. The first photo is the one shown in the shop.</p>'; hydrateMedia(root); };
  modal({
    title: p ? 'Edit brand piece' : 'Add brand piece',
    body: `<div class="form-grid">
      <label class="field"><span>Brand</span><select id="bi-brand" class="select">${S.brands.map(b => `<option value="${esc(b.id)}" ${b.id === brandId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Piece name</span><input id="bi-name" class="input" maxlength="60" placeholder="e.g. Logo Tee — 300gsm" value="${esc(d.name)}" autofocus></label>
      <label class="field full"><span>Short description (optional)</span><input id="bi-tag" class="input" maxlength="90" placeholder="e.g. Heavyweight tee, screen-printed front and back" value="${esc(d.tag || '')}"></label>
      <label class="field"><span>Price per piece (GH₵)</span><input id="bi-price" class="input" type="number" min="0" step="0.5" value="${d.retail ?? d.wholesale ?? ''}"></label>
      <label class="field"><span>Price at 12+ pcs (optional)</span><input id="bi-bulk" class="input" type="number" min="0" step="0.5" placeholder="Leave empty for one price" value="${d.retail != null && d.wholesale != null ? d.wholesale : ''}"></label>
      <label class="field"><span>Pieces in stock</span><input id="bi-stock" class="input" type="number" min="0" value="${num(d.stock)}"></label>
      <label class="field"><span>Show in the shop</span><select id="bi-active" class="select"><option value="1" ${d.active !== false ? 'selected' : ''}>Yes</option><option value="0" ${d.active === false ? 'selected' : ''}>No, hidden</option></select></label>
      <label class="field full"><span>Colours (name + hex, comma separated)</span><input id="bi-sw" class="input" placeholder="Black #1C1C1C, Cream #F2F0EA" value="${esc((d.swatches || []).map(h => `${colourName(d, h) !== h ? colourName(d, h) + ' ' : ''}${h}`).join(', '))}"></label>
      <label class="field full"><span>Sizes (comma separated)</span><input id="bi-sizes" class="input" placeholder="S, M, L, XL, XXL" value="${esc(sizesOf(d).join(', '))}"></label>
      <div class="full"><p class="field" style="margin-bottom:6px"><span>Photos (up to 6)</span></p><div id="bi-gal" class="bi-gal"></div>
        <label class="btn btn--ghost btn--sm" style="cursor:pointer;margin-top:8px">${ico('upload', 'i--sm')} Add photos<input id="bi-files" type="file" accept="image/*" multiple hidden></label></div>
    </div>`,
    buttons: [
      ...(p ? [{ label: 'Delete', cls: 'btn--danger', onClick: async () => {
        if (!(await confirmBox('Delete piece?', `“${esc(p.name)}” will be removed from the brand shop.`, 'Delete', true))) return false;
        await safely('delete piece', () => mutateCatalog(c => { c.products = c.products.filter(x => x.id !== p.id); }));
        toast('Piece deleted');
      } }] : []),
      { label: 'Cancel', value: null },
      { label: 'Save piece', cls: 'btn--dark', onClick: async root => {
        const g = id => $('#' + id, root);
        const name = g('bi-name').value.trim(), price = num(g('bi-price').value), bulkRaw = g('bi-bulk').value.trim(), bulk = bulkRaw === '' ? null : num(bulkRaw);
        if (name.length < 2) { toast('Enter a name for the piece', 'err'); return false; }
        if (price <= 0) { toast('Enter the price per piece', 'err'); return false; }
        if (bulk !== null && (bulk <= 0 || bulk > price)) { toast('The 12+ price must be above 0 and not more than the normal price', 'err'); return false; }
        const colorNames = {}, sw = [];
        g('bi-sw').value.split(',').map(x => x.trim()).forEach(x => { const m = x.match(/^(.*?)\s*(#(?:[0-9a-f]{3}|[0-9a-f]{6}))$/i); if (!m) return; const hex = m[2].toUpperCase(); if (sw.includes(hex)) return; sw.push(hex); if (m[1].trim()) colorNames[hex] = m[1].trim(); });
        if (!sw.length) { toast('Add at least one colour, e.g. Black #1C1C1C', 'err'); return false; }
        const sizes = [...new Set(g('bi-sizes').value.split(',').map(x => x.trim().toUpperCase()).filter(Boolean))].slice(0, 12);
        const stock = Math.max(0, Math.floor(num(g('bi-stock').value)));
        const payload = { brandId: g('bi-brand').value, name, tag: g('bi-tag').value.trim(), retail: price, wholesale: bulk, wholesaleOnly: false, stock, initial: Math.max(stock, num(p && p.initial), 1),
          color: sw[0], swatches: sw, colorNames, sizes: sizes.length ? sizes : SIZES_DEFAULT, images, image: images[0] || '', active: g('bi-active').value === '1', restock: p ? p.restock || '' : '' };
        Busy.show('Saving…');
        try { await mutateCatalog(c => { if (p) Object.assign(c.products.find(x => x.id === p.id) || {}, payload); else c.products.push({ id: 'b' + Date.now().toString(36), ...payload }); }); }
        catch (e) { Busy.hide(); toast(e.code === 'permission-denied' ? 'Permission denied' : e.message, 'err'); return false; }
        Busy.hide(); toast(p ? 'Piece updated' : 'Piece added');
      } }
    ],
    onOpen: root => {
      gallery(root);
      $('#bi-gal', root).onclick = e => {
        const rm = e.target.closest('[data-bi-rm]'), first = e.target.closest('[data-bi-first]');
        if (rm) { images.splice(num(rm.dataset.biRm), 1); gallery(root); }
        if (first) { const i = num(first.dataset.biFirst); images.unshift(images.splice(i, 1)[0]); gallery(root); }
      };
      $('#bi-files', root).onchange = async e => {
        const files = Array.from(e.target.files || []).filter(f => f.type.startsWith('image/'));
        const room = 6 - images.length;
        if (!files.length) return;
        if (room <= 0) return toast('Up to 6 photos — remove one first', 'err');
        Busy.show('Uploading photos…');
        try { for (let i = 0; i < Math.min(room, files.length); i++) { Busy.progress(i / files.length, files[i].name); images.push(await uploadProductImage(files[i])); } }
        catch (err) { toast('Upload failed: ' + (err.code || err.message), 'err'); }
        Busy.hide(); e.target.value = ''; gallery(root);
      };
    }
  });
};

/* =================================================================
   PRICE LIST (print catalog)
   ================================================================= */
function vPrices() {
  const q = AD.q.prices || '', cat = AD.pcCat;
  const cats = [...new Set(S.printProducts.map(p => p.category))];
  const list = S.printProducts.filter(p => (cat === 'all' || p.category === cat) && match(q, p.name, p.category));
  const dirty = Object.keys(AD.pcEdits).length;
  const val = (p, f) => AD.pcEdits[p.id]?.[f] ?? p[f];
  const pending = priceListChanges().length;
  return `${head('Print services', 'Price list', `${dirty ? `<button class="btn btn--gold btn--sm" data-act="pcSaveAll">${ico('check', 'i--sm')} Save ${pluralize(dirty, 'change')}</button>` : ''}<button class="btn btn--dark btn--sm" data-act="pcAdd">${ico('plus', 'i--sm')} Add item</button>`)}
    ${pending ? `<div class="note note--gold" style="margin-bottom:14px;align-items:center;flex-wrap:wrap">${ico('tag')}<div class="grow" style="min-width:200px"><b>New price list (Dec 2026) is ready</b> · ${pluralize(pending, 'item')} to update. Your minimums and setup fees are kept.</div><button class="btn btn--dark btn--sm" data-act="pcApplyNew">Review &amp; apply</button></div>` : ''}
    <div class="toolbar">${searchBox('prices', 'Search items')}<select class="select" style="width:auto;min-height:44px" data-onchange="pcCat"><option value="all">All categories (${S.printProducts.length})</option>${cats.map(c => `<option ${cat === c ? 'selected' : ''} value="${esc(c)}">${esc(c)} (${S.printProducts.filter(p => p.category === c).length})</option>`).join('')}</select></div>
    <p class="hint" style="margin:-4px 0 12px">Edit any cell, then press Save. Changes show on the public price list instantly. The setup fee applies when a customer orders fewer than the minimum quantity. Switch it on per item.</p>
    <div class="tscroll"><table class="ftable">
      <thead><tr><th>Img</th><th>Name</th><th>Category</th><th>Price GH₵</th><th>Unit</th><th>Fee</th><th>Min qty</th><th>Fee GH₵</th><th></th></tr></thead>
      <tbody>${list.map(p => `<tr class="pc-row ${AD.pcEdits[p.id] ? 'dirty' : ''}">
        <td><label class="thumb" title="Upload image">${p.image ? imgTag(p.image) : ico('upload', 'i--sm')}<input type="file" accept="image/*" hidden data-onchange="pcImg" data-id="${p.id}"></label></td>
        <td><input class="input input--sm" style="min-width:150px" value="${esc(val(p, 'name'))}" data-onchange="pcEdit" id="pc-${p.id}-name" data-oninput="pcEdit" data-id="${p.id}" data-f="name"></td>
        <td><input class="input input--sm" style="min-width:120px" list="pc-cats" value="${esc(val(p, 'category'))}" id="pc-${p.id}-category" data-oninput="pcEdit" data-id="${p.id}" data-f="category"></td>
        <td><input class="input input--sm" style="width:90px" type="number" step="0.01" min="0" value="${val(p, 'price')}" id="pc-${p.id}-price" data-oninput="pcEdit" data-id="${p.id}" data-f="price"></td>
        <td><select class="select input--sm" style="width:120px;min-height:36px" data-onchange="pcEdit" data-id="${p.id}" data-f="unit">${UNITS.map(([v, l]) => `<option value="${v}" ${val(p, 'unit') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
        <td><label class="switch" style="transform:scale(.85)"><input type="checkbox" ${val(p, 'feeEnabled') ? 'checked' : ''} data-onchange="pcEdit" data-id="${p.id}" data-f="feeEnabled"><i></i></label></td>
        <td><input class="input input--sm" style="width:72px" type="number" min="1" value="${val(p, 'feeMinQty')}" id="pc-${p.id}-feeMinQty" data-oninput="pcEdit" data-id="${p.id}" data-f="feeMinQty"></td>
        <td><input class="input input--sm" style="width:80px" type="number" min="0" step="0.5" value="${val(p, 'feeAmount')}" id="pc-${p.id}-feeAmount" data-oninput="pcEdit" data-id="${p.id}" data-f="feeAmount"></td>
        <td style="white-space:nowrap">${AD.pcEdits[p.id] ? `<button class="btn btn--dark btn--xs" data-act="pcSave" data-id="${p.id}">Save</button> ` : ''}<button class="btn btn--ghost btn--xs" data-act="pcDel" data-id="${p.id}" aria-label="Delete">${ico('trash', 'i--sm')}</button></td>
      </tr>`).join('') || `<tr><td colspan="9" class="muted" style="text-align:center;padding:30px">No items match.</td></tr>`}</tbody></table></div>
    <datalist id="pc-cats">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`;
}
ACT.pcCat = el => { AD.pcCat = el.value; rerender(); };
/* ---------- one-tap update to the Dec 2026 price list ----------
   Matches live items by category + name, so photos and anything you added yourself are kept. */
const pkey = p => `${String(p.category).trim().toLowerCase()}|${String(p.name).trim().toLowerCase().replace(/^matt /, 'matte ')}`;
function priceListChanges() {
  const live = new Map(S.printProducts.map(p => [pkey(p), p]));
  return PRINT_SEED.map(n => {
    const o = live.get(pkey(n));
    if (!o) return { add: true, n };
    if (num(o.price) !== n.price || (o.unit || 'GHC') !== n.unit) return { o, n };
    return null;
  }).filter(Boolean);
}
ACT.pcApplyNew = () => {
  const ch = priceListChanges();
  if (!ch.length) return toast('The price list is already up to date');
  modal({
    title: 'Apply new price list', body: `<p class="muted" style="font-size:13.5px;margin-bottom:10px">${pluralize(ch.length, 'item')} change. Photos, minimum quantities and setup fees are kept as they are.</p>
      <div class="tscroll" style="max-height:55vh"><table class="ftable"><thead><tr><th>Item</th><th>Old</th><th>New</th></tr></thead><tbody>${ch.map(c => `<tr><td>${esc(c.n.category)} — ${esc(c.n.name)}</td><td>${c.add ? '<span class="pill pill--blue">New item</span>' : `${money(c.o.price)} <small class="muted">${unitLabel(c.o.unit)}</small>`}</td><td><b>${money(c.n.price)}</b> <small class="muted">${unitLabel(c.n.unit)}</small></td></tr>`).join('')}</tbody></table></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Apply prices', cls: 'btn--dark', onClick: async () => {
      Busy.show('Updating prices…');
      try {
        await mutateCatalog(d => {
          const live = new Map(d.printProducts.map(p => [pkey(p), p]));
          let nextId = Math.max(0, ...d.printProducts.map(p => num(p.id))) + 1;
          PRINT_SEED.forEach(n => {
            const o = live.get(pkey(n));
            if (o) Object.assign(o, { price: n.price, unit: n.unit });
            else d.printProducts.push({ id: nextId++, name: n.name, category: n.category, price: n.price, unit: n.unit, feeEnabled: false, feeMinQty: 12, feeAmount: 50, image: null });
          });
          d.settings.priceListVersion = PRICE_LIST_VERSION;
        });
      } catch (e) { Busy.hide(); toast(e.code === 'permission-denied' ? 'Permission denied' : e.message, 'err'); return false; }
      Busy.hide(); AD.pcEdits = {}; toast('New prices are live');
    } }]
  });
};
const pcRerender = debounce(() => rerender(), 500);
ACT.pcEdit = el => {
  const id = num(el.dataset.id) || el.dataset.id, f = el.dataset.f;
  const p = getPrint(id); if (!p) return;
  const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? num(el.value) : el.value;
  const e = AD.pcEdits[id] = AD.pcEdits[id] || {};
  e[f] = v;
  if (Object.keys(e).every(k => e[k] === p[k])) delete AD.pcEdits[id];
  el.closest('tr')?.classList.toggle('dirty', !!AD.pcEdits[id]);
  if (el.type === 'checkbox' || el.tagName === 'SELECT') rerender(); else pcRerender();
};
function validEdit(e) {
  if ('price' in e && (!(e.price >= 0))) return 'Price must be 0 or more';
  if ('feeMinQty' in e && !(e.feeMinQty >= 1)) return 'Minimum quantity must be at least 1';
  if ('feeAmount' in e && !(e.feeAmount >= 0)) return 'Fee must be 0 or more';
  if ('name' in e && !String(e.name).trim()) return 'Name cannot be empty';
  if ('category' in e && !String(e.category).trim()) return 'Category cannot be empty';
  return '';
}
async function savePcEdits(ids) {
  for (const id of ids) { const err = validEdit(AD.pcEdits[id]); if (err) return toast(err, 'err'); }
  await safely('price list', async () => {
    await mutateCatalog(d => ids.forEach(id => { const p = d.printProducts.find(x => String(x.id) === String(id)); if (p) Object.assign(p, AD.pcEdits[id], { name: String(AD.pcEdits[id].name ?? p.name).trim(), category: String(AD.pcEdits[id].category ?? p.category).trim() }); }));
    ids.forEach(id => delete AD.pcEdits[id]);
    toast(`${pluralize(ids.length, 'item')} saved`);
  });
  rerender();
}
ACT.pcSave = el => savePcEdits([num(el.dataset.id) || el.dataset.id]);
ACT.pcSaveAll = () => savePcEdits(Object.keys(AD.pcEdits).map(k => num(k) || k));
ACT.pcDel = async el => {
  const id = num(el.dataset.id) || el.dataset.id, p = getPrint(id); if (!p) return;
  if (!(await confirmBox('Delete item?', `“${esc(p.category)} — ${esc(p.name)}” will be removed from the price list.`, 'Delete', true))) return;
  await safely('delete item', async () => { await mutateCatalog(d => { d.printProducts = d.printProducts.filter(x => String(x.id) !== String(id)); }); delete AD.pcEdits[id]; toast('Item deleted'); });
};
ACT.pcImg = async el => {
  const f = el.files[0]; if (!f) return;
  const id = num(el.dataset.id) || el.dataset.id;
  if (!f.type.startsWith('image/')) return toast('Choose an image file', 'err');
  Busy.show('Uploading image…');
  await safely('print image', async () => { const url = await uploadProductImage(f); await mutateCatalog(d => { const p = d.printProducts.find(x => String(x.id) === String(id)); if (p) p.image = url; }); toast('Image saved'); });
  Busy.hide();
};
ACT.pcAdd = () => {
  const cats = [...new Set(S.printProducts.map(p => p.category))];
  modal({
    title: 'Add price list item', size: 'sm',
    body: `<div class="stack">
      <label class="field"><span>Name</span><input id="pa-name" class="input" placeholder="e.g. Business cards (100)" autofocus></label>
      <label class="field"><span>Category</span><input id="pa-cat" class="input" list="pa-cats" value="${esc(AD.pcCat !== 'all' ? AD.pcCat : cats[0] || 'Paper')}"><datalist id="pa-cats">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <div class="form-grid"><label class="field"><span>Price (GH₵)</span><input id="pa-price" class="input" type="number" min="0" step="0.01" value="1"></label>
      <label class="field"><span>Unit</span><select id="pa-unit" class="select">${UNITS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label></div></div>`,
    buttons: [{ label: 'Cancel' }, { label: 'Add item', cls: 'btn--dark', onClick: async root => {
      const name = $('#pa-name', root).value.trim(), category = $('#pa-cat', root).value.trim(), price = num($('#pa-price', root).value);
      if (!name || !category) { toast('Enter a name and category', 'err'); return false; }
      if (price < 0) { toast('Price must be 0 or more', 'err'); return false; }
      try { await mutateCatalog(d => { const id = Math.max(0, ...d.printProducts.map(p => num(p.id))) + 1; d.printProducts.push({ id, name, category, price, unit: $('#pa-unit', root).value, feeEnabled: false, feeMinQty: 12, feeAmount: 50, image: null }); }); }
      catch (e) { toast(e.code === 'permission-denied' ? 'Permission denied' : e.message, 'err'); return false; }
      toast(`Added “${name}”`);
    } }]
  });
};

/* =================================================================
   SETTINGS
   ================================================================= */
function vSettings() {
  if (AD.admins === null) loadAdmins();
  const days = num(S.settings.autoDeleteFilesDays);
  const oldOrders = d => AD.orders.filter(o => tsMs(o.createdAt) < Date.now() - d * DAY).length + AD.requests.filter(r => tsMs(r.createdAt) < Date.now() - d * DAY).length;
  const cd = num(FORM.cleanDays || 90);
  return `${head('Control room', 'Settings')}
  <div class="grid2">
    <div class="panel"><div class="panel__head"><h3>Storage &amp; clean-up</h3></div><div class="panel__body">
      <div class="setting"><div><b>Auto-delete client files</b><small>Removes uploaded artwork older than this whenever an admin opens the dashboard. Orders are kept.</small></div>
        <select class="select" style="width:auto;min-height:40px" data-onchange="autoDays">${[[0, 'Off'], [30, '30 days'], [60, '60 days'], [90, '90 days'], [180, '180 days']].map(([v, l]) => `<option value="${v}" ${days === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="setting"><div><b>Delete old records</b><small>Permanently deletes orders and print jobs (with their files) older than the chosen age. ${oldOrders(cd)} record(s) match.</small></div>
        <div class="row"><select class="select" style="width:auto;min-height:40px" data-bind="cleanDays" data-onchange="cleanDaysChg">${[30, 60, 90, 180, 365].map(v => `<option value="${v}" ${cd === v ? 'selected' : ''}>${v} days</option>`).join('')}</select><button class="btn btn--danger btn--sm" data-act="cleanRecords">Delete</button></div></div>
      <div class="setting"><div><b>Upload method</b><small>${Up.backend() === 'storage' ? 'Files go to Firebase Storage.' : 'Files are stored in Firestore (Firebase Storage is not available on this project or was refused).'} </small></div>
        <button class="btn btn--ghost btn--sm" data-act="retryStorage">${ico('refresh', 'i--sm')} Re-check</button></div>
    </div></div>
    <div class="panel"><div class="panel__head"><h3>Exports</h3></div><div class="panel__body">
      <div class="setting"><div><b>Shop orders</b><small>${AD.orders.length} records loaded</small></div><button class="btn btn--ghost btn--sm" data-act="csvOrders">${ico('download', 'i--sm')} CSV</button></div>
      <div class="setting"><div><b>Print jobs</b><small>${AD.requests.length} records loaded</small></div><button class="btn btn--ghost btn--sm" data-act="csvJobs">${ico('download', 'i--sm')} CSV</button></div>
      <div class="setting"><div><b>Client files list</b><small>${allFiles().length} files</small></div><button class="btn btn--ghost btn--sm" data-act="csvFiles">${ico('download', 'i--sm')} CSV</button></div>
    </div></div>
    ${frontPanel()}
    ${typeof ivSettingsPanel === 'function' ? ivSettingsPanel() : ''}
    <div class="panel" style="grid-column:1/-1"><div class="panel__head"><h3>Admins</h3><span class="muted" style="font-size:12.5px">Admins sign in with Google</span></div><div class="panel__body">
      ${!AD.admins ? loading() : AD.admins.map(a => `<div class="mini"><span class="file__ic">${ico('user', 'i--sm')}</span><div class="grow"><b>${esc(a.id)}</b>${a.id === S.user.email ? ' <span class="pill pill--moss">You</span>' : ''}<div class="muted" style="font-size:12px">Added ${a.addedAt ? fmtDay(tsMs(a.addedAt)) : '—'}${a.addedBy ? ' by ' + esc(a.addedBy) : ''}</div></div>${a.id === S.user.email ? '' : `<button class="btn btn--danger btn--xs" data-act="rmAdmin" data-email="${esc(a.id)}">Remove</button>`}</div>`).join('')}
      <form class="row row--wrap" data-submit="addAdmin" style="margin-top:12px"><input id="newAdmin" class="input grow" type="email" placeholder="new-admin@gmail.com" style="min-width:220px" data-bind="newAdmin" value="${bindVal('newAdmin')}"><button class="btn btn--dark" type="submit">Add admin</button></form>
    </div></div>
  </div>`;
}
/* ---------------- shop front: slideshow images + best seller ---------------- */
function frontPanel() {
  const slides = S.settings.heroSlides || [];
  const best = (typeof bestSeller === 'function' ? bestSeller() : null) || {};
  return `<div class="panel" style="grid-column:1/-1"><div class="panel__head"><h3>Shop front &amp; best seller</h3><span class="muted" style="font-size:12.5px">Images on the home page and the shop banner · rotate every few seconds</span></div><div class="panel__body" style="padding-top:14px">
    <div class="setting" style="padding-top:0"><div><b>Best seller</b><small>Gets a “Best seller” badge, comes first in the shop, and shows on the home page. Its picture is the product image (Stock → Edit).</small></div>
      <select class="select" style="width:auto;min-width:220px;min-height:40px" data-onchange="frontBest"><option value="">Automatic (first in stock)</option>${blanks().map(p => `<option value="${esc(p.id)}" ${S.settings.bestSellerId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div class="fslides">${slides.map((sl, i) => `<div class="fslide">
      <div class="fslide__img">${imgTag(sl.image, sl.title || 'Slide')}</div>
      <div class="grow stack" style="min-width:0">
        <input class="input input--sm" placeholder="Title (optional), e.g. 300gsm Heavy Tee" value="${esc(sl.title || '')}" data-onchange="frontText" data-i="${i}" data-f="title" maxlength="60">
        <input class="input input--sm" placeholder="Tag (optional), e.g. New drop · Best seller" value="${esc(sl.caption || '')}" data-onchange="frontText" data-i="${i}" data-f="caption" maxlength="40">
        <select class="select input--sm" style="min-height:36px" data-onchange="frontText" data-i="${i}" data-f="productId"><option value="">Not linked to a product</option>${S.products.map(p => `<option value="${esc(p.id)}" ${sl.productId === p.id ? 'selected' : ''}>Links to: ${esc(p.name)}</option>`).join('')}</select>
      </div>
      <div class="fslide__acts"><button class="btn btn--ghost btn--xs" data-act="frontMove" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button><button class="btn btn--ghost btn--xs" data-act="frontMove" data-i="${i}" data-d="1" ${i === slides.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button><button class="btn btn--danger btn--xs" data-act="frontDel" data-i="${i}" aria-label="Remove">${ico('trash', 'i--sm')}</button></div>
    </div>`).join('') || `<p class="muted" style="font-size:13px;padding:6px 0 12px">No images yet — the best seller's product image is shown. Add photos of your shirts, prints or studio.</p>`}</div>
    <label class="btn btn--teal btn--sm" style="cursor:pointer;margin-top:10px">${ico('upload', 'i--sm')} Add image${slides.length ? 's' : ''}<input type="file" accept="image/*" multiple hidden data-onchange="frontAdd"></label>
    <span class="hint" style="margin-left:10px">Up to 8 images. Square or 4:3 photos look best.</span>
  </div></div>`;
}
const frontSave = fn => safely('shop front', () => mutateCatalog(d => { d.settings.heroSlides = (d.settings.heroSlides || []).slice(); fn(d.settings); }));
ACT.frontBest = el => frontSave(st => { st.bestSellerId = el.value || null; }).then(() => toast('Best seller updated'));
ACT.frontText = el => frontSave(st => { const sl = st.heroSlides[num(el.dataset.i)]; if (sl) sl[el.dataset.f] = el.value.trim(); }).then(() => toast('Saved'));
ACT.frontMove = el => frontSave(st => { const i = num(el.dataset.i), j = i + num(el.dataset.d), a = st.heroSlides; if (a[i] && a[j]) [a[i], a[j]] = [a[j], a[i]]; });
ACT.frontDel = async el => {
  if (!(await confirmBox('Remove image?', 'It will no longer show on the shop front.', 'Remove', true))) return;
  frontSave(st => { st.heroSlides.splice(num(el.dataset.i), 1); }).then(() => toast('Image removed'));
};
ACT.frontAdd = async (el, e, dropped) => {
  const files = (dropped || Array.from(el.files || [])).filter(f => f.type.startsWith('image/'));
  if (!files.length) return toast('Choose image files', 'err');
  const room = 8 - (S.settings.heroSlides || []).length;
  if (room <= 0) return toast('You already have 8 images — remove one first', 'err');
  Busy.show('Uploading images…');
  const added = [];
  try {
    for (let i = 0; i < Math.min(room, files.length); i++) { Busy.progress(i / files.length, files[i].name); added.push({ id: 's' + Date.now().toString(36) + i, image: await uploadProductImage(files[i]), title: '', caption: '', productId: '' }); }
    await mutateCatalog(d => { d.settings.heroSlides = [...(d.settings.heroSlides || []), ...added].slice(0, 8); });
    toast(`${pluralize(added.length, 'image')} added`);
  } catch (err) { toast('Upload failed: ' + (err.code || err.message), 'err'); }
  Busy.hide(); el.value = '';
};

async function loadAdmins() {
  AD.admins = undefined;
  try { const s = await col('admins').get(); AD.admins = s.docs.map(d => ({ id: d.id, ...d.data() })); }
  catch (e) { AD.admins = []; toast('Could not load admins: ' + e.code, 'err'); }
  rerender();
}
ACT.autoDays = el => safely('auto delete', async () => { await mutateCatalog(d => { d.settings.autoDeleteFilesDays = num(el.value); }); AD.autoCleaned = false; toast(num(el.value) ? `Files older than ${el.value} days will be deleted automatically` : 'Auto-delete turned off'); });
ACT.cleanDaysChg = () => rerender();
ACT.cleanRecords = async () => {
  const d = num(FORM.cleanDays || 90), cut = Date.now() - d * DAY;
  const orders = AD.orders.filter(o => tsMs(o.createdAt) < cut), jobs = AD.requests.filter(r => tsMs(r.createdAt) < cut);
  if (!orders.length && !jobs.length) return toast(`Nothing older than ${d} days`);
  const refs = new Set([...orders.map(o => o.id), ...jobs.map(r => r.id)]);
  const files = allFiles().filter(f => refs.has(f.ref));
  if (!(await confirmBox('Delete old records?', `${pluralize(orders.length, 'order')}, ${pluralize(jobs.length, 'print job')} and ${pluralize(files.length, 'file')} older than ${d} days will be permanently deleted. Consider exporting a CSV first.`, 'Delete all', true))) return;
  Busy.show('Cleaning up…');
  await safely('clean records', async () => {
    if (files.length) await deleteFiles(files, true);
    const ops = [...orders.map(o => col('orders').doc(o.id)), ...jobs.map(r => col('printRequests').doc(r.id)), ...[...refs].map(r => col('status').doc(r))];
    for (let i = 0; i < ops.length; i += 400) { const b = db.batch(); ops.slice(i, i + 400).forEach(r => b.delete(r)); await b.commit(); Busy.progress(Math.min(1, (i + 400) / ops.length)); }
    toast(`Deleted ${refs.size} records and ${pluralize(files.length, 'file')}`);
  });
  Busy.hide();
};
ACT.retryStorage = () => { ls.del('rubix.upmode'); toast(storage ? 'The next upload will try Firebase Storage first' : 'Firebase Storage SDK not loaded'); rerender(); };
ACT.addAdmin = async () => {
  const email = String(FORM.newAdmin || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Enter a valid email', 'err');
  if ((AD.admins || []).some(a => a.id === email)) return toast('Already an admin', 'err');
  await safely('add admin', async () => { await col('admins').doc(email).set({ addedAt: sv(), addedBy: S.user.email }); FORM.newAdmin = ''; toast(`${email} added`); await loadAdmins(); });
};
ACT.rmAdmin = async el => {
  if (!(await confirmBox('Remove admin?', `${esc(el.dataset.email)} will lose access to this dashboard.`, 'Remove', true))) return;
  await safely('remove admin', async () => { await col('admins').doc(el.dataset.email).delete(); toast('Admin removed'); await loadAdmins(); });
};

/* ---------------- exports ---------------- */
const stamp = () => new Date().toISOString().slice(0, 10);
ACT.csvOrders = () => {
  if (!AD.orders.length) return toast('No orders to export', 'err');
  downloadCSV(`rubix-orders-${stamp()}.csv`, [['Reference', 'Date', 'Status', 'Customer', 'Phone', 'Location', 'Fulfilment', 'Payment', 'Items', 'Pieces', 'Subtotal', 'Discount', 'Total', 'RUBIX code', 'Account', 'Notes'],
    ...AD.orders.map(o => [o.id, new Date(tsMs(o.createdAt)).toLocaleString('en-GB'), statusLabel('order', o.status, o.fulfilment), o.customer?.name, o.customer?.phone, o.customer?.location, o.fulfilment || '', o.payment === 'momo' ? 'Mobile Money' : 'Pay on delivery',
      (o.items || []).map(l => `${l.name}${l.variant ? ' [' + l.variant + ']' : ''} x${l.qty} (${l.tier})`).join(' | '), o.shirtCount, num(o.subtotal).toFixed(2), num(o.discount).toFixed(2), num(o.total).toFixed(2), o.rubix ? 'Yes' : 'No', o.userId ? 'Registered' : 'Guest', o.notes || ''])]);
};
ACT.csvJobs = () => {
  if (!AD.requests.length) return toast('No print jobs to export', 'err');
  downloadCSV(`rubix-print-jobs-${stamp()}.csv`, [['Reference', 'Date', 'Type', 'Status', 'Customer', 'Phone', 'Address', 'Details', 'Qty', 'Total', 'Files', 'Notes'],
    ...AD.requests.map(r => [r.id, new Date(tsMs(r.createdAt)).toLocaleString('en-GB'), r.type === 'shirt-print' ? 'Shirt print' : 'Print order', statusLabel('print', r.status), r.name, r.phone, r.address || '',
      r.type === 'shirt-print' ? `${r.printType} · ${r.item || r.garment} · ${(r.placement || []).join(', ')}` : (r.items || []).map(i => `${i.name} x${i.qty}`).join(' | '), r.qty || '', r.total != null ? num(r.total).toFixed(2) : '', (r.files || []).length + (r.fileUrl ? 1 : 0), r.notes || ''])]);
};
ACT.csvFiles = () => {
  const all = allFiles(); if (!all.length) return toast('No files', 'err');
  downloadCSV(`rubix-files-${stamp()}.csv`, [['File', 'Order', 'Customer', 'Phone', 'Size (KB)', 'Uploaded', 'Stored in'], ...all.map(f => [f.name, f.ref, f.customer || '', f.phone || '', Math.round(num(f.size) / 1024), f.createdAt ? new Date(f.createdAt).toLocaleString('en-GB') : '', f.legacy ? 'Storage (old)' : f.backend])]);
};

on('catalog', adminChanged);
