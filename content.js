// Content script stub for retailer product pages.
//
// This is intentionally NOT wired up to live Tesco/Sainsbury's/Waitrose/
// Ocado markup yet — this whole project is a UI mockup for IOT6000. What's
// below documents exactly how the real version is meant to work, and
// `demo.html` in this folder shows what the badges it describes would look
// like on a static mock product grid.
//
// Real flow, once implemented:
//   1. Find product cards on the page (retailer-specific selectors).
//   2. For each card, read the product name + ingredients + "may contain"
//      text (usually behind a "details" expander that needs opening).
//   3. POST that, plus the saved profile from chrome.storage.local, to an
//      AI verdict endpoint — e.g. trusttag-coeliac-demo's /api/verdict, or
//      the real thing once it exists. NOT a local keyword match — the
//      whole point of this product is that the model does the reasoning.
//   4. Render a coloured badge + one-line reason on the card from the
//      response, the same shape AIVerdictCard renders on the web app.
//
// function checkProductCard(card) { ... }  // TODO: implement per retailer
// function injectBadge(card, verdict) { ... }  // TODO: implement

console.log(
  "[TrustTag Coeliac AI] content script loaded — mockup build, does not check products yet.",
);
