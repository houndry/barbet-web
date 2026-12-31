// Run settings: built-in defaults, ranges, presets, validation and the saved defaults.

import { DEFAULT_EMBEDDING_MODEL, DEFAULT_MODEL, normalizeEmbeddingModel, normalizeModel } from "./models.js";
import { readJson, writeJson } from "./storage.js";

const SETTINGS_KEY = "barbet.settings.v1";
const CACHE_PREFS_KEY = "barbet.cache.v1";

// CPU thread budget default = reported hardware concurrency; memory budget is derived in the engine
// (~half of reported RAM, floor 4 GB desktop, 2 GB phones).
const autoCpuBudget = () => Math.max(1, Math.min(32, Math.trunc(navigator.hardwareConcurrency || 4)));

export const BUILT_IN_CONFIG = { markers: 64, repeats: 2, cpuBudget: autoCpuBudget(), model: DEFAULT_MODEL, embeddingModel: DEFAULT_EMBEDDING_MODEL };
export const CONFIG_RANGE = { markers: { min: 32, max: 120 }, repeats: { min: 1, max: 10 }, cpuBudget: { min: 1, max: 32 } };
export const PRESETS = {
  markers: [[32, "Fast"], [64, "Standard"], [96, "Deep"], [120, "Full"]],
  repeats: [[1, "Single"], [2, "Standard"], [4, "Vote"], [8, "Tight"]],
  cpuBudget: [[2, "Low"], [4, "Half"], [8, "High"], [16, "Max"]],
};

export function clampSetting(key, value) {
  const n = String(value ?? "").trim() === "" ? NaN : Math.round(Number(value));
  if (!Number.isFinite(n)) return BUILT_IN_CONFIG[key];
  const { min, max } = CONFIG_RANGE[key];
  return Math.min(max, Math.max(min, n));
}

// Legacy saved settings used `parallel` (1–4 sample slots); they normalize to the CPU budget default.
function normalizeConfig(config) {
  return {
    markers: clampSetting("markers", config?.markers),
    repeats: clampSetting("repeats", config?.repeats),
    cpuBudget: clampSetting("cpuBudget", config?.cpuBudget),
    model: normalizeModel(config?.model),
    embeddingModel: normalizeEmbeddingModel(config?.embeddingModel),
  };
}

export const loadDefaults = () => normalizeConfig(readJson(SETTINGS_KEY));
export const saveDefaults = (config) => writeJson(SETTINGS_KEY, config);

// A draft keeps numbers as strings, exactly as typed, so a value can be out of range.
export function draftFrom(config) {
  return {
    markers: String(config.markers),
    repeats: String(config.repeats),
    cpuBudget: String(config.cpuBudget),
    model: normalizeModel(config.model),
    embeddingModel: normalizeEmbeddingModel(config.embeddingModel),
  };
}

export function draftErrors(draft) {
  const errors = {};
  for (const [key, { min, max }] of Object.entries(CONFIG_RANGE)) {
    const raw = draft[key].trim();
    const n = Number(raw);
    if (!raw || !Number.isInteger(n) || n < min || n > max) errors[key] = `Enter ${min} to ${max}`;
  }
  return errors;
}

export const configFromDraft = (draft) => ({
  markers: Number(draft.markers),
  repeats: Number(draft.repeats),
  cpuBudget: Number(draft.cpuBudget),
  model: normalizeModel(draft.model),
  embeddingModel: normalizeEmbeddingModel(draft.embeddingModel),
});

export const sameConfig = (a, b) => ["markers", "repeats", "cpuBudget", "model", "embeddingModel"].every((key) => a[key] === b[key]);

// ------------------------------------------------------------------ rerun cache limit

export const CACHE_LIMIT_OPTIONS = [0, 4, 8, 16, 32, 64, 100, 200, 500];
export const DEFAULT_CACHE_LIMIT = 100;

export function loadCacheLimit() {
  const n = Number(readJson(CACHE_PREFS_KEY)?.pipelineLimit);
  return CACHE_LIMIT_OPTIONS.includes(n) ? n : DEFAULT_CACHE_LIMIT;
}

export const saveCacheLimit = (pipelineLimit) => writeJson(CACHE_PREFS_KEY, { pipelineLimit });
