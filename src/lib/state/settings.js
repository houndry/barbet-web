// Changes to the run settings and the confidence cutoffs. Every valid change is saved at once as the
// default in this browser.

import { confidenceDraftFrom, DEFAULT_CONFIDENCE, saveConfidence } from "../confidence.js";
import { BUILT_IN_CONFIG, configFromDraft, draftFrom, sameConfig, saveDefaults } from "../run-settings.js";
import { app } from "./app.svelte.js";
import { focusTitle } from "./navigation.js";
import { toast } from "./ui.svelte.js";

export function setDraft(key, value) {
  app.draft[key] = value;
  if (!app.draftValid) return;
  const next = configFromDraft(app.draft);
  if (sameConfig(app.defaults, next)) return;
  app.defaults = next;
  saveDefaults(next);
}

export function resetConfig() {
  app.defaults = { ...BUILT_IN_CONFIG };
  app.draft = draftFrom(app.defaults);
  saveDefaults(app.defaults);
  toast("Run settings reset to defaults", "success");
  focusTitle(); // the button is gone at the built-in defaults
}

export function setConfidenceDraft(key, value) {
  app.confidenceDraft[key] = value;
  const { ok, confidence } = app.confidenceCheck;
  if (!ok) return;
  app.confidence = confidence; // samples are re-classified live
  saveConfidence(confidence);
}

export function resetConfidence() {
  app.confidence = { ...DEFAULT_CONFIDENCE };
  app.confidenceDraft = confidenceDraftFrom(DEFAULT_CONFIDENCE);
  saveConfidence(app.confidence);
  toast("Confidence cutoffs reset", "success");
}
