# TrustTag Coeliac AI — browser companion

The Chrome extension for TrustTag Coeliac. The popup is a mockup, but
**Tesco product pages are real** — `content.js` reads a product's actual
ingredients and asks the real trained model (`trusttag-coeliac-model`,
deployed on Render) for a verdict, live.

## What's here

- `manifest.json` — MV3 manifest, scoped to Tesco / Sainsbury's / Waitrose /
  Ocado product pages. Only Tesco is implemented.
- `popup.html` / `popup.js` — the profile popup. Deliberately **not** a
  17-checkbox allergen list — coeliac diagnosis status, trace sensitivity,
  and an oats policy, plus a free-text note, because the AI reads context
  rather than matching fixed fields. Saves to `chrome.storage.local` when
  loaded as an extension, and falls back to `localStorage` so the file can
  also just be opened directly in a browser tab. Not yet wired to the
  on-page check below — the model call doesn't use the saved profile yet.
- `background.js` — relays a product's ingredients to
  `https://trusttag-coeliac-model.onrender.com/predict` and returns the
  verdict. Runs in the background service worker rather than the content
  script specifically so it isn't subject to the retailer page's CORS
  policy (MV3 background workers with the target in `host_permissions`
  aren't).
- `content.js` — **the real integration, Tesco only.** Tesco's product
  page already puts the full ingredients text in the DOM behind the
  page's own "Ingredients" accordion
  (`#accordion-header-ingredients-panel` /
  `#accordion-panel-ingredients-panel` — found by inspecting a real
  product page, not guessed). Clicking that real, existing accordion is
  what triggers the check — not a fake button bolted onto the page. On
  click: extracts just the ingredients text (the panel also bundles
  Nutrition/Dietary/Allergy/Additives info under one container, which
  gets filtered out so the model sees only what it was trained on),
  sends it to the model, and shows the result two ways: a colour-coded
  border + "AI: Safe/Caution/Unsafe" tag around the product photo itself
  (visible immediately at the top of the page — the same highlighted-card
  look as the original TrustTag's search results, just applied to the one
  product a page is about instead of a whole grid), and a fuller
  reasoning banner under the ingredients text.
- `demo.html` — a static preview of the same badge concept applied to a
  search-results grid (not implemented — see "What's not done" below).

## Try it on Tesco

1. Go to `chrome://extensions`, enable **Developer mode**, click
   **Load unpacked**, and select this folder.
2. Visit any Tesco product page, e.g.
   [McVitie's Original Digestive 315g](https://www.tesco.com/groceries/en-GB/products/330751770).
3. Click **Ingredients** to expand it (the page's own control). The
   product photo gets a colour-coded border immediately, and a fuller
   TrustTag Coeliac AI banner appears underneath the ingredients text.

**After editing any file here, reload the extension** at
`chrome://extensions` (the refresh icon on its card) — Chrome loads an
unpacked extension's files once and doesn't notice disk changes until
you reload it or re-load the folder. A page refresh alone isn't enough.

The model server is on Render's free tier and sleeps after inactivity —
the first check after a while can take up to ~30 seconds; the banner
shows a "reading the ingredients…" state while it waits, and a friendly
retry message if the request times out first.

## What's not done

- **Only Tesco's product-page layout is implemented.** Sainsbury's,
  Waitrose and Ocado are in the manifest's `matches` for later, but each
  has different markup and none is wired up.
- **Only product pages, not search-result grids.** Tesco's search grid
  doesn't include ingredients text at all — only the product page does,
  behind that accordion. Badging every card on a search page would mean
  fetching each product's page in the background, which isn't
  implemented. `demo.html` shows what that would look like if it were.
- The popup's saved profile (diagnosis, trace sensitivity, oats policy)
  isn't sent to the model — the trained network takes ingredients text
  only, no profile input yet.
