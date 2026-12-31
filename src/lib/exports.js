// Export files built from the session's samples, and their downloads.

import { EMBEDDING_MODELS, MODELS, resourceBudget, SAMPLE_SEED } from "./engine/engine.js";
import { lastPath } from "./format.js";
import { normalizeEmbeddingModel, normalizeModel, STACK_SIZE, TAXONOMY } from "./models.js";
import { app, confidenceOf } from "./state/app.svelte.js";
import { list } from "./state/sample-list.svelte.js";
import { toast } from "./state/ui.svelte.js";
import { RANK_NAMES } from "./taxonomy.js";

function tsvCell(value) {
  const text = String(value ?? "").replace(/[\t\r\n]+/g, " ").trim();
  // Spreadsheets evaluate cells starting with these characters as formulas.
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

// The top level holds the settings only when every sample shares them.
function buildConfigObject() {
  const { model, embeddingModel, markers, repeats } = app.samples[0] || app.defaults;
  return {
    app: "BarbetWeb",
    exportedAt: new Date().toISOString(),
    ...(list.mixed ? { config: "mixed" } : { model, embeddingModel, markers, repeats }),
    taxonomy: TAXONOMY,
    confidence: { ...app.confidence },
    resources: resourceBudget(),
    stackSize: STACK_SIZE,
    seed: SAMPLE_SEED,
    models: MODELS,
    embeddingModels: EMBEDDING_MODELS,
    samples: app.samples.map((s) => ({
      id: s.id,
      displayName: s.displayName,
      fileName: s.fileName,
      model: normalizeModel(s.model),
      embeddingModel: normalizeEmbeddingModel(s.embeddingModel),
      markers: s.markers,
      repeats: s.repeats,
    })),
  };
}

function configJson() {
  return JSON.stringify(buildConfigObject(), null, 2) + "\n";
}

function taxonomyTsv() {
  const header = [
    "sample", "confidence", "status", "lineage", "species", "species_p", "genus",
    "markers_embedded", "markers_found", "proteins", "agreement", "n_stacks", "time_s", "error",
  ];
  const lines = [header.join("\t")];
  for (const s of app.samples) {
    const r = s.result;
    const dec = r && r.dec ? r.dec : null;
    const path = dec && Array.isArray(dec.path) ? dec.path : [];
    const status = s.status === "done" ? "done" : s.status === "error" ? "error" : s.status;
    const confidence = s.status === "error" ? "low" : s.status === "done" ? confidenceOf(s) : "pending";
    const timeS = r && r.timings && typeof r.timings.totalMs === "number"
      ? (r.timings.totalMs / 1000).toFixed(2)
      : "";
    lines.push([
      tsvCell(s.displayName),
      confidence,
      status,
      tsvCell(path.join(";")),
      tsvCell(lastPath(path)),
      dec && typeof dec.p === "number" ? dec.p.toFixed(6) : "",
      tsvCell(path[5] || ""),
      r ? (r.markersEmbedded ?? "") : "",
      r ? (r.markersFound ?? "") : "",
      r ? (r.proteins ?? r.proteinsTotal ?? "") : "",
      r ? (r.agreement ?? "") : "",
      r ? (r.nStacks ?? "") : "",
      timeS,
      tsvCell(s.error || ""),
    ].join("\t"));
  }
  return lines.join("\n") + "\n";
}

function topTaxaTsv() {
  const lines = ["sample\trank\ttaxon\tprobability"];
  for (const s of app.samples) {
    const r = s.result;
    if (!r || !r.dec || !Array.isArray(r.dec.rankTop)) continue;
    r.dec.rankTop.forEach((top, rankIdx) => {
      const sorted = Array.isArray(top)
        ? top.slice().sort((a, b) => (b.p || 0) - (a.p || 0)).slice(0, 16)
        : [];
      for (const taxon of sorted) {
        lines.push([
          tsvCell(s.displayName),
          tsvCell(RANK_NAMES[rankIdx] || `Rank ${rankIdx + 1}`),
          tsvCell(taxon.name),
          typeof taxon.p === "number" ? taxon.p.toFixed(6) : "",
        ].join("\t"));
      }
    });
  }
  return lines.join("\n") + "\n";
}

function resultsJson() {
  const config = buildConfigObject();
  const samples = app.samples.map((s) => {
    const base = {
      id: s.id,
      displayName: s.displayName,
      fileName: s.fileName,
      status: s.status,
      confidence: s.status === "error" ? "low" : confidenceOf(s),
      model: normalizeModel(s.model),
      embeddingModel: normalizeEmbeddingModel(s.embeddingModel),
      markers: s.markers,
      repeats: s.repeats,
    };
    const r = s.result;
    if (!r) return { ...base, error: s.error };
    const dec = r.dec ? {
      path: r.dec.path || [],
      p: r.dec.p,
      cum: r.dec.cum || [],
      rankTop: r.dec.rankTop || [],
    } : null;
    return {
      ...base,
      genomeBp: r.genomeBp,
      nStacks: r.nStacks,
      dec,
      species: dec ? lastPath(dec.path) : "",
      speciesP: dec ? dec.p : null,
      agreement: r.agreement,
      stackPredictions: r.stackPredictions || [],
      markersFound: r.markersFound,
      markersEmbedded: r.markersEmbedded,
      proteins: r.proteins,
      proteinsScanned: r.proteinsScanned,
      proteinsTotal: r.proteinsTotal,
      chunksScanned: r.chunksScanned,
      chunksTotal: r.chunksTotal,
      prodigalMode: r.prodigalMode,
      meanLen: r.meanLen,
      cache: r.cache || {},
      timings: r.timings || {},
    };
  });
  return JSON.stringify({
    app: "BarbetWeb",
    exportedAt: new Date().toISOString(),
    config,
    samples,
  }, null, 2) + "\n";
}

export const TSV_MIME = "text/tab-separated-values;charset=utf-8";
const JSON_MIME = "application/json;charset=utf-8";
export const EXPORT_KINDS = {
  taxonomy: {
    filename: "taxonomy.tsv", mime: TSV_MIME, build: taxonomyTsv,
    desc: "One row per sample: confidence (high/medium/low/pending), lineage, species and genus calls, marker counts, agreement, runtime and any error.",
  },
  top_taxa: {
    filename: "top_taxa.tsv", mime: TSV_MIME, build: topTaxaTsv,
    desc: "Up to 16 taxa per rank with probabilities, for each finished sample.",
  },
  results: {
    filename: "results.json", mime: JSON_MIME, build: resultsJson,
    desc: "Full results per sample: lineage, cumulative probabilities, top taxa, per-stack predictions, cache hit metrics and timings.",
  },
  config: {
    filename: "run_config.json", mime: JSON_MIME, build: configJson,
    desc: "Model configuration, run parameters and the sample list.",
  },
};

export function previewText(text, maxLines = 8) {
  const lines = text.trimEnd().split("\n", maxLines + 1);
  return lines.length > maxLines ? `${lines.slice(0, maxLines).join("\n")}\n…` : lines.join("\n");
}

export const countTsvRows = (text) => text.trimEnd().split("\n").length - 1;

function downloadText(filename, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.className = "visually-hidden";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadOne(kind) {
  const { filename, mime, build } = EXPORT_KINDS[kind];
  downloadText(filename, build(), mime);
  if (kind !== "config") app.unexported = false; // run_config.json holds no results
  toast(`Downloaded ${filename}`, "success");
}

export function downloadAll() {
  // Build everything up front so all files describe the same moment of a live run.
  const files = Object.values(EXPORT_KINDS).map(({ filename, mime, build }) => ({ filename, mime, text: build() }));
  app.unexported = false;
  files.forEach(({ filename, mime, text }, i) => {
    setTimeout(() => {
      downloadText(filename, text, mime);
      if (i === files.length - 1) toast(`Downloaded ${files.length} files`, "success");
    }, i * 100);
  });
}

// Test hook, only exposed with ?debug=1.
if (new URLSearchParams(location.search).get("debug") === "1") {
  window.__barbetExport = { taxonomyTsv, topTaxaTsv, resultsJson, configJson };
}
