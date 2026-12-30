// Reading and validating staged FASTA files, with gzip / bgzip decompressed in the browser.

import { isNucleotideFasta } from "./engine/engine.js";
import { errorMessage } from "./format.js";

export const PROTEIN_ERROR = "Contains protein sequence. Add the genome assembly instead.";
const SNIFF_BYTES = 256 * 1024; // enough sequence to tell a genome from a protein file

// True when any non-header line contains something other than whitespace.
export function hasSequence(text) {
  return /^(?!>)[^\S\r\n]*\S/m.test(text);
}

const GZIP_MAGIC = [0x1f, 0x8b];
const GZIP_ERROR = "Could not decompress gzip file — it may be truncated or corrupt.";

async function isGzipFile(file) {
  try {
    const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    return head[0] === GZIP_MAGIC[0] && head[1] === GZIP_MAGIC[1];
  } catch {
    return false;
  }
}

// BGZF (bgzip) = concatenated independent gzip blocks; each block header carries a "BC" extra field.
function isBgzipBytes(bytes) {
  return bytes.length >= 18 && (bytes[3] & 4) !== 0 && bytes[12] === 66 && bytes[13] === 67;
}

async function gunzipBytes(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const parts = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.length) { parts.push(value); total += value.length; }
    }
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

// DecompressionStream rejects multi-member gzip (all bgzip output), so unpack block by block.
async function gunzipBgzipBytes(bytes) {
  const decoder = new TextDecoder();
  let text = "";
  for (let o = 0; o < bytes.length;) {
    if (o + 18 > bytes.length) throw new Error(GZIP_ERROR);
    const size = (bytes[o + 16] | (bytes[o + 17] << 8)) + 1;
    if (size < 26 || o + size > bytes.length) throw new Error(GZIP_ERROR);
    const block = await gunzipBytes(bytes.subarray(o, o + size));
    if (block.length) text += decoder.decode(block, { stream: true });
    o += size;
  }
  return text + decoder.decode();
}

// Full text of a staged file, transparently decompressing gzip / bgzip (.gz) in the browser.
export async function readGenomeText(file) {
  if (!(await isGzipFile(file))) return file.text();
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot decompress gzip files; expand the file first.");
  }
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    throw new Error("Could not read the compressed file.");
  }
  try {
    return isBgzipBytes(bytes) ? await gunzipBgzipBytes(bytes) : new TextDecoder().decode(await gunzipBytes(bytes));
  } catch (err) {
    if (/decompress gzip/i.test(String((err && err.message) || ""))) throw err;
    throw new Error(GZIP_ERROR);
  }
}

// Decoded start of a file for format sniffing — decompressed when the file is gzip / bgzip.
async function gzipSniffText(file) {
  const head = new Uint8Array(await file.slice(0, 20).arrayBuffer());
  if (isBgzipBytes(head)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const decoder = new TextDecoder();
    let text = "";
    for (let o = 0; o < bytes.length && text.length < SNIFF_BYTES;) {
      if (o + 18 > bytes.length) throw new Error(GZIP_ERROR);
      const size = (bytes[o + 16] | (bytes[o + 17] << 8)) + 1;
      if (size < 26 || o + size > bytes.length) throw new Error(GZIP_ERROR);
      const block = await gunzipBytes(bytes.subarray(o, o + size));
      if (block.length) text += decoder.decode(block, { stream: true });
      o += size;
    }
    return text.slice(0, SNIFF_BYTES);
  }
  // Regular gzip: accumulate decompressed chunks until the sniff window is full (one deflate
  // chunk may be smaller than the window) or the stream ends.
  const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < SNIFF_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value || !value.length) break;
      const take = value.length > SNIFF_BYTES - total ? value.subarray(0, SNIFF_BYTES - total) : value;
      chunks.push(take);
      total += take.length;
    }
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return new TextDecoder().decode(out);
}

async function sniffText(file) {
  if (!(await isGzipFile(file))) {
    return new TextDecoder().decode(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()));
  }
  if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot decompress gzip files; expand the file first.");
  try {
    return await gzipSniffText(file);
  } catch (err) {
    if (/decompress gzip/i.test(String((err && err.message) || ""))) throw err;
    throw new Error(GZIP_ERROR);
  }
}

// Returns why a file cannot be staged, or "" when it is acceptable. Only the start of the file is
// read here (gzip is decompressed for the sniff); processSample checks the whole sequence.
export async function fileRejection(file) {
  if (!file.size) return "File is empty.";
  let text;
  try {
    text = await sniffText(file);
  } catch (err) {
    const msg = errorMessage(err);
    return /decompress gzip/i.test(msg) ? msg : `Could not read file: ${msg}`;
  }
  if (text.includes("\u0000")) return "Not a text FASTA file. Unzip it first.";
  if (!hasSequence(text)) return "Contains no sequence.";
  return isNucleotideFasta(text) ? "" : PROTEIN_ERROR;
}
