// Confidence levels: High / Medium / Low cutoffs, their validation and storage, and the reasons shown
// for a sample that is not High.

import { IS_MOBILE } from "./engine/engine.js";
import { plural } from "./format.js";
import { readJson, writeJson } from "./storage.js";

const STORAGE_KEY = "barbet.confidence.v1";
const LEGACY_STORAGE_KEY = "barbet.qc.v1";
export const DEFAULT_CONFIDENCE = { highP: 0.70, highMarkers: 32, lowP: 0.50, lowMarkers: 16, agreeMin: 0.75 };

export const CONFIDENCE_LABEL = { high: "High", medium: "Medium", low: "Low", running: "Running", queued: "Queued" };
export const CONFIDENCE_LONG_LABEL = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

export function confidenceDraftFrom(conf) {
  return {
    highP: String(conf.highP), highMarkers: String(conf.highMarkers),
    lowP: String(conf.lowP), lowMarkers: String(conf.lowMarkers),
    agreeMin: String(conf.agreeMin),
  };
}

export function validateConfidenceDraft(draft) {
  const errors = {};
  const num = (v) => (String(v ?? "").trim() === "" ? NaN : Number(v));
  const highP = num(draft.highP), lowP = num(draft.lowP);
  const highMarkers = num(draft.highMarkers), lowMarkers = num(draft.lowMarkers);
  const agreeMin = num(draft.agreeMin);
  if (!Number.isFinite(highP) || highP < 0 || highP > 1) errors.highP = "High-confidence p cutoff must be between 0 and 1.";
  if (!Number.isFinite(lowP) || lowP < 0 || lowP > 1) errors.lowP = "Low-confidence p cutoff must be between 0 and 1.";
  if (!Number.isInteger(highMarkers) || highMarkers < 1 || highMarkers > 120) errors.highMarkers = "High-confidence markers cutoff must be a whole number from 1 to 120.";
  if (!Number.isInteger(lowMarkers) || lowMarkers < 0 || lowMarkers > 120) errors.lowMarkers = "Low-confidence markers cutoff must be a whole number from 0 to 120.";
  if (!Number.isFinite(agreeMin) || agreeMin < 0 || agreeMin > 1) errors.agreeMin = "Agreement cutoff must be between 0 and 1.";
  if (!errors.highP && !errors.lowP && lowP >= highP) errors.lowP = "Low-confidence p cutoff must be below the high-confidence p cutoff.";
  if (!errors.highMarkers && !errors.lowMarkers && lowMarkers >= highMarkers) errors.lowMarkers = "Low-confidence markers cutoff must be below the high-confidence markers cutoff.";
  const message = errors.highP || errors.lowP || errors.highMarkers || errors.lowMarkers || errors.agreeMin || "";
  return { ok: !message, errors, message, confidence: { highP, highMarkers, lowP, lowMarkers, agreeMin } };
}

function parseStored(raw) {
  if (!raw || typeof raw !== "object") return null;
  const parsed = validateConfidenceDraft(confidenceDraftFrom({ ...DEFAULT_CONFIDENCE, ...raw }));
  return parsed.ok ? parsed.confidence : null;
}

export const saveConfidence = (cutoffs) => writeJson(STORAGE_KEY, cutoffs);

export function loadConfidence() {
  const stored = parseStored(readJson(STORAGE_KEY));
  if (stored) return stored;
  // Migrate the pre-confidence cutoff storage (barbet.qc.v1, warnP/failP keys).
  const legacy = readJson(LEGACY_STORAGE_KEY);
  const migrated = legacy && typeof legacy === "object" && parseStored({
    highP: legacy.highP ?? legacy.warnP,
    highMarkers: legacy.highMarkers ?? legacy.warnMarkers,
    lowP: legacy.lowP ?? legacy.failP,
    lowMarkers: legacy.lowMarkers ?? legacy.failMarkers,
    agreeMin: legacy.agreeMin,
  });
  if (!migrated) return { ...DEFAULT_CONFIDENCE };
  if (saveConfidence(migrated)) localStorage.removeItem(LEGACY_STORAGE_KEY);
  return migrated;
}

const disagrees = (result, cutoffs) => result.nStacks > 1 && (result.agreement / result.nStacks) < cutoffs.agreeMin;

// Two cutoffs: Low when below lowP/lowMarkers; Medium when below a High cutoff (highP, highMarkers or
// stack agreement); otherwise High. Agreement is skipped with only one stack.
export function classifyConfidence(sample, cutoffs) {
  if (sample.status === "error") return "low";
  if (sample.status !== "done") return "pending";
  const r = sample.result;
  if (r.dec.p < cutoffs.lowP || r.markersEmbedded < cutoffs.lowMarkers) return "low";
  if (r.dec.p < cutoffs.highP || r.markersEmbedded < cutoffs.highMarkers || disagrees(r, cutoffs)) return "medium";
  return "high";
}

// Why a finished sample is Medium or Low, as one phrase; "" for High.
export function confidenceReasons(result, level, cutoffs) {
  if (level !== "low" && level !== "medium") return "";
  const pCut = level === "low" ? cutoffs.lowP : cutoffs.highP;
  const mCut = level === "low" ? cutoffs.lowMarkers : cutoffs.highMarkers;
  const reasons = [];
  if (result.dec.p < pCut) reasons.push(`species probability is below ${pCut.toFixed(2)}`);
  if (result.markersEmbedded < mCut) {
    reasons.push(`only ${plural(result.markersEmbedded, "marker")} embedded, ${mCut} needed`);
  }
  if (level === "medium" && disagrees(result, cutoffs)) {
    reasons.push(`stack agreement ${result.agreement}/${result.nStacks} is below ${cutoffs.agreeMin}`);
  }
  return reasons.join("; ");
}

export function errorGuidance(message) {
  if (/no available backend/i.test(message)) return IS_MOBILE
    ? "The model could not start — this device ran out of memory. Export your results, reload the page and choose the Distilled model."
    : "A model could not start because the browser ran out of memory. Export your results, then reload the page.";
  if (/decompress|gzip|compressed/i.test(message)) return "The compressed file could not be unpacked. Check that it is valid gzip or bgzip, or decompress it first.";
  if (/BAC120|marker/i.test(message)) return "Short fragments, plasmids and phages usually have none.";
  if (/protein sequence/i.test(message)) return "Barbet predicts the proteins itself from nucleotide sequence.";
  if (/empty|no FASTA sequence/i.test(message)) return "Check that the file holds sequence lines below its “>” headers.";
  if (/could not read/i.test(message)) return "The file may have been moved or changed since you added it. Use Add samples to add it again.";
  if (/no proteins|no genes/i.test(message)) return "No genes were predicted. Check that the input is a complete genome assembly.";
  if (/memory|allocat|bad_alloc|OOM/i.test(message)) return IS_MOBILE
    ? "The browser ran out of memory. Close other tabs and choose the Distilled model; the full models need about 2.3 GB."
    : "The browser ran out of memory. Close other tabs, then add the file again with Add samples.";
  if (/fetch|HTTP|network/i.test(message)) return "A model or database file did not load. Check the connection to the server, then reload the page.";
  return "Add the file again with Add samples to retry.";
}
