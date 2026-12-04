# TrustTag Coeliac AI — browser companion

The Chrome extension for TrustTag Coeliac. Product pages and search-result
grids on **Tesco, Sainsbury's and Ocado** get a colour-coded verdict. The
trained model (`trusttag-coeliac-model`, deployed on Render) scores the
label, then a local hybrid gate applies reference rules, a confidence
threshold and the user's profile.

Tesco is tested against the live site. **Sainsbury's and Ocado use a
heading-based adapter that hasn't been tested against the live sites yet**
(see "What's not done").

## What's here

- `manifest.json` — MV3 manifest. Content script runs on Tesco,
  Sainsbury's, Waitrose and Ocado. Waitrose has no adapter yet.
- `popup.html` / `popup.js` — the profile popup: diagnosis status, trace
  sensitivity (strict / relaxed) and oats policy (certified GF only / any).
  Saved to `chrome.storage.local`, with a `localStorage` fallback so the
  file can be opened directly in a tab. Trace and oats settings now change
  the verdict. The free-text note is saved but not used yet.
- `reference.js` — the reference list (the "retrieval" stage). About 20
  entries, each with an ID: gluten sources (UK FIC Annex II cereals, malt,
  rusk, seitan…), safe derivatives (wheat glucose syrup, maltodextrin,
  Codex wheat starch, distilled malt vinegar), uncertified oats and
  certified GF oats. Plus the patterns that mark a sentence as trace
  wording ("may contain", "made in a factory that also handles…").
  Hand-curated, **not dietitian-reviewed**, and the UI says so.
- `verdict.js` — the hybrid gate, run in the background worker:
  1. Splits the label into declared ingredients and trace sentences
     (from the ingredients text and the retailer's allergy block).
  2. Matches both against `reference.js`.
  3. Gluten declared in the ingredients → **UNSAFE**. Gluten only in trace
     wording → **CAUTION** for a strict profile, not flagged for a relaxed
     one. Uncertified oats → **CAUTION** when the oats policy is
     "certified GF only".
  4. Otherwise the model decides, but **any model result under 55%
     confidence shows CAUTION** (`CONFIDENCE_THRESHOLD`). 55% was chosen on
     the 1,817-product test set: at 70%, a third of products and every
     fallback result showed CAUTION. The 60% fallback clears 55%, so it can
     show SAFE when the reference list finds nothing (22 of 969 gluten
     products slip through that way, vs 7 with the full model).
  Every verdict carries a prose `reason` naming the cause, the
  `references` that matched, who decided it (`reference-rule`, `profile`,
  `model` or `threshold`), and the model's own status and confidence.
- `background.js` — sends label text to
  `https://trusttag-coeliac-model.onrender.com/predict` with a 4-second
  timeout, falls back to a local reference-list check (`quickFallback`,
  60% confidence, its own model label), then runs the gate with the saved
  profile. **The request body is `{ ingredients, mayContain }` only.** No
  product name, profile or diagnosis leaves the device. Also handles the
  `WARM_UP` ping and `REPORT_VERDICT`, which posts to the model server's
  `/report` endpoint.
- `content.js` — one adapter per retailer:
  - **Tesco**: clicking the page's own Ingredients accordion
    (`#accordion-header-ingredients-panel`) reads the Ingredients and
    Allergy blocks from the panel.
  - **Sainsbury's / Ocado**: finds the section headed "Ingredients" (and
    "Allergy information") by its visible text, not class names, and runs
    as soon as it renders.
  - **Product page**: coloured border round the product photo, plus a
    banner with the reason, confidence, attended tokens, any profile notes,
    a collapsible list of reference entries retrieved, and a **"Wrong
    verdict? Report it"** control. A report sends the product name, URL,
    label text and verdict (never the profile) for review.
  - **Search grid**: up to 12 cards, checked one at a time in a hidden
    same-origin `<iframe>` (grids don't include ingredients), with a
    progress counter. Each card's tag tooltip shows the reason.
- `demo.html` — a static preview of the badge concept (kept as a visual
  reference).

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

- **Sainsbury's and Ocado aren't tested against the live sites.** Their
  adapter finds the "Ingredients" heading by text, which should survive
  markup changes, but grid card detection (`cardSelector` in `content.js`)
  and the product-image frame are best guesses until someone tries them on
  real pages. Waitrose has no adapter.
- **Grid highlighting is capped at the first 12 cards** on a search page,
  checked one at a time.
- **The reference list is small and not dietitian-reviewed.** It's the
  retrieval stage in miniature, not a verified allergen database.
- **Reports need the model server redeployed** with the new `/report`
  endpoint. Render's free-tier disk is wiped on redeploy, so reports also
  go to the Render logs (`[report] …` lines).
- The free-text profile note is saved but not used in verdicts.
