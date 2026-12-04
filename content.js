// Content script for Tesco, Sainsbury's and Ocado (story 9).
//
// Two modes, auto-detected by page shape:
//   1. Product page: reads the ingredients (and the allergy/"may contain"
//      block, if the retailer shows it separately), asks the background
//      worker for a verdict, and shows a coloured frame round the product
//      photo plus a banner with the reason.
//      - Tesco: runs when the user opens the page's own Ingredients accordion.
//      - Sainsbury's / Ocado: runs as soon as the ingredients render.
//   2. Search results grid: marks up to MAX_GRID_CARDS cards. Retailer grids
//      don't include ingredients, so each card's product page loads in a
//      hidden same-origin <iframe>, one at a time (see README for why).
//
// Waitrose is in the manifest's matches but has no adapter yet.
//
// The banner shows the gate's prose reason (story 3), confidence and
// attended tokens (story 2), the reference entries matched (story 12), and
// a report control (story 10).

const MAX_GRID_CARDS = 12; // politeness cap, see README
// Tested at 3 concurrent iframes: 2 of 3 timed out (resource contention
// from loading several full SPAs at once). One at a time is reliable.
const GRID_CONCURRENCY = 1;
const IFRAME_LOAD_TIMEOUT_MS = 15000;
const IFRAME_HYDRATE_DELAY_MS = 1800;
const PRODUCT_PAGE_WAIT_MS = 15000;

const VERDICT_STYLES = {
  SAFE: { bg: "#eaf6ee", border: "#2e7d51", text: "#1e4d33", label: "AI: Safe" },
  CAUTION: { bg: "#fdf3e2", border: "#b3801f", text: "#6b4d12", label: "AI: Caution" },
  UNSAFE: { bg: "#fbe9ec", border: "#c23b4f", text: "#7a2430", label: "AI: Unsafe" },
};

const DECIDED_BY_LABEL = {
  "reference-rule": "reference rule",
  profile: "your profile",
  model: "trained model",
  threshold: "confidence gate",
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Text extraction helpers ---------------------------------------------

const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6, dt, strong, b, summary, button, [role='heading']";

function normalise(text) {
  return (text || "").replace(/\s+/g, " ").trim();
}

function isHeadingLike(el) {
  return el.matches?.(HEADING_SELECTOR) || !!el.querySelector?.(":scope > h2, :scope > h3, :scope > h4");
}

// Finds a section by its heading text and returns { text, anchor }. Works
// off the visible heading wording rather than class names, so it survives
// retailers' hashed CSS classes changing between deploys.
function findSection(root, headingRe) {
  const heading = [...root.querySelectorAll(HEADING_SELECTOR)].find((el) =>
    headingRe.test(normalise(el.textContent)),
  );
  if (!heading) return null;

  // Content usually follows the heading as siblings. If the heading sits
  // alone in a wrapper, use the wrapper's siblings instead.
  let start = heading;
  while (!start.nextElementSibling && start.parentElement && start.parentElement !== root) {
    start = start.parentElement;
  }

  const parts = [];
  let anchor = null;
  for (let el = start.nextElementSibling; el && parts.length < 6; el = el.nextElementSibling) {
    if (isHeadingLike(el) && parts.length) break;
    const text = normalise(el.textContent);
    if (text) {
      parts.push(text);
      anchor = el;
    }
  }
  // Inline form, e.g. "<p><strong>Ingredients:</strong> Wheat flour…</p>".
  if (!parts.length && heading.parentElement) {
    const text = normalise(heading.parentElement.textContent).replace(headingRe, "").trim();
    if (text.length > 3) return { text, anchor: heading.parentElement };
  }
  return parts.length ? { text: parts.join(" "), anchor } : null;
}

const INGREDIENTS_HEADING = /^ingredients:?$/i;
const ALLERGY_HEADING = /^(allergy|allergen)\s*(information|advice|info)?:?$|^allergens:?$|^may contain:?$/i;

function genericExtract(doc) {
  const ingredients = findSection(doc, INGREDIENTS_HEADING);
  if (!ingredients) return null;
  const allergy = findSection(doc, ALLERGY_HEADING);
  return { ingredients: ingredients.text, allergyText: allergy?.text || "", anchor: ingredients.anchor };
}

// Walks up from an element to the largest ancestor with the same width as
// the element itself. Structural, so it doesn't depend on class names.
function growToWrapper(startEl) {
  let el = startEl;
  const targetRect = startEl.getBoundingClientRect();
  while (
    el.parentElement &&
    el.parentElement !== document.body &&
    Math.abs(el.parentElement.getBoundingClientRect().width - targetRect.width) < 2
  ) {
    el = el.parentElement;
  }
  return el;
}

function largestImage(doc) {
  let best = null;
  let bestArea = 0;
  doc.querySelectorAll("main img, img").forEach((img) => {
    const r = img.getBoundingClientRect();
    const area = r.width * r.height;
    if (r.width >= 150 && area > bestArea) {
      best = img;
      bestArea = area;
    }
  });
  return best;
}

// ---- Retailer adapters -----------------------------------------------------

const TESCO = {
  name: "Tesco",
  ingredientsButtonId: "accordion-header-ingredients-panel",
  ingredientsPanelId: "accordion-panel-ingredients-panel",

  isProductPage(doc = document) {
    return !!doc.getElementById(this.ingredientsButtonId);
  },
  productName(doc = document) {
    const el = doc.querySelector('[data-testid="pdp-product-title"], h1');
    return el ? normalise(el.textContent) : doc.title;
  },
  productImage(doc = document) {
    const img = doc.getElementById("carousel__product-image");
    return img ? img.closest("picture") || img : null;
  },
  // The accordion panel bundles Ingredients, Nutrition, Dietary, Allergy
  // and Additives under one container. Only the Ingredients block and the
  // Allergy block are kept, so the model sees what it was trained on.
  extract(doc = document) {
    const panel = doc.getElementById(this.ingredientsPanelId);
    if (!panel) return null;
    const ingredients = findSection(panel, INGREDIENTS_HEADING);
    if (!ingredients) return null;
    const allergy = findSection(panel, ALLERGY_HEADING);
    return { ingredients: ingredients.text, allergyText: allergy?.text || "", anchor: ingredients.anchor };
  },
  // Product page trigger: the page's own Ingredients accordion.
  onReady(callback) {
    const button = document.getElementById(this.ingredientsButtonId);
    if (!button) return;
    let fired = false;
    button.addEventListener("click", () => {
      if (fired) return;
      fired = true;
      callback({ delayMs: 200 });
    });
  },
  async openInFrame(doc) {
    const btn = doc.getElementById(this.ingredientsButtonId);
    if (!btn) return false;
    btn.click();
    await wait(400);
    return true;
  },
  gridCards() {
    const seen = new Set();
    const cards = [];
    document.querySelectorAll("li[data-testid]").forEach((li) => {
      const testId = li.getAttribute("data-testid");
      if (!/^\d+$/.test(testId) || seen.has(testId)) return;
      const link = li.querySelector('a[href*="/products/"]');
      if (!link) return;
      seen.add(testId);
      cards.push({ element: li, url: link.href, name: normalise(link.textContent) });
    });
    return cards;
  },
};

// Sainsbury's and Ocado share one heading-based adapter; only URL shapes differ.
function makeGenericAdapter({ name, productPath, cardSelector }) {
  return {
    name,
    isProductPage() {
      return productPath.test(location.pathname);
    },
    productName(doc = document) {
      const el = doc.querySelector("h1");
      return el ? normalise(el.textContent) : doc.title;
    },
    productImage(doc = document) {
      return largestImage(doc);
    },
    extract(doc = document) {
      return genericExtract(doc);
    },
    // Product page trigger: as soon as an Ingredients section renders.
    onReady(callback) {
      const started = Date.now();
      const tick = () => {
        if (genericExtract(document)) return callback({ delayMs: 0 });
        if (Date.now() - started < PRODUCT_PAGE_WAIT_MS) setTimeout(tick, 500);
      };
      tick();
    },
    async openInFrame(doc) {
      // Expand a collapsed "Ingredients" / "Product information" section if there is one.
      const toggle = [...doc.querySelectorAll("button, summary, [role='button']")].find((el) =>
        /^(ingredients|product information|product details)$/i.test(normalise(el.textContent)),
      );
      if (toggle && toggle.getAttribute("aria-expanded") !== "true") {
        toggle.click();
        await wait(400);
      }
      return true;
    },
    gridCards() {
      const seen = new Set();
      const cards = [];
      document.querySelectorAll("a[href]").forEach((link) => {
        let url;
        try {
          url = new URL(link.href, location.href);
        } catch {
          return;
        }
        if (url.origin !== location.origin || !productPath.test(url.pathname)) return;
        const key = url.pathname;
        if (seen.has(key)) return;
        const element = link.closest(cardSelector);
        if (!element) return;
        seen.add(key);
        const title = element.querySelector("h2, h3, h4, [data-test-id*='title'], [class*='title']");
        cards.push({ element, url: url.href, name: normalise((title || link).textContent) });
      });
      return cards;
    },
  };
}

const SAINSBURYS = makeGenericAdapter({
  name: "Sainsbury's",
  productPath: /^\/(?:gol-ui\/product|shop\/gb\/groceries\/product)\//,
  cardSelector: "li, article, [data-testid*='product'], [class*='product-tile'], [class*='pt-grid-item']",
});

const OCADO = makeGenericAdapter({
  name: "Ocado",
  productPath: /^\/products\//,
  cardSelector: "li, article, [data-test*='product'], [data-testid*='product'], [class*='product-card'], [class*='fop']",
});

function pickAdapter() {
  const host = location.hostname;
  if (host.endsWith("tesco.com")) return TESCO;
  if (host.endsWith("sainsburys.co.uk")) return SAINSBURYS;
  if (host.endsWith("ocado.com")) return OCADO;
  return null;
}

// ---- Styles and rendering ------------------------------------------------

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
    .trusttag-banner__meta { font-size: 12px; opacity: 0.85; margin: 2px 0 0; }
    .trusttag-banner__reasoning { margin: 6px 0 0; padding-left: 18px; }
    .trusttag-banner details { margin-top: 8px; font-size: 12px; }
    .trusttag-banner summary { cursor: pointer; font-weight: 600; }
    .trusttag-banner__refs { margin: 6px 0 0; padding-left: 18px; }
    .trusttag-banner__refs code { font-size: 11px; background: rgba(0,0,0,0.06); padding: 0 4px; border-radius: 4px; }
    .trusttag-banner__footer { margin-top: 8px; font-size: 11px; opacity: 0.7; }
    .trusttag-report { margin-top: 8px; font-size: 12px; }
    .trusttag-report button, .trusttag-report select, .trusttag-report input {
      font: inherit; font-size: 12px; border-radius: 6px; border: 1px solid rgba(0,0,0,0.25);
      padding: 3px 8px; background: #fff; color: #201d14;
    }
    .trusttag-report__link { background: none !important; border: none !important; padding: 0 !important;
      text-decoration: underline; cursor: pointer; color: inherit !important; }
    .trusttag-report__form { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 6px; }
    .trusttag-report__form input { flex: 1 1 160px; }
    .trusttag-dot {
      width: 6px; height: 6px; border-radius: 999px; background: currentColor;
      display: inline-block; animation: trusttag-pulse 1.1s ease-in-out infinite;
    }
    @keyframes trusttag-pulse { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }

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
      Usually under a second. Falls back to a quick local check if the model server is slow to wake up.
    </div>
  `;
}

function referencesHtml(result) {
  const refs = result.references || [];
  const rows = refs.length
    ? refs
        .map(
          (r) => `<li><code>${esc(r.id)}</code> ${esc(r.term)}: matched “${esc(r.matched.join("”, “"))}” in ${
            r.where === "trace" ? "trace wording" : "ingredients"
          }. <span style="opacity:0.75">${esc(r.note)}</span></li>`,
        )
        .join("")
    : "<li>No reference entries matched.</li>";
  return `
    <details>
      <summary>Reference entries retrieved (${refs.length})</summary>
      <ul class="trusttag-banner__refs">${rows}</ul>
      <div class="trusttag-banner__footer">${esc(result.referenceSource)}</div>
    </details>
  `;
}

function renderResult(banner, result, product) {
  const style = VERDICT_STYLES[result.status] || VERDICT_STYLES.CAUTION;
  banner.style.background = style.bg;
  banner.style.borderColor = style.border;
  banner.style.color = style.text;

  const tokens = (result.top_tokens || []).join(", ");
  const engine = result.fallback ? "quick local check (fallback)" : "trained neural net";
  const notes = (result.notes || []).map((n) => `<li>${esc(n)}</li>`).join("");

  banner.innerHTML = `
    <span class="trusttag-banner__pill" style="background:${style.border}; color:#fff;">${style.label}</span>
    <div class="trusttag-banner__headline">${esc(result.reason)}</div>
    <div class="trusttag-banner__meta">
      Model: ${esc(result.modelStatus)} at ${esc(result.confidence)}% confidence (${esc(engine)}).
      Decided by: ${esc(DECIDED_BY_LABEL[result.decidedBy] || result.decidedBy)}.
      Threshold: ${esc(result.threshold)}%.
    </div>
    <ul class="trusttag-banner__reasoning">
      ${tokens ? `<li>Tokens the model attended to most: ${esc(tokens)}.</li>` : ""}
      ${notes}
      <li>Coeliac only. This doesn't check any other allergen.</li>
    </ul>
    ${referencesHtml(result)}
    <div class="trusttag-report"></div>
    <div class="trusttag-banner__footer">${esc(result.model)} · always check the physical label too.</div>
  `;
  mountReportControl(banner.querySelector(".trusttag-report"), result, product);
}

function renderError(banner) {
  banner.style.background = "#f1efe4";
  banner.style.borderColor = "#ddd6bf";
  banner.style.color = "#201d14";
  banner.innerHTML = `
    <span class="trusttag-banner__pill" style="background:#ddd6bf; color:#201d14;">TrustTag Coeliac AI</span>
    <div class="trusttag-banner__headline">Couldn't read the ingredients.</div>
    <div style="font-size:12px; opacity:0.75;">Try again, or check the label directly.</div>
  `;
}

// Story 10: report a wrong verdict.
function mountReportControl(container, result, product) {
  container.innerHTML = `<button type="button" class="trusttag-report__link">Wrong verdict? Report it</button>`;
  container.querySelector("button").addEventListener("click", () => {
    container.innerHTML = `
      <div>What should it be? This sends the product name, its label text and this verdict to the TrustTag team. Your profile isn't sent.</div>
      <form class="trusttag-report__form">
        <select name="expected" aria-label="Correct verdict">
          <option value="SAFE">Safe</option>
          <option value="CAUTION">Caution</option>
          <option value="UNSAFE">Unsafe</option>
          <option value="UNSURE">Not sure, please check</option>
        </select>
        <input name="comment" maxlength="500" placeholder="What's wrong? (optional)" aria-label="Comment">
        <button type="submit">Send report</button>
        <button type="button" data-cancel>Cancel</button>
      </form>
    `;
    const form = container.querySelector("form");
    form.querySelector("[name=expected]").value = result.status === "SAFE" ? "UNSAFE" : "SAFE";
    form.querySelector("[data-cancel]").addEventListener("click", () =>
      mountReportControl(container, result, product),
    );
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const submit = form.querySelector("[type=submit]");
      submit.disabled = true;
      submit.textContent = "Sending…";
      chrome.runtime.sendMessage(
        {
          type: "REPORT_VERDICT",
          name: product.name,
          url: product.url,
          ingredients: product.ingredients,
          allergyText: product.allergyText,
          verdict: result,
          expected: form.expected.value,
          comment: form.comment.value.trim(),
        },
        (response) => {
          if (chrome.runtime.lastError || !response?.ok) {
            submit.disabled = false;
            submit.textContent = "Try again";
            const msg = document.createElement("div");
            msg.textContent = "Couldn't send the report. The server may be waking up, so try again in a moment.";
            form.after(msg);
            return;
          }
          container.textContent = "Thanks. Your report was sent for review.";
        },
      );
    });
  });
}

function setFrame(frame, state, title = "") {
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
    if (title) tag.title = title;
  } else {
    frame.style.boxShadow = "0 0 0 4px transparent";
    return;
  }
  frame.appendChild(tag);
}

function checkProduct(ingredients, allergyText) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: "CHECK_PRODUCT", ingredients, allergyText },
      (response) => resolve(chrome.runtime.lastError || !response?.ok ? null : response.data),
    );
  });
}

// ---- Product page ----------------------------------------------------------

function setUpProductPage(adapter) {
  injectStyles();
  adapter.onReady(({ delayMs }) => {
    const imgEl = adapter.productImage();
    const frame = imgEl ? growToWrapper(imgEl) : null;
    setFrame(frame, "loading");
    const banner = document.createElement("div");
    banner.className = "trusttag-banner";
    renderLoading(banner);

    // Tesco's panel content renders asynchronously on expand; give it a moment.
    setTimeout(async () => {
      const extracted = adapter.extract();
      const anchor = extracted?.anchor || document.querySelector("h1");
      anchor?.insertAdjacentElement("afterend", banner);

      if (!extracted?.ingredients) {
        renderError(banner);
        setFrame(frame, null);
        return;
      }

      const result = await checkProduct(extracted.ingredients, extracted.allergyText);
      if (!result) {
        renderError(banner);
        setFrame(frame, null);
        return;
      }
      renderResult(banner, result, {
        name: adapter.productName(),
        url: location.href,
        ingredients: extracted.ingredients,
        allergyText: extracted.allergyText,
      });
      setFrame(frame, result.status, result.reason);
    }, delayMs);
  });
}

// ---- Search results grid ---------------------------------------------------

// Grids don't include ingredients, so each product page is loaded in a
// hidden same-origin iframe and read once it renders. Not a free lookup,
// hence the cap and the one-at-a-time worker.
function fetchLabelViaIframe(adapter, url) {
  return new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.style.cssText =
      "position:fixed; top:-9999px; left:-9999px; width:1000px; height:1400px; opacity:0; pointer-events:none;";
    iframe.src = url;

    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      iframe.remove();
      resolve(result);
    };
    const timeout = setTimeout(() => finish(null), IFRAME_LOAD_TIMEOUT_MS);

    iframe.addEventListener("load", async () => {
      await wait(IFRAME_HYDRATE_DELAY_MS);
      try {
        const doc = iframe.contentDocument;
        if (!doc || !(await adapter.openInFrame(doc))) return finish(null);
        // Poll briefly: SPAs keep rendering after the load event.
        for (let i = 0; i < 8 && !done; i++) {
          const extracted = adapter.extract(doc);
          if (extracted?.ingredients) {
            return finish({ ingredients: extracted.ingredients, allergyText: extracted.allergyText });
          }
          await wait(500);
        }
        finish(null);
      } catch {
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

async function runGridHighlighting(adapter) {
  const allCards = adapter.gridCards();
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

      const label = await fetchLabelViaIframe(adapter, card.url);
      const result = label ? await checkProduct(label.ingredients, label.allergyText) : null;
      setFrame(frame, result?.status || null, result?.reason);

      completedCount++;
      updateProgressWidget(progress, completedCount, cards.length, completedCount === cards.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(GRID_CONCURRENCY, cards.length) }, worker));
}

// ---- Entry point -------------------------------------------------------------

function setUp() {
  const adapter = pickAdapter();
  if (!adapter) return;
  chrome.runtime.sendMessage({ type: "WARM_UP" }, () => void chrome.runtime.lastError);

  if (adapter.isProductPage()) {
    setUpProductPage(adapter);
    return;
  }
  // Grids on Sainsbury's and Ocado render after document_end; give them a moment.
  const started = Date.now();
  const tryGrid = () => {
    if (adapter.gridCards().length >= 3) return runGridHighlighting(adapter);
    if (Date.now() - started < 8000) setTimeout(tryGrid, 1000);
  };
  tryGrid();
}

// Don't run inside the hidden iframes this script creates.
if (window.top === window) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setUp);
  } else {
    setUp();
  }
}
