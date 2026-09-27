// Service worker stub.
//
// In the real product this would own the AI verdict cache (so the same
// product isn't re-checked by the model on every page load) and relay
// profile sync between the popup and the web app's session. For this
// mockup it does nothing yet — left in place so the manifest's
// background entry has somewhere real to point once that logic exists.

chrome.runtime.onInstalled.addListener(() => {
  console.log("[TrustTag Coeliac AI] installed — mockup build, no live checking yet.");
});
