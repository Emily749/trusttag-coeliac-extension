// Service worker.
//
// Relays a product's ingredients to the trained model server
// (trusttag-coeliac-model, on Render's free tier) and returns its verdict.
// Runs here rather than in content.js so it isn't subject to the page's
// CORS policy — a content script's fetch() would be, since it executes
// with the retailer page's own origin; a background worker with the
// target in host_permissions isn't.
//
// Render's free tier sleeps after ~15 min idle and can take 20-30s to
// wake back up. The first version of this just waited however long that
// took, which made the whole extension feel broken after any gap in use.
// Now it races the real model against a short timeout and falls back to
// a local heuristic — same resilience pattern trusttag-coeliac-demo's
// /api/verdict route already uses, applied here too.

const MODEL_ENDPOINT = "https://trusttag-coeliac-model.onrender.com/predict";
const MODEL_TIMEOUT_MS = 4000;

const GLUTEN_TERMS = [
  "wheat", "barley", "rye", "malt", "spelt", "kamut", "triticale",
  "semolina", "couscous", "seitan", "brewer's yeast", "brewers yeast",
];

function quickFallback(ingredients, mayContain) {
  const text = `${ingredients} ${mayContain || ""}`.toLowerCase();
  const hit = GLUTEN_TERMS.find((term) => text.includes(term));
  const certifiedGF = /certified gluten[- ]free|gluten[- ]free certified/.test(text);

  let status = "SAFE";
  if (hit && !certifiedGF) status = "UNSAFE";
  else if (/oat/.test(text) && !certifiedGF) status = "CAUTION";

  return {
    status,
    confidence: 60,
    top_tokens: hit ? [hit] : [],
    probabilities: { SAFE: 0, CAUTION: 0, UNSAFE: 0 },
    model: "trusttag-coeliac-quickcheck (local fallback — model server was slow to respond)",
  };
}

function checkProduct({ name, ingredients, mayContain }) {
  return new Promise((resolve) => {
    const controller = new AbortController();
    let settled = false;

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      controller.abort();
      resolve(quickFallback(ingredients, mayContain));
    }, MODEL_TIMEOUT_MS);

    fetch(MODEL_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, ingredients, mayContain }),
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`Model server responded ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve(data);
      })
      .catch((error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        console.warn("[TrustTag Coeliac AI] model request failed:", error);
        resolve(quickFallback(ingredients, mayContain));
      });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  console.log("[TrustTag Coeliac AI] installed.");
});

// Fire-and-forget warm-up: wakes a sleeping Render instance as soon as a
// Tesco tab loads, so by the time the user actually clicks something the
// server has a head start on being awake. Doesn't block anything.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "WARM_UP") {
    fetch(MODEL_ENDPOINT.replace("/predict", "/health")).catch(() => {});
    return false;
  }

  if (message?.type !== "CHECK_PRODUCT") return false;
  checkProduct(message).then((data) => sendResponse({ ok: true, data }));
  return true; // keep the message channel open for the async sendResponse
});
