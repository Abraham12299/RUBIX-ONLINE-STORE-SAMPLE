'use strict';
/* =================================================================
   RUBIX ONLINE STORE — client side
   Entry · Shop · Bag & checkout · Shirt print · Print list · My orders
   ================================================================= */

/* ---------------- auth ---------------- */
let userUnsubs = [];
async function signIn(after) {
  if (!FB_OK) return toast('No connection to the server', 'err');
  if (after) ls.set('rubix.afterLogin', after);
  const p = new firebase.auth.GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  try { await auth.signInWithPopup(p); }
  catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/web-storage-unsupported'].includes(e.code)) {
      try { await auth.signInWithRedirect(p); } catch (e2) { toast('Sign-in failed: ' + (e2.code || e2.message), 'err'); }
    } else if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) {
      toast(e.code === 'auth/unauthorized-domain' ? 'This website is not yet authorised in Firebase (Authentication → Settings → Authorised domains)' : 'Sign-in failed: ' + (e.code || e.message), 'err');
    }
    ls.del('rubix.afterLogin');
  }
}
async function signOut() { try { sessionStorage.removeItem('rubix.adm'); } catch { } try { await auth.signOut(); toast('Signed out'); go('#/'); } catch { toast('Sign out failed', 'err'); } }
if (FB_OK) {
  auth.getRedirectResult().catch(e => console.warn('[redirect]', e.code));
  auth.onAuthStateChanged(async user => {
    userUnsubs.forEach(f => f()); userUnsubs = [];
    S.user = user; S.isAdmin = false; S.myOrders = []; S.myRequests = [];
    if (user) {
      try { S.isAdmin = !!user.email && (await col('admins').doc(user.email).get()).exists; } catch { S.isAdmin = false; }
      userUnsubs.push(col('orders').where('userId', '==', user.uid).onSnapshot(s => { S.myOrders = s.docs.map(d => ({ ...d.data(), id: d.id })); emit('mine'); }, e => console.warn('[my orders]', e.code)));
      userUnsubs.push(col('printRequests').where('userId', '==', user.uid).onSnapshot(s => { S.myRequests = s.docs.map(d => ({ ...d.data(), id: d.id })); emit('mine'); }, e => console.warn('[my requests]', e.code)));
      const c = ls.get('rubix.customer', {});
      if (!c.name && user.displayName) ls.set('rubix.customer', { ...c, name: user.displayName });
      if (user.displayName) { if (!FORM.co.name) FORM.co.name = user.displayName; if (!FORM.sp.name) FORM.sp.name = user.displayName; }
    }
    S.authReady = true;
    emit('auth');
    const after = ls.get('rubix.afterLogin', null);
    if (user && after) { ls.del('rubix.afterLogin'); go(after); }
  });
} else S.authReady = true;

/* the only sign-in on the site: one official-style Google button */
const G_LOGO = `<svg class="gbtn__g" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
const googleBtn = (opts = {}) => `<button type="button" class="gbtn ${opts.cls || ''}" data-act="${opts.act || 'signIn'}" aria-label="Sign in with Google">${G_LOGO}<span class="gbtn__l">${opts.label || 'Sign in with Google'}</span></button>`;

/* hidden admin entrances: type "rubix" anywhere, or tap © five times.
   Nothing admin-related shows anywhere until one of these is used. */
let typed = '', taps = [];
const adminUnlocked = () => { try { return sessionStorage.getItem('rubix.adm') === '1'; } catch { return false; } };
function openAdmin() { try { sessionStorage.setItem('rubix.adm', '1'); } catch { } if (!S.user) return signIn('#/admin'); go('#/admin'); }
document.addEventListener('keydown', e => {
  if ((e.target.matches && e.target.matches('input,textarea,select,[contenteditable]')) || !e.key || e.key.length !== 1) return;
  typed = (typed + e.key.toLowerCase()).slice(-5);
  if (typed === 'rubix') { typed = ''; openAdmin(); }
});
ACT.secretTap = () => { const n = Date.now(); taps = taps.filter(t => n - t < 2000); taps.push(n); if (taps.length >= 5) { taps = []; openAdmin(); } };
ACT.signIn = () => signIn(location.hash || '#/orders');
ACT.signOut = () => signOut();
ACT.go = el => go(el.dataset.to);

/* ---------------- bag maths ----------------
   Blanks are bagged per product + colour + size. The wholesale tier and the
   12-piece minimum are judged on the product's total across all its sizes. */
function unitPrice(p, qty) {
  const wholesale = qty >= CFG.TIER_MIN && p.wholesale != null;
  return { unit: wholesale ? p.wholesale : (p.retail != null ? p.retail : p.wholesale), wholesale };
}
const qtyInBag = id => S.bag.shop.filter(l => l.id === id).reduce((a, l) => a + l.qty, 0);
const variantLabel = l => [l.color ? colourName(l.p || getProduct(l.id), l.color) : '', l.size].filter(Boolean).join(' · ');
function shopLines() {
  return S.bag.shop.map(l => {
    const p = getProduct(l.id); if (!p) return null;
    const productQty = qtyInBag(l.id);
    const { unit, wholesale } = unitPrice(p, productQty);
    return { key: l.key, p, color: l.color, size: l.size, variant: variantLabel({ ...l, p }), qty: l.qty, productQty, unit, wholesale, tier: wholesale ? 'Wholesale' : 'Retail', total: unit * l.qty };
  }).filter(Boolean);
}
function printLines() {
  return S.bag.print.map(l => {
    const p = getPrint(l.id); if (!p) return null;
    const fee = p.feeEnabled && l.qty < num(p.feeMinQty) ? num(p.feeAmount) : 0;
    return { p, qty: l.qty, unit: num(p.price), fee, total: num(p.price) * l.qty };
  }).filter(Boolean);
}
/* problems that block checkout (stock and minimum order) */
function shopProblems() {
  const out = [];
  [...new Set(S.bag.shop.map(l => l.id))].forEach(id => {
    const p = getProduct(id), q = qtyInBag(id); if (!p) return;
    if (q > p.stock) out.push({ id, msg: `Only ${p.stock} pcs of ${p.name} left — reduce by ${q - p.stock}` });
    else if (p.wholesaleOnly && q < CFG.TIER_MIN) out.push({ id, msg: `${p.name} is wholesale only — add ${CFG.TIER_MIN - q} more (any sizes)` });
  });
  return out;
}
function bagTotals() {
  const sl = shopLines(), pl = printLines();
  const shopSub = sl.reduce((s, l) => s + l.total, 0);
  const shirts = sl.reduce((s, l) => s + l.qty, 0);
  // the RUBIX code is for blanks; branded merch keeps its own price
  const blankSl = sl.filter(l => isBlank(l.p)), blankPcs = blankSl.reduce((s, l) => s + l.qty, 0);
  const discount = S.bag.rubix ? Math.min(blankSl.reduce((s, l) => s + l.total, 0), blankPcs * CFG.RUBIX_DISCOUNT) : 0;
  const printSub = pl.reduce((s, l) => s + l.total, 0);
  const fees = pl.reduce((s, l) => s + l.fee, 0);
  const r2 = v => Math.round(v * 100) / 100;
  return { sl, pl, shopSub: r2(shopSub), shirts, blankPcs, discount, printSub: r2(printSub), fees, total: r2(shopSub - discount + printSub + fees), lines: sl.length + pl.length, problems: shopProblems() };
}
/* add size runs for one or more colours: runs = { '#1C1C1C': { M: 4, L: 6 }, '#F2F0EA': { M: 2 } }
   Each colour keeps its own sizes, so Black M and White M are separate bag lines. */
function addShopRuns(id, runs) {
  const p = getProduct(id); if (!p) return false;
  const adds = [];
  Object.entries(runs || {}).forEach(([color, sizes]) => Object.entries(sizes || {}).forEach(([size, q]) => {
    q = Math.max(0, Math.floor(num(q))); if (q > 0) adds.push([color, size, q]);
  }));
  const n = adds.reduce((a, x) => a + x[2], 0);
  if (!n) { toast('Choose at least one size', 'err'); return false; }
  if (p.stock <= 0) { toast('This item is restocking soon', 'err'); return false; }
  const have = qtyInBag(id);
  if (have + n > p.stock) { toast(`Only ${p.stock - have} more pcs available`, 'err'); return false; }
  if (p.wholesaleOnly && have + n < CFG.TIER_MIN) { toast(`Wholesale only: choose ${CFG.TIER_MIN - have - n} more pieces (mix any sizes and colours)`, 'err'); return false; }
  adds.forEach(([color, size, q]) => {
    const key = lineKey(id, color, size), line = S.bag.shop.find(l => l.key === key);
    if (line) line.qty += q; else S.bag.shop.push({ key, id, color, size, qty: q });
  });
  saveBag();
  toast(`${n} × ${p.name} added`);
  return true;
}
const addShopRun = (id, color, sizes) => addShopRuns(id, { [color]: sizes });
function setShopQty(key, qty) {
  const line = S.bag.shop.find(l => l.key === key); if (!line) return;
  const p = getProduct(line.id); if (!p) return;
  const others = qtyInBag(line.id) - line.qty;
  const max = Math.max(1, p.stock - others);
  const v = Math.floor(num(qty));
  if (v <= 0) { S.bag.shop = S.bag.shop.filter(l => l.key !== key); if (!S.bag.shop.length) S.bag.rubix = false; }
  else { if (v > max) toast(`Only ${p.stock} pcs of ${p.name} in stock`, 'err'); line.qty = Math.min(max, v); }
  saveBag();
}
function addPrint(id, qty) {
  const p = getPrint(id); if (!p) return;
  const q = Math.max(1, Math.floor(num(qty)) || 1);
  const line = S.bag.print.find(l => l.id === id);
  if (line) line.qty += q; else S.bag.print.push({ id, qty: q });
  saveBag();
  toast(`${q} × ${p.category} ${p.name} added`);
}
function setPrintQty(id, qty) { const line = S.bag.print.find(l => l.id === id); if (!line) return; line.qty = Math.max(1, Math.floor(num(qty)) || 1); saveBag(); }

/* ---------------- shared chrome ---------------- */
function brand() {
  return `<a href="#/" class="brand" aria-label="RUBIX home"><img class="brand__logo" src="rubix-logo-sm.png" alt="Rubix Studios" width="40" height="40"><span class="brand__name">RUBIX <em>ONLINE STORE</em></span></a>`;
}
function topbar(active) {
  const { lines } = bagTotals();
  const u = S.user;
  const nav = [['shop', 'Shop'], ...(liveBrands().length ? [['brands', 'Brands']] : []), ['shirt-print', 'Shirt print'], ['print', 'Print services'], ['orders', 'My orders']];
  return `
  <header class="topbar"><div class="wrap topbar__in">
    ${brand()}
    <nav class="nav">${nav.map(([k, l]) => `<a href="#/${k}" class="${active === k ? 'on' : ''}">${l}</a>`).join('')}</nav>
    <div class="topbar__end">
      ${u ? `<a href="#/profile" class="acctbtn" title="${esc(u.email || '')}"><span class="av">${u.photoURL ? `<img src="${esc(u.photoURL)}" alt="" referrerpolicy="no-referrer">` : esc((u.displayName || u.email || '?')[0].toUpperCase())}</span><span class="lbl">Account</span></a>`
        : googleBtn({ cls: 'gbtn--top' })}
      <button class="bagbtn" data-act="openBag" aria-label="Open bag">${ico('bag', 'i--sm')}<span class="lbl">Bag</span>${lines ? `<span class="count">${lines}</span>` : ''}</button>
    </div>
  </div>
  <div class="subnav"><div class="wrap chips">${nav.map(([k, l]) => `<a href="#/${k}" class="chip ${active === k ? 'on' : ''}">${l}</a>`).join('')}</div></div>
  </header>${bottomNav(active)}`;
}
/* phones: Stitch bottom navigation */
function bottomNav(active) {
  const items = [['', 'Home', 'home'], ['shop', 'Shop', 'bag'], ['print', 'Print', 'printer'], ['orders', 'Orders', 'receipt'], ['profile', 'Profile', 'user']];
  const cur = ['shirt-print', 'brands'].includes(active) ? 'shop' : active;
  return `<nav class="bnav" aria-label="Main">${items.map(([k, l, i]) => `<a href="#/${k}" class="${cur === k ? 'on' : ''}">${ico(i)}<span>${l}</span>${k === 'shop' && bagTotals().lines ? `<i>${bagTotals().lines}</i>` : ''}</a>`).join('')}</nav>`;
}
function footer() {
  return `<footer class="footer"><div class="wrap">
    <p><span data-act="secretTap" style="cursor:default;user-select:none">©</span> ${new Date().getFullYear()} RUBIX ONLINE STORE · Prices in Ghana Cedis (GH₵)</p>
    <p class="row row--wrap"><a href="${waLink('Hello RUBIX!')}" target="_blank" rel="noopener">${CFG.PHONE_DISPLAY}</a><a href="#/orders">Track an order</a><a href="#/print">Print price list</a></p>
  </div></footer>`;
}
const fileListHTML = (files, removeAct) => files.length ? `<div class="files">${files.map((f, i) => `
  <div class="file"><div class="file__ic">${f.type?.startsWith('image/') && f._url ? `<img src="${f._url}" alt="">` : ico(fileIcon(f.type, f.name))}</div>
  <div class="grow"><b class="trunc" style="display:block">${esc(f.name)}</b><small>${fmtBytes(f.size)}</small></div>
  <button type="button" class="line__x" data-act="${removeAct}" data-i="${i}" aria-label="Remove file">${ico('x', 'i--sm')}</button></div>`).join('')}</div>` : '';
function dropZone(onchange, files, removeAct, label) {
  return `<label class="drop">
    <input type="file" multiple accept="image/*,.pdf,.ai,.psd,.eps,.svg,.cdr,.doc,.docx,.zip" data-onchange="${onchange}">
    <div class="drop__ic">${ico('upload')}</div>
    <b>${label || 'Add your artwork'}</b>
    <small>Tap to choose or drop files here · up to ${CFG.MAX_FILES} files, ${CFG.MAX_FILE_MB} MB each<br>PNG, JPG, PDF, AI, PSD, SVG, CDR, DOCX, ZIP</small>
  </label>${fileListHTML(files, removeAct)}`;
}
function addFiles(list, incoming) {
  for (const f of incoming) {
    const err = Up.check(f);
    if (err) { toast(err, 'err'); continue; }
    if (list.length >= CFG.MAX_FILES) { toast(`Up to ${CFG.MAX_FILES} files per order`, 'err'); break; }
    if (list.some(x => x.name === f.name && x.size === f.size)) continue;
    if (f.type.startsWith('image/')) try { f._url = URL.createObjectURL(f); } catch { }
    list.push(f);
  }
}
function cooldownLeft(key) { const left = CFG.COOLDOWN_MS - (Date.now() - num(ls.get(key, 0))); return left > 0 ? Math.ceil(left / 1000) : 0; }
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg || 'timeout')), ms))]);
function customerDefaults() {
  const c = ls.get('rubix.customer', {});
  return { name: c.name || '', phone: c.phone || '', location: c.location || '', fulfilment: c.fulfilment || 'Pickup', payment: c.payment || 'momo', notes: '' };
}
function rememberOrder(entry) {
  S.recent = [entry, ...S.recent.filter(r => r.ref !== entry.ref)].slice(0, 30);
  ls.set('rubix.recent', S.recent);
  setTimeout(watchStatuses, 0);
}

/* =================================================================
   ENTRY
   ================================================================= */
/* ---------- shop-front images (Admin → Settings → Shop front) ---------- */
function bestSeller() { return getProduct(S.settings.bestSellerId) || blanks().filter(p => p.stock > 0)[0] || blanks()[0]; }
function frontSlides() {
  const list = (S.settings.heroSlides || []).filter(s => s && s.image);
  if (list.length) return list;
  const p = bestSeller();
  return p ? [{ id: 'best', image: p.image || '', productId: p.id, title: p.name, caption: 'Best seller' }] : [];
}
function slidesHTML(cls = '') {
  const list = frontSlides(), best = bestSeller();
  if (!list.length) return `<div class="slides ${cls}"><div class="slide on">${teeSVG('#1C1C1C')}</div></div>`;
  return `<div class="slides ${cls}" data-auto="1">${list.map((sl, i) => {
    const p = getProduct(sl.productId);
    const img = sl.image ? imgTag(sl.image, sl.title || (p && p.name) || 'RUBIX') : (p && p.image ? imgTag(p.image, p.name) : teeSVG(p ? p.color : '#1C1C1C'));
    const tag = sl.caption || (p && best && p.id === best.id ? 'Best seller' : '');
    return `<div class="slide ${i === 0 ? 'on' : ''}">${img}${tag || sl.title || p ? `<div class="slide__cap">${tag ? `<span class="pill pill--gold">${ico('spark', 'i--sm')} ${esc(tag)}</span>` : ''}${sl.title || p ? `<b>${esc(sl.title || p.name)}</b>` : ''}${p ? `<small>${p.retail != null ? money(p.retail) + ' each · ' : ''}${money(p.wholesale)} at 12+</small>` : ''}</div>` : ''}${p ? `<button class="slide__go" data-act="openProduct" data-id="${esc(p.id)}">Order ${ico('arrowR', 'i--sm')}</button>` : ''}</div>`;
  }).join('')}${list.length > 1 ? `<div class="slides__dots">${list.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</div>` : ''}</div>`;
}
// rotate every slideshow on the page (survives re-renders because it looks the slides up each tick)
setInterval(() => {
  if (document.hidden) return;
  $$('.slides[data-auto]').forEach(box => {
    const slides = $$('.slide', box); if (slides.length < 2 || box.matches(':hover')) return;
    const i = slides.findIndex(x => x.classList.contains('on')), n = (i + 1) % slides.length;
    slides.forEach((x, k) => x.classList.toggle('on', k === n));
    $$('.slides__dots i', box).forEach((x, k) => x.classList.toggle('on', k === n));
  });
}, 4500);
function countUp(root) {
  $$('[data-count]', root).forEach(el => {
    const to = num(el.dataset.count), t0 = performance.now(), dur = 1100;
    const step = t => { const k = Math.min(1, (t - t0) / dur); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}

/* =================================================================
   ENTRY (live landing page)
   ================================================================= */
ROUTES.home = {
  html: () => {
    const inStock = blanks().filter(p => p.stock > 0).length, best = bestSeller();
    const ticker = ['Screen print', 'DTF transfers', 'DTG', 'Embroidery', 'Business cards', 'Stickers', 'Banners & large format', 'Letterheads', 'Lamination', 'UV DTF', 'Wholesale blanks', 'Nationwide delivery'];
    return `
  <section class="welcome welcome--live">
    <div class="blob blob--1" aria-hidden="true"></div><div class="blob blob--2" aria-hidden="true"></div><div class="blob blob--3" aria-hidden="true"></div>
    <header class="welcome__top wrap">
      ${brand()}
      <div class="row">
        <span class="loc-chip">${ico('pin', 'i--sm')} Accra, GH</span>
        ${S.user ? `<a href="#/profile" class="acctbtn"><span class="av">${S.user.photoURL ? `<img src="${esc(S.user.photoURL)}" alt="" referrerpolicy="no-referrer">` : esc((S.user.displayName || '?')[0])}</span><span class="lbl">${esc((S.user.displayName || 'Account').split(' ')[0])}</span></a>` : googleBtn({ cls: 'gbtn--top' })}
      </div>
    </header>
    <main class="welcome__main welcome__main--live wrap">
      <div class="live-left">
        <span class="livechip fade-up"><span class="livedot"></span> Now taking orders · Rubix Studios, est. 2019</span>
        <h1 class="fade-up d1">Blanks, prints &amp; merch for <span class="rot"><span>brands</span><span>events</span><span>schools</span><span>churches</span><span>businesses</span></span><br>made in Accra.</h1>
        <p class="welcome__lead fade-up d2">Source blank apparel, print custom merch, or order studio print materials, delivered across Ghana.</p>
        <div class="livestats fade-up d2">
          <div><b data-count="${inStock}">${inStock}</b><small>styles in stock</small></div>
          <div><b data-count="${S.printProducts.length}">${S.printProducts.length}</b><small>print products</small></div>
          <div><b data-count="${CFG.TIER_MIN}">${CFG.TIER_MIN}</b><small>pcs for wholesale</small></div>
        </div>
        <div class="choices choices--live fade-up d3">
          <a href="#/shop" class="choice"><span class="choice__ic choice__ic--o">${ico('shirt')}</span><span class="grow"><b>Buy blank apparel</b><small>Singles or wholesale · 12+ pieces gets the wholesale rate</small></span>${ico('arrowR')}</a>
          <a href="#/shirt-print" class="choice"><span class="choice__ic choice__ic--b">${ico('spark')}</span><span class="grow"><b>Get shirts printed</b><small>Screen print, DTF, DTG &amp; embroidery · free quote</small></span>${ico('arrowR')}</a>
          <a href="#/print" class="choice"><span class="choice__ic">${ico('printer')}</span><span class="grow"><b>Cards, stickers, banners &amp; more</b><small>${S.printProducts.length} print products with live prices</small></span>${ico('arrowR')}</a>
          ${liveBrands().length ? `<a href="#/brands" class="choice"><span class="choice__ic choice__ic--o">${ico('star')}</span><span class="grow"><b>Shop brands we've printed for</b><small>${pluralize(liveBrands().length, 'brand')} · merch made at Rubix Studios</small></span>${ico('arrowR')}</a>` : ''}
        </div>
      </div>
      <div class="live-right fade-up d2">
        <div class="showcase">
          ${slidesHTML('slides--show')}
          <div class="float-badge float-badge--a">${WA_ICON}<span>Confirmed on WhatsApp</span></div>
          <div class="float-badge float-badge--b">${ico('truck', 'i--sm')}<span>Nationwide delivery</span></div>
        </div>
        ${best && (S.settings.heroSlides || []).some(x => x && x.image) ? `<button class="bestcard" data-act="openProduct" data-id="${esc(best.id)}"><span class="bestcard__img">${best.image ? imgTag(best.image, best.name) : teeSVG(best.color)}</span><span class="grow"><span class="kicker">Best seller</span><b>${esc(best.name)}</b><small>${best.retail != null ? money(best.retail) + ' · ' : ''}${money(best.wholesale)} at 12+</small></span>${ico('arrowR')}</button>` : ''}
      </div>
    </main>
    <div class="ticker" aria-hidden="true"><div class="ticker__track">${[...ticker, ...ticker].map(t => `<span>${esc(t)}</span>`).join('')}</div></div>
    <div class="wrap welcome__end">
      <div class="perks">
        <div class="perk">${WA_ICON}<div><b>WhatsApp confirmation</b><small>Send your order straight to our studio team. No online payment step.</small></div></div>
        <div class="perk">${ico('truck')}<div><b>Nationwide delivery</b><small>Fast dispatch across Accra, Kumasi, Takoradi and all regions.</small></div></div>
      </div>
      <a href="#/shop" class="btn btn--orange btn--lg btn--block welcome__cta">Start shopping or printing ${ico('arrowR', 'i--sm')}</a>
    </div>
    <footer class="welcome__foot"><span data-act="secretTap" style="cursor:default;user-select:none">©</span> ${new Date().getFullYear()} RUBIX ONLINE STORE · <a href="${waLink('Hello RUBIX!')}" target="_blank" rel="noopener">${CFG.PHONE_DISPLAY}</a> · <a href="#/orders">Track an order</a></footer>
  </section>`;
  },
  after: () => countUp($('#app'))
};

/* =================================================================
   PROFILE (Stitch profile_settings)
   ================================================================= */
ROUTES.profile = {
  html: () => {
    const u = S.user, c = ls.get('rubix.customer', {});
    if (!FORM.pf) FORM.pf = { name: c.name || u?.displayName || '', phone: c.phone || '', location: c.location || '' };
    const n = orderEntries().length, active = orderEntries().filter(e => { const st = S.statuses[e.ref] || {}; const o = e.order?.status || st.order, q = e.req?.status || st.print; return ORDER_OPEN.includes(o) || ['new', 'quoted', 'production', 'ready'].includes(q); }).length;
    return `${topbar('profile')}
    <main class="wrap wrap--sm" style="padding-bottom:40px">
      <div class="phead"><p class="kicker">Profile</p><h1>${u ? esc(u.displayName || 'Your profile') : 'Your profile'}</h1></div>
      ${u ? `<div class="card profile" style="margin:16px 0"><div class="row"><span class="av">${u.photoURL ? `<img src="${esc(u.photoURL)}" alt="" referrerpolicy="no-referrer">` : esc((u.displayName || '?')[0])}</span><div class="grow" style="min-width:0"><b>${esc(u.displayName || 'Signed in')}</b><div class="muted trunc" style="font-size:13px">${esc(u.email || '')}</div><div class="muted" style="font-size:13px">${ico('pin', 'i--sm')} ${esc(FORM.pf.location || 'Ghana')}</div></div></div></div>`
        : `<div class="card" style="margin:16px 0"><b>Sign in to see your orders on any device</b><p class="muted" style="font-size:14px;margin:4px 0 14px">You can still order without signing in.</p>${googleBtn({ cls: 'gbtn--block' })}</div>`}
      <a href="#/orders" class="card prow"><span class="prow__ic">${ico('receipt')}</span><span class="grow"><b>Order history</b><small>${active ? active + ' active · ' : ''}${pluralize(n, 'order')}</small></span>${ico('arrowR', 'i--sm')}</a>
      <form class="card stack" data-submit="pfSave" style="margin-top:12px">
        <div><b>Your details</b><p class="muted" style="font-size:13px">Saved on this device to fill checkout for you.</p></div>
        <label class="field"><span>Full name</span><input id="pf-name" class="input" value="${esc(FORM.pf.name)}" data-bind="pf.name" autocomplete="name"></label>
        <div class="form-grid"><label class="field"><span>Phone / WhatsApp</span><input id="pf-phone" class="input" type="tel" value="${esc(FORM.pf.phone)}" data-bind="pf.phone" autocomplete="tel"></label>
        <label class="field"><span>Delivery area</span><input id="pf-loc" class="input" value="${esc(FORM.pf.location)}" data-bind="pf.location" placeholder="e.g. Osu, Accra"></label></div>
        <button class="btn btn--dark" type="submit">Save details</button>
      </form>
      <div class="card stack" style="margin-top:12px">
        <a class="prow prow--flat" href="#/shirt-print"><span class="prow__ic">${ico('shirt')}</span><span class="grow"><b>Shirt print request</b><small>Upload artwork, get a quote</small></span>${ico('arrowR', 'i--sm')}</a>
        <a class="prow prow--flat" href="${waLink('Hello RUBIX!')}" target="_blank" rel="noopener"><span class="prow__ic prow__ic--wa">${WA_ICON}</span><span class="grow"><b>Chat with the studio</b><small>${CFG.PHONE_DISPLAY}</small></span>${ico('arrowR', 'i--sm')}</a>
      </div>
      ${u ? `<button class="btn btn--danger btn--block" style="margin-top:16px" data-act="signOut">${ico('logout', 'i--sm')} Sign out</button>` : ''}
    </main>${footer()}`;
  },
  after: () => refreshStatuses()
};
ACT.pfSave = () => {
  const p = FORM.pf || {};
  if (p.phone && !validPhone(p.phone)) return toast('Check the phone number', 'err');
  ls.set('rubix.customer', { ...ls.get('rubix.customer', {}), name: String(p.name || '').trim(), phone: String(p.phone || '').trim(), location: String(p.location || '').trim() });
  Object.assign(FORM.co, { name: p.name, phone: p.phone, location: p.location });
  if (FORM.sp) Object.assign(FORM.sp, { name: p.name, phone: p.phone });
  toast('Details saved');
};

/* =================================================================
   SHOP
   ================================================================= */
function productCard(p) {
  const out = p.stock <= 0;
  const pct = p.initial > 0 ? Math.max(0, Math.min(100, p.stock / p.initial * 100)) : 0;
  const low = !out && (p.stock <= 20 || pct <= 15);
  const showInfo = S.settings.showStockInfo !== false;
  const inBag = qtyInBag(p.id);
  const isBest = bestSeller() && bestSeller().id === p.id;
  const badge = out ? '<span class="pill pill--red">Sold out</span>' : isBest ? `<span class="pill pill--gold">${ico('spark', 'i--sm')} Best seller</span>` : p.wholesaleOnly ? '<span class="pill pill--dark">Wholesale only</span>' : low ? '<span class="pill pill--amber">Low stock</span>' : '<span class="pill pill--moss">In stock</span>';
  const price = p.retail != null
    ? `<div><div class="big">${money(p.retail)}</div><small>Retail / piece</small></div><div class="alt">${money(p.wholesale)}<small>at 12+ pcs</small></div>`
    : `<div><div class="big">${money(p.wholesale)}</div><small>Wholesale / piece</small></div><div class="alt">Min 12<small>pieces</small></div>`;
  const stock = showInfo ? `<div class="stock">
      <div class="stock__row"><span class="${out ? 'out' : low ? 'low' : 'ok'}">${out ? 'Sold out' : `${p.stock} of ${p.initial} left`}</span><span class="mute2">${Math.round(pct)}%</span></div>
      <div class="bar"><i class="${out ? 'bg-out' : low ? 'bg-low' : 'bg-ok'}" style="width:${pct}%"></i></div>
      <div class="stock__eta">${ico('clock', 'i--sm')} ${esc(p.restock || '')}</div></div>` : `<div class="stock"><span class="muted" style="font-size:12px">${out ? 'Currently unavailable' : 'Available to order'}</span></div>`;
  return `<article class="pcard">
    <button type="button" class="pcard__media" data-act="openProduct" data-id="${esc(p.id)}" aria-label="View ${esc(p.name)}">${p.image ? imgTag(p.image, p.name) : teeSVG(p.color)}
      <span class="tl">${badge}</span>
      ${inBag ? `<span class="incart pill pill--gold">${ico('check', 'i--sm')} ${inBag} in bag</span>` : ''}
      <span class="sw">${(p.swatches || []).slice(0, 6).map(c => `<span style="background:${esc(c)}" title="${esc(colourName(p, c))}"></span>`).join('')}</span></button>
    <div class="pcard__body">
      <h3>${esc(p.name)}</h3><div class="pcard__tag">${esc(p.tag || '')} · ${esc(sizesOf(p).join(' '))}</div>
      <div class="prices">${price}</div>
      ${stock}
      <div class="pcard__buy">
        <button class="btn btn--dark" data-act="openProduct" data-id="${esc(p.id)}" ${out ? 'disabled' : ''}>${out ? 'Restocking' : 'Choose size &amp; colour'}</button>
      </div>
      ${p.wholesaleOnly ? `<p class="kicker" style="margin-top:8px;font-size:9.5px">Minimum order: 12 pieces · mix sizes</p>` : ''}
    </div></article>`;
}
const SH = { f: 'all', sort: 'featured' };
function shopList() {
  const q = String(FORM.shq || '').trim().toLowerCase();
  let list = blanks().filter(p => !q || (p.name + ' ' + (p.tag || '')).toLowerCase().includes(q));
  if (SH.f === 'instock') list = list.filter(p => p.stock > 0);
  if (SH.f === 'retail') list = list.filter(p => p.retail != null && !p.wholesaleOnly);
  if (SH.f === 'wholesale') list = list.filter(p => p.wholesaleOnly);
  const price = p => p.retail != null ? p.retail : p.wholesale;
  if (SH.sort === 'low') list = [...list].sort((a, b) => price(a) - price(b));
  if (SH.sort === 'high') list = [...list].sort((a, b) => price(b) - price(a));
  if (SH.sort === 'gsm') list = [...list].sort((a, b) => num((b.name.match(/(\d+)\s*gsm/i) || [])[1]) - num((a.name.match(/(\d+)\s*gsm/i) || [])[1]));
  const bid = (bestSeller() || {}).id;
  if (SH.sort === 'featured') list = [...list].sort((a, b) => (b.id === bid) - (a.id === bid));
  return list.sort((a, b) => (a.stock <= 0) - (b.stock <= 0));
}
ROUTES.shop = {
  html: () => {
    const list = shopList(), t = bagTotals();
    const chip = (v, l) => `<button class="chip ${SH.f === v ? 'on' : ''}" data-act="shFilter" data-v="${v}">${l}</button>`;
    return `
  <div class="announce">Use code <b>${CFG.RUBIX_CODE}</b> for GH₵${CFG.RUBIX_DISCOUNT} off every shirt <button data-act="copyCode">Copy code</button></div>
  ${topbar('shop')}
  <div class="trust"><div class="wrap">${ico('shield', 'i--sm')} Confirmed on WhatsApp · No online payment · Nationwide delivery</div></div>
  <main>
    <section class="hero"><div class="wrap hero__in">
      <div>
        <span class="pill pill--dark">Wholesale &amp; retail · Ghana</span>
        <h1>Blank apparel,<br>priced for <span class="gold">plug</span>.</h1>
        <p>Premium 230–320gsm blanks for printers, brands and resellers. Buy 1 or buy 120 — the price drops automatically at 12 pieces, and you can mix sizes.</p>
        <div class="hero__cta"><a href="#/shop" data-act="scrollTo" data-to="catalog" class="btn btn--dark btn--lg">Shop the catalog</a><a href="#/shirt-print" class="btn btn--ghost btn--lg">Get shirts printed</a></div>
      </div>
      <div class="hero__art"><div class="hero__tee">${slidesHTML()}</div>
        <div class="hero__stats">${ico('box', 'i--sm')} ${blanks().filter(p => p.stock > 0).length} styles in stock</div>
        <div class="hero__badge"><small>Auto tier switch</small><b>12+ pcs → wholesale rate</b></div></div>
    </div></section>
    <section class="section" id="catalog"><div class="wrap">
      <div class="section__head"><div><p class="kicker">The catalog</p><h2>Live stock</h2></div>
        <div class="row row--wrap"><span class="pill pill--moss">Wholesale at 12+</span><span class="pill">Prices in GH₵</span></div></div>
      <div class="shoptools">
        <div class="searchbar grow">${ico('search')}<input id="shq" class="input" type="search" placeholder="Search blanks — 260gsm, long sleeve, crop…" value="${bindVal('shq')}" data-bind="shq" data-oninput="shSearch" autocomplete="off"></div>
        <select class="select" style="width:auto;min-height:48px" data-onchange="shSort" aria-label="Sort">${[['featured', 'Featured'], ['low', 'Price: low to high'], ['high', 'Price: high to low'], ['gsm', 'Heaviest first']].map(([v, l]) => `<option value="${v}" ${SH.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <div class="chips" style="margin:12px 0 18px">${chip('all', 'All')}${chip('instock', 'In stock')}${chip('retail', 'Buy single pieces')}${chip('wholesale', 'Wholesale only')}</div>
      ${!S.catalogLoaded ? `<div class="empty"><span class="spin"></span></div>`
        : list.length ? `<div class="pgrid">${list.map(productCard).join('')}</div>`
        : `<div class="empty">${ico('search')}<b>No blanks match</b>Try another word or filter. <button class="link" data-act="shReset">Clear filters</button></div>`}
    </div></section>
    ${liveBrands().length ? `<section class="section" style="padding-top:0"><div class="wrap">
      <div class="section__head"><div><p class="kicker">Branded shop</p><h2>Brands we've printed for</h2></div><a href="#/brands" class="btn btn--ghost btn--sm">All brands ${ico('arrowR', 'i--sm')}</a></div>
      <div class="bgrid">${liveBrands().slice(0, 6).map(brandCard).join('')}</div></div></section>` : ''}
    <section class="section" style="background:var(--paper);border-top:1px solid var(--line);border-bottom:1px solid var(--line)"><div class="wrap">
      <p class="kicker">How it works</p><h2 style="margin:6px 0 22px;font-size:clamp(24px,3.4vw,32px);font-weight:900;letter-spacing:-.02em">Order in four steps</h2>
      <div class="how">
        <div class="card"><div class="n">01</div><b>Pick colour &amp; sizes</b><p>Mix sizes freely. The wholesale price applies once a style reaches 12 pieces.</p></div>
        <div class="card"><div class="n">02</div><b>Apply ${CFG.RUBIX_CODE}</b><p>GH₵${CFG.RUBIX_DISCOUNT} off every shirt in your bag.</p></div>
        <div class="card"><div class="n">03</div><b>Place &amp; send</b><p>Your order is saved and sent to our WhatsApp with full details.</p></div>
        <div class="card"><div class="n">04</div><b>We confirm &amp; deliver</b><p>Pay by MoMo or on delivery. Track progress under My orders.</p></div>
      </div>
    </div></section>
    <section class="section"><div class="wrap"><div class="cta-band">
      <div><h3>Need it printed?</h3><p>Send your design and we'll quote screen print, DTG, DTF or embroidery.</p></div>
      <div class="row row--wrap"><a href="#/shirt-print" class="btn btn--gold">${ico('shirt', 'i--sm')} Shirt print request</a><a href="#/print" class="btn btn--ghost" style="background:transparent;color:#fff;border-color:rgba(255,255,255,.3)">Print price list</a></div>
    </div></div></section>
  </main>
  ${t.sl.length ? `<div class="mbar"><div><b>${money(t.total)}</b><small>${pluralize(t.shirts, 'piece')} in bag</small></div><button class="btn btn--gold btn--sm" data-act="openBag">View bag ${ico('arrowR', 'i--sm')}</button></div>` : ''}
  ${footer()}`;
  }
};
ACT.shSearch = debounce(() => rerender(), 160);
ACT.shSort = el => { SH.sort = el.value; rerender(); };
ACT.shFilter = el => { SH.f = el.dataset.v; rerender(); };
ACT.shReset = () => { SH.f = 'all'; FORM.shq = ''; rerender(); };

/* =================================================================
   BRANDED SHOP — clothes we have printed for other brands
   ================================================================= */
function brandLogo(b, cls = '') {
  return `<span class="blogo ${cls}">${b.logo ? imgTag(b.logo, b.name) : `<b>${esc(String(b.name || '?').trim().slice(0, 2).toUpperCase())}</b>`}</span>`;
}
function brandCard(b) {
  const items = brandItems(b.id), from = items.length ? Math.min(...items.map(p => num(p.retail ?? p.wholesale))) : 0;
  return `<a href="#/brand/${esc(b.id)}" class="bcard">
    <div class="bcard__cover" style="--bc:${esc(b.color || '#111111')}">${b.cover ? imgTag(b.cover, b.name) : items[0] && photosOf(items[0]).length ? imgTag(photosOf(items[0])[0], b.name) : ''}${brandLogo(b, 'blogo--card')}</div>
    <div class="bcard__body"><b>${esc(b.name)}</b><small>${esc(b.tagline || '')}</small>
      <div class="row row--between" style="margin-top:10px"><span class="pill">${pluralize(items.length, 'item')}</span>${items.length ? `<span class="muted" style="font-size:12.5px">from <b style="color:var(--ink)">${money(from)}</b></span>` : ''}</div></div></a>`;
}
function brandItemCard(p) {
  const out = p.stock <= 0, inBag = qtyInBag(p.id), ph = photosOf(p);
  return `<article class="pcard">
    <button type="button" class="pcard__media pcard__media--photo" data-act="openProduct" data-id="${esc(p.id)}" aria-label="View ${esc(p.name)}">${ph.length ? imgTag(ph[0], p.name) : teeSVG(p.color)}
      <span class="tl">${out ? '<span class="pill pill--red">Sold out</span>' : p.stock <= 5 ? '<span class="pill pill--amber">Few left</span>' : ''}</span>
      ${inBag ? `<span class="incart pill pill--gold">${ico('check', 'i--sm')} ${inBag} in bag</span>` : ''}
      <span class="sw">${(p.swatches || []).slice(0, 6).map(c => `<span style="background:${esc(c)}" title="${esc(colourName(p, c))}"></span>`).join('')}</span></button>
    <div class="pcard__body">
      <h3>${esc(p.name)}</h3><div class="pcard__tag">${esc(sizesOf(p).join(' '))}</div>
      <div class="prices">${priceBlock(p)}</div>
      <div class="pcard__buy"><button class="btn btn--dark" data-act="openProduct" data-id="${esc(p.id)}" ${out ? 'disabled' : ''}>${out ? 'Sold out' : 'Choose size &amp; colour'}</button></div>
    </div></article>`;
}
const bagBar = () => { const t = bagTotals(); return t.sl.length ? `<div class="mbar"><div><b>${money(t.total)}</b><small>${pluralize(t.shirts, 'piece')} in bag</small></div><button class="btn btn--gold btn--sm" data-act="openBag">View bag ${ico('arrowR', 'i--sm')}</button></div>` : ''; };
ROUTES.brands = {
  html: () => {
    const list = liveBrands();
    return `${topbar('brands')}
    <main class="wrap">
      <div class="phead"><p class="kicker">Branded shop</p><h1>Brands we've printed for.</h1>
        <p>Merch from brands, artists, schools and events printed at Rubix Studios. Order the pieces straight from here.</p></div>
      ${!S.catalogLoaded ? `<div class="empty"><span class="spin"></span></div>` : list.length ? `<div class="bgrid" style="padding:18px 0 30px">${list.map(brandCard).join('')}</div>`
        : `<div class="empty" style="margin:20px 0">${ico('star')}<b>Brand shops are coming soon</b>Check back shortly.</div>`}
      <div class="cta-band" style="margin-bottom:50px"><div><h3>Want your brand here?</h3><p>We print your merch and can sell it here for you.</p></div>
        <div class="row row--wrap"><a href="#/shirt-print" class="btn btn--gold">${ico('shirt', 'i--sm')} Get your merch printed</a><a href="${waLink('Hello RUBIX! I would like my brand in the RUBIX branded shop.')}" target="_blank" rel="noopener" class="btn btn--ghost" style="background:transparent;color:#fff;border-color:rgba(255,255,255,.3)">${WA_ICON} Talk to us</a></div></div>
    </main>${bagBar()}${footer()}`;
  }
};
ROUTES.brand = {
  html: args => {
    const b = getBrand(args[0]);
    if (!b || b.active === false) return `${topbar('brands')}<main class="wrap"><div class="empty" style="margin:40px 0">${S.catalogLoaded ? `${ico('search')}<b>Brand not found</b><a class="link" href="#/brands">See all brands</a>` : '<span class="spin"></span>'}</div></main>${footer()}`;
    const items = brandItems(b.id).sort((a, c) => (a.stock <= 0) - (c.stock <= 0) || num(a.order) - num(c.order));
    const link = u => /^https?:\/\//i.test(u || '') ? u : '';
    const ig = b.instagram ? 'https://instagram.com/' + String(b.instagram).replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/$/, '') : '';
    return `${topbar('brands')}
    <main>
      <section class="bhero" style="--bc:${esc(b.color || '#111111')}">${b.cover ? `<div class="bhero__cover">${imgTag(b.cover, b.name)}</div>` : ''}
        <div class="wrap bhero__in">${brandLogo(b, 'blogo--lg')}
          <div class="grow" style="min-width:0"><a href="#/brands" class="bhero__back">${ico('arrowL', 'i--sm')} All brands</a><h1>${esc(b.name)}</h1>${b.tagline ? `<p class="bhero__tag">${esc(b.tagline)}</p>` : ''}
            <div class="row row--wrap" style="margin-top:12px">${ig ? `<a class="pill pill--dark" href="${esc(ig)}" target="_blank" rel="noopener">${ico('insta', 'i--sm')} @${esc(String(b.instagram).replace(/^@/, '').split('/').filter(Boolean).pop())}</a>` : ''}${link(b.website) ? `<a class="pill" href="${esc(b.website)}" target="_blank" rel="noopener">${ico('share', 'i--sm')} Website</a>` : ''}<span class="pill pill--gold">${ico('shirt', 'i--sm')} Printed by Rubix Studios</span></div></div></div></section>
      <div class="wrap">
        ${b.about ? `<p class="bhero__about">${esc(b.about)}</p>` : ''}
        <div class="section__head" style="margin-top:26px"><div><p class="kicker">Shop ${esc(b.name)}</p><h2>${pluralize(items.length, 'piece')}</h2></div></div>
        ${items.length ? `<div class="pgrid" style="padding-bottom:40px">${items.map(brandItemCard).join('')}</div>` : `<div class="empty" style="margin-bottom:40px">${ico('shirt')}<b>New pieces coming soon</b>Message us on WhatsApp to pre-order.</div>`}
        <div class="cta-band" style="margin-bottom:50px"><div><h3>Want merch like this?</h3><p>Send us your design and we'll quote screen print, DTF, DTG or embroidery.</p></div><a href="#/shirt-print" class="btn btn--gold">${ico('shirt', 'i--sm')} Shirt print request</a></div>
      </div>
    </main>${bagBar()}${footer()}`;
  }
};

/* product sheet: pick a colour, then quantities per size.
   Quantities are kept per colour, so Black · M and White · M can both be chosen. */
function priceBlock(p) {
  if (p.brandId) return `<div><div class="big">${money(p.retail ?? p.wholesale)}</div><small>Per piece</small></div>${p.wholesale != null && p.retail != null ? `<div class="alt">${money(p.wholesale)}<small>at 12+ pcs</small></div>` : ''}`;
  return p.retail != null ? `<div><div class="big">${money(p.retail)}</div><small>Retail / piece</small></div><div class="alt">${money(p.wholesale)}<small>at 12+ pcs</small></div>`
    : `<div><div class="big">${money(p.wholesale)}</div><small>Wholesale / piece</small></div><div class="alt">Min 12<small>pieces</small></div>`;
}
ACT.openProduct = el => {
  const p = getProduct(el.dataset.id); if (!p) return;
  const sw = (p.swatches && p.swatches.length) ? p.swatches : [p.color || '#1C1C1C'];
  const photos = photosOf(p), brand = p.brandId ? getBrand(p.brandId) : null;
  const st = { color: sw[0], q: {}, photo: 0 };
  sw.forEach(c => { st.q[c] = {}; });
  const have = () => qtyInBag(p.id);
  const pickedOf = c => Object.values(st.q[c] || {}).reduce((a, v) => a + num(v), 0);
  const picked = () => sw.reduce((a, c) => a + pickedOf(c), 0);
  const pickedText = () => sw.filter(c => pickedOf(c)).map(c => `<div class="ps-pick"><span class="ps-dot" style="background:${esc(c)}"></span><b>${esc(colourName(p, c))}</b><span class="muted">${sizesOf(p).filter(z => num(st.q[c][z])).map(z => `${esc(z)} × ${num(st.q[c][z])}`).join(' · ')}</span></div>`).join('');
  const summary = () => {
    const n = picked(), all = have() + n, { unit, wholesale } = unitPrice(p, all);
    const left = p.stock - have();
    const need = !wholesale && p.wholesale != null && p.retail != null ? CFG.TIER_MIN - all : 0;
    return `${n ? `<div class="ps-picks">${pickedText()}</div>` : ''}
      <div class="row row--between"><span><b>${pluralize(n, 'piece')}</b> · ${money(unit)} each${wholesale && p.retail != null ? ' <span class="pill pill--moss">Wholesale rate</span>' : ''}</span><b style="font-size:18px">${money(unit * n)}</b></div>
      ${have() ? `<div class="hint">You already have ${have()} of this style in your bag${p.wholesale != null && p.retail != null ? ' — counted towards the wholesale rate' : ''}.</div>` : ''}
      ${n > left ? `<div class="hint out">Only ${left} more pcs available.</div>` : p.wholesaleOnly && all < CFG.TIER_MIN ? `<div class="hint low">Wholesale only: ${CFG.TIER_MIN - all} more to reach 12 (any sizes and colours).</div>` : need > 0 && need <= 11 && n ? `<div class="hint low">Add ${need} more → ${money(p.wholesale)} each.</div>` : ''}`;
  };
  const mainImg = () => photos.length ? imgTag(photos[st.photo] || photos[0], p.name) : teeSVG(st.color);
  const sizeRows = () => sizesOf(p).map(z => `<div class="sizes__row"><b>${esc(z)}</b><div class="stepper stepper--sm"><button type="button" data-ps-step="${esc(z)}" data-d="-1" aria-label="Less ${esc(z)}">−</button><input type="number" inputmode="numeric" min="0" value="${num(st.q[st.color][z])}" data-ps-size="${esc(z)}" aria-label="Quantity ${esc(z)}"><button type="button" data-ps-step="${esc(z)}" data-d="1" aria-label="More ${esc(z)}">+</button></div></div>`).join('');
  const swatches = () => sw.map(c => `<button type="button" class="swatch ${c === st.color ? 'on' : ''}" data-ps-color="${esc(c)}" style="--c:${esc(c)}" title="${esc(colourName(p, c))}" aria-label="${esc(colourName(p, c))}">${pickedOf(c) ? `<span class="swatch__n">${pickedOf(c)}</span>` : ''}</button>`).join('');
  const body = () => `<div class="psheet">
    <div><div class="psheet__img" id="ps-img">${mainImg()}</div>
      ${photos.length > 1 ? `<div class="ps-thumbs">${photos.map((ph, i) => `<button type="button" class="ps-thumb ${i === st.photo ? 'on' : ''}" data-ps-photo="${i}" aria-label="Photo ${i + 1}">${imgTag(ph, '')}</button>`).join('')}</div>` : ''}</div>
    <div class="psheet__info">
      <p class="kicker">${brand ? `${esc(brand.name)} · printed by RUBIX` : esc(p.tag || 'Blank apparel')}</p>
      ${brand && p.tag ? `<p class="muted" style="font-size:13px;margin-top:4px">${esc(p.tag)}</p>` : ''}
      <div class="prices" style="margin-top:6px">${priceBlock(p)}</div>
      ${S.settings.showStockInfo !== false ? `<p class="muted" style="font-size:12.5px;margin-top:8px">${p.stock} pcs available · ${esc(p.restock || '')}</p>` : ''}
      <p class="field" style="margin:16px 0 8px"><span>Colour · <b id="ps-cname" style="color:var(--ink);letter-spacing:0;text-transform:none">${esc(colourName(p, st.color))}</b></span></p>
      <div class="swatches" id="ps-sw">${swatches()}</div>
      <p class="field" style="margin:16px 0 8px"><span id="ps-sizes-h">Sizes &amp; quantities in ${esc(colourName(p, st.color))}</span></p>
      <div class="sizes" id="ps-sizes">${sizeRows()}</div>
      ${sw.length > 1 ? `<p class="hint">Want another colour too? Tap it and pick its sizes. Each colour keeps its own sizes.</p>` : ''}
      <div class="psheet__sum" id="ps-sum">${summary()}</div>
    </div></div>`;
  modal({
    title: esc(p.name), body: body(),
    buttons: [{ label: 'Cancel', value: null }, { label: `${ico('bag', 'i--sm')} Add to bag`, cls: 'btn--dark', onClick: () => addShopRuns(p.id, st.q) ? undefined : false }],
    onOpen: root => {
      hydrateMedia(root);
      const upd = () => { $('#ps-sum', root).innerHTML = summary(); $('#ps-sw', root).innerHTML = swatches(); };
      root.addEventListener('click', e => {
        const c = e.target.closest('[data-ps-color]');
        if (c) {
          st.color = c.dataset.psColor;
          $('#ps-cname', root).textContent = colourName(p, st.color);
          $('#ps-sizes-h', root).textContent = 'Sizes & quantities in ' + colourName(p, st.color);
          $('#ps-sizes', root).innerHTML = sizeRows();
          if (!photos.length) $('#ps-img', root).innerHTML = teeSVG(st.color);
          upd();
          return;
        }
        const ph = e.target.closest('[data-ps-photo]');
        if (ph) { st.photo = num(ph.dataset.psPhoto); $('#ps-img', root).innerHTML = mainImg(); $$('.ps-thumb', root).forEach((b, i) => b.classList.toggle('on', i === st.photo)); hydrateMedia(root); return; }
        const b = e.target.closest('[data-ps-step]');
        if (b) {
          const z = b.dataset.psStep, inp = root.querySelector(`[data-ps-size="${CSS.escape(z)}"]`);
          st.q[st.color][z] = Math.max(0, Math.floor(num(st.q[st.color][z])) + num(b.dataset.d)); inp.value = st.q[st.color][z]; upd();
        }
      });
      root.addEventListener('input', e => { const z = e.target.dataset && e.target.dataset.psSize; if (z) { st.q[st.color][z] = Math.max(0, Math.floor(num(e.target.value))); upd(); } });
    }
  });
};
ACT.copyCode = () => copyText(CFG.RUBIX_CODE, 'Code RUBIX copied');
ACT.scrollTo = el => document.getElementById(el.dataset.to)?.scrollIntoView({ behavior: 'smooth' });

/* =================================================================
   PRINT SERVICES
   ================================================================= */
const PR = { cat: 'all' };
function printCard(p) {
  const inBag = S.bag.print.find(l => l.id === p.id);
  const qty = num(getPath(FORM, 'pq.' + p.id, 1)) || 1;
  return `<div class="prcard ${inBag ? 'in' : ''}">
    <div class="prcard__img ${printImg(p) ? '' : 'prcard__img--ph'}">${printImg(p) ? imgTag(printImg(p), p.name) : `<span class="prcard__ph">${ico(p.category === 'DTF' || p.category === 'UV DTF' ? 'layers' : p.category === 'Large Format' ? 'image' : 'printer', 'i--lg')}</span>`}</div>
    <div class="prcard__body">
      <div class="prcard__cat">${esc(p.category)}</div>
      <h3>${esc(p.name)}</h3>
      <div class="prcard__price">${money(p.price)} <small>${unitLabel(p.unit)}</small></div>
      ${p.feeEnabled ? `<div class="fee">Under ${p.feeMinQty} ${p.unit === 'SQFT' ? 'sq ft' : p.unit === 'P100' ? 'packs' : 'pcs'}: +${money(p.feeAmount)} setup fee</div>` : ''}
      ${p.unit === 'P100' ? `<div class="hint" style="margin-top:6px">Price is for a pack of 100 · quantity = number of packs</div>` : p.unit === 'SQFT' ? `<div class="hint" style="margin-top:6px">Quantity = square feet (e.g. 2 ft × 3 ft = 6)</div>` : ''}
      <div class="prcard__buy">
        <div class="stepper stepper--sm"><button type="button" data-act="prStep" data-id="${p.id}" data-d="-1" aria-label="Less">−</button><input id="pq-${p.id}" type="number" inputmode="numeric" min="1" value="${qty}" data-bind="pq.${p.id}" aria-label="Quantity"><button type="button" data-act="prStep" data-id="${p.id}" data-d="1" aria-label="More">+</button></div>
        <button class="btn btn--sm ${inBag ? 'btn--gold' : 'btn--dark'}" data-act="addPrint" data-id="${p.id}">${inBag ? `${ico('check', 'i--sm')} ${inBag.qty} in bag · add` : 'Add'}</button>
      </div>
    </div></div>`;
}
ROUTES.print = {
  html: () => {
    const q = String(FORM.prq || '').trim().toLowerCase();
    let list = S.printProducts;
    if (PR.cat !== 'all') list = list.filter(p => p.category === PR.cat);
    if (q) list = list.filter(p => (p.name + ' ' + p.category).toLowerCase().includes(q));
    const cats = [...new Set([...PRINT_CATEGORIES.filter(c => S.printProducts.some(p => p.category === c)), ...S.printProducts.map(p => p.category)])];
    const groups = PR.cat === 'all' && !q ? cats.map(c => [c, list.filter(p => p.category === c)]).filter(g => g[1].length) : [[null, list]];
    const t = bagTotals();
    return `${topbar('print')}
    <main>
      <div class="wrap ptop">
        <p class="kicker">RUBIX Studios Print · price list</p>
        <h1>Print services, priced upfront.</h1>
        <p>Pick your items, add your artwork at checkout and we'll confirm on WhatsApp. For printing on shirts, use the <a class="link" href="#/shirt-print">shirt print request</a>.</p>
        <div class="row row--wrap" style="margin-top:14px"><button class="btn btn--sm btn--ghost" data-act="sharePrint">${ico('share', 'i--sm')} Share price list</button><button class="btn btn--sm btn--ghost" data-act="printPriceList">${ico('printer', 'i--sm')} Print price list</button></div>
      </div>
      <div class="ptools"><div class="wrap">
        <div class="searchbar">${ico('search')}<input id="prq" class="input" type="search" placeholder="Search paper, stickers, DTF, A3…" value="${bindVal('prq')}" data-bind="prq" data-oninput="prSearch" autocomplete="off">${q ? `<button class="clear btn btn--icon btn--soft" data-act="prClear" aria-label="Clear search">${ico('x', 'i--sm')}</button>` : ''}</div>
        <div class="chips">${['all', ...cats].map(c => `<button class="chip ${PR.cat === c ? 'on' : ''}" data-act="prCat" data-cat="${esc(c)}">${c === 'all' ? 'All items' : esc(c)}<span class="n">${c === 'all' ? S.printProducts.length : S.printProducts.filter(p => p.category === c).length}</span></button>`).join('')}</div>
      </div></div>
      <div class="wrap">
        ${list.length ? `<div class="prgrid">${groups.map(([c, items]) => (c ? `<div class="prcat">${esc(c)}</div>` : '') + items.map(printCard).join('')).join('')}</div>`
        : `<div class="empty" style="margin:26px 0 60px">${ico('search')}<b>No products found${q ? ` for “${esc(q)}”` : ''}</b>Try another word, or <a class="link" href="${waLink('Hello RUBIX! I need a print job that is not on the price list: ')}" target="_blank" rel="noopener">ask us on WhatsApp</a>.</div>`}
      </div>
    </main>
    ${t.pl.length ? `<div class="mbar"><div><b>${money(t.printSub + t.fees)}</b><small>${pluralize(t.pl.length, 'print item')} in bag</small></div><button class="btn btn--gold btn--sm" data-act="openBag">Checkout ${ico('arrowR', 'i--sm')}</button></div>` : ''}
    ${footer()}`;
  }
};
ACT.prSearch = debounce(() => rerender(), 160);
ACT.prClear = () => { FORM.prq = ''; render(); $('#prq')?.focus(); };
ACT.prCat = el => { PR.cat = el.dataset.cat; render(); };
ACT.prStep = el => { const inp = $('#pq-' + el.dataset.id); const v = Math.max(1, (num(inp.value) || 1) + num(el.dataset.d)); inp.value = v; setPath(FORM, 'pq.' + el.dataset.id, v); };
ACT.addPrint = el => { const id = num(el.dataset.id) || el.dataset.id; addPrint(id, num($('#pq-' + el.dataset.id)?.value) || 1); FORM.pq && (FORM.pq[el.dataset.id] = 1); };
ACT.sharePrint = async () => {
  const data = { title: 'RUBIX Studios Print — price list', text: `RUBIX print price list — paper, cards, stickers, large format, DTF and more. Order on WhatsApp: ${CFG.PHONE_DISPLAY}`, url: location.href.split('#')[0] + '#/print' };
  if (navigator.share) { try { await navigator.share(data); } catch { } } else copyText(data.text + ' ' + data.url, 'Link copied');
};
ACT.printPriceList = () => {
  const cats = [...new Set(S.printProducts.map(p => p.category))];
  openReceipt({
    ref: 'PRICE LIST', name: '—', phone: CFG.PHONE_DISPLAY, fulfilment: 'Pickup or delivery', createdAt: Date.now(),
    lines: cats.flatMap(c => S.printProducts.filter(p => p.category === c).map(p => ({ name: `${c} — ${p.name} (${unitLabel(p.unit)})`, qty: 1, total: p.price, note: p.feeEnabled ? `Under ${p.feeMinQty}: +${money(p.feeAmount)} setup fee` : '' }))),
    total: 0, payment: 'Prices in Ghana Cedis. Order at ' + location.href.split('#')[0] + '#/print'
  });
};

/* =================================================================
   BAG DRAWER & CHECKOUT
   ================================================================= */
const DR = { open: false, step: 'bag', result: null };
FORM.co = customerDefaults();
let coFiles = [];
function openBag() { DR.open = true; if (DR.step === 'done' && !bagTotals().lines) DR.step = 'done'; else if (DR.step === 'done') DR.step = 'bag'; renderDrawer(); document.body.classList.add('lock'); }
function closeBag() {
  DR.open = false; renderDrawer();
  if (!$('#modal-root').children.length) document.body.classList.remove('lock');
  if (DR.step === 'done') setTimeout(() => { DR.step = 'bag'; DR.result = null; }, 350);
}
ACT.openBag = () => openBag();
ACT.closeBag = () => closeBag();
ACT.bagStep = el => { DR.step = el.dataset.step; renderDrawer(); $('.drawer__body')?.scrollTo(0, 0); };

function bagLinesHTML(t) {
  const shop = t.sl.map((l, i) => {
    const toW = !l.wholesale && l.p.wholesale != null ? CFG.TIER_MIN - l.productQty : 0;
    return `<div class="line">
      <div class="line__img">${photosOf(l.p).length ? imgTag(photosOf(l.p)[0], l.p.name) : teeSVG(l.color || l.p.color)}</div>
      <div class="grow">
        <div class="row" style="align-items:flex-start"><b class="grow">${l.p.brandId && getBrand(l.p.brandId) ? `<span class="kicker" style="display:block">${esc(getBrand(l.p.brandId).name)}</span>` : ''}${esc(l.p.name)}</b><button class="line__x" data-act="rmShop" data-key="${esc(l.key)}" aria-label="Remove">${ico('x', 'i--sm')}</button></div>
        <div class="line__meta">${l.variant ? `<span class="pill">${esc(l.variant)}</span>` : ''}${money(l.unit)} / pc ${l.wholesale ? '<span class="pill pill--moss">Wholesale rate</span>' : ''}${l.p.wholesaleOnly ? '<span class="pill">MOQ 12</span>' : ''}</div>
        ${toW > 0 && toW <= 6 ? `<div class="line__tip">Add ${toW} more ${esc(l.p.name)} (any size) → ${money(l.p.wholesale)} each</div>` : ''}
        <div class="line__row"><div class="stepper stepper--sm"><button data-act="bagShopStep" data-key="${esc(l.key)}" data-d="-1" aria-label="Less">−</button><input id="bs-${i}" type="number" inputmode="numeric" value="${l.qty}" data-onchange="bagShopQty" data-key="${esc(l.key)}" aria-label="Quantity"><button data-act="bagShopStep" data-key="${esc(l.key)}" data-d="1" aria-label="More">+</button></div><b>${money(l.total)}</b></div>
      </div></div>`;
  }).join('');
  const print = t.pl.map(l => `<div class="line">
      <div class="line__img">${printImg(l.p) ? imgTag(printImg(l.p), l.p.name) : ico('printer', 'i--lg')}</div>
      <div class="grow">
        <div class="row" style="align-items:flex-start"><b class="grow">${esc(l.p.category)} · ${esc(l.p.name)}</b><button class="line__x" data-act="rmPrint" data-id="${l.p.id}" aria-label="Remove">${ico('x', 'i--sm')}</button></div>
        <div class="line__meta">${money(l.unit)} ${unitLabel(l.p.unit)}</div>
        ${l.fee ? `<div class="line__tip">+${money(l.fee)} setup fee under ${l.p.feeMinQty} · order ${l.p.feeMinQty} or more to skip it</div>` : ''}
        <div class="line__row"><div class="stepper stepper--sm"><button data-act="bagPrintStep" data-id="${l.p.id}" data-d="-1">−</button><input id="bp-${l.p.id}" type="number" inputmode="numeric" value="${l.qty}" data-onchange="bagPrintQty" data-id="${l.p.id}" aria-label="Quantity"><button data-act="bagPrintStep" data-id="${l.p.id}" data-d="1">+</button></div><b>${money(l.total + l.fee)}</b></div>
      </div></div>`).join('');
  const probs = t.problems.length ? `<div class="note" style="background:var(--red-bg);color:var(--red);margin-top:10px">${ico('alert')}<div>${t.problems.map(x => esc(x.msg)).join('<br>')}</div></div>` : '';
  return (shop ? `<div class="group-title"><span>Blank apparel</span><span>${pluralize(t.shirts, 'piece')}</span></div>${shop}${probs}` : '') +
    (print ? `<div class="group-title" style="margin-top:${shop ? 16 : 6}px"><span>Print services</span><span>${pluralize(t.pl.length, 'item')}</span></div>${print}` : '');
}
function totalsHTML(t) {
  return `<div class="totals">
    ${t.sl.length ? `<div><span class="muted">Blanks · ${pluralize(t.shirts, 'piece')}</span><b>${money(t.shopSub)}</b></div>` : ''}
    ${t.discount ? `<div class="ok"><span>${CFG.RUBIX_CODE} discount</span><b>−${money(t.discount)}</b></div>` : ''}
    ${t.pl.length ? `<div><span class="muted">Print services</span><b>${money(t.printSub)}</b></div>` : ''}
    ${t.fees ? `<div class="low"><span>Small-quantity fees</span><b>${money(t.fees)}</b></div>` : ''}
    <div class="grand"><span>Total</span><span>${money(t.total)}</span></div></div>`;
}
function renderDrawer() {
  const root = $('#drawer-root');
  if (!DR.open && !root.innerHTML) return;
  const t = bagTotals();
  const steps = ['bag', 'details', 'done'];
  const si = steps.indexOf(DR.step);
  let body = '', foot = '', title = 'Your bag';
  if (DR.step === 'done' && DR.result) { title = 'Order placed'; body = doneHTML(DR.result); }
  else if (!t.lines) {
    DR.step = 'bag';
    body = `<div class="empty" style="margin-top:20px;border:0">${ico('bag')}<b>Your bag is empty</b>Add blanks from the shop or items from the print price list.
      <div class="row row--wrap" style="justify-content:center;margin-top:16px"><a href="#/shop" class="btn btn--dark btn--sm" data-act="closeBagGo" data-to="#/shop">Shop blanks</a><a href="#/print" class="btn btn--ghost btn--sm" data-act="closeBagGo" data-to="#/print">Print services</a></div></div>`;
  } else if (DR.step === 'bag') {
    body = bagLinesHTML(t) + (t.sl.length ? `<div class="promo" style="margin-top:16px">
      <div class="row row--between"><span class="kicker" style="color:var(--ink)">Referral code</span><span class="kicker gold">${CFG.RUBIX_CODE} = GH₵${CFG.RUBIX_DISCOUNT} off / shirt</span></div>
      ${S.bag.rubix ? `<div class="ok-box"><span><b>${CFG.RUBIX_CODE} applied</b> · ${t.blankPcs} blank${t.blankPcs === 1 ? '' : 's'} × GH₵${CFG.RUBIX_DISCOUNT} = ${money(t.discount)} off${t.blankPcs < t.shirts ? ' (not on brand merch)' : ''}</span><button class="link" data-act="rmCode">Remove</button></div>`
        : `<div class="row"><input id="codeIn" class="input input--sm grow" placeholder="Enter code" data-enter="applyCode" autocapitalize="characters" style="min-height:42px"><button class="btn btn--dark btn--sm" data-act="applyCode">Apply</button></div>`}
    </div>` : '');
    foot = `${totalsHTML(t)}<button class="btn btn--dark btn--block btn--lg" style="margin-top:12px" data-act="bagStep" data-step="details" ${t.problems.length ? 'disabled' : ''}>Checkout · ${money(t.total)} ${ico('arrowR', 'i--sm')}</button>
      <p class="hint" style="text-align:center">No payment online. You'll confirm with us on WhatsApp.</p>`;
  } else if (DR.step === 'details') {
    title = 'Your details';
    const c = FORM.co;
    body = `<form id="coForm" data-submit="checkout" novalidate class="stack">
      <div class="form-grid">
        <label class="field full"><span>Full name</span><input id="co-name" class="input" autocomplete="name" placeholder="e.g. Ama Mensah" value="${esc(c.name)}" data-bind="co.name"></label>
        <label class="field"><span>Phone / WhatsApp</span><input id="co-phone" class="input" type="tel" autocomplete="tel" inputmode="tel" placeholder="e.g. 024 412 3456" value="${esc(c.phone)}" data-bind="co.phone"></label>
        <label class="field"><span>Location</span><input id="co-loc" class="input" autocomplete="address-level2" placeholder="Town / area" value="${esc(c.location)}" data-bind="co.location"></label>
      </div>
      <div><p class="field" style="margin-bottom:6px"><span>Fulfilment</span></p><div class="opts opts--2">
        <label class="opt"><input type="radio" name="ful" value="Pickup" ${c.fulfilment === 'Pickup' ? 'checked' : ''} data-bind="co.fulfilment"><span><b>Pickup</b><small>Collect from our shop</small></span></label>
        <label class="opt"><input type="radio" name="ful" value="Delivery" ${c.fulfilment === 'Delivery' ? 'checked' : ''} data-bind="co.fulfilment"><span><b>Delivery</b><small>Nationwide · fee confirmed on WhatsApp</small></span></label></div></div>
      <div><p class="field" style="margin-bottom:6px"><span>Payment</span></p><div class="opts">
        <label class="opt"><input type="radio" name="pay" value="momo" ${c.payment === 'momo' ? 'checked' : ''} data-bind="co.payment"><span><b>Mobile Money</b><small>Send to ${CFG.MOMO_NUMBER} (${CFG.MOMO_NAME}) using your order reference</small></span></label>
        <label class="opt"><input type="radio" name="pay" value="cod" ${c.payment === 'cod' ? 'checked' : ''} data-bind="co.payment"><span><b>Pay on delivery / pickup</b><small>Cash or MoMo when you receive your order</small></span></label></div></div>
      ${t.pl.length ? `<div><p class="field" style="margin-bottom:6px"><span>Artwork for your print items</span></p>${dropZone('coFilesAdd', coFiles, 'coFileRm', 'Upload your design files')}</div>` : ''}
      <label class="field"><span>Notes (optional)</span><textarea id="co-notes" class="textarea" style="min-height:80px" placeholder="Sizes, colours, deadline, delivery landmark…" data-bind="co.notes">${esc(c.notes || '')}</textarea></label>
    </form>`;
    foot = `<div class="row"><button class="btn btn--ghost" data-act="bagStep" data-step="bag" aria-label="Back to bag">${ico('arrowL', 'i--sm')}</button>
      <button class="btn btn--dark btn--lg grow" data-act="checkout">Place order · ${money(t.total)}</button></div>`;
  }
  root.innerHTML = `<div class="overlay ${DR.open ? 'on' : ''}" data-act="closeBag"></div>
    <aside class="drawer ${DR.open ? 'on' : ''}" aria-label="Bag" ${DR.open ? '' : 'aria-hidden="true"'}>
      <div class="drawer__head"><div class="grow"><p class="kicker">${DR.step === 'done' ? 'Thank you' : `Step ${si + 1} of 2`}</p><h2>${title}</h2>
        ${DR.step !== 'done' ? `<div class="drawer__steps"><i class="on"></i><i class="${si >= 1 ? 'on' : ''}"></i></div>` : ''}</div>
        <button class="btn btn--icon btn--soft" data-act="closeBag" aria-label="Close">${ico('x')}</button></div>
      <div class="drawer__body">${body}</div>
      ${foot ? `<div class="drawer__foot">${foot}</div>` : ''}
    </aside>`;
  hydrateMedia(root);
}
on('bag', () => { if (DR.open) renderDrawer(); rerender(); });
ACT.closeBagGo = el => { closeBag(); go(el.dataset.to); };
ACT.rmShop = el => { S.bag.shop = S.bag.shop.filter(l => l.key !== el.dataset.key); if (!S.bag.shop.length) S.bag.rubix = false; saveBag(); };
ACT.rmPrint = el => { S.bag.print = S.bag.print.filter(l => String(l.id) !== el.dataset.id); saveBag(); };
ACT.bagShopStep = el => { const l = S.bag.shop.find(x => x.key === el.dataset.key); if (l) setShopQty(l.key, l.qty + num(el.dataset.d)); };
ACT.bagShopQty = el => setShopQty(el.dataset.key, el.value);
ACT.bagPrintStep = el => { const l = S.bag.print.find(x => String(x.id) === el.dataset.id); if (l) setPrintQty(l.id, l.qty + num(el.dataset.d)); };
ACT.bagPrintQty = el => { const l = S.bag.print.find(x => String(x.id) === el.dataset.id); if (l) setPrintQty(l.id, el.value); };
ACT.applyCode = () => {
  const v = ($('#codeIn')?.value || '').trim().toUpperCase();
  if (v === CFG.RUBIX_CODE) { S.bag.rubix = true; saveBag(); toast(`${CFG.RUBIX_CODE} applied`); }
  else toast(`That code isn't valid. Try ${CFG.RUBIX_CODE}`, 'err');
};
ACT.rmCode = () => { S.bag.rubix = false; saveBag(); };
ACT.coFilesAdd = (el, e, dropped) => { addFiles(coFiles, dropped || Array.from(el.files || [])); renderDrawer(); };
ACT.coFileRm = el => { coFiles.splice(num(el.dataset.i), 1); renderDrawer(); };

function orderMessage(r) {
  const L = ['Hello RUBIX ONLINE STORE! I just placed an order.', '', `*Ref:* ${r.ref}`, `*Name:* ${r.name}`, `*Phone:* ${r.phone}`, `*Location:* ${r.location || '—'}`, `*Fulfilment:* ${r.fulfilment}`, `*Payment:* ${r.payment === 'momo' ? 'Mobile Money' : 'Pay on delivery / pickup'}`];
  if (r.shop.length) { L.push('', '*Blank apparel*'); r.shop.forEach(l => L.push(`• ${l.name}${l.variant ? ` (${l.variant})` : ''} × ${l.qty} @ ${money(l.unit)} = ${money(l.total)} (${l.tier})`)); if (r.discount) L.push(`${CFG.RUBIX_CODE} discount: −${money(r.discount)}`); }
  if (r.print.length) { L.push('', '*Print services*'); r.print.forEach(l => L.push(`• ${l.name} × ${l.qty} = ${money(l.total)}${l.fee ? ` (+${money(l.fee)} small-qty fee)` : ''}`)); }
  if (r.files) L.push('', `📎 ${pluralize(r.files, 'artwork file')} uploaded with this order.`);
  if (r.notes) L.push('', `*Notes:* ${r.notes}`);
  L.push('', `*TOTAL: ${money(r.total)}*`, '', 'Please confirm my order. Thank you!');
  return L.join('\n');
}
ACT.checkout = async () => {
  const c = FORM.co, t = bagTotals();
  const name = String(c.name || '').trim(), phone = String(c.phone || '').trim(), location = String(c.location || '').trim();
  const fail = (id, msg) => { toast(msg, 'err'); const el = $('#' + id); if (el) { el.classList.add('err'); el.focus(); } };
  if (!t.lines) return toast('Your bag is empty', 'err');
  if (name.length < 2) return fail('co-name', 'Enter your full name');
  if (!validPhone(phone)) return fail('co-phone', 'Enter a valid phone number');
  if (c.fulfilment === 'Delivery' && location.length < 3) return fail('co-loc', 'Enter your delivery location');
  if (t.problems.length) { DR.step = 'bag'; renderDrawer(); return toast(t.problems[0].msg, 'err'); }
  const wait = cooldownLeft('rubix.lastOrder');
  if (wait) return toast(`Please wait ${wait}s before placing another order`, 'err');
  if (!FB_OK) return toast('No connection to the server. Try again shortly.', 'err');

  const ref = newRef(), now = Date.now(), uid = S.user?.uid || null;
  const notes = String(c.notes || '').trim().slice(0, 1500);
  try {
    let files = [];
    if (t.pl.length && coFiles.length) {
      Busy.show('Uploading artwork…', `File 1 of ${coFiles.length}`);
      files = await Up.many(coFiles, { ref, kind: 'order', name, phone }, (p, i, n) => Busy.progress(p, `File ${i + 1} of ${n} · ${Math.round(p * 100)}%`));
    }
    Busy.show('Placing your order…');
    const batch = db.batch();
    const shop = t.sl.map(l => ({ productId: l.p.id, name: l.p.brandId && getBrand(l.p.brandId) ? `${getBrand(l.p.brandId).name} · ${l.p.name}` : l.p.name, ...(l.p.brandId ? { brandId: l.p.brandId } : {}), color: l.color || '', colorName: l.color ? colourName(l.p, l.color) : '', size: l.size || '', variant: l.variant || '', qty: l.qty, unit: l.unit, tier: l.tier, lineTotal: l.total }));
    const print = t.pl.map(l => ({ id: l.p.id, name: `${l.p.category} — ${l.p.name}`, category: l.p.category, qty: l.qty, unit: l.p.unit, price: l.unit, fee: l.fee, total: l.total }));
    if (shop.length) batch.set(col('orders').doc(ref), {
      id: ref, userId: uid, customer: { name, phone, location }, items: shop, shirtCount: t.shirts, subtotal: t.shopSub, discount: t.discount,
      total: Math.round((t.shopSub - t.discount) * 100) / 100, rubix: !!S.bag.rubix, payment: c.payment, fulfilment: c.fulfilment, notes, hasPrint: !!print.length,
      status: 'pending', createdAt: now, soldAt: null
    });
    if (print.length) batch.set(col('printRequests').doc(ref), {
      id: ref, type: 'full-print', userId: uid, name, phone, address: location, fulfilment: c.fulfilment, payment: c.payment, items: print,
      subtotal: t.printSub, totalFees: t.fees, total: Math.round((t.printSub + t.fees) * 100) / 100, files, fileCount: files.length, notes, hasShop: !!shop.length,
      status: 'new', createdAt: now
    });
    batch.set(col('status').doc(ref), { order: shop.length ? 'pending' : null, print: print.length ? 'new' : null, updatedAt: now });
    await withTimeout(batch.commit(), 30000, 'The server took too long. Check your connection and try again.');

    const result = { ref, name, phone, location, fulfilment: c.fulfilment, payment: c.payment, notes, shop: shop.map(l => ({ ...l, total: l.lineTotal })), print, discount: t.discount, fees: t.fees, subtotal: t.shopSub + t.printSub, total: t.total, files: files.length, createdAt: now };
    rememberOrder({ ref, at: now, total: t.total, kinds: { order: !!shop.length, print: !!print.length }, lines: [...shop.map(l => ({ n: l.variant ? `${l.name} (${l.variant})` : l.name, q: l.qty, t: l.lineTotal })), ...print.map(l => ({ n: l.name, q: l.qty, t: l.total + l.fee }))], files: files.length, name, phone, fulfilment: c.fulfilment, payment: c.payment, receipt: result });
    ls.set('rubix.customer', { name, phone, location, fulfilment: c.fulfilment, payment: c.payment });
    ls.set('rubix.lastOrder', Date.now());
    S.bag = { shop: [], print: [], rubix: false }; coFiles = []; FORM.co.notes = '';
    ls.set('rubix.bag', S.bag);
    DR.step = 'done'; DR.result = result;
    Busy.hide(); renderDrawer(); rerender();
  } catch (e) {
    Busy.hide(); console.error('[checkout]', e);
    toast(e.code === 'permission-denied' ? 'The store rejected this order — please message us on WhatsApp.' : (e.message || 'Could not place order'), 'err');
  }
};
function payBox(r) {
  return r.payment === 'momo'
    ? `<div class="paybox"><h4>Mobile Money</h4>Send <b>${money(r.total)}</b> to <b>${CFG.MOMO_NUMBER}</b> (${CFG.MOMO_NAME}) and use <b>${r.ref}</b> as the reference.${r.fulfilment === 'Delivery' ? ' Any delivery fee is confirmed on WhatsApp.' : ''}</div>`
    : `<div class="paybox"><h4>Pay on ${r.fulfilment === 'Delivery' ? 'delivery' : 'pickup'}</h4>Have <b>${money(r.total)}</b> ready (cash or MoMo) when you receive your order.</div>`;
}
function doneHTML(r) {
  return `<div class="stack">
    <div class="done"><div class="done__ic">${ico('check')}</div><h3>Order saved!</h3><p>One last step: send it to us on WhatsApp so we can confirm.</p></div>
    <button class="btn btn--wa btn--block btn--lg" data-act="waOrder">${WA_ICON} Send order on WhatsApp</button>
    <div class="refbox"><div><small>Order reference</small><b>${r.ref}</b></div><button class="btn btn--sm btn--ghost" style="background:transparent;color:#fff;border-color:rgba(255,255,255,.3)" data-act="copy" data-text="${r.ref}">${ico('copy', 'i--sm')} Copy</button></div>
    ${payBox(r)}
    ${r.files ? `<div class="note note--moss">${ico('check')}<div>${pluralize(r.files, 'artwork file')} received. No need to resend them on WhatsApp.</div></div>` : ''}
    <div class="summary">${[...r.shop.map(l => `<div class="it"><span>${esc(l.name)}${l.variant ? ` <span class="mute2">${esc(l.variant)}</span>` : ''} × ${l.qty}</span><b>${money(l.total)}</b></div>`), ...r.print.map(l => `<div class="it"><span>${esc(l.name)} × ${l.qty}</span><b>${money(l.total + l.fee)}</b></div>`)].join('')}
      ${r.discount ? `<div class="it ok"><span>${CFG.RUBIX_CODE} discount</span><b>−${money(r.discount)}</b></div>` : ''}
      <div class="it"><b>Total</b><b>${money(r.total)}</b></div></div>
    <div class="row"><button class="btn btn--ghost grow" data-act="receiptLast">${ico('receipt', 'i--sm')} Receipt</button><a href="#/orders" class="btn btn--ghost grow" data-act="closeBagGo" data-to="#/orders">${ico('box', 'i--sm')} Track</a></div>
    ${!S.user ? `<div class="note" style="flex-direction:column;align-items:center;text-align:center">Track this order on any device${googleBtn({ cls: 'gbtn--block' })}</div>` : ''}
  </div>`;
}
const receiptFrom = r => ({ ...r, address: r.location, lines: [...r.shop.map(l => ({ name: `${l.name}${l.variant ? ' — ' + l.variant : ''} (${l.tier})`, qty: l.qty, total: l.total })), ...r.print.map(l => ({ name: l.name, qty: l.qty, total: l.total, note: l.fee ? `+${money(l.fee)} small-quantity fee` : '' }))], files: r.files ? pluralize(r.files, 'file') + ' uploaded' : '', payment: r.payment === 'momo' ? `Mobile Money: send to ${CFG.MOMO_NUMBER} (${CFG.MOMO_NAME}), reference ${r.ref}.` : 'Pay on delivery / pickup.' });
ACT.waOrder = () => DR.result && openUrl(waLink(orderMessage(DR.result)));
ACT.receiptLast = () => DR.result && openReceipt(receiptFrom(DR.result));
ACT.copy = el => copyText(el.dataset.text);

/* =================================================================
   SHIRT PRINT REQUEST
   ================================================================= */
FORM.sp = { printType: 'Screen print', qty: '', garment: '', placement: { Front: true }, deadline: '', notes: '', ...(() => { const c = customerDefaults(); return { name: c.name, phone: c.phone }; })() };
let spFiles = [], spDone = null;
const PRINT_TYPES = [['Screen print', 'Best for 20+ pieces, bold colours'], ['DTF', 'Full colour, any quantity'], ['DTG', 'Photo-quality, small runs'], ['Embroidery', 'Logos, premium finish'], ['Heat transfer', 'Names & numbers'], ['Not sure', 'We will advise you']];
const PLACEMENTS = ['Front', 'Back', 'Left chest', 'Right chest', 'Sleeve', 'Neck label'];
ROUTES['shirt-print'] = {
  html: () => {
    const f = FORM.sp;
    if (spDone) {
      const r = spDone;
      return `${topbar('shirt-print')}<main class="wrap wrap--sm" style="padding:40px 16px 70px"><div class="card stack" style="padding:26px">
        <div class="done"><div class="done__ic">${ico('check')}</div><h3>Request ${r.ref} saved</h3><p>Send it to us on WhatsApp and we'll reply with a quote and turnaround.</p></div>
        <button class="btn btn--wa btn--block btn--lg" data-act="waShirt">${WA_ICON} Send request on WhatsApp</button>
        ${r.files ? `<div class="note note--moss">${ico('check')}<div>${pluralize(r.files, 'artwork file')} uploaded. No need to resend them.</div></div>` : `<div class="note">${ico('info')}<div>No artwork uploaded. You can send it in the WhatsApp chat.</div></div>`}
        <div class="summary"><div class="it"><span>Print type</span><b>${esc(r.printType)}</b></div><div class="it"><span>Garment</span><b>${esc(r.garment)}</b></div><div class="it"><span>Quantity</span><b>${r.qty} pcs</b></div><div class="it"><span>Placement</span><b>${esc(r.placement.join(', ') || '—')}</b></div>${r.deadline ? `<div class="it"><span>Needed by</span><b>${fmtDay(new Date(r.deadline).getTime())}</b></div>` : ''}</div>
        <div class="row"><a href="#/orders" class="btn btn--ghost grow">${ico('box', 'i--sm')} Track request</a><button class="btn btn--ghost grow" data-act="spNew">New request</button></div>
      </div></main>${footer()}`;
    }
    return `${topbar('shirt-print')}
    <main class="wrap">
      <div class="phead"><p class="kicker">Shirt printing</p><h1>Tell us what to print on your shirts.</h1>
        <p>On blanks from our shop or your own garments. Fill the brief, upload your design and we'll reply on WhatsApp with a quote.</p></div>
      <div class="split">
        <form class="card stack" data-submit="shirtSubmit" novalidate style="padding:22px">
          <div class="form-grid">
            <label class="field"><span>Your name</span><input id="sp-name" class="input" autocomplete="name" placeholder="Full name" value="${esc(f.name)}" data-bind="sp.name"></label>
            <label class="field"><span>Phone / WhatsApp</span><input id="sp-phone" class="input" type="tel" inputmode="tel" autocomplete="tel" placeholder="e.g. 050 123 4567" value="${esc(f.phone)}" data-bind="sp.phone"></label>
          </div>
          <div><p class="field" style="margin-bottom:6px"><span>Print type</span></p>
            <div class="opts opts--2">${PRINT_TYPES.map(([v, d]) => `<label class="opt"><input type="radio" name="sptype" value="${v}" ${f.printType === v ? 'checked' : ''} data-bind="sp.printType"><span><b>${v}</b><small>${d}</small></span></label>`).join('')}</div></div>
          <div class="form-grid">
            <label class="field"><span>Garment</span><select id="sp-garment" class="select" data-bind="sp.garment">
              <option value="">Choose…</option>${blanks().map(p => `<option ${f.garment === p.name ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}<option ${f.garment === 'My own garments' ? 'selected' : ''}>My own garments</option><option ${f.garment === 'Other (in notes)' ? 'selected' : ''}>Other (in notes)</option></select></label>
            <label class="field"><span>Quantity</span><input id="sp-qty" class="input" type="number" min="1" inputmode="numeric" placeholder="e.g. 24" value="${esc(f.qty)}" data-bind="sp.qty"></label>
          </div>
          <div><p class="field" style="margin-bottom:6px"><span>Placement</span></p><div class="seg">${PLACEMENTS.map(pl => `<button type="button" class="chip ${f.placement[pl] ? 'on' : ''}" data-act="spPlace" data-p="${pl}">${f.placement[pl] ? ico('check', 'i--sm') : ''}${pl}</button>`).join('')}</div></div>
          <label class="field"><span>Needed by (optional)</span><input class="input" type="date" min="${new Date().toISOString().slice(0, 10)}" value="${esc(f.deadline)}" data-bind="sp.deadline"></label>
          <div><p class="field" style="margin-bottom:6px"><span>Artwork</span></p>${dropZone('spFilesAdd', spFiles, 'spFileRm')}</div>
          <label class="field"><span>Design brief</span><textarea class="textarea" placeholder="Colours, sizes (S–XXL), print size, any text…" data-bind="sp.notes">${esc(f.notes)}</textarea></label>
          <button class="btn btn--dark btn--lg btn--block" type="submit">${ico('shirt', 'i--sm')} Submit request</button>
          <p class="hint" style="text-align:center;margin-top:0">No payment here. We'll quote first.</p>
        </form>
        <aside class="side">
          <div class="card card--paper"><p class="kicker">How it works</p>
            <div class="stack" style="margin-top:12px;font-size:14px">
              <div class="row" style="align-items:flex-start">${ico('upload')}<div><b>Send your brief &amp; artwork</b><div class="muted">Files are saved securely with your request.</div></div></div>
              <div class="row" style="align-items:flex-start">${WA_ICON}<div><b>Get a quote on WhatsApp</b><div class="muted">Price, mock-up and turnaround.</div></div></div>
              <div class="row" style="align-items:flex-start">${ico('box')}<div><b>Track production</b><div class="muted">Follow status under My orders.</div></div></div>
            </div></div>
          <div class="card"><p class="kicker">Need blanks too?</p><p class="muted" style="margin-top:6px;font-size:14px">Buy 12+ pieces and you get the wholesale rate.</p><a href="#/shop" class="btn btn--ghost btn--sm" style="margin-top:12px">Shop blanks</a></div>
        </aside>
      </div>
    </main>${footer()}`;
  }
};
ACT.spPlace = el => { const p = el.dataset.p; FORM.sp.placement[p] = !FORM.sp.placement[p]; render(); };
ACT.spFilesAdd = (el, e, dropped) => { addFiles(spFiles, dropped || Array.from(el.files || [])); render(); };
ACT.spFileRm = el => { spFiles.splice(num(el.dataset.i), 1); render(); };
ACT.spNew = () => { spDone = null; render(); };
ACT.shirtSubmit = async () => {
  const f = FORM.sp;
  const name = String(f.name || '').trim(), phone = String(f.phone || '').trim(), qty = Math.floor(num(f.qty));
  const fail = (id, msg) => { toast(msg, 'err'); const el = $('#' + id); if (el) { el.classList.add('err'); el.focus(); el.scrollIntoView({ block: 'center' }); } };
  if (name.length < 2) return fail('sp-name', 'Enter your name');
  if (!validPhone(phone)) return fail('sp-phone', 'Enter a valid phone number');
  if (!f.garment) return fail('sp-garment', 'Choose the garment');
  if (qty < 1) return fail('sp-qty', 'Enter how many pieces');
  const wait = cooldownLeft('rubix.lastShirt');
  if (wait) return toast(`Please wait ${wait}s before sending another request`, 'err');
  if (!FB_OK) return toast('No connection to the server. Try again shortly.', 'err');
  const ref = newRef('SP'), now = Date.now();
  const placement = PLACEMENTS.filter(p => f.placement[p]);
  try {
    let files = [];
    if (spFiles.length) { Busy.show('Uploading artwork…'); files = await Up.many(spFiles, { ref, kind: 'shirt', name, phone }, (p, i, n) => Busy.progress(p, `File ${i + 1} of ${n} · ${Math.round(p * 100)}%`)); }
    Busy.show('Sending your request…');
    const req = { id: ref, type: 'shirt-print', userId: S.user?.uid || null, name, phone, printType: f.printType, qty, item: f.garment, garment: f.garment, placement, deadline: f.deadline || '', notes: String(f.notes || '').trim().slice(0, 2000), files, fileCount: files.length, status: 'new', createdAt: now };
    const b = db.batch();
    b.set(col('printRequests').doc(ref), req);
    b.set(col('status').doc(ref), { order: null, print: 'new', updatedAt: now });
    await withTimeout(b.commit(), 30000, 'The server took too long. Check your connection and try again.');
    spDone = { ref, name, phone, printType: f.printType, garment: f.garment, qty, placement, deadline: f.deadline, notes: req.notes, files: files.length };
    rememberOrder({ ref, at: now, total: null, kinds: { shirt: true }, lines: [{ n: `${f.printType} · ${f.garment}`, q: qty, t: null }], files: files.length, name, phone });
    ls.set('rubix.customer', { ...ls.get('rubix.customer', {}), name, phone });
    ls.set('rubix.lastShirt', Date.now());
    spFiles = []; FORM.sp = { ...FORM.sp, qty: '', notes: '', deadline: '' };
    Busy.hide(); render(); window.scrollTo(0, 0);
  } catch (e) { Busy.hide(); console.error('[shirt]', e); toast(e.code === 'permission-denied' ? 'The store rejected this request — please message us on WhatsApp.' : (e.message || 'Could not send request'), 'err'); }
};
ACT.waShirt = () => {
  const r = spDone; if (!r) return;
  openUrl(waLink(['Hello RUBIX! I have a *shirt print request*.', '', `*Ref:* ${r.ref}`, `*Name:* ${r.name}`, `*Phone:* ${r.phone}`, `*Print type:* ${r.printType}`, `*Garment:* ${r.garment}`, `*Quantity:* ${r.qty}`, `*Placement:* ${r.placement.join(', ') || '—'}`, r.deadline ? `*Needed by:* ${r.deadline}` : null, '', '*Brief:*', r.notes || '(no notes)', '', r.files ? `📎 ${pluralize(r.files, 'artwork file')} uploaded with the request.` : 'I will send my artwork here.', '', 'Please send me a quote. Thank you!'].filter(x => x != null).join('\n')));
};

/* =================================================================
   MY ORDERS (signed-in history + this device + track by reference)
   ================================================================= */
let statusFetchedAt = 0, tracked = null;
/* live order tracking: listen to the public status doc of each order on this device (and any tracked one),
   so a guest sees "Packing", "On the way"… as soon as the studio changes it. */
const statusWatch = new Map();
function watchStatuses() {
  if (!FB_OK) return;
  const want = new Set([...S.recent.slice(0, 20).map(r => r.ref), ...(tracked && !tracked.notFound ? [tracked.ref] : [])]);
  statusWatch.forEach((off, ref) => { if (!want.has(ref)) { off(); statusWatch.delete(ref); } });
  want.forEach(ref => {
    if (statusWatch.has(ref)) return;
    statusWatch.set(ref, col('status').doc(ref).onSnapshot(d => {
      const prev = JSON.stringify(S.statuses[ref] || null);
      if (d.exists) S.statuses[ref] = d.data(); else delete S.statuses[ref];
      if (JSON.stringify(S.statuses[ref] || null) !== prev && ['orders', 'profile'].includes(currentRoute().name)) rerender();
    }, e => { console.warn('[status]', ref, e.code); statusWatch.delete(ref); }));
  });
}
function orderEntries() {
  const map = new Map();
  const ent = ref => { if (!map.has(ref)) map.set(ref, { ref }); return map.get(ref); };
  S.myOrders.forEach(o => { const e = ent(o.id); e.order = o; e.at = Math.max(e.at || 0, tsMs(o.createdAt)); });
  S.myRequests.forEach(r => { const e = ent(r.id); e.req = r; e.at = Math.max(e.at || 0, tsMs(r.createdAt)); });
  S.recent.forEach(r => { const e = ent(r.ref); e.local = r; e.at = e.at || r.at; });
  return [...map.values()].sort((a, b) => b.at - a.at);
}
async function refreshStatuses(force) {
  watchStatuses();
  if (!FB_OK || (!force && Date.now() - statusFetchedAt < 30000)) return;
  statusFetchedAt = Date.now();
  const refs = S.recent.slice(0, 20).map(r => r.ref);
  await Promise.all(refs.map(async ref => { try { const d = await col('status').doc(ref).get(); if (d.exists) S.statuses[ref] = d.data(); } catch { } }));
  rerender();
}
function entryCard(e) {
  const st = S.statuses[e.ref] || {};
  const o = e.order, q = e.req, l = e.local;
  const hasOrder = !!(o || (l && l.kinds?.order) || st.order);
  const hasPrint = !!(q || (l && (l.kinds?.print || l.kinds?.shirt)) || st.print);
  const oStatus = o?.status || st.order || 'pending';
  const pStatus = q?.status || st.print || 'new';
  const ful = o?.fulfilment || q?.fulfilment || l?.fulfilment || '';
  const upd = Math.max(tsMs(o?.updatedAt), tsMs(q?.updatedAt), tsMs(st.updatedAt));
  const isShirt = q ? q.type === 'shirt-print' : !!l?.kinds?.shirt;
  const total = (o?.total != null || q?.total != null) ? num(o?.total) + num(q?.total) : (o || q ? null : l?.total);
  const lines = o || q ? [...(o?.items || []).map(i => ({ n: i.variant ? `${i.name} (${i.variant})` : i.name, q: i.qty, t: i.lineTotal })), ...(q?.items || []).map(i => ({ n: i.name, q: i.qty, t: num(i.total ?? i.price * i.qty) + num(i.fee) })), ...(q && !q.items ? [{ n: `${q.printType} · ${q.item || q.garment}`, q: q.qty, t: null }] : [])] : (l?.lines || []);
  const files = q ? (q.files?.length || (q.fileUrl ? 1 : 0)) : l?.files || 0;
  const canReorder = lines.length && (o?.items?.length || q?.items?.length || l?.kinds?.order || l?.kinds?.print);
  return `<article class="ocard">
    <div class="ocard__head"><div><div class="row row--wrap"><span class="ocard__ref">${esc(e.ref)}</span>${isShirt ? '<span class="pill pill--dark">Shirt print</span>' : ''}</div>
      <div class="muted" style="font-size:12px;margin-top:2px">${e.at ? fmtDate(e.at) + ' · ' + ago(e.at) : ''}${upd && upd > (e.at || 0) + 1000 ? ` · <b style="color:var(--ink)">updated ${ago(upd)}</b>` : ''}</div></div>
      ${total != null && total !== '' ? `<div style="text-align:right"><b style="font-size:18px">${money(total)}</b>${o?.payment || l?.payment ? `<div class="muted" style="font-size:11.5px">${(o?.payment || l?.payment) === 'momo' ? 'Mobile Money' : 'Pay on delivery'}</div>` : ''}</div>` : isShirt ? '<span class="pill">Awaiting quote</span>' : ''}</div>
    <div class="ocard__body">
      ${hasOrder ? `<div class="sub-h">Shop order · ${statusPill('order', oStatus, ful)}</div>${timeline('order', oStatus, ful)}` : ''}
      ${hasPrint ? `<div class="sub-h">${isShirt ? 'Shirt print' : 'Print job'} · ${statusPill('print', pStatus)}</div>${timeline('print', pStatus)}` : ''}
      ${!hasOrder && !hasPrint ? `<p class="muted" style="font-size:13px">Status not available yet.</p>` : ''}
      <div class="items">${lines.slice(0, 8).map(x => `<div><span class="trunc">${esc(x.n)} <span class="mute2">× ${x.q}</span></span>${x.t != null ? `<b>${money(x.t)}</b>` : ''}</div>`).join('')}${lines.length > 8 ? `<div class="muted">+${lines.length - 8} more</div>` : ''}</div>
      ${files ? `<p class="muted" style="font-size:12px;margin-top:8px">${ico('file', 'i--sm')} ${pluralize(files, 'artwork file')} uploaded</p>` : ''}
    </div>
    <div class="ocard__foot">
      <button class="btn btn--wa btn--sm" data-act="waAbout" data-ref="${esc(e.ref)}">${WA_ICON} Ask about this</button>
      ${l?.receipt ? `<button class="btn btn--ghost btn--sm" data-act="receiptRef" data-ref="${esc(e.ref)}">${ico('receipt', 'i--sm')} Receipt</button>` : ''}
      ${canReorder ? `<button class="btn btn--ghost btn--sm" data-act="reorder" data-ref="${esc(e.ref)}">${ico('refresh', 'i--sm')} Order again</button>` : ''}
    </div></article>`;
}
ROUTES.orders = {
  html: () => {
    const list = orderEntries();
    const u = S.user;
    return `${topbar('orders')}
    <main class="wrap wrap--sm" style="padding-bottom:60px">
      <div class="phead"><p class="kicker">Orders &amp; invoices</p><h1>${u ? `Hi ${esc((u.displayName || '').split(' ')[0] || 'there')} 👋` : 'Track your orders'}</h1></div>
      ${u ? `<div class="card profile" style="margin:16px 0">
          <div class="row"><span class="av">${u.photoURL ? `<img src="${esc(u.photoURL)}" alt="" referrerpolicy="no-referrer">` : esc((u.displayName || u.email || '?')[0])}</span><div><b>${esc(u.displayName || 'Signed in')}</b><div class="muted" style="font-size:13px">${esc(u.email || '')}</div></div></div>
          <div class="row row--wrap"><button class="btn btn--ghost btn--sm" data-act="signOut">${ico('logout', 'i--sm')} Sign out</button></div></div>`
        : `<div class="note note--gold" style="margin:16px 0;flex-wrap:wrap;align-items:center">${ico('info')}<div class="grow" style="min-width:200px"><b>Orders placed on this device show below.</b> Sign in to keep your history on every device.</div>${googleBtn()}</div>`}
      <form class="card card--flat row" data-submit="track" style="padding:10px;margin-bottom:18px;gap:8px">
        <input id="trackIn" class="input grow" placeholder="Have a reference? e.g. RBX-7KQ2MD" value="${bindVal('track')}" data-bind="track" autocapitalize="characters" style="border:0;min-height:42px">
        <button class="btn btn--dark btn--sm" type="submit">Track</button></form>
      ${tracked ? `<div style="margin-bottom:18px">${tracked.notFound ? `<div class="empty">${ico('search')}<b>No order found for ${esc(tracked.ref)}</b>Check the reference, or message us on WhatsApp.</div>` : entryCard(tracked)}</div>` : ''}
      <div class="row row--between" style="margin-bottom:12px"><h2 style="font-size:18px;font-weight:900">${u ? 'Order history' : 'On this device'}</h2>${list.length ? `<button class="btn btn--xs btn--ghost" data-act="refreshStatus">${ico('refresh', 'i--sm')} Refresh</button>` : ''}</div>
      ${list.length ? `<div class="stack">${list.map(entryCard).join('')}</div>`
        : `<div class="empty">${ico('box')}<b>No orders yet</b>When you place an order it will appear here with live status updates.<div class="row row--wrap" style="justify-content:center;margin-top:14px"><a href="#/shop" class="btn btn--dark btn--sm">Shop blanks</a><a href="#/print" class="btn btn--ghost btn--sm">Print services</a></div></div>`}
    </main>${footer()}`;
  },
  after: () => refreshStatuses()
};
ACT.refreshStatus = () => { refreshStatuses(true); toast('Updated'); };
ACT.track = async () => {
  const ref = String(FORM.track || '').trim().toUpperCase().replace(/\s+/g, '').replace(/^(RBX|SP)(?=[A-Z0-9]{6}$)/, '$1-');
  if (!/^(RBX|SP)-[A-Z0-9]{6}$/.test(ref)) return toast('References look like RBX-7KQ2MD or SP-7KQ2MD', 'err');
  try {
    const d = await col('status').doc(ref).get();
    tracked = d.exists ? { ref, at: tsMs(d.data().updatedAt) } : { ref, notFound: true };
    if (d.exists) S.statuses[ref] = d.data();
  } catch { tracked = { ref, notFound: true }; }
  watchStatuses();
  render();
};
ACT.waAbout = el => openUrl(waLink(`Hello RUBIX! I'm checking on my order ${el.dataset.ref}.`));
ACT.receiptRef = el => { const r = S.recent.find(x => x.ref === el.dataset.ref); r?.receipt && openReceipt(receiptFrom(r.receipt)); };
ACT.reorder = el => {
  const e = orderEntries().find(x => x.ref === el.dataset.ref); if (!e) return;
  let added = 0;
  const shopItems = e.order?.items || e.local?.receipt?.shop || [];
  const printItems = e.req?.items || e.local?.receipt?.print || [];
  shopItems.forEach(i => {
    const p = getProduct(i.productId); if (!p || p.stock <= 0) return;
    const q = Math.min(p.stock - qtyInBag(p.id), i.qty); if (q <= 0) return;
    const key = lineKey(p.id, i.color, i.size), line = S.bag.shop.find(l => l.key === key);
    if (line) line.qty += q; else S.bag.shop.push({ key, id: p.id, color: i.color || '', size: i.size || '', qty: q });
    added++;
  });
  printItems.forEach(i => { const p = getPrint(i.id); if (p) { const line = S.bag.print.find(l => l.id === p.id); if (line) line.qty += i.qty; else S.bag.print.push({ id: p.id, qty: i.qty }); added++; } });
  if (!added) return toast('Those items are no longer available', 'err');
  saveBag(); openBag(); toast(`${pluralize(added, 'item')} added to your bag`);
};

/* ---------------- boot ---------------- */
on('catalog', rerender);
on('auth', rerender);
on('mine', () => { if (['orders', 'profile'].includes(currentRoute().name)) rerender(); });
startCatalogSync();
watchStatuses();
document.addEventListener('DOMContentLoaded', render); // after store-admin.js has registered #/admin
