// Display copy for the classifier models and the taxonomy they predict.

import { DEFAULT_EMBEDDING_MODEL, IS_MOBILE, MODELS } from "./engine/engine.js";

export const DEFAULT_MODEL = "rank1024_int8";

export { DEFAULT_EMBEDDING_MODEL };

export const EMBEDDING_COPY = {
  esm_fp32: {
    name: "ESM2 t6 fp32",
    size: "30 MB",
    trait: "Exact parity",
    note: "fp32 layer-6 ESM2 embeddings — exact parity with the training embeddings",
  },
  esm_int8: {
    name: "ESM2 t6 int8",
    size: "7.9 MB",
    trait: "Compact",
    note: "dynamic int8 layer-6 ESM2 embeddings — 7.9 MB download for phones (cosine 0.9991–0.9995 vs fp32)",
  },
};

export function embeddingOptionText(id) {
  const copy = EMBEDDING_COPY[id];
  if (!copy) return id;
  return `${copy.name} (${copy.trait.toLowerCase()}, ${copy.size})`;
}

export function embeddingModelName(id) {
  return EMBEDDING_COPY[id]?.name || id || "";
}

export function normalizeEmbeddingModel(name) {
  return Object.hasOwn(EMBEDDING_COPY, name) ? name : DEFAULT_EMBEDDING_MODEL;
}

export const MODEL_COPY = {
  rank1024_int8: { name: "Distilled", size: "73 MB", species: "94.9%", genus: "98.6%", highConf: "98.4%", trait: "Fast" },
  nbits4_asym: { name: "Full 4-bit", size: "233 MB", species: "95.7%", genus: "98.5%", highConf: "99.0%", trait: "More accurate" },
  full_dynint8: { name: "Full int8", size: "436 MB", species: "97.7%", genus: "99.5%", highConf: "99.4%", trait: "Most accurate" },
  full_nbits8_asym: { name: "Full 8-bit", size: "469 MB", species: "96.9%", genus: "98.8%", highConf: "99.0%", trait: "Higher accuracy" },
};
export const ACCURACY_NOTE = "Accuracy on 1,000 validation genomes";
export const HIGH_CONF_NOTE = "High-conf greedy: top-1 species accuracy on calls labelled High confidence at the default cutoffs (p ≥ 0.70, ≥ 32 markers, stack agreement ≥ 0.75 with 2+ stacks)";

export const TAXONOMY = "r232-nosingletons"; // machine id (export)
export const TAXONOMY_NAME = "GTDB r232 (no singletons)"; // display label
export const STACK_SIZE = 32;

export function modelOptionText(id) {
  const copy = MODEL_COPY[id];
  if (!copy) return id;
  return `${copy.name} (${copy.trait.toLowerCase()}, ${copy.size})`;
}

// Phones cannot run the full models: their ORT heap grows to ~2.3 GB and iOS Safari reloads the tab
// before classification finishes.
export const modelBlocked = (id) => IS_MOBILE && id !== DEFAULT_MODEL;

export function normalizeModel(name) {
  return Object.hasOwn(MODELS, name) && !modelBlocked(name) ? name : DEFAULT_MODEL;
}
