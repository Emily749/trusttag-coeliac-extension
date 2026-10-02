# TrustTag Coeliac AI — browser companion

The Chrome extension for TrustTag Coeliac. The popup is a mockup, but
**Tesco is real** — both single product pages and search-result grids
get a live, colour-coded verdict from the real trained model
(`trusttag-coeliac-model`, deployed on Render).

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
  `https://trusttag-coeliac-model.onrender.com/predict`, with a 4-second
  timeout that falls back to a tiny local keyword check
  (`quickFallback`) if the model server doesn't answer in time. Runs in
  the background service worker rather than the content script so it
  isn't subject to the retailer page's CORS policy (MV3 background
  workers with the target in `host_permissions` aren't). Also handles a
  `WARM_UP` ping, fired as soon as any Tesco tab loads, that pokes the
  model server's `/health` endpoint to start waking it up before the
  user clicks anything.
- `content.js` — **the real integration, Tesco only**, in two modes:
  - **Product page**: clicking the page's own real "Ingredients"
    accordion (`#accordion-header-ingredients-panel` /
    `#accordion-panel-ingredients-panel` — found by inspecting a real
    product page, not guessed) extracts just the ingredients text (the
    panel also bundles Nutrition/Dietary/Allergy/Additives info under one
    container, filtered out so the model sees only what it was trained
    on) and shows the verdict as a colour-coded border around the
    product photo plus a fuller reasoning banner underneath.
  - **Search results grid**: highlights cards automatically on page
    load, the way the original TrustTag bordered its search results.
    Tesco's grid doesn't include ingredients text at all (confirmed: a
    plain `fetch()` of a product URL returns a 2.7KB client-rendered JS
    shell, nothing usable) — the only way to get it is to actually load
    each product page and let it render, same as a browser tab would. So
    each card's check opens its product URL in a hidden same-origin
    `<iframe>`, lets the real page hydrate, clicks its Ingredients
    accordion, reads the result, and tears the iframe down. **This is
    genuinely loading extra pages, not a free lookup** — capped at the
    first 12 cards and done one at a time (see "Why sequential, not
    parallel" below).
- `demo.html` — a static preview of the badge concept (superseded by the
  real grid highlighting above, kept as a lightweight visual reference).

## Try it on Tesco

1. Go to `chrome://extensions`, enable **Developer mode**, click
   **Load unpacked**, and select this folder.
2. Visit a search page, e.g.
   [tesco.com/groceries/en-GB/search?query=digestive biscuits](https://www.tesco.com/groceries/en-GB/search?query=digestive%20biscuits) —
   cards highlight one at a time over the next ~30-90 seconds (see
   timing below), with a small progress counter bottom-right.
3. Or visit a single product page, e.g.
   [McVitie's Original Digestive 315g](https://www.tesco.com/groceries/en-GB/products/330751770),
   and click **Ingredients** — the photo gets a colour-coded border
   immediately, and a fuller banner appears underneath the ingredients.

**After editing any file here, reload the extension** at
`chrome://extensions` (the refresh icon on its card) — Chrome loads an
unpacked extension's files once and doesn't notice disk changes until
you reload it or re-load the folder. A page refresh alone isn't enough.

## Why it was slow, and what changed

The first version waited however long the real model took, with no
timeout — and Render's free tier sleeps after ~15 minutes idle, so a
cold start could mean 20-30 seconds of nothing happening. `background.js`
now races the real model against a 4-second timeout and falls back to a
quick local keyword check if it doesn't answer in time, and a `WARM_UP`
ping on page load gives the server a head start on waking up. The
fallback is clearly labelled in its `model` field
(`trusttag-coeliac-quickcheck (local fallback — model server was slow to
respond)`) rather than silently pretending to be the real one.

## Why sequential, not parallel (grid highlighting)

Tested loading 3 hidden iframes at once: 2 of the 3 timed out —
resource contention from rendering multiple full single-page apps
simultaneously, not a network limit. One at a time is slower (roughly
5-8 seconds per card, so a full 12-card batch takes a minute or so) but
every card actually resolves instead of most of them silently failing.
This is a real, measured tradeoff, not a guess.

## What's not done

- **Only Tesco is implemented.** Sainsbury's, Waitrose and Ocado are in
  the manifest's `matches` for later, but each has different markup and
  none is wired up.
- **Grid highlighting is capped at the first 12 cards** on a search page,
  sequentially, to keep load times and resource usage reasonable — not
  every product on a long results list.
- The popup's saved profile (diagnosis, trace sensitivity, oats policy)
  isn't sent to the model — the trained network takes ingredients text
  only, no profile input yet.
