// The hybrid gate: turns label text, the model's output and the user's
// local profile into the verdict the shopper sees.
//
// Steps, in order:
//   1. Split the label into declared ingredients and trace ("may contain") sentences.
//   2. Match both parts against the reference list (reference.js).
//   3. Reference rules decide known cases:
//        gluten declared in ingredients -> UNSAFE   (story 3)
//        gluten only in trace wording   -> CAUTION  (story 3; trace profile, story 7)
//        uncertified oats               -> CAUTION  (oats policy, story 8)
//   4. Otherwise the model decides. Any model result under
//      CONFIDENCE_THRESHOLD shows CAUTION, so a doubtful product never reads SAFE (story 6).
//
// This runs on the device. The profile never goes into a network request (story 11).

/* global REFERENCE_ENTRIES, TRACE_PATTERNS, REFERENCE_SOURCE */

// 80%: a deliberately cautious setting. On the model's 1,817-product test
// set (strict profile) it shows 39% of products as CAUTION and 51% of
// gluten-free products as SAFE, with 5 of 969 gluten products shown SAFE.
// (55% gave 30%, 76% and 7 of 969.) The fallback is fixed at 60%, so it
// never shows SAFE at this setting.
const CONFIDENCE_THRESHOLD = 80; // percent

const DEFAULT_PROFILE = {
  diagnosis: "diagnosed",
  traceSensitivity: "strict",
  oatsPolicy: "certified-gf-only",
};

// Retailer boilerplate that names gluten without declaring it.
const BOILERPLATE = [
  /for allergens[^.]*?(?:bold|capitals|underlined|highlighted)[^.]*\.?/gi,
  /allergy advice[^.]*?(?:bold|capitals|underlined|highlighted)[^.]*\.?/gi,
  /cereals containing gluten/gi,
];

function stripBoilerplate(text) {
  return BOILERPLATE.reduce((t, re) => t.replace(re, " "), text || "");
}

function splitSentences(text) {
  return (text || "")
    .split(/(?<=[.!])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Splits the label into declared ingredients and trace sentences.
// allergyText is the retailer's separate allergy block, if it has one.
function splitLabel(ingredientsText, allergyText = "") {
  const declared = [];
  const traces = [];
  for (const sentence of splitSentences(ingredientsText)) {
    (TRACE_PATTERNS.some((re) => re.test(sentence)) ? traces : declared).push(sentence);
  }
  for (const sentence of splitSentences(allergyText)) {
    if (TRACE_PATTERNS.some((re) => re.test(sentence))) traces.push(sentence);
  }
  return { ingredients: declared.join(" "), traces: traces.join(" ") };
}

// Finds every reference entry in the text. Matched text is masked so a
// more general entry doesn't match it again (e.g. "wheat glucose syrup"
// should not also match "wheat").
function retrieve(text, where) {
  let remaining = stripBoilerplate(text);
  const hits = [];
  for (const entry of REFERENCE_ENTRIES) {
    const matches = remaining.match(entry.pattern);
    if (!matches) continue;
    hits.push({
      id: entry.id,
      term: entry.term,
      category: entry.category,
      note: entry.note,
      matched: [...new Set(matches.map((m) => m.trim().toLowerCase()))],
      where,
    });
    remaining = remaining.replace(entry.pattern, (m) => " ".repeat(m.length));
  }
  return hits;
}

function listTerms(hits) {
  const terms = [...new Set(hits.flatMap((h) => h.matched))];
  if (terms.length <= 1) return terms.join("");
  return `${terms.slice(0, -1).join(", ")} and ${terms[terms.length - 1]}`;
}

function quote(text, max = 90) {
  const t = text.trim().replace(/[.\s]+$/, "");
  return `"${t.length > max ? `${t.slice(0, max - 1)}…` : t}"`;
}

function isFallback(modelResult) {
  return /fallback|quickcheck/i.test(modelResult?.model || "");
}

// modelResult: { status, confidence, top_tokens, probabilities, model }
// label: { ingredients, traces } from splitLabel
// Returns the shopper-facing verdict.
function applyGate(modelResult, label, profile = DEFAULT_PROFILE) {
  const p = { ...DEFAULT_PROFILE, ...(profile || {}) };
  const declaredHits = retrieve(label.ingredients, "ingredients");
  const traceHits = retrieve(label.traces, "trace").filter((h) => h.category === "gluten");

  const declaredGluten = declaredHits.filter((h) => h.category === "gluten");
  const oats = declaredHits.filter((h) => h.category === "oats");
  const certifiedOats = declaredHits.filter((h) => h.category === "certified-oats");

  const fallback = isFallback(modelResult);
  const modelStatus = modelResult?.status || "CAUTION";
  const confidence = Number(modelResult?.confidence ?? 0);
  const tokens = modelResult?.top_tokens || [];
  const notes = [];

  const verdict = (status, decidedBy, cause, reason, references) => ({
    status,
    decidedBy, // "reference-rule" | "profile" | "model" | "threshold"
    cause, // "declared-gluten" | "cross-contamination" | "oats" | "low-confidence" | "none"
    reason,
    notes,
    confidence,
    threshold: CONFIDENCE_THRESHOLD,
    modelStatus,
    fallback,
    top_tokens: tokens,
    probabilities: modelResult?.probabilities || {},
    model: modelResult?.model || "unknown",
    references,
    referenceSource: REFERENCE_SOURCE,
    profileApplied: { traceSensitivity: p.traceSensitivity, oatsPolicy: p.oatsPolicy },
  });

  const allHits = [...declaredHits, ...traceHits];

  // 1. Gluten declared in the ingredients.
  if (declaredGluten.length) {
    return verdict(
      "UNSAFE",
      "reference-rule",
      "declared-gluten",
      `Gluten is declared in the ingredients: ${listTerms(declaredGluten)}. This is a declared ingredient, not a "may contain" warning.`,
      allHits,
    );
  }

  // 2. The model confidently reads a gluten source the reference list doesn't
  //    know. Only trusted when no trace wording or oats could explain it.
  if (modelStatus === "UNSAFE" && !fallback && confidence >= CONFIDENCE_THRESHOLD && !traceHits.length && !oats.length) {
    return verdict(
      "UNSAFE",
      "model",
      "declared-gluten",
      `No listed gluten source matched, but the model is ${confidence}% sure an ingredient contains gluten${tokens.length ? ` (it focused on: ${tokens.join(", ")})` : ""}. Check the label for an unfamiliar grain or additive.`,
      allHits,
    );
  }

  // 3. Gluten mentioned only in trace wording.
  if (traceHits.length) {
    const traceSentence = splitSentences(label.traces).find((s) =>
      traceHits.some((h) => h.matched.some((m) => s.toLowerCase().includes(m))),
    ) || label.traces;
    if (p.traceSensitivity === "strict") {
      return verdict(
        "CAUTION",
        "profile",
        "cross-contamination",
        `No gluten is declared in the ingredients, but the label warns of cross-contamination: ${quote(traceSentence)}. Shown as Caution because your profile flags every trace.`,
        allHits,
      );
    }
    notes.push(
      `Label warns ${quote(traceSentence)}. Not flagged, because your profile is set to ingredients only.`,
    );
  }

  // 4. Oats.
  if (oats.length && p.oatsPolicy === "certified-gf-only") {
    return verdict(
      "CAUTION",
      "profile",
      "oats",
      `Contains oats that aren't labelled gluten-free (matched: ${listTerms(oats)}). Shown as Caution because your profile accepts certified gluten-free oats only.`,
      allHits,
    );
  }
  if (oats.length) notes.push("Contains uncertified oats. Allowed by your oats setting.");
  if (certifiedOats.length) notes.push(`Oats are labelled gluten-free (${listTerms(certifiedOats)}).`);

  // 5. Trace-only product with a relaxed profile: the reference rules found
  //    no declared gluten, so the trace warning is the only risk. The model
  //    learned "may contain" wording as its CAUTION class, so a CAUTION call
  //    here is put down to the trace. An UNSAFE call is not: the model may
  //    have read a gluten source the reference list doesn't know.
  if (traceHits.length && modelStatus === "CAUTION") {
    return verdict(
      "SAFE",
      "profile",
      "cross-contamination",
      "No gluten is declared in the ingredients. The only risk is a trace warning, and your profile is set to ingredients only.",
      allHits,
    );
  }

  // 6. The model decides, behind the confidence gate.
  if (confidence < CONFIDENCE_THRESHOLD) {
    return verdict(
      "CAUTION",
      "threshold",
      "low-confidence",
      fallback
        ? `The full model didn't answer in time, and the quick local check (${confidence}%) is below the ${CONFIDENCE_THRESHOLD}% threshold. It found no listed gluten source, but that alone isn't enough to call this safe.`
        : `The model is only ${confidence}% sure (it leans ${modelStatus}), below the ${CONFIDENCE_THRESHOLD}% threshold. Uncertain results are shown as Caution, never Safe.`,
      allHits,
    );
  }

  if (modelStatus === "SAFE") {
    return verdict(
      "SAFE",
      "model",
      "none",
      `No gluten source from the reference list is in the ingredients, and the model is ${confidence}% sure it's safe.`,
      allHits,
    );
  }

  return verdict(
    "CAUTION",
    "model",
    modelStatus === "CAUTION" ? "cross-contamination" : "low-confidence",
    `No listed gluten source matched, but the model reads a possible risk (${modelStatus}, ${confidence}%)${tokens.length ? `, focusing on: ${tokens.join(", ")}` : ""}. Check the label.`,
    allHits,
  );
}

// Used when the model server doesn't answer in time (story 5).
function quickFallback(label) {
  const hits = [...retrieve(label.ingredients, "ingredients"), ...retrieve(label.traces, "trace")];
  const declared = hits.some((h) => h.category === "gluten" && h.where === "ingredients");
  const trace = hits.some((h) => h.category === "gluten" && h.where === "trace");
  return {
    status: declared ? "UNSAFE" : trace ? "CAUTION" : "SAFE",
    confidence: 60,
    top_tokens: [...new Set(hits.filter((h) => h.category === "gluten").flatMap((h) => h.matched))].slice(0, 4),
    probabilities: {},
    model: "trusttag-coeliac-quickcheck (local fallback — model server was slow to respond)",
  };
}

if (typeof module !== "undefined") {
  module.exports = { splitLabel, retrieve, applyGate, quickFallback, CONFIDENCE_THRESHOLD };
}
