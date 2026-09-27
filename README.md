# TrustTag Coeliac AI — browser companion (mockup)

The Chrome extension mockup for TrustTag Coeliac. Loads unpacked so the
popup UI can be reviewed, but the on-page checking is a **stub** — see
`content.js`. This is a UI mockup for the IOT6000 project, not a working
product yet.

## What's here

- `manifest.json` — MV3 manifest, scoped to Tesco / Sainsbury's / Waitrose /
  Ocado product pages, same shape as the original TrustTag companion's
  manifest but retargeted at this product.
- `popup.html` / `popup.js` — the profile popup. Deliberately **not** a
  17-checkbox allergen list — coeliac diagnosis status, trace sensitivity,
  and an oats policy, plus a free-text note, because the AI reads context
  rather than matching fixed fields. Saves to `chrome.storage.local` when
  loaded as an extension, and falls back to `localStorage` so the file can
  also just be opened directly in a browser tab to look at.
- `background.js`, `content.js` — clearly-commented stubs. `content.js`
  shows exactly where it would call an AI verdict endpoint
  (`trusttag-coeliac-demo`'s `/api/verdict`, or the real thing later) for
  each product card on a retailer page; it does not actually run against
  live retailer markup yet.
- `demo.html` — a static preview of what the injected AI badges on a
  product grid are meant to look like, since there's no live integration
  to screenshot yet.

## Try it

**Load unpacked in Chrome** (`chrome://extensions` → Developer mode → Load
unpacked → select this folder) to see the real popup, or just open
`popup.html` / `demo.html` directly in a browser tab to preview the UI
without installing anything.
