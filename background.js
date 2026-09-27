// Service worker.
//
// Does one real thing: relays a product's ingredients to the trained
// model server (trusttag-coeliac-model, deployed on Render) and returns
// its verdict. Runs here rather than in content.js because a MV3
// background service worker with the target listed in host_permissions
// isn't subject to the page's CORS policy — a content script's fetch()
// would be, since it executes with the retailer page's own origin.

const MODEL_ENDPOINT = "https://trusttag-coeliac-model.onrender.com/predict";

chrome.runtime.onInstalled.addListener(() => {
  console.log("[TrustTag Coeliac AI] installed.");
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "CHECK_PRODUCT") return false;

  fetch(MODEL_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: message.name,
      ingredients: message.ingredients,
      mayContain: message.mayContain,
    }),
  })
    .then((res) => {
      if (!res.ok) throw new Error(`Model server responded ${res.status}`);
      return res.json();
    })
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => {
      // Render's free tier sleeps after inactivity — a cold start can take
      // ~30s and this fetch will time out well before that on a first hit.
      console.warn("[TrustTag Coeliac AI] model request failed:", error);
      sendResponse({ ok: false, error: String(error) });
    });

  return true; // keep the message channel open for the async sendResponse
});
