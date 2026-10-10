// Content script — Tesco only, for now.
//
// Two modes, auto-detected by page shape:
//   1. Product page — triggered by the user clicking the page's own real
//      "Ingredients" accordion (#accordion-header-ingredients-panel).
//   2. Search results grid — highlights cards automatically, like the
//      original TrustTag's bordered search results. Tesco's grid itself
//      doesn't expose ingredients (confirmed: it's client-rendered, a
//      plain fetch() of a product URL returns a 2.7KB JS shell with no
//      ingredient text in it). What DOES work: a hidden same-origin
//      <iframe> actually loading each product page lets it render for
//      real — same as a browser tab would — so its ingredients can be
//      read back out. That's what runGridHighlighting() below does,
//      capped and rate-limited (see MAX_GRID_CARDS / CONCURRENCY) since
//      it's genuinely loading N real pages, not a free lookup.
//
// Sainsbury's, Waitrose and Ocado are in the manifest's matches for
// later, but have different markup and aren't implemented here.

const INGREDIENTS_BUTTON_ID = "accordion-header-ingredients-panel";
const INGREDIENTS_PANEL_ID = "accordion-panel-ingredients-panel";
const TITLE_SELECTOR = '[data-testid="pdp-product-title"], h1';
const PRODUCT_IMAGE_ID = "carousel__product-image";
const MAX_GRID_CARDS = 12; // politeness cap -- see README for why
// Tested at 3 concurrent iframes: 2 of 3 timed out, almost certainly
// resource contention from loading multiple full SPAs at once. Sequential
// is slower but actually reliable -- every card resolves instead of most
// of them silently failing.
const GRID_CONCURRENCY = 1;
const IFRAME_LOAD_TIMEOUT_MS = 12000;
const IFRAME_HYDRATE_DELAY_MS = 1800;

const VERDICT_STYLES = {
  SAFE: { bg: "#eaf6ee", border: "#2e7d51", text: "#1e4d33", label: "AI: Safe" },
  CAUTION: { bg: "#fdf3e2", border: "#b3801f", text: "#6b4d12", label: "AI: Caution" },
  UNSAFE: { bg: "#fbe9ec", border: "#c23b4f", text: "#7a2430", label: "AI: Unsafe" },
};

function injectStyles() {
  if (document.getElementById("trusttag-coeliac-styles")) return;
  const style = document.createElement("style");
  style.id = "trusttag-coeliac-styles";
  style.textContent = `
    .trusttag-banner {
      margin: 12px 0; padding: 14px 16px; border-radius: 10px; border: 1px solid;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px; line-height: 1.5;
    }
    .trusttag-banner__pill {
      display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700;
      text-transform: uppercase; letter-spacing: 0.03em; padding: 2px 8px; border-radius: 999px;
      margin-bottom: 6px;
    }
    .trusttag-banner__headline { font-weight: 600; margin: 4px 0; }
    .trusttag-banner__reasoning { margin: 6px 0 0; padding-left: 18px; }
    .trusttag-banner__footer { margin-top: 8px; font-size: 11px; opacity: 0.7; }
    .trusttag-dot {
      width: 6px; height: 6px; border-radius: 999px; background: currentColor;
      display: inline-block; animation: trusttag-pulse 1.1s ease-in-out infinite;
    }
    @keyframes trusttag-pulse { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }

    /* The highlighted-product-card look, same idea as the original
       TrustTag's bordered search-result cards. */
    .trusttag-frame {
      position: relative; border-radius: 16px; transition: box-shadow 0.25s ease;
      box-shadow: 0 0 0 4px transparent;
    }
    .trusttag-frame__tag {
      position: absolute; top: -10px; right: 12px; z-index: 5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em;
      padding: 4px 10px; border-radius: 999px; color: #fff;
      box-shadow: 0 1px 3px rgba(0,0,0,0.25);
    }
    .trusttag-progress {
      position: fixed; bottom: 16px; right: 16px; z-index: 2147483647;
      background: #10150f; color: #f2f4ee; border: 1px solid #1d2419;
      border-radius: 10px; padding: 10px 14px; font-size: 12px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      box-shadow: 0 4px 16px rgba(0,0,0,0.3); display: flex; align-items: center; gap: 8px;
    }
  `;
  document.head.appendChild(style);
}

function renderLoading(banner) {
  banner.style.background = "#f1efe4";
  banner.style.borderColor = "#ddd6bf";
  banner.style.color = "#201d14";
  banner.innerHTML = `
    <span class="trusttag-banner__pill" style="background:rgba(106,86,201,0.15); color:#4a3f85;">
      <span class="trusttag-dot"></span> TrustTag Coeliac AI
    </span>
    <div class="trusttag-banner__headline">Reading the ingredients…</div>
    <div style="font-size:12px; opacity:0.75;">
      Usually under a second — falls back to a quick local check if the model server is slow to wake up.
    </div>
  `;
}

function renderResult(banner, result) {
  const style = VERDICT_STYLES[result.status] || VERDICT_STYLES.CAUTION;
  banner.style.background = style.bg;
  banner.style.borderColor = style.border;
  banner.style.color = style.text;
  const tokens = (result.top_tokens || []).join(", ");
  banner.innerHTML = `
    <span class="trusttag-banner__pill" style="background:${style.border}; color:#fff;">
      ${style.label}
    </span>
    <div class="trusttag-banner__headline">
      ${result.confidence}% confidence — ${result.model.includes("fallback") ? "quick local check" : "trained neural net"}, not a keyword match.
    </div>
    <ul class="trusttag-banner__reasoning">
      ${tokens ? `<li>Ingredient tokens the model attended to most: ${tokens}.</li>` : ""}
      <li>Coeliac only — this isn't checking any other allergen.</li>
    </ul>
    <div class="trusttag-banner__footer">
      ${result.model} · always check the physical label too.
    </div>
  `;
}

function renderError(banner) {
  banner.style.background = "#f1efe4";
  banner.style.borderColor = "#ddd6bf";
  banner.style.color = "#201d14";
  banner.innerHTML = `
    <span class="trusttag-banner__pill" style="background:#ddd6bf; color:#201d14;">
      TrustTag Coeliac AI
    </span>
    <div class="trusttag-banner__headline">Couldn't read the ingredients.</div>
    <div style="font-size:12px; opacity:0.75;">Try again, or check the label directly.</div>
  `;
}

function getProductName() {
  const el = document.querySelector(TITLE_SELECTOR);
  return el ? el.textContent.trim() : document.title;
}

// The accordion panel bundles Ingredients + Nutrition information +
// Dietary information + Allergy Information + Additives all under one
// container — feeding all of that to the model would be noisy input it
// never saw in training. Isolate just the element directly under the
// "Ingredients" sub-heading, both for its text and as the banner's anchor.
function getIngredientsBlock(panel) {
  const heading = [...panel.querySelectorAll("h2, h3, h4")].find(
    (el) => el.textContent.trim() === "Ingredients",
  );
  return heading?.nextElementSibling || null;
}

// Walks up from an element to the smallest ancestor that's purely an
// image wrapper (same bounding box as the image itself) — structural,
// not class-name-based, so it survives Tesco's hashed CSS classes
// churning across deploys.
function growToWrapper(startEl) {
  let el = startEl;
  const targetRect = startEl.getBoundingClientRect();
  while (
    el.parentElement &&
    Math.abs(el.parentElement.getBoundingClientRect().width - targetRect.width) < 2
  ) {
    el = el.parentElement;
  }
  return el;
}

function setFrame(frame, state) {
  if (!frame) return;
  frame.classList.add("trusttag-frame");
  frame.querySelectorAll(":scope > .trusttag-frame__tag").forEach((el) => el.remove());

  const tag = document.createElement("span");
  tag.className = "trusttag-frame__tag";

  if (state === "loading") {
    frame.style.boxShadow = "0 0 0 4px rgba(106,86,201,0.35)";
    tag.style.background = "#6a56c9";
    tag.textContent = "Checking…";
  } else if (state) {
    const style = VERDICT_STYLES[state] || VERDICT_STYLES.CAUTION;
    frame.style.boxShadow = `0 0 0 4px ${style.border}`;
    tag.style.background = style.border;
    tag.textContent = style.label;
  } else {
    frame.style.boxShadow = "0 0 0 4px transparent";
    return;
  }
  frame.appendChild(tag);
}

function checkProduct(name, ingredients, mayContain) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: "CHECK_PRODUCT", name, ingredients, mayContain },
      (response) => resolve(chrome.runtime.lastError || !response?.ok ? null : response.data),
    );
  });
}

// ---- Product page -----------------------------------------------------

function isProductPage() {
  return !!document.getElementById(INGREDIENTS_BUTTON_ID);
}

function setUpProductPage() {
  const button = document.getElementById(INGREDIENTS_BUTTON_ID);
  const panel = document.getElementById(INGREDIENTS_PANEL_ID);
  if (!button || !panel) return;

  injectStyles();
  const img = document.getElementById(PRODUCT_IMAGE_ID);
  const frame = img ? growToWrapper(img.closest("picture") || img) : null;
  let checked = false;

  button.addEventListener("click", () => {
    if (checked) return;
    checked = true;

    setFrame(frame, "loading");
    const banner = document.createElement("div");
    banner.className = "trusttag-banner";
    renderLoading(banner);

    // Panel content renders asynchronously on expand; give it a moment.
    setTimeout(async () => {
      const block = getIngredientsBlock(panel);
      const ingredients = block?.textContent?.trim() || "";
      (block || panel).insertAdjacentElement("afterend", banner);

      if (!ingredients) {
        renderError(banner);
        setFrame(frame, null);
        return;
      }

      const result = await checkProduct(getProductName(), ingredients, "");
      if (!result) {
        renderError(banner);
        setFrame(frame, null);
        return;
      }
      renderResult(banner, result);
      setFrame(frame, result.status);
    }, 200);
  });
}

// ---- Search results grid -----------------------------------------------

function getGridCards() {
  const seen = new Set();
  const cards = [];
  document.querySelectorAll("li[data-testid]").forEach((li) => {
    const testId = li.getAttribute("data-testid");
    if (!/^\d+$/.test(testId) || seen.has(testId)) return;
    const link = li.querySelector('a[href*="/products/"]');
    if (!link) return;
    seen.add(testId);
    cards.push({ id: testId, element: li, url: link.href, name: link.textContent.trim() });
  });
  return cards;
}

function isGridPage() {
  return !isProductPage() && getGridCards().length >= 3;
}

// Tesco's search grid doesn't include ingredients text (it's client-
// rendered and never fetches that field for a listing view) -- so the
// only way to get it is to actually load the product page and let it
// render, same as a browser tab would. A hidden same-origin iframe does
// exactly that; it's not a free lookup, which is why this is
// concurrency-limited and capped at MAX_GRID_CARDS rather than run
// against every card on the page.
function fetchIngredientsViaIframe(url) {
  return new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.style.cssText =
      "position:fixed; top:-9999px; left:-9999px; width:800px; height:1400px; opacity:0; pointer-events:none;";
    iframe.src = url;

    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      iframe.remove();
      resolve(result);
    };

    const timeout = setTimeout(() => finish(null), IFRAME_LOAD_TIMEOUT_MS);

    iframe.addEventListener("load", async () => {
      await new Promise((r) => setTimeout(r, IFRAME_HYDRATE_DELAY_MS));
      try {
        const doc = iframe.contentDocument;
        const btn = doc?.getElementById(INGREDIENTS_BUTTON_ID);
        const panel = doc?.getElementById(INGREDIENTS_PANEL_ID);
        if (!btn || !panel) {
          clearTimeout(timeout);
          finish(null);
          return;
        }
        btn.click();
        await new Promise((r) => setTimeout(r, 400));
        const block = getIngredientsBlock(panel);
        clearTimeout(timeout);
        finish(block?.textContent?.trim() || null);
      } catch {
        clearTimeout(timeout);
        finish(null);
      }
    });

    document.body.appendChild(iframe);
  });
}

function createProgressWidget(total) {
  const el = document.createElement("div");
  el.className = "trusttag-progress";
  el.innerHTML = `<span class="trusttag-dot" style="color:#6a56c9;"></span><span>TrustTag Coeliac AI: checking 0/${total}…</span>`;
  document.body.appendChild(el);
  return el;
}

function updateProgressWidget(el, done, total, finished) {
  const span = el.querySelector("span:last-child");
  if (finished) {
    el.querySelector(".trusttag-dot")?.remove();
    span.textContent = `TrustTag Coeliac AI: ${total} checked`;
    setTimeout(() => el.remove(), 4000);
  } else {
    span.textContent = `TrustTag Coeliac AI: checking ${done}/${total}…`;
  }
}

async function runGridHighlighting() {
  const allCards = getGridCards();
  const cards = allCards.slice(0, MAX_GRID_CARDS);
  if (!cards.length) return;

  injectStyles();
  const progress = createProgressWidget(cards.length);
  if (allCards.length > cards.length) {
    progress.title = `Only checking the first ${cards.length} of ${allCards.length} visible products, to keep this from loading too many pages at once.`;
  }

  let nextIndex = 0;
  let completedCount = 0;

  async function worker() {
    while (nextIndex < cards.length) {
      const card = cards[nextIndex++];
      const frame = growToWrapper(card.element);
      setFrame(frame, "loading");

      const ingredients = await fetchIngredientsViaIframe(card.url);
      const result = ingredients ? await checkProduct(card.name, ingredients, "") : null;
      setFrame(frame, result?.status || null);

      completedCount++;
      updateProgressWidget(progress, completedCount, cards.length, completedCount === cards.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(GRID_CONCURRENCY, cards.length) }, worker));
}

// ---- Entry point ---------------------------------------------------------

function setUp() {
  chrome.runtime.sendMessage({ type: "WARM_UP" }, () => void chrome.runtime.lastError);

  if (isProductPage()) {
    setUpProductPage();
  } else if (isGridPage()) {
    injectStyles();
    runGridHighlighting();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", setUp);
} else {
  setUp();
}
