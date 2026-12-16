# RUBIX ONLINE STORE

Shop blanks, shirt print requests and the print price list, plus an admin console.
Runs on GitHub Pages (or any static host) with your existing Firebase project `rubix-studios-print`.

## Files (upload all of them to the top of the repository)

```
index.html        page shell
store.css         all styles (no Tailwind needed)
store-core.js     config, Firebase, uploads, helpers   ← WhatsApp number, MoMo details etc. at the top
store-client.js   customer pages: shop, bag & checkout, shirt print, print list, My orders
store-admin.js    admin console
store-invoices.js admin invoices & clients (new)
firestore.rules   paste into Firebase → Firestore → Rules → Publish
storage.rules     paste into Firebase → Storage → Rules → Publish (only if Storage is enabled)
```

## One-time Firebase setup

1. **Firestore rules** – paste `firestore.rules` and click **Publish**. This version adds the
   admin-only `invoices`, `clients` and `invoiceMeta` collections used by Invoices — publish it, or
   saving invoices will say "Permission denied".
2. **Authorised domain** – Authentication → Settings → Authorised domains → add `yourname.github.io`.
3. **Google sign-in** – Authentication → Sign-in method → Google → enabled.
4. **First admin** – Firestore → `admins` collection → add a document whose ID is your Google
   email (e.g. `you@gmail.com`). Any field is fine. After that, add more admins from
   Admin → Settings.
5. **Storage (optional)** – Firebase Storage needs the paid Blaze plan for new projects. Without it
   the store saves uploaded files inside Firestore instead (split into 900 KB pieces), so uploads
   still work. With Storage enabled, paste `storage.rules` and publish.

## Opening the admin console

The admin console is hidden. Nothing about it shows on the site until you either **type rubix**
anywhere on the page (not inside a text box) or **tap the © in the footer five times**. You then sign
in with an admin Google account. Typing `#/admin` into the address bar on its own just returns to
the home page. The console stays unlocked until you sign out or close the browser tab.

## Sign-in

There is one sign-in on the whole site: the **Sign in with Google** button (top bar, My orders,
the order-placed screen and the admin gate). Customers never need to sign in to order.

## How orders flow

- Blanks: tap a product → pick a **colour** → enter quantities per **size** (a size run). The wholesale
  price and the 12-piece minimum count all sizes of the same style together. Set each product's colours
  (`Black #1C1C1C, Off-white #F2F0EA`) and sizes (`S, M, L, XL, XXL`) in Admin → Stock → Edit.

- Customers put blanks and print items in one bag, check out, upload artwork, and get a reference
  (`RBX-XXXXXX`). They then tap **Send order on WhatsApp**, so the message always opens.
- Shirt print requests (`SP-XXXXXX`) work the same way, with artwork uploads.
- **My orders** shows live status: for signed-in customers on any device, for guests on the device
  they ordered from, and for anyone who types in a reference.
- Admin → Shop orders: **Confirm** deducts stock (safely, even with two admins), then
  **On the way / Ready**, **Completed**, or **Cancel** (puts stock back if it was confirmed).
- Admin → Print jobs: change the status from the dropdown; download or delete artwork files.

## Keeping storage tidy

Admin → Client files lists every upload with its size and age. Filter by *older than 30/60/90 days*,
select, and delete in bulk. Admin → Settings can **auto-delete files** older than a chosen age
(runs whenever an admin opens the dashboard) and **delete old records** entirely.
Export orders, print jobs and the file list as CSV first if you want a record.

## Invoices & clients (admin)

- **Admin → Invoices**: totals (invoiced, paid, pending, overdue), search, sort, and filters for
  Draft · Sent · Partial · Paid · Overdue. Overdue is worked out automatically from the due date.
- **Create invoice**: pick a saved client or type a new one (it's saved as a client automatically),
  dates, line items, discount and VAT/tax. Numbers are given on first save: `INV-2026-0001`, `INV-2026-0002`…
- **From an order**: Shop orders and Print jobs have an **Invoice** button that fills an invoice from
  the order. Opening it again takes you to the same invoice.
- **Invoice page**: Mark as paid or record part-payments (MoMo / bank / cash), send or resend on
  WhatsApp, download a PDF (print → Save as PDF), copy the summary, edit, duplicate, delete. Every
  action is logged under Activity.
- **Admin → Clients**: totals invoiced and outstanding per client, their invoices, and quick "Invoice" / WhatsApp buttons.
- **Admin → Settings → Business profile & invoice defaults**: name, contact details, default VAT,
  payment terms, number prefix / next number and the payment details printed on invoices.

## Customer pages
Landing page, shop, print services, bag/checkout, shirt print, My orders and a new **Profile** page
(`#/profile`: sign-in, saved checkout details, order history). Phones get the Stitch bottom bar:
Home · Shop · Print · Orders · Profile.
