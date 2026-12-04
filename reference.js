// Gluten reference list: the "retrieval" stage of the design.
//
// Each verdict lists the entries below that matched the label text, so a
// reviewer (for example a dietitian) can see which reference entries
// drove it (user story 12). The list is hand-curated from the UK FIC
// Annex II list of cereals containing gluten and from published Coeliac UK
// guidance on derivatives. It has NOT been reviewed by a dietitian, and
// it says so in the UI. Everything runs locally, so no profile or health
// data leaves the device.
//
// category:
//   "gluten"         a gluten source. Declared in the ingredients, it makes the product UNSAFE.
//   "safe-derivative" made from a gluten grain but processed until gluten-free.
//                     Matched first so its words don't also hit "gluten".
//   "oats"           uncertified oats. The user's oats policy decides.
//   "certified-oats" oats labelled gluten-free.

/* exported REFERENCE_ENTRIES, TRACE_PATTERNS, REFERENCE_SOURCE */

const REFERENCE_SOURCE =
  "Hand-curated from UK FIC Annex II + Coeliac UK guidance. Not dietitian-reviewed.";

const REFERENCE_ENTRIES = [
  // Safe derivatives. Matched first and masked out of the text.
  { id: "REF-D01", term: "Wheat glucose syrup", category: "safe-derivative",
    pattern: /\b(?:wheat\s+)?glucose(?:[- ]fructose)?\s+syrup(?:\s*\((?:from\s+)?wheat\))?/gi,
    note: "Glucose syrup from wheat is processed until gluten-free (EU/UK exempt)." },
  { id: "REF-D02", term: "Wheat dextrose / maltodextrin", category: "safe-derivative",
    pattern: /\b(?:wheat\s+)?(?:dextrose|maltodextrin)(?:\s*\((?:from\s+)?wheat\))?/gi,
    note: "Dextrose and maltodextrin from wheat are exempt from gluten labelling." },
  { id: "REF-D03", term: "Gluten-free (Codex) wheat starch", category: "safe-derivative",
    pattern: /\b(?:gluten[- ]free|codex)\s+wheat\s+starch\b|\bwheat\s+starch\s*\(gluten[- ]free\)/gi,
    note: "Codex wheat starch is below 20 ppm gluten and is allowed in gluten-free products." },
  { id: "REF-D04", term: "Barley-derived distilled spirit / vinegar", category: "safe-derivative",
    pattern: /\bdistilled\s+(?:barley\s+|malt\s+)?vinegar\b|\bspirit\s+vinegar\b/gi,
    note: "Distillation removes gluten. Distilled malt vinegar is safe, brewed malt vinegar is not." },
  { id: "REF-C01", term: "Certified gluten-free oats", category: "certified-oats",
    pattern: /\b(?:certified\s+)?gluten[- ]free\s+(?:whole\s*grain\s+|rolled\s+|jumbo\s+)?oat(?:s|meal|\s+flakes|\s+flour)?\b|\buncontaminated\s+oats\b|\boats?\s*\(gluten[- ]free\)/gi,
    note: "Oats grown and processed away from wheat, barley and rye." },

  // Gluten sources. Most specific first, because matched text is masked.
  { id: "REF-G08", term: "Seitan / vital wheat gluten", category: "gluten",
    pattern: /\bseitan\b|\b(?:vital\s+)?wheat\s+gluten\b/gi,
    note: "Concentrated wheat gluten." },
  { id: "REF-G01", term: "Wheat", category: "gluten",
    pattern: /\bwheat(?:\s+(?:flour|protein|bran|germ|fibre|semolina|flakes))?\b/gi,
    note: "UK FIC Annex II cereal containing gluten." },
  { id: "REF-G02", term: "Barley", category: "gluten",
    pattern: /\bbarley(?:\s+(?:flour|flakes|malt\s+extract|malt))?\b/gi,
    note: "UK FIC Annex II cereal containing gluten." },
  { id: "REF-G03", term: "Rye", category: "gluten", pattern: /\brye(?:\s+flour)?\b/gi,
    note: "UK FIC Annex II cereal containing gluten." },
  { id: "REF-G04", term: "Spelt / Khorasan (Kamut)", category: "gluten",
    pattern: /\b(?:spelt|khorasan|kamut)\b/gi,
    note: "Wheat species. UK FIC Annex II." },
  { id: "REF-G05", term: "Malt / malt extract / malt vinegar", category: "gluten",
    pattern: /\bmalt(?:ed)?(?:\s+(?:extract|vinegar|flour|syrup|barley))?\b/gi,
    note: "Usually barley. Brewed malt vinegar contains gluten (see REF-D04 for distilled)." },
  { id: "REF-G06", term: "Durum / semolina / couscous / bulgur", category: "gluten",
    pattern: /\b(?:durum|semolina|cous\s?cous|bulgh?ur|freekeh|farro|einkorn|emmer|triticale)\b/gi,
    note: "Wheat-family grains and products." },
  { id: "REF-G07", term: "Rusk / breadcrumb", category: "gluten",
    pattern: /\b(?:rusk|bread\s?crumbs?|panko)\b/gi,
    note: "Made from wheat flour unless labelled gluten-free." },
  { id: "REF-G09", term: "Brewer's yeast", category: "gluten",
    pattern: /\bbrewer'?s\s+yeast\b/gi,
    note: "By-product of brewing with barley." },
  { id: "REF-G10", term: "Gluten", category: "gluten",
    pattern: /\bgluten\b(?![- ]free)/gi,
    note: "Gluten named directly." },

  // Oats.
  { id: "REF-O01", term: "Oats (uncertified)", category: "oats",
    pattern: /\boat(?:s|meal|\s+flakes|\s+flour|\s+bran|\s+fibre)?\b/gi,
    note: "Oats are often contaminated with wheat. Only certified GF oats are safe for most coeliacs." },
];

// Sentences that describe cross-contamination rather than a declared
// ingredient (user story 3).
const TRACE_PATTERNS = [
  /\bmay\s+(?:also\s+)?contain\b/i,
  /\bmay\s+be\s+present\b/i,
  /\btraces?\s+of\b/i,
  /\bmade\s+(?:in|on)\b.*\b(?:also|handles|uses|produces)\b/i,
  /\b(?:produced|packed|manufactured|prepared)\s+(?:in|on)\b.*\b(?:also|handles|uses|produces)\b/i,
  /\bcannot\s+guarantee\b/i,
  /\bnot\s+suitable\s+for\b.*\b(?:manufacturing|production|method)/i,
];
