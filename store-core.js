'use strict';
/* =================================================================
   RUBIX ONLINE STORE — core
   Config · Firebase · catalog data · uploads · rendering helpers
   ================================================================= */

const firebaseConfig = {
  apiKey: "AIzaSyDhJnMLF0YWzFEFGIA0O_Al9el10M4sXsg",
  authDomain: "rubix-studios-print.firebaseapp.com",
  databaseURL: "https://rubix-studios-print-default-rtdb.firebaseio.com",
  projectId: "rubix-studios-print",
  storageBucket: "rubix-studios-print.firebasestorage.app",
  messagingSenderId: "372823942880",
  appId: "1:372823942880:web:0ab52a9d9cf87ec9cad285",
  measurementId: "G-SCQWR4NLQX"
};

const CFG = {
  WHATSAPP: '233509835215',          // orders land here
  PHONE_DISPLAY: '050 983 5215',
  MOMO_NUMBER: '050 983 5215',
  MOMO_NAME: 'RUBIX ONLINE STORE',
  TIER_MIN: 12,                      // wholesale from 12 pieces
  RUBIX_CODE: 'RUBIX',
  RUBIX_DISCOUNT: 3,                 // GH₵ off per shirt
  ADMIN_WINDOW_DAYS: 180,            // admin loads records from the last N days
  ADMIN_MAX_DOCS: 600,
  COOLDOWN_MS: 20000,                // anti-spam between submissions (per device)
  MAX_FILE_MB: 15,
  MAX_FILES: 6,
  UPLOAD_MODE: 'auto',               // 'auto' = Firebase Storage, falls back to Firestore · 'storage' · 'firestore'
  CHUNK: 900 * 1024
};

/* ---------------- Firebase ---------------- */
let db = null, auth = null, storage = null, FB_OK = false;
try {
  firebase.initializeApp(firebaseConfig);
  auth = firebase.auth();
  db = firebase.firestore();
  try {
    storage = firebase.storage ? firebase.storage() : null;
    if (storage) { storage.setMaxUploadRetryTime(20000); storage.setMaxOperationRetryTime(15000); }
  } catch (e) { storage = null; }
  FB_OK = true;
} catch (e) { console.error('[firebase] init failed', e); }
const col = n => db.collection(n);
const CATALOG = () => col('catalog').doc('rubix');

/* ---------------- helpers ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = 864e5;
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const money = n => 'GH₵' + num(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(num(n)) ? 0 : 2, maximumFractionDigits: 2 });
const fmtBytes = b => !b ? '0 KB' : b < 1024 ? b + ' B' : b < 1048576 ? Math.round(b / 1024) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
const tsMs = v => typeof v === 'number' ? v : v && v.toMillis ? v.toMillis() : v && v.seconds ? v.seconds * 1000 : 0;
const fmtDate = ms => ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const fmtDay = ms => ms ? new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : d < 30 ? d + ' days ago' : fmtDay(ms);
}
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
  del(k) { try { localStorage.removeItem(k); } catch { } }
};
const rand = (n, set = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') => { let s = ''; const a = new Uint32Array(n); (crypto || window.msCrypto).getRandomValues(a); for (const x of a) s += set[x % set.length]; return s; };
const newRef = (p = 'RBX') => p + '-' + rand(6);
const digits = p => String(p || '').replace(/\D/g, '');
const validPhone = p => /^[0-9+\s()-]+$/.test(String(p).trim()) && digits(p).length >= 9 && digits(p).length <= 15;
function intlPhone(p) { let d = digits(p); if (d.startsWith('0')) d = '233' + d.slice(1); else if (d.length === 9) d = '233' + d; return d; }
const waLink = (text, to = CFG.WHATSAPP) => `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
function openUrl(url) { const w = window.open(url, '_blank'); if (w) { try { w.opener = null; } catch { } } else location.href = url; }
const safeName = n => String(n || 'file').replace(/[^\w.\- ]+/g, '_').slice(-90);
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const pluralize = (n, w, p) => `${n} ${n === 1 ? w : (p || w + 's')}`;
async function copyText(t, label) {
  try { await navigator.clipboard.writeText(t); toast((label || 'Copied') + ' ✓'); }
  catch { toast(t); }
}

/* ---------------- icons ---------------- */
const ICONS = {
  logo: '<path d="M9 2v6M15 2v6"/><path d="M6 8h12v3a6 6 0 0 1-12 0V8Z"/><path d="M12 17v5"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  printer: '<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
  shirt: '<path d="M20.4 6.6 16 3a4 4 0 0 1-8 0L3.6 6.6a1 1 0 0 0-.3 1.2l1.6 3.4a1 1 0 0 0 1.2.5L8 11v10h8V11l1.9.7a1 1 0 0 0 1.2-.5l1.6-3.4a1 1 0 0 0-.3-1.2Z"/>',
  arrowR: '<path d="M5 12h14M13 6l6 6-6 6"/>', arrowL: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>', plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 18v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  truck: '<path d="M1 4h14v12H1z"/><path d="M15 8h4l3 3v5h-7"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  chart: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',
  tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8Z"/><circle cx="7" cy="7" r="1.5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  receipt: '<path d="M4 2v20l3-2 3 2 3-2 3 2 3-2 3 2V2l-3 2-3-2-3 2-3-2-3 2Z"/><path d="M8 9h8M8 13h6"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  cloud: '<path d="M17.5 19H8a6 6 0 1 1 5.6-8.1A4.5 4.5 0 1 1 17.5 19Z"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  home: '<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/>',
  card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9Z"/>',
  insta: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".8"/>',
  pin: '<path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.5"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7Z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>'
};
const ico = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
const WA_ICON = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" style="fill:currentColor;stroke:none"><path d="M17.5 14.4c-.3-.1-1.8-.9-2-1-.3-.1-.5-.1-.7.1-.2.3-.8 1-.9 1.2-.2.2-.3.2-.6.1-.3-.1-1.3-.5-2.4-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.4-.5.3-.5c.1-.2 0-.4 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.5s1.1 2.9 1.2 3.1c.1.2 2.1 3.2 5.1 4.5.7.3 1.3.5 1.7.6.7.2 1.4.2 1.9.1.6-.1 1.8-.7 2-1.4.2-.7.2-1.3.2-1.4-.1-.1-.3-.2-.6-.3ZM12 21.8a9.8 9.8 0 0 1-5-1.4l-.4-.2-3.7 1 1-3.6-.2-.4A9.8 9.8 0 1 1 12 21.8Zm8.4-18.2A11.8 11.8 0 0 0 1.8 17.9L.1 24l6.3-1.7a11.8 11.8 0 0 0 5.6 1.4c6.5 0 11.8-5.3 11.8-11.8 0-3.2-1.2-6.1-3.4-8.3Z"/></svg>`;
function teeSVG(color) {
  return `<svg viewBox="0 0 200 200" width="100%" height="100%" aria-hidden="true"><path d="M74 30 L54 40 L36 78 L62 90 L62 168 Q100 178 138 168 L138 90 L164 78 L146 40 L126 30 Q100 46 74 30 Z" fill="${esc(color || '#1C1C1C')}" stroke="rgba(0,0,0,.14)" stroke-width="1.6" stroke-linejoin="round"/><path d="M74 30 Q100 46 126 30" fill="none" stroke="rgba(0,0,0,.18)" stroke-width="1.6"/></svg>`;
}
function fileIcon(type, name) {
  const t = String(type || ''), n = String(name || '').toLowerCase();
  if (t.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|heic)$/.test(n)) return 'image';
  return 'file';
}

/* ---------------- seed catalog ---------------- */
const SHOP_SEED = [
  { id: 'p1', name: '230gsm Plain Shirt', tag: 'Lightweight everyday blank', retail: 60, wholesale: 55, wholesaleOnly: false, initial: 200, stock: 145, restock: 'Next shipment in 5 days', color: '#1C1C1C', swatches: ['#1C1C1C', '#F2F0EA', '#B9C4CC', '#7B3F2E'], image: '' },
  { id: 'p2', name: '240gsm Sleeveless', tag: 'Muscle-fit tank blank', retail: 55, wholesale: 50, wholesaleOnly: false, initial: 150, stock: 84, restock: 'Next shipment in 4 days', color: '#2F4B6E', swatches: ['#2F4B6E', '#1C1C1C', '#F2F0EA', '#A33B3B'], image: '' },
  { id: 'p3', name: '260gsm Plain Shirt', tag: 'Mid-weight premium blank', retail: 70, wholesale: 65, wholesaleOnly: false, initial: 180, stock: 12, restock: 'Low stock — restocking Friday', color: '#8A8F7B', swatches: ['#8A8F7B', '#1C1C1C', '#F2F0EA', '#5B6B7C'], image: '' },
  { id: 'p4', name: '260gsm Long Sleeves', tag: 'Long sleeve heavyweight blank', retail: null, wholesale: 90, wholesaleOnly: true, initial: 120, stock: 60, restock: 'Next shipment in 7 days', color: '#3F3F3F', swatches: ['#3F3F3F', '#F2F0EA', '#6B4B3E'], image: '' },
  { id: 'p5', name: '300gsm Plain T-Shirt', tag: 'Heavyweight streetwear blank', retail: 90, wholesale: 85, wholesaleOnly: false, initial: 100, stock: 22, restock: 'Next shipment in 9 days', color: '#A8552F', swatches: ['#A8552F', '#1C1C1C', '#F2F0EA', '#4B6B52'], image: '' },
  { id: 'p6', name: '320gsm Plain Shirt', tag: 'Ultra-heavy premium blank', retail: 110, wholesale: 95, wholesaleOnly: false, initial: 90, stock: 45, restock: 'Next shipment in 6 days', color: '#5C6B8A', swatches: ['#5C6B8A', '#1C1C1C', '#F2F0EA'], image: '' },
  { id: 'p7', name: 'Raglan Sleeve', tag: 'Contrast raglan blank', retail: null, wholesale: 90, wholesaleOnly: true, initial: 160, stock: 0, restock: 'Restocking soon — new batch in transit', color: '#C9C2B6', swatches: ['#C9C2B6', '#1C1C1C', '#7B3F2E'], image: '' },
  { id: 'p8', name: 'Ladies Crop Top & Basic Top', tag: 'Ladies fit basics', retail: null, wholesale: 50, wholesaleOnly: true, initial: 140, stock: 98, restock: 'Next shipment in 5 days', color: '#B76E79', swatches: ['#B76E79', '#1C1C1C', '#F2F0EA'], sizes: ['XS', 'S', 'M', 'L', 'XL'], image: '' }
].map(p => ({ sizes: ['S', 'M', 'L', 'XL', 'XXL'], ...p }));
const SIZES_DEFAULT = ['S', 'M', 'L', 'XL', 'XXL'];
const COLOR_NAMES = { '#1C1C1C': 'Black', '#F2F0EA': 'Off-white', '#B9C4CC': 'Sky grey', '#7B3F2E': 'Brown', '#2F4B6E': 'Navy', '#A33B3B': 'Red', '#8A8F7B': 'Olive', '#5B6B7C': 'Slate', '#3F3F3F': 'Charcoal', '#6B4B3E': 'Coffee', '#A8552F': 'Rust', '#4B6B52': 'Forest green', '#5C6B8A': 'Denim blue', '#C9C2B6': 'Stone', '#B76E79': 'Rose', '#FFFFFF': 'White', '#000000': 'Black' };
const sizesOf = p => (Array.isArray(p && p.sizes) && p.sizes.length ? p.sizes : SIZES_DEFAULT);
const colourName = (p, hex) => (p && p.colorNames && p.colorNames[hex]) || COLOR_NAMES[String(hex || '').toUpperCase()] || hex || '';
const lineKey = (id, color, size) => [id, color || '', size || ''].join('|');
/* Print price list (Dec 2026). Units: PS = per sheet · GHC = each · SQFT = per square foot · P100 = per pack of 100.
   Each item can have a minimum quantity and a setup fee for smaller orders (Admin → Price list). */
const PRINT_SEED = [
  ['Art Paper A4', 'Paper', 3, 'PS'], ['Art Paper A4 (F&B)', 'Paper', 5, 'PS'], ['Art Paper A3', 'Paper', 5, 'PS'], ['Art Paper A3 (F&B)', 'Paper', 9, 'PS'],
  ['Bond Paper A4', 'Paper', 2, 'PS'], ['Bond Paper A4 (F&B)', 'Paper', 3.5, 'PS'], ['Bond Paper A3', 'Paper', 4, 'PS'], ['Bond Paper A3 (F&B)', 'Paper', 7, 'PS'],
  ['Sticker Paper A4', 'Sticker Paper', 5, 'PS'], ['Sticker Paper A3', 'Sticker Paper', 10, 'PS'],
  ['Bond', 'Letterhead', 180, 'P100'], ['Zeta', 'Letterhead', 250, 'P100'],
  ['Art Card A4', 'Card', 4, 'PS'], ['Art Card A4 (F&B)', 'Card', 7, 'PS'], ['Matte Card A4', 'Card', 5, 'PS'], ['Matte Card A4 (F&B)', 'Card', 9, 'PS'],
  ['Art Card A3', 'Card', 8, 'PS'], ['Art Card A3 (F&B)', 'Card', 15, 'PS'], ['Photo Card A4', 'Card', 6, 'PS'], ['Photo Card A4 (F&B)', 'Card', 11, 'PS'],
  ['Photo Card A3', 'Card', 12, 'PS'], ['Photo Card A3 (F&B)', 'Card', 22, 'PS'],
  ['DL', 'Envelope', 3, 'GHC'], ['A6', 'Envelope', 2.5, 'GHC'], ['A5', 'Envelope', 4, 'GHC'], ['A4', 'Envelope', 5, 'GHC'],
  ['4 Mounted', 'Funeral Receipt', 35, 'GHC'], ['3 Mounted', 'Funeral Receipt', 40, 'GHC'],
  ['SAV (Square Feet)', 'Large Format', 3, 'SQFT'], ['Flexy (Square Feet)', 'Large Format', 3, 'SQFT'], ['One Way', 'Large Format', 8, 'SQFT'], ['Reflective', 'Large Format', 10, 'SQFT'],
  ['Transparent', 'Large Format', 8, 'SQFT'], ['Lamination', 'Large Format', 2.5, 'SQFT'],
  ['A1', 'Regular Sizes', 25, 'PS'], ['A2', 'Regular Sizes', 13, 'PS'], ['A3', 'Regular Sizes', 7, 'PS'], ['A4', 'Regular Sizes', 4, 'PS'], ['A5', 'Regular Sizes', 2.5, 'PS'], ['A6', 'Regular Sizes', 1.5, 'PS'],
  ['PP Label', 'Print & Cut', 10, 'PS'], ['Paper Sticker', 'Print & Cut', 8, 'PS'], ['Transparent', 'Print & Cut', 9, 'PS'],
  ['Gloss A4', 'Lamination', 2, 'PS'], ['Gloss A4 (F&B)', 'Lamination', 3.5, 'PS'], ['Gloss A3', 'Lamination', 4, 'PS'], ['Gloss A3 (F&B)', 'Lamination', 7, 'PS'],
  ['Matte A4', 'Lamination', 2, 'PS'], ['Matte A4 (F&B)', 'Lamination', 3.5, 'PS'], ['Matte A3', 'Lamination', 4, 'PS'], ['Matte A3 (F&B)', 'Lamination', 7, 'PS'],
  ['Pouch A4', 'Lamination', 6, 'GHC'], ['Pouch A3', 'Lamination', 12, 'GHC'],
  ['A4', 'DTF', 7, 'PS'], ['A3', 'DTF', 12, 'PS'], ['A2', 'DTF', 20, 'PS'], ['A4', 'UV DTF', 25, 'PS'], ['A3', 'UV DTF', 45, 'PS']
].map(([name, category, price, unit], i) => ({ id: i + 1, name, category, price, unit, feeEnabled: false, feeMinQty: 12, feeAmount: 50, image: null }));
const PRICE_LIST_VERSION = '2026-12';
/* Ready-made photo for each print category, shown when an item has no photo of its own.
   An item's own photo (Admin → Price list) always wins. */
const PRINT_PHOTOS = { 'Paper': 'paper', 'Sticker Paper': 'sticker-paper', 'Letterhead': 'letterhead', 'Card': 'card', 'Envelope': 'envelope',
  'Funeral Receipt': 'funeral-receipt', 'Large Format': 'large-format', 'Regular Sizes': 'regular-sizes', 'Print & Cut': 'print-and-cut',
  'Lamination': 'lamination', 'DTF': 'dtf', 'UV DTF': 'uv-dtf' };
const printImg = p => (p && p.image) || (p && PRINT_PHOTOS[p.category] ? 'print-photos/' + PRINT_PHOTOS[p.category] + '.jpg' : '');
const PRINT_CATEGORIES = ['Paper', 'Sticker Paper', 'Letterhead', 'Card', 'Envelope', 'Funeral Receipt', 'Large Format', 'Regular Sizes', 'Print & Cut', 'Lamination', 'DTF', 'UV DTF'];
const UNITS = [['GHC', 'each'], ['PS', 'per sheet'], ['SQFT', 'per sq ft'], ['P100', 'per 100']];
const unitLabel = u => (UNITS.find(x => x[0] === u) || UNITS[0])[1];

/* ---------------- statuses ---------------- */
const ORDER_FLOW = [['pending', 'Received'], ['sold', 'Confirmed'], ['packing', 'Packing'], ['dispatched', 'On the way'], ['delivered', 'Completed']];
const ORDER_OPEN = ['pending', 'sold', 'packing', 'dispatched'];   // still in progress
const ORDER_STOCKED = ['sold', 'packing', 'dispatched', 'delivered']; // stock has been taken for these
const PRINT_FLOW = [['new', 'Received'], ['quoted', 'Quoted'], ['production', 'Printing'], ['ready', 'Ready'], ['done', 'Completed']];
const STATUS_STYLE = { pending: 'amber', new: 'amber', sold: 'blue', packing: 'blue', quoted: 'violet', production: 'blue', dispatched: 'violet', ready: 'violet', delivered: 'moss', done: 'moss', cancelled: 'red' };
// pickup orders say "Ready for pickup" instead of "On the way"
function statusLabel(kind, s, fulfilment) {
  if (s === 'cancelled') return 'Cancelled';
  if (kind === 'order' && s === 'dispatched' && fulfilment === 'Pickup') return 'Ready for pickup';
  const f = (kind === 'order' ? ORDER_FLOW : PRINT_FLOW).find(x => x[0] === s);
  return f ? f[1] : (s || 'Received');
}
const statusPill = (kind, s, fulfilment) => `<span class="pill pill--${STATUS_STYLE[s] || 'amber'}"><span class="dot"></span>${statusLabel(kind, s, fulfilment)}</span>`;
function timeline(kind, s, fulfilment) {
  const flow = kind === 'order' ? ORDER_FLOW : PRINT_FLOW;
  if (s === 'cancelled') return `<div class="note" style="background:var(--red-bg);color:var(--red);margin:4px 0 12px">${ico('x')}<div><b>Cancelled.</b> Message us on WhatsApp if this is a mistake.</div></div>`;
  const idx = Math.max(0, flow.findIndex(x => x[0] === s));
  return `<div class="tl">${flow.map((f, i) => `<div class="tl__s ${i <= idx ? 'on' : ''} ${i === idx ? 'cur' : ''}">${statusLabel(kind, f[0], fulfilment)}</div>`).join('')}</div>`;
}

/* ---------------- state + event bus ---------------- */
const cached = ls.get('rubix.catalog.v3', null);
const S = {
  user: null, isAdmin: false, authReady: false,
  products: cached?.products || SHOP_SEED.map(p => ({ ...p })),
  printProducts: cached?.printProducts || PRINT_SEED.map(p => ({ ...p })),
  settings: Object.assign({ showStockInfo: true, autoDeleteFilesDays: 0 }, cached?.settings || {}),
  brands: cached?.brands || [],             // brands we have printed for (branded shop)
  catalogLoaded: !!cached,
  bag: (b => ({ ...b, shop: (b.shop || []).map(l => ({ color: '', size: '', ...l, key: l.key || lineKey(l.id, l.color, l.size) })) }))(Object.assign({ shop: [], print: [], rubix: false }, ls.get('rubix.bag', {}))),
  recent: ls.get('rubix.recent', []),       // orders placed on this device (works for guests)
  myOrders: [], myRequests: [],             // signed-in history
  statuses: {}                              // ref -> {order, print}
};
const FORM = {};
const BUS = {};
const on = (evt, fn) => (BUS[evt] = BUS[evt] || []).push(fn);
const emit = (evt, d) => (BUS[evt] || []).forEach(fn => { try { fn(d); } catch (e) { console.error(e); } });
const saveBag = () => { ls.set('rubix.bag', S.bag); emit('bag'); };
const getProduct = id => S.products.find(p => p.id === id);
const getPrint = id => S.printProducts.find(p => p.id === id);
/* branded shop: brand items live in S.products with a brandId, so stock, bag and checkout work the same */
const isBlank = p => !!p && !p.brandId;
const blanks = () => S.products.filter(isBlank);
const getBrand = id => S.brands.find(b => b.id === id);
const brandItems = (id, all) => S.products.filter(p => p.brandId === id && (all || p.active !== false));
const liveBrands = () => S.brands.filter(b => b.active !== false).sort((a, b) => num(a.order) - num(b.order) || String(a.name).localeCompare(b.name));
const photosOf = p => { const a = (Array.isArray(p && p.images) ? p.images : []).filter(Boolean); return a.length ? a : (p && p.image ? [p.image] : []); };

/* ---------------- catalog sync ---------------- */
function normaliseCatalog(data) {
  if (Array.isArray(data.products)) S.products = data.products.map(p => ({ swatches: [], image: '', ...p, stock: num(p.stock), initial: num(p.initial) }));
  if (Array.isArray(data.printProducts)) S.printProducts = data.printProducts.map(p => ({ feeEnabled: false, feeMinQty: 12, feeAmount: 50, image: null, unit: 'GHC', ...p, price: num(p.price) }));
  if (data.settings) S.settings = Object.assign({ showStockInfo: true, autoDeleteFilesDays: 0 }, data.settings);
  S.brands = Array.isArray(data.brands) ? data.brands.map(b => ({ active: true, ...b })) : [];
  ls.set('rubix.catalog.v3', { products: S.products, printProducts: S.printProducts, settings: S.settings, brands: S.brands });
  // drop bag lines for removed products
  const before = S.bag.shop.length + S.bag.print.length;
  S.bag.shop = S.bag.shop.filter(l => getProduct(l.id));
  S.bag.print = S.bag.print.filter(l => getPrint(l.id));
  if (S.bag.shop.length + S.bag.print.length !== before) saveBag();
}
function startCatalogSync() {
  // never leave the shop on a spinner: fall back to the cached/seed catalog after 4 s
  setTimeout(() => { if (!S.catalogLoaded) { S.catalogLoaded = true; emit('catalog'); } }, 4000);
  if (!FB_OK) { S.catalogLoaded = true; return; }
  CATALOG().onSnapshot(snap => {
    S.catalogLoaded = true;
    if (snap.exists) normaliseCatalog(snap.data());
    emit('catalog');
  }, err => { console.warn('[catalog]', err.code || err); S.catalogLoaded = true; emit('catalog'); });
}
async function saveCatalog(patch) {
  // admin only — Firestore rules enforce it
  const data = Object.assign({ products: S.products, printProducts: S.printProducts, settings: S.settings }, patch || {});
  await CATALOG().set({ ...data, updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: S.user?.email || 'admin' }, { merge: true });
}

/* ---------------- product images (Storage URL or Firestore media doc) ---------------- */
const MEDIA = new Map();
function imgTag(src, alt = '', cls = '') {
  if (!src) return '';
  if (String(src).startsWith('media:')) {
    const id = src.slice(6), have = MEDIA.get(id);
    return `<img ${have ? `src="${have}"` : `data-media="${esc(id)}"`} alt="${esc(alt)}" class="${cls}" loading="lazy">`;
  }
  return `<img src="${esc(src)}" alt="${esc(alt)}" class="${cls}" loading="lazy" onerror="this.style.display='none'">`;
}
async function hydrateMedia(root = document) {
  const imgs = $$('img[data-media]', root);
  for (const img of imgs) {
    const id = img.dataset.media;
    try {
      if (!MEDIA.has(id)) {
        const d = await col('media').doc(id).get();
        if (!d.exists) continue;
        const v = d.data();
        MEDIA.set(id, v.data && v.data.toUint8Array ? URL.createObjectURL(new Blob([v.data.toUint8Array()], { type: v.type || 'image/jpeg' })) : v.url || '');
      }
      img.src = MEDIA.get(id); img.removeAttribute('data-media');
    } catch (e) { /* ignore */ }
  }
}
function compressImage(file, maxDim = 1100, quality = 0.84) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxDim / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? res(b) : rej(new Error('compress failed')), 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read image')); };
    img.src = url;
  });
}
async function uploadProductImage(file) {
  let blob = await compressImage(file);
  if (blob.size > 850 * 1024) blob = await compressImage(file, 800, .72);
  if (storage && Up.backend() === 'storage') {
    try {
      const ref = storage.ref(`product-images/${Date.now()}-${rand(4)}.jpg`);
      await ref.put(blob, { contentType: 'image/jpeg', cacheControl: 'public,max-age=31536000' });
      return await ref.getDownloadURL();
    } catch (e) { console.warn('[image] storage failed, using Firestore', e.code || e); if (CFG.UPLOAD_MODE === 'auto') ls.set('rubix.upmode', 'firestore'); }
  }
  const id = 'm' + Date.now().toString(36) + rand(4);
  const u8 = new Uint8Array(await blob.arrayBuffer());
  await col('media').doc(id).set({ data: firebase.firestore.Blob.fromUint8Array(u8), type: 'image/jpeg', size: u8.length, createdAt: Date.now() });
  MEDIA.set(id, URL.createObjectURL(blob));
  return 'media:' + id;
}

/* ---------------- client file uploads ----------------
   Tries Firebase Storage first. If Storage isn't set up (needs the Blaze plan)
   or its rules refuse, files are stored in Firestore in ≤900 KB chunks instead,
   so uploads always work. Every upload gets a metadata doc in /files.        */
const Up = {
  backend() {
    if (!storage || CFG.UPLOAD_MODE === 'firestore') return 'firestore';
    if (CFG.UPLOAD_MODE === 'storage') return 'storage';
    return ls.get('rubix.upmode', 'storage');
  },
  check(file) {
    if (file.size > CFG.MAX_FILE_MB * 1048576) return `${file.name} is larger than ${CFG.MAX_FILE_MB} MB`;
    if (!file.size) return `${file.name} is empty`;
    return '';
  },
  async one(file, ctx, onProg) {
    const id = ctx.ref + '-' + rand(5);
    const base = { id, ref: ctx.ref, kind: ctx.kind, name: String(file.name || 'file').slice(0, 140), size: file.size, type: file.type || 'application/octet-stream',
      userId: S.user?.uid || null, customer: String(ctx.name || '').slice(0, 80), phone: String(ctx.phone || '').slice(0, 30), createdAt: Date.now() };
    let meta = null;
    if (this.backend() === 'storage') {
      try { meta = { ...base, ...(await this.toStorage(id, file, ctx, onProg)) }; }
      catch (e) {
        console.warn('[upload] Storage unavailable → Firestore', e.code || e);
        if (CFG.UPLOAD_MODE === 'auto') ls.set('rubix.upmode', 'firestore');
        onProg && onProg(0);
      }
    }
    if (!meta) meta = { ...base, ...(await this.toFirestore(id, file, onProg)) };
    await col('files').doc(id).set(meta);
    return { id, name: base.name, size: base.size, type: base.type, backend: meta.backend };
  },
  toStorage(id, file, ctx, onProg) {
    return new Promise((res, rej) => {
      const path = `print-files/${ctx.ref}/${id}-${safeName(file.name)}`;
      const task = storage.ref(path).put(file, {
        contentType: file.type || 'application/octet-stream',
        contentDisposition: `attachment; filename="${safeName(file.name)}"`,
        customMetadata: { ref: ctx.ref }
      });
      let moved = false;
      const guard = setTimeout(() => { if (!moved) task.cancel(); }, 15000);
      task.on('state_changed',
        s => { if (s.bytesTransferred > 0) moved = true; onProg && onProg(s.bytesTransferred / (s.totalBytes || 1)); },
        e => { clearTimeout(guard); rej(e); },
        () => { clearTimeout(guard); res({ backend: 'storage', path }); });
    });
  },
  async toFirestore(id, file, onProg) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const n = Math.max(1, Math.ceil(buf.length / CFG.CHUNK));
    const ref = col('files').doc(id);
    for (let i = 0; i < n; i++) {
      const part = buf.subarray(i * CFG.CHUNK, (i + 1) * CFG.CHUNK);
      await ref.collection('chunks').doc(String(i)).set({ i, d: firebase.firestore.Blob.fromUint8Array(part) });
      onProg && onProg((i + 1) / n);
    }
    return { backend: 'firestore', chunks: n };
  },
  /* uploads a list of files sequentially, reporting overall progress */
  async many(files, ctx, onProg) {
    const total = files.reduce((s, f) => s + f.size, 0) || 1;
    let done = 0; const out = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      out.push(await this.one(f, ctx, p => onProg && onProg((done + p * f.size) / total, i, files.length)));
      done += f.size;
    }
    return out;
  }
};

/* ---------------- UI primitives ---------------- */
let toastTimer;
function toast(msg, type) {
  const el = $('#toast');
  el.innerHTML = `<div class="t ${type === 'err' ? 'err' : ''}">${type === 'err' ? ico('alert') : ico('check')}<span>${esc(msg)}</span></div>`;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), type === 'err' ? 4200 : 2600);
}
const Busy = {
  show(text, sub) { $('#busy').hidden = false; $('#busy-text').textContent = text || 'Working…'; $('#busy-sub').textContent = sub || ''; $('#busy-prog').hidden = true; },
  progress(p, sub) { const b = $('#busy-prog'); b.hidden = false; b.firstElementChild.style.width = Math.round(Math.min(1, p) * 100) + '%'; if (sub != null) $('#busy-sub').textContent = sub; },
  hide() { $('#busy').hidden = true; }
};
/* modal: returns a promise resolving to the button value */
function modal({ title, body, buttons = [], size = '', onOpen }) {
  return new Promise(resolve => {
    const root = $('#modal-root');
    const el = document.createElement('div');
    el.className = 'modal';
    el.innerHTML = `<div class="modal__bg" data-mclose></div>
      <div class="modal__card ${size === 'sm' ? 'modal__card--sm' : ''}" role="dialog" aria-modal="true">
        <div class="modal__head"><h3 class="grow">${title || ''}</h3><button class="btn btn--icon btn--soft" data-mclose aria-label="Close">${ico('x')}</button></div>
        <div class="modal__body">${body || ''}</div>
        ${buttons.length ? `<div class="modal__foot">${buttons.map((b, i) => `<button class="btn ${b.cls || 'btn--ghost'}" data-mbtn="${i}">${b.label}</button>`).join('')}</div>` : ''}
      </div>`;
    const close = v => { el.remove(); if (!$('#modal-root').children.length && !$('.drawer.on')) document.body.classList.remove('lock'); document.removeEventListener('keydown', key); resolve(v); };
    const key = e => { if (e.key === 'Escape') close(null); };
    el.addEventListener('click', async e => {
      if (e.target.closest('[data-mclose]')) return close(null);
      const b = e.target.closest('[data-mbtn]');
      if (b) {
        const def = buttons[+b.dataset.mbtn];
        if (def.onClick) { const r = await def.onClick(el); if (r === false) return; close(r === undefined ? def.value : r); }
        else close(def.value);
      }
    });
    document.addEventListener('keydown', key);
    root.appendChild(el);
    document.body.classList.add('lock');
    onOpen && onOpen(el);
    setTimeout(() => { const f = el.querySelector('[autofocus]'); f && f.focus(); }, 50);
  });
}
const confirmBox = (title, text, okLabel = 'Confirm', danger) => modal({
  title, size: 'sm', body: `<p class="muted" style="font-size:14.5px">${text}</p>`,
  buttons: [{ label: 'Cancel', value: false }, { label: okLabel, value: true, cls: danger ? 'btn--danger-solid' : 'btn--dark' }]
});

/* ---------------- receipts ---------------- */
function openReceipt(rec) {
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to print the receipt', 'err');
  const rows = rec.lines.map(l => `<tr><td>${esc(l.name)}${l.note ? `<div class="n">${esc(l.note)}</div>` : ''}</td><td>${l.qty}</td><td>${money(l.total)}</td></tr>`).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Receipt ${esc(rec.ref)}</title>
  <style>body{font-family:Arial,Helvetica,sans-serif;padding:28px;max-width:720px;margin:0 auto;color:#111}h1{font-size:22px;margin:0}.sub{color:#777;font-size:13px;margin:4px 0 18px}
  .meta{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px;font-size:13px;margin-bottom:16px}.meta span{color:#777}hr{border:0;border-top:1px dashed #bbb;margin:16px 0}
  table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;font-size:11px;color:#777;text-transform:uppercase;letter-spacing:.08em;border-bottom:1px solid #ddd;padding:8px 4px}td{padding:8px 4px;border-bottom:1px solid #eee;vertical-align:top}td:last-child,th:last-child{text-align:right}.n{color:#a35b0d;font-size:11px}
  .tot{margin-top:14px;text-align:right;font-size:14px;line-height:1.8}.tot b{font-size:18px}.foot{margin-top:28px;font-size:11px;color:#888;text-align:center}.ref{font-size:18px;letter-spacing:.12em;font-weight:bold}</style></head><body>
  <h1>RUBIX ONLINE STORE</h1><div class="sub">Shop · Shirt print · Print services · WhatsApp ${CFG.PHONE_DISPLAY}</div>
  <div class="ref">${esc(rec.ref)}</div><hr>
  <div class="meta"><div><span>Customer:</span> ${esc(rec.name || '—')}</div><div><span>Phone:</span> ${esc(rec.phone || '—')}</div>
  <div><span>Fulfilment:</span> ${esc(rec.fulfilment || '—')}</div><div><span>Date:</span> ${fmtDate(rec.createdAt || Date.now())}</div>
  ${rec.address ? `<div style="grid-column:1/-1"><span>Address / note:</span> ${esc(rec.address)}</div>` : ''}
  ${rec.files ? `<div style="grid-column:1/-1"><span>Artwork files:</span> ${esc(rec.files)}</div>` : ''}</div>
  <table><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="tot">${rec.subtotal != null ? `Subtotal: ${money(rec.subtotal)}<br>` : ''}${rec.fees ? `Small-quantity fees: ${money(rec.fees)}<br>` : ''}${rec.discount ? `RUBIX discount: −${money(rec.discount)}<br>` : ''}<b>Total: ${money(rec.total)}</b></div>
  <div class="foot">${esc(rec.payment || 'Payment details are confirmed on WhatsApp.')}<br>Thank you for choosing RUBIX.</div>
  <script>setTimeout(function(){window.print()},350)<\/script></body></html>`);
  w.document.close();
}

/* ---------------- CSV ---------------- */
function downloadCSV(filename, rows) {
  const e = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  saveBlob(new Blob(['﻿' + rows.map(r => r.map(e).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), filename);
}
function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename || 'download';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/* ---------------- routing + delegated events ---------------- */
const ROUTES = {};
const ACT = {};
function currentRoute() {
  const h = location.hash.replace(/^#\/?/, '').split('?')[0];
  const [name, ...args] = h.split('/').filter(Boolean);
  return { name: name || 'home', args };
}
let renderQueued = false;
function render() {
  renderQueued = false;
  const r = currentRoute();
  const page = ROUTES[r.name] || ROUTES.home;
  const ae = document.activeElement;
  const focus = ae && ae.id && ae.matches('input,textarea,select') ? { id: ae.id, s: ae.selectionStart, e: ae.selectionEnd } : null;
  $('#app').innerHTML = page.html(r.args);
  document.body.classList.toggle('has-mbar', !!$('.mbar'));
  page.after && page.after(r.args);
  hydrateMedia($('#app'));
  if (focus) { const el = document.getElementById(focus.id); if (el) { el.focus(); try { el.setSelectionRange(focus.s, focus.e); } catch { } } }
}
function rerender() { if (!renderQueued) { renderQueued = true; requestAnimationFrame(render); } }
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

document.addEventListener('click', e => {
  const a = e.target.closest('[data-act]');
  if (!a || a.disabled) return;
  const fn = ACT[a.dataset.act];
  if (fn) { if (a.tagName !== 'INPUT') e.preventDefault(); fn(a, e); }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.bind) { setPath(FORM, t.dataset.bind, t.type === 'checkbox' ? t.checked : t.value); if (t.classList.contains('err')) t.classList.remove('err'); }
  if (t.dataset.oninput && ACT[t.dataset.oninput]) ACT[t.dataset.oninput](t, e);
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.bind && (t.type === 'radio' || t.type === 'checkbox' || t.tagName === 'SELECT')) setPath(FORM, t.dataset.bind, t.type === 'checkbox' ? t.checked : t.value);
  if (t.dataset.onchange && ACT[t.dataset.onchange]) ACT[t.dataset.onchange](t, e);
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-submit]');
  if (!f) return;
  e.preventDefault();
  ACT[f.dataset.submit] && ACT[f.dataset.submit](f, e);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset.enter && ACT[e.target.dataset.enter]) { e.preventDefault(); ACT[e.target.dataset.enter](e.target, e); }
});
/* drag & drop onto upload zones */
['dragover', 'dragenter'].forEach(ev => document.addEventListener(ev, e => { const d = e.target.closest && e.target.closest('.drop'); if (d) { e.preventDefault(); d.classList.add('over'); } }));
['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => {
  const d = e.target.closest && e.target.closest('.drop'); if (!d) return;
  e.preventDefault(); d.classList.remove('over');
  if (ev === 'drop' && e.dataTransfer?.files?.length) { const inp = d.querySelector('input[type=file]'); ACT[inp.dataset.onchange]?.(inp, e, Array.from(e.dataTransfer.files)); }
}));
function setPath(obj, path, val) { const k = path.split('.'); let o = obj; k.slice(0, -1).forEach(p => o = (o[p] = o[p] || {})); o[k[k.length - 1]] = val; }
function getPath(obj, path, d = '') { return path.split('.').reduce((o, p) => (o == null ? undefined : o[p]), obj) ?? d; }
const bindVal = path => esc(getPath(FORM, path, ''));
