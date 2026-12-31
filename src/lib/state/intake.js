// The Files view: checking and staging files, and putting a finished sample's file back for a rerun.

import { flushSync } from "svelte";
import { fileRejection } from "../fasta.js";
import { formatInt, plural } from "../format.js";
import { normalizeEmbeddingModel, normalizeModel } from "../models.js";
import { app, HASH } from "./app.svelte.js";
import { focusById, go } from "./navigation.js";
import { StagedFile } from "./sample.svelte.js";
import { announce, toast, ui } from "./ui.svelte.js";

let nextFileId = 1;
let generation = 0; // bumped by Clear all, so files still being checked then are dropped

export function showFiles() {
  if (app.view !== "files") go(HASH.files);
}

export function addSamples() {
  // Reasons from an earlier add mean nothing without their files.
  if (app.view !== "files" && !app.staged.length && !app.checking) app.rejected = [];
  showFiles();
}

// Gives staged files that share a name with a sample or with each other a "(2)", "(3)", ... label.
function labelStagedFiles() {
  const taken = new Set(app.samples.map((sample) => sample.displayName));
  for (const entry of app.staged) {
    let label = entry.name;
    for (let n = 2; taken.has(label); n += 1) label = `${entry.name} (${n})`;
    entry.displayName = label;
    taken.add(label);
  }
}

export async function stageFiles(fileList) {
  // Copy synchronously: the FileList is emptied once the event handler returns.
  const files = Array.from(fileList);
  if (!files.length) return;
  ui.exportOpen = false;
  showFiles();
  if (!app.checking) app.rejected = [];
  const started = generation;
  app.checking += files.length;
  const reasons = await Promise.all(files.map(fileRejection));
  app.checking = Math.max(0, app.checking - files.length);
  if (started !== generation) return; // the user cleared the list while files were checked

  const fileKey = ({ name, size }) => `${size}/${name}`;
  const have = new Set(app.staged.map(fileKey));
  let added = 0;
  let skipped = 0;
  files.forEach((file, i) => {
    const { name } = file;
    if (reasons[i]) {
      app.rejected.push({ name, reason: reasons[i], skipped: false });
    } else if (have.has(fileKey(file))) {
      app.rejected.push({ name, reason: "Already added", skipped: true });
      skipped += 1;
    } else {
      have.add(fileKey(file));
      app.staged.push(new StagedFile(nextFileId++, file, name));
      added += 1;
    }
  });
  labelStagedFiles();
  flushSync();

  const refused = files.length - added - skipped;
  const summary = [
    added && `${plural(added, "file")} added`,
    skipped && `${formatInt(skipped)} already added`,
    refused && `${formatInt(refused)} can't be used`,
  ].filter(Boolean).join(", ");
  if (app.view === "files") {
    announce(summary);
    if (added) focusById("run-btn");
  } else {
    toast(refused ? `${summary}. See the Files view.` : summary, refused ? "error" : "info");
  }
}

export function unstage(id) {
  const at = app.staged.findIndex((entry) => entry.id === id);
  app.staged.splice(at, 1);
  labelStagedFiles();
  flushSync();
  // The focused button was just removed; move focus to its neighbour.
  const buttons = document.querySelectorAll("#staged button");
  (buttons[Math.min(at, buttons.length - 1)] || document.getElementById("dropzone")).focus();
}

export function clearFiles() {
  generation += 1;
  app.checking = 0;
  app.staged = [];
  app.rejected = [];
  flushSync();
  focusById("dropzone");
  announce("All files removed");
}

// Adds a sample's original file back to the Files view, carrying its pipeline memo so the rerun can
// reuse predicted proteins, marker search results and embeddings that are still in memory.
export function rerunSample(sample) {
  ui.exportOpen = false;
  app.draft.markers = String(sample.markers);
  app.draft.repeats = String(sample.repeats);
  app.draft.model = normalizeModel(sample.model);
  app.draft.embeddingModel = normalizeEmbeddingModel(sample.embeddingModel);
  app.staged.push(new StagedFile(nextFileId++, sample.file, sample.fileName, {
    cache: sample.cache,
    cacheSource: sample.cache.prots?.length ? "memory" : null,
    genomeKey: sample.genomeKey,
    sequenceKey: sample.sequenceKey,
  }));
  labelStagedFiles();
  go(HASH.files);
  focusById("run-btn");
  announce(`${sample.displayName} added to the Files list`);
}
