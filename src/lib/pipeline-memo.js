// Cache keys for genomes, and the stored form of a sample's pipeline memo (predicted proteins, marker
// hits per chunk, marker embeddings).

async function digestKey(prefix, text) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return `${prefix}:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  } catch (err) {
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
    }
    return `${prefix}f:${text.length}:${h1.toString(16)}:${h2.toString(16)}`;
  }
}

// Pipeline memo key: raw file text (includes FASTA headers/line wrapping).
export async function genomeCacheKey(text) {
  return digestKey("g1", text);
}

// Sequence identity key for grouping: normalized nucleotides only (ignores FASTA headers, line
// wrapping, case, and whitespace), so re-wrapped or renamed copies of the same assembly group
// together and different-model runs can be compared.
export async function sequenceKeyForGenome(text) {
  const sequence = text
    .split(/\r?\n/)
    .filter((line) => !line.startsWith(">"))
    .join("")
    .replace(/\s+/g, "")
    .toUpperCase();
  return digestKey("s1", sequence);
}

export function serializePipelineMemo(cache) {
  if (!cache || !Array.isArray(cache.prots) || !cache.prots.length || !cache.prodigalMode) return null;
  const embeddings = cache.embeddings instanceof Map
    ? [...cache.embeddings.entries()].map(([stem, e]) => ({ stem, v: e.v, len: e.len }))
    : [];
  return {
    prodigalMode: cache.prodigalMode,
    embeddingModel: cache.embeddingModel || null,
    prots: cache.prots,
    chunksFound: Array.isArray(cache.chunksFound) ? cache.chunksFound : [],
    embeddings,
  };
}

export function deserializePipelineMemo(memo) {
  if (!memo || !Array.isArray(memo.prots) || !memo.prots.length || !memo.prodigalMode) return null;
  const embeddings = new Map();
  for (const e of Array.isArray(memo.embeddings) ? memo.embeddings : []) {
    if (!e || typeof e.stem !== "string" || !e.v) continue;
    const v = e.v instanceof Float32Array ? e.v : new Float32Array(e.v);
    embeddings.set(e.stem, { v, len: Number(e.len) || 0 });
  }
  return {
    prodigalMode: memo.prodigalMode,
    embeddingModel: typeof memo.embeddingModel === "string" ? memo.embeddingModel : null,
    prots: memo.prots,
    chunksFound: Array.isArray(memo.chunksFound) ? memo.chunksFound : [],
    embeddings,
  };
}

export function memoByteSize(cache) {
  let bytes = 0;
  for (const [id, seq] of cache.prots || []) bytes += 2 * ((id?.length || 0) + (seq?.length || 0));
  for (const list of cache.chunksFound || []) {
    for (const m of list || []) bytes += 2 * ((m.stem?.length || 0) + (m.seq?.length || 0));
  }
  const values = cache.embeddings instanceof Map ? cache.embeddings.values() : (cache.embeddings || []);
  for (const e of values) bytes += e?.v?.byteLength || 0;
  return bytes;
}
