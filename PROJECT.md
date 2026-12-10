# JDHub: project overview

**Nigeria's graded trade platform.** Buy, sell and swap phones, accessories, gadgets and cars, with one grading
standard, inspection on everything, and escrow-protected payment. Live at https://jdhubplug.vercel.app/
(deployed from `main` by Vercel).

Signature line: *Trade with certainty.*

## Who it serves

| Audience | What they do |
| --- | --- |
| Buyers | Browse graded listings, save, compare, buy with Paystack, bank transfer or WhatsApp; track orders; review purchases |
| Sellers | Get an instant offer, book an inspection, accept the final offer, get paid (bank transfer, cash or swap credit) |
| Swappers | Trade in a device for credit towards a new one |
| Store team | Run the whole business from `/admin`: catalog, stock, orders, offers, trade-ins, customers, messages, legal |

## Features

### Storefront

- Home, shop and category pages with filters and sort; product pages with grade, specs, seller and buy box.
- Catalog of 212 graded listings built from 106 models (`lib/models.ts`) with Nigerian prices and real photos
  (Wikimedia Commons, stored on the site in `public/products/`, credited at `/credits`).
- Cart with fly-to-cart animation, checkout (hub pickup or delivery; Paystack, bank transfer or WhatsApp),
  order page with live status, courier and tracking number, order tracking by number and phone.
- Buyer protection: on the order page the buyer confirms the item arrived as described (escrow released) or
  reports a problem within the return window (escrow held until staff resolve it). Orders with no report complete
  automatically when the window closes.
- Passwordless accounts (one-time code by email or SMS); sign-in is required at checkout by default.
- Wishlist (synced to the account), compare up to 4 products, "notify me when it's back".
- Verified-purchase reviews (only after delivery).
- Offers with special links (`/o/{code}`) and usage limits.
- Sell estimator and swap planner; each request gets a status page (`/trade-in/{id}?t=…`).
- Trust page (escrow, grading, hubs), legal pages (Privacy, Terms, Returns & warranty, Cookies), cookie consent.

### Admin (`/admin`)

| Area | What it does |
| --- | --- |
| Dashboard | Sales, orders to act on, low stock (restockable items only), setup checklist, system health |
| Products, inventory | Edit listings and prices, photos, bulk import/export, stock adjustments |
| Offers & links | Create discounts with special links, limits and schedules; views, orders, paid uses and revenue |
| Stock alerts | Demand by model from "notify me" requests; send alerts |
| Orders | Status flow, payments, courier and tracking, refunds (card refunds through Paystack), notes, invoices, message history, Problems tab for buyer reports |
| Customers | Buyers by phone, shopper accounts, block / unblock |
| Requests | Sell/swap pipeline from lead to inspection, offer and payout; contact and vendor requests |
| Reviews | Moderate, reply, auto-publish toggle |
| Settings | Store details, delivery fees, hubs, bank details, checkout rules, backups, sign out everyone |
| Notifications | Per-event email/SMS toggles, template previews, test email, message log |
| Privacy & legal | Company details, return/warranty days, data requests, anonymise a customer |
| Staff, activity log | Owner/manager/support roles; every change is audited |

## Status (December 2026)

All features above are merged to `main`, live at https://jdhubplug.vercel.app/ and covered by CI (lint, types,
5 unit suites, 26 browser tests).

| Area | State |
| --- | --- |
| Storage | **Connected** to Supabase (project `glddwcetasdqvtsujppc`); the migration ran and the live site saves products, stock and orders there |
| Admin sign-in | **Working** (`ADMIN_EMAIL` / `ADMIN_PASSWORD` set in Vercel) |
| Customer sign-in | **Working**: codes by email from `JDHub <codes@jdhub.org>` (Resend; jdhub.org verified, DNS on Cloudflare) |
| Store email | `jdhub906@gmail.com`. Gmail reported this inbox as *inactive* (December 2026), so mail to it bounces; reactivate it and remove it from Resend's suppression list |
| Contact | WhatsApp and phone +234 916 321 6445 |
| Payments | Bank transfer and WhatsApp work; card payments need the Paystack keys |
| Photos | All 106 model photos stored on the site (`npm run photos:fetch`, or the "Fetch product photos" GitHub workflow) |

## Launch checklist (what's left)

1. **Store email:** reactivate jdhub906@gmail.com (or switch to an address that works) and unblock it in Resend.
2. **Security:** set `AUTH_SECRET` and `CRON_SECRET` if not already set; use a long admin password; rotate any
   key that was ever pasted in chat (Supabase service role, Resend).
3. **Domain:** point jdhub.org at Vercel (Vercel → Domains) and set `NEXT_PUBLIC_SITE_URL=https://jdhub.org`.
4. **Payments:** Paystack live keys (`PAYSTACK_SECRET_KEY`, `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`) and the webhook URL
   `https://<site>/api/paystack/webhook` (it also reports refund status).
5. **Store details** in Admin → Settings: bank details for transfers, real hubs and opening hours.
6. **Legal:** fill in Admin → Privacy & legal and have a Nigerian lawyer review the four legal pages (NDPA 2023).
7. **Optional:** Sentry and PostHog keys; Termii for SMS codes; Vercel Blob for admin photo uploads.
8. Check Admin → Dashboard → System health shows no problems; place a test order end to end.

## Still to do

- Real photos of each unit for sale (upload per product in the admin); listings use model photos today.
- Pay in instalments (deposit plan, or a provider such as CDcare or Carbon).
- A verification provider for IMEI/VIN checks (the Trust page only checks the format today).
- Accessibility audit with an automated scanner and real-device testing.
- Vendor (third-party seller) accounts: `/vendors` is an early-access sign-up only.
