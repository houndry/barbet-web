// Text formatting shared by the views and exports.

const GTDB_TREE_URL = "https://gtdb.ecogenomic.org/tree?r=";

export const formatInt = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "—");
export const plural = (n, word, many = `${word}s`) => `${formatInt(n)} ${n === 1 ? word : many}`;

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatBpShort(bp) {
  if (!Number.isFinite(bp)) return "";
  if (bp >= 1e6) return `${(bp / 1e6).toFixed(2)} Mb`;
  if (bp >= 1e3) return `${(bp / 1e3).toFixed(1)} kb`;
  return `${bp} bp`;
}

export function formatMs(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(2)} s`;
  return formatClock(ms);
}

// Whole seconds, for values that tick while a sample runs.
export function formatClock(ms) {
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}

export function formatP(p) {
  if (typeof p !== "number" || !Number.isFinite(p)) return "—";
  if (p <= 0) return "0.0000";
  if (p < 0.0001) return p.toExponential(2);
  return p.toFixed(4);
}

export function lastPath(path) {
  return Array.isArray(path) && path.length ? path[path.length - 1] : "";
}

// "s__Escherichia coli" -> "Escherichia coli"
export const taxonName = (name) => String(name || "").replace(/^[a-z]__/, "");
export const gtdbUrl = (taxon) => GTDB_TREE_URL + encodeURIComponent(String(taxon || "").trim());

export function errorMessage(err) {
  if (err && typeof err.message === "string" && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return "Unknown error";
}

// First line only, starting with a capital: errors are shown as titles.
export function errorTitle(message) {
  const line = message.split("\n", 1)[0].trim();
  return line.charAt(0).toUpperCase() + line.slice(1);
}
