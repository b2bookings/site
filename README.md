# B2 Bookings site

Static site. No build step. Single page (previously a multi-page site with a
chooser, cold-call, direct-mail, and about page — replaced 2026-09 with a
one-page site focused entirely on the cold-calling offering).

## Files
- `index.html` — the whole site: nav, hero, method, unit-economics calculator, proof, booking CTA, footer
- `support.js` — runtime that renders the page
- `_ds/b2-bookings-design-system-4e1b02b7-c4a7-4a19-845f-3e44248a64b9/` — design-system tokens, stylesheet, and compiled component bundle
- `.nojekyll` — required so GitHub Pages serves the `_ds` folder (Jekyll ignores underscore-prefixed dirs)
- `build_standalone.py` — bundles `index.html` + `support.js` + the `_ds` CSS/JS (+ any `uploads/` images) into one self-contained `index.standalone.html` for manual upload when direct git push isn't available. React, ReactDOM, Babel-standalone, and Google Fonts stay as CDN references.

## Client portals
Password-protected client reports, e.g. `/hoplite/`. Not linked from the site and marked `noindex`.

- `portal/` — shared page code: `portal.js` (login + report), `portal.css`, `crypto.js` (encryption, shared with the Node tools).
- `<client>/index.html` — the client's page. `<client>/keys.json` holds the portal's public key and its private key encrypted with the client's password.
- `<client>/data.enc.json` — encrypted report data as of the last deploy (fallback).
- The live data is on the `portal-data` branch at `<client>/data.enc.json`. The page reads it from raw.githubusercontent.com, so refreshes don't need a site deploy (`vercel.json` turns off deploys for that branch).

This repo is public: **never commit a client's plain `data.json`**. Only the encrypted file goes in.

Refreshing data (what the scheduled routine does): `node tools/portal-encrypt.mjs hoplite/keys.json /path/outside/repo/data.json hoplite/data.enc.json`, then commit the result to `portal-data`. Encrypting needs only the public key, not the password.

New client or new password: `PORTAL_PASSWORD='...' node tools/portal-keygen.mjs <client>/keys.json`, then re-encrypt the current data. Passwords can't be recovered from the repo, only replaced.

## Rep earnings portal
`/earnings/` shows each contractor rep what they've earned: $40 per qualified conversation ($30 before Dec 8, 2026), plus $30 per hour of dial time from Nov 27, 2026. Each rep has their own password, key file (`earnings/keys/<id>.json`) and encrypted data; `earnings/reps.json` lists the ids only. The password a rep types is tried against each key, so it opens only their own numbers.

- `tools/earnings-build.mjs` turns a rep's Nooks dialer calls plus the Hoplite portal data (qualified conversations) into the rep's earnings JSON. Dial sessions run from first call to the end of the last call; a 20+ minute gap starts a new one.
- Admin: the owner's password opens `earnings/keys/admin.json`, a vault holding every rep's key (sealed with that password), and shows a switcher between reps. Rebuild it with `tools/earnings-admin-vault.mjs` after adding a rep or changing the admin password.
- Live data is on the `portal-data` branch at `earnings/<id>.enc.json`; `earnings/data/` is the fallback copy from the last deploy.
- Pay: $40 per qualified conversation from Dec 8 ($30 before; `--rate-qualified-new`/`--rate-qualified-from`), $30/h dial time from Nov 27, $100 per held meeting. Held meetings are marked in `earnings/held.json` (portal id, date and a hash of the company only; no names, since the repo is public).
- Paychecks: every other Friday from Dec 4, 2026, each covering the two weeks ending the Sunday before; the first covers everything through Nov 29. The headline number is the next paycheck.
- Payments already made through Gusto are encrypted per rep in `<id>.payments.enc.json` ([{date, amount}]); payments dated before the first payday come off the first check.
- The "Website portals refresh" routine (created from Claude Code) rebuilds and pushes this, plus the Hoplite portal data, every two hours on weekdays.

## Hosting on GitHub Pages
1. Push this repo (contents already at the repo root).
2. Settings -> Pages -> Source: "Deploy from a branch", branch `main`, folder `/ (root)`.
3. Wait a minute, then open the URL Pages gives you.

Works the same on Netlify, Vercel, or Cloudflare Pages: drag the folder in, no build command, output directory = root.

## Notes
- React and Babel load from unpkg.com at runtime, so the site needs internet access.
- Single page, in-page anchors only (`#method`, `#numbers`, `#proof`, `#book`) with a 64px sticky-nav scroll offset — no server rewrite rules needed.
- Booking: every "Book a call" link goes to `/book`, which embeds the Google Calendar appointment page (`https://calendar.app.google/xM8bMzmffmTnHpwY9`). The hero sticker ("Have Chase cold call you") keeps its own calendar link.

## Original design source
Design handoff bundles (chat transcripts, editable `.dc.html` source, and design-system files each export was generated from) are preserved for reference:
- `project/` and `chats/` — the original multi-page chooser/cold-call/direct-mail/about site (Industry design system).
- `design-handoff-2026-09/` — the current single-page rebuild (B2 Bookings design system).
