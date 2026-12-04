// Service worker.
//
// Relays a product's label text to the trained model server
// (trusttag-coeliac-model, on Render's free tier), then runs the hybrid gate
// (verdict.js) on the result, using the reference list (reference.js) and
// the profile saved locally by the popup.
//
// Privacy (story 11): the /predict request carries ingredient and trace
// text only. No product name, no profile, no diagnosis. The profile is read
// from chrome.storage.local and applied here, on the device.
//
// The fetch runs here rather than in content.js so it isn't subject to the
// retailer page's CORS policy. A background worker with the target in
// host_permissions isn't.
//
// Render's free tier sleeps after ~15 min idle and can take 20-30s to wake.
// The model is raced against a 4-second timeout, with a local reference-list
// check as the fallback (story 5).

importScripts("reference.js", "verdict.js");

const MODEL_BASE = "https://trusttag-coeliac-model.onrender.com";
const MODEL_ENDPOINT = `${MODEL_BASE}/predict`;
const REPORT_ENDPOINT = `${MODEL_BASE}/report`;
const MODEL_TIMEOUT_MS = 4000;
const PROFILE_KEY = "trusttag-coeliac-profile";

function loadProfile() {
  return new Promise((resolve) => {
    chrome.storage.local.get([PROFILE_KEY], (result) => resolve(result[PROFILE_KEY] || null));
  });
}

function callModel(label) {
  return new Promise((resolve) => {
    const controller = new AbortController();
    let settled = false;
    const finish = (data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(data);
    };

    const timeout = setTimeout(() => {
      controller.abort();
      finish(quickFallback(label));
    }, MODEL_TIMEOUT_MS);

    fetch(MODEL_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Label text only (story 11).
      body: JSON.stringify({ ingredients: label.ingredients, mayContain: label.traces }),
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`Model server responded ${res.status}`);
        return res.json();
      })
      .then(finish)
      .catch((error) => {
        if (!settled) console.warn("[TrustTag Coeliac AI] model request failed:", error);
        finish(quickFallback(label));
      });
  });
}

async function checkProduct({ ingredients, allergyText }) {
  const label = splitLabel(ingredients, allergyText);
  const [modelResult, profile] = await Promise.all([callModel(label), loadProfile()]);
  return { ...applyGate(modelResult, label, profile), label };
}

// Story 10. Sends the product text and the verdict for review. The profile
// is never included.
async function reportVerdict({ name, url, ingredients, allergyText, verdict, expected, comment }) {
  const res = await fetch(REPORT_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      url,
      ingredients,
      allergyText,
      verdict: {
        status: verdict.status,
        confidence: verdict.confidence,
        modelStatus: verdict.modelStatus,
        decidedBy: verdict.decidedBy,
        cause: verdict.cause,
        model: verdict.model,
        references: (verdict.references || []).map((r) => r.id),
      },
      expected,
      comment,
      extensionVersion: chrome.runtime.getManifest().version,
    }),
  });
  if (!res.ok) throw new Error(`Report endpoint responded ${res.status}`);
  return res.json();
}

chrome.runtime.onInstalled.addListener(() => {
  console.log("[TrustTag Coeliac AI] installed.");
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  // Fire-and-forget warm-up: wakes a sleeping Render instance as soon as a
  // retailer tab loads.
  if (message?.type === "WARM_UP") {
    fetch(`${MODEL_BASE}/health`).catch(() => {});
    return false;
  }

  if (message?.type === "CHECK_PRODUCT") {
    checkProduct(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true; // keep the channel open for the async sendResponse
  }

  if (message?.type === "REPORT_VERDICT") {
    reportVerdict(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  return false;
});
