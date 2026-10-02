// Content script — Tesco product pages only, for now.
//
// This is the one retailer this mockup actually wires up end to end,
// picked because Tesco's product page already puts the full ingredients
// text in the DOM behind the page's own "Ingredients" accordion
// (#accordion-header-ingredients-panel / #accordion-panel-ingredients-panel
// — found by inspecting a real product page, not guessed). Sainsbury's,
// Waitrose and Ocado are in the manifest's matches for later, but have
// different markup and aren't implemented here yet.
//
// Deliberately triggers on the user clicking "Ingredients" — that's a
// real, existing control on the page, not a fake button we bolted on —
// rather than scraping every card on a search results grid, which would
// need a request per product and isn't implemented here.

const INGREDIENTS_BUTTON_ID = "accordion-header-ingredients-panel";
const INGREDIENTS_PANEL_ID = "accordion-panel-ingredients-panel";
const TITLE_SELECTOR = '[data-testid="pdp-product-title"], h1';
const PRODUCT_IMAGE_ID = "carousel__product-image";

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
       TrustTag's bordered search-result cards — here applied to the one
       product this page is about, since Tesco's product images are
       client-rendered and can't be background-fetched per search result
       (see the extension README for why the grid itself isn't done). */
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
  `;
  document.head.appendChild(style);
}

// Walks up from the product image to the smallest ancestor that's
// purely an image wrapper (same bounding box as the image itself) —
// structural, not class-name-based, so it survives Tesco's hashed CSS
// classes churning across deploys.
function getImageFrame() {
  const img = document.getElementById(PRODUCT_IMAGE_ID);
  if (!img) return null;
  let el = img.closest("picture") || img;
  const targetRect = img.getBoundingClientRect();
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
  document.querySelectorAll(".trusttag-frame__tag").forEach((el) => el.remove());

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
      First check can take up to 30s — the model server spins down when idle.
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
      ${result.confidence}% confidence — trained neural net, not a keyword match.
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
    <div class="trusttag-banner__headline">Couldn't reach the model server.</div>
    <div style="font-size:12px; opacity:0.75;">
      It may just be waking up from idle (free-tier hosting) — try again in ~30s.
    </div>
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

function setUp() {
  const button = document.getElementById(INGREDIENTS_BUTTON_ID);
  const panel = document.getElementById(INGREDIENTS_PANEL_ID);
  if (!button || !panel) return; // not a Tesco product page with this layout

  injectStyles();
  let checked = false;

  const frame = getImageFrame();

  button.addEventListener("click", () => {
    if (checked) return;
    checked = true;

    setFrame(frame, "loading");
    const banner = document.createElement("div");
    banner.className = "trusttag-banner";
    renderLoading(banner);

    // Panel content renders asynchronously on expand; give it a moment.
    setTimeout(() => {
      const block = getIngredientsBlock(panel);
      const ingredients = block?.textContent?.trim() || "";
      (block || panel).insertAdjacentElement("afterend", banner);

      if (!ingredients) {
        renderError(banner);
        setFrame(frame, null);
        return;
      }

      chrome.runtime.sendMessage(
        { type: "CHECK_PRODUCT", name: getProductName(), ingredients, mayContain: "" },
        (response) => {
          if (chrome.runtime.lastError || !response?.ok) {
            renderError(banner);
            setFrame(frame, null);
            return;
          }
          renderResult(banner, response.data);
          setFrame(frame, response.data.status);
        },
      );
    }, 200);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", setUp);
} else {
  setUp();
}
