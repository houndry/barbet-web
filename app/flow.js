// Taxonomy flow renderer (cpg-portal Kraken flow style) for one sample: build, layout, SVG render.
// One plot per sample: columns per rank with top-N taxa bars and light blue ribbon flows
// between parent/child taxa, labels with p= probabilities.

const SANK_RANKS = ["Domain", "Phylum", "Class", "Order", "Family", "Genus", "Species"];
const RANK_PLURAL = ["domains", "phyla", "classes", "orders", "families", "genera", "species"];
const FLOW_TONE = "#2f6491";
const FLOW_BAR_WIDTH = 12, FLOW_LINE_HEIGHT = 14, FLOW_FONT_SIZE = 11;
const FLOW_HEADER_HEIGHT = 48, FLOW_STAGE_HEIGHT = 330;
const FLOW_LABEL_GAP = 6, FLOW_SLOT_GAP = 8, FLOW_WIDTH = 1240;

let _flowTree = null;

function escHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function setFlowTree(tree) {
  if (_flowTree === tree) return;
  _flowTree = tree;
}

function probAlpha(p) {
  const t = Math.max(0, Math.min(1, (Math.log10(Math.max(p, 1e-4)) + 4) / 4));
  return +(0.08 + 0.92 * t * t).toFixed(3);
}

function _flowShowable(w) {
  return w.toFixed(4) !== "0.0000";
}

// per-rank top-N taxa + parent→child links for ONE genome (one plot)
function buildFileFlow(detail, K) {
  const ranks = SANK_RANKS.length;
  const probs = detail.probs;            // dense node probabilities from decodeGreedy
  const cols = SANK_RANKS.map((title, r) => {
    const list = ((detail.rankTop && detail.rankTop[r]) || []).filter(t => _flowShowable(t.p));
    const nodes = list.slice(0, Math.max(1, K)).map(t => ({ name: t.name, p: t.p, kind: "taxon" }));
    const have = new Set(nodes.map(n => n.name));
    if (r < detail.path.length && !have.has(detail.path[r]) && _flowShowable(detail.cum[r])) {
      nodes.push({ name: detail.path[r], p: detail.cum[r], kind: "taxon" });
      have.add(detail.path[r]);
    }
    nodes.sort((a, b) => b.p - a.p);
    const named = nodes.reduce((s, n) => s + n.p, 0);
    const rest = Math.max(0, 1 - named);
    if (_flowShowable(rest)) {
      nodes.push({ name: null, label: "other " + RANK_PLURAL[r], p: rest, kind: "other" });
    }
    nodes.forEach((n, i) => { n.id = `r${r}:${i}`; });
    return { title, nodes, named };
  });
  const byRankName = cols.map(c => new Map(c.nodes.filter(n => n.kind === "taxon").map(n => [n.name, n])));
  const otherNode = cols.map(c => c.nodes.find(n => n.kind === "other") || null);

  const links = [];
  const connect = (from, to, p) => { if (from && to && p > 0) links.push({ from, to, p }); };
  // walk the tree once: displayed taxa link from their nearest displayed ancestor; hidden taxa at
  // each rank accumulate into that rank's "other <rank>" node, attributed to the same ancestor
  const hiddenByAnc = new Map();         // displayed node -> Float64Array(ranks) of hidden mass
  const stack = [[_flowTree.root, 0, null]];
  while (stack.length) {
    const [idx, d, anc] = stack.pop();
    const node = _flowTree.nodes[idx];
    const p = probs ? probs[idx] : 0;
    const disp = d < ranks ? byRankName[d].get(node.n.trim()) : null;
    let childAnc = anc;
    if (disp) {
      if (anc) connect(anc, disp, p);
      childAnc = disp;
    } else if (d > 0 && d < ranks && anc && p > 0) {
      let arr = hiddenByAnc.get(anc);
      if (!arr) { arr = new Float64Array(ranks); hiddenByAnc.set(anc, arr); }
      arr[d] += p;
    }
    for (const c of (node.c || [])) stack.push([c, d + 1, childAnc]);
  }
  for (const [anc, arr] of hiddenByAnc) {
    for (let d = 1; d < ranks; d++) {
      if (otherNode[d] && arr[d] > 0) connect(anc, otherNode[d], arr[d]);
    }
  }
  return { cols, links };
}

let _flowMeasureCtx = null;
let _flowMeasureFont = "";
const _flowWidthCache = new Map();
function flowTextWidth(text, weight) {
  const key = `${weight}|${text}`;
  const cached = _flowWidthCache.get(key);
  if (cached !== undefined) return cached;
  if (!_flowMeasureCtx) _flowMeasureCtx = document.createElement("canvas").getContext("2d");
  const font = `${weight} ${FLOW_FONT_SIZE}px -apple-system, system-ui, "Segoe UI", sans-serif`;
  if (font !== _flowMeasureFont) { _flowMeasureCtx.font = font; _flowMeasureFont = font; }
  const w = _flowMeasureCtx.measureText(text).width;
  _flowWidthCache.set(key, w);
  return w;
}
function flowWrap(text, width, weight) {
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    const joined = line ? `${line} ${word}` : word;
    if (flowTextWidth(joined, weight) <= width) { line = joined; continue; }
    if (line) lines.push(line);
    line = word;
    while (flowTextWidth(line, weight) > width && line.length > 4) {
      let cut = line.length - 1;
      while (cut > 3 && flowTextWidth(`${line.slice(0, cut)}-`, weight) > width) cut -= 1;
      lines.push(`${line.slice(0, cut)}-`);
      line = line.slice(cut);
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function layoutFileFlow(graph) {
  const ranks = graph.cols.length;
  const shares = graph.cols.map((_, i) => i === ranks - 1 ? 1.2 : i === 0 ? 0.8 : 1);
  const shareSum = shares.reduce((a, b) => a + b, 0);
  const columns = [];
  let left = 0;
  for (const share of shares) {
    const width = (share / shareSum) * FLOW_WIDTH;
    columns.push({ x: left, width });
    left += width;
  }
  const scale = FLOW_STAGE_HEIGHT;          // probability mass 1.0 = FLOW_STAGE_HEIGHT px
  const outgoing = new Map(), incoming = new Map();
  for (const link of graph.links) {
    if (!outgoing.has(link.from)) outgoing.set(link.from, []);
    outgoing.get(link.from).push(link);
    if (!incoming.has(link.to)) incoming.set(link.to, []);
    incoming.get(link.to).push(link);
  }
  const parentOf = new Map();
  for (const link of graph.links) if (!parentOf.has(link.to)) parentOf.set(link.to, link.from);

  // tree order: by parent's column position, then by probability; "other" grouped last
  const posInCol = new Map();
  graph.cols.forEach((col, ci) => {
    col.nodes.sort((a, b) => {
      const ka = a.kind === "other" ? 1 : 0, kb = b.kind === "other" ? 1 : 0;
      if (ka !== kb) return ka - kb;
      const pa = parentOf.get(a), pb = parentOf.get(b);
      const oa = pa ? (posInCol.get(pa) ?? -1) : -1, ob = pb ? (posInCol.get(pb) ?? -1) : -1;
      if (oa !== ob) return oa - ob;
      return b.p - a.p;
    });
    col.nodes.forEach((n, i) => posInCol.set(n, i));
  });
  const globalOrder = (n) => {
    for (let ci = 0; ci < ranks; ci++) {
      const i = graph.cols[ci].nodes.indexOf(n);
      if (i >= 0) return ci * 10000 + i;
    }
    return 1e9;
  };

  const placed = new Map(), leaves = new Map();
  let height = 0;
  graph.cols.forEach((col, ci) => {
    const { x, width: colW } = columns[ci];
    const labelWidth = colW - FLOW_BAR_WIDTH - FLOW_LABEL_GAP * 2;
    let cursor = 0;
    for (const n of col.nodes) {
      const inc = incoming.get(n) || [];
      const wanted = inc.map(l => leaves.get(l)).filter(v => v !== undefined);
      const y = Math.max(cursor, wanted.length ? Math.min(...wanted) : 0);
      const barHeight = Math.max(n.p * scale, 1);
      const name = n.kind === "other" ? n.label : n.name.replace(/^[a-z]__/, "");
      const nameLines = flowWrap(name, labelWidth, 600);
      const shareLines = flowWrap(`p=${n.p.toFixed(4)}`, labelWidth, 400);
      const textHeight = (nameLines.length + shareLines.length) * FLOW_LINE_HEIGHT;
      const slot = Math.max(barHeight, textHeight);
      placed.set(n, {
        node: n, ci, x, y, height: barHeight,
        labelX: x + FLOW_BAR_WIDTH + FLOW_LABEL_GAP, labelWidth,
        nameLines, shareLines,
      });
      cursor = y + slot + FLOW_SLOT_GAP;
      height = Math.max(height, cursor);
    }
    // allocate outgoing ribbon leaves once node y positions are known
    for (const n of col.nodes) {
      const pl = placed.get(n);
      const out = (outgoing.get(n) || []).slice().sort((a, b) => globalOrder(a.to) - globalOrder(b.to));
      let y = pl.y;
      for (const l of out) { leaves.set(l, y); y += l.p * scale; }
    }
  });

  const links = [];
  graph.cols.forEach((col, ci) => {
    for (const n of col.nodes) {
      const target = placed.get(n);
      if (!target) continue;
      const inc = (incoming.get(n) || []).slice().sort((a, b) => (leaves.get(a) ?? 0) - (leaves.get(b) ?? 0));
      let y1 = target.y;
      for (const link of inc) {
        const source = placed.get(link.from);
        if (!source) continue;
        const y0 = leaves.get(link) ?? 0;
        const thickness = Math.max(link.p * scale, 0.75);
        const x0 = source.x + FLOW_BAR_WIDTH;
        const x1 = target.x;
        const mid = (x0 + x1) / 2;
        links.push({ link, path: `M${x0} ${y0}C${mid} ${y0} ${mid} ${y1} ${x1} ${y1}V${y1 + thickness}C${mid} ${y1 + thickness} ${mid} ${y0 + thickness} ${x0} ${y0 + thickness}Z` });
        y1 += link.p * scale;
      }
    }
  });
  return { columns, placed: [...placed.values()], links, height };
}

export function renderSampleFlow(detail, { K = 8, label = "" } = {}) {
  const graph = buildFileFlow(detail, K);
  const layout = layoutFileFlow(graph);
  const totalH = FLOW_HEADER_HEIGHT + layout.height + 12;
  let s = `<svg class="flow-svg" viewBox="0 0 ${FLOW_WIDTH} ${totalH}" width="100%" style="display:block; max-width:${FLOW_WIDTH}px; font-family: -apple-system, system-ui, 'Segoe UI', sans-serif; font-size:${FLOW_FONT_SIZE}px" role="img" aria-label="Taxonomy flow for ${escHtml(label)}">`;
  // column headers
  graph.cols.forEach((col, ci) => {
    const x = layout.columns[ci].x;
    s += `<text x="${x}" y="16" style="font-weight:600; font-size:13px" fill="#111">${escHtml(col.title)}</text>`;
    s += `<text x="${x}" y="32" fill="#6b7280">${(col.named * 100).toFixed(2)}% named</text>`;
  });
  s += `<g transform="translate(0 ${FLOW_HEADER_HEIGHT})">`;
  for (const { link, path } of layout.links) {
    s += `<path class="band" data-a="${escHtml(link.from.id)}" data-b="${escHtml(link.to.id)}" d="${path}" fill="${FLOW_TONE}" fill-opacity="${(0.25 * probAlpha(link.p)).toFixed(3)}"/>`;
  }
  for (const p of layout.placed) {
    const n = p.node;
    const alpha = probAlpha(n.p);
    const op = alpha.toFixed(3);
    const rankTitle = graph.cols[p.ci] ? graph.cols[p.ci].title : "";
    const textH = (p.nameLines.length + p.shareLines.length) * FLOW_LINE_HEIGHT;
    const hitW = FLOW_BAR_WIDTH + FLOW_LABEL_GAP + p.labelWidth;
    s += `<g class="node" data-id="${escHtml(n.id)}" data-rank-title="${escHtml(rankTitle)}" data-kind="${n.kind}" data-name="${escHtml(n.kind === "other" ? n.label : n.name.replace(/^[a-z]__/, ""))}" data-p="${n.p.toFixed(4)}">`;
    s += `<rect class="bar" x="${p.x}" y="${p.y}" width="${FLOW_BAR_WIDTH}" height="${p.height}" fill="${FLOW_TONE}" fill-opacity="${n.kind === "other" ? (alpha * 0.6).toFixed(3) : alpha}"/>`;
    let lineY = p.y + 11;
    const under = ' style="text-decoration: underline dotted" text-decoration="underline"';
    s += `<g opacity="${op}">`;
    for (const ln of p.nameLines) {
      s += `<text x="${p.labelX}" y="${lineY}" fill="#111" font-weight="600"${n.kind === "taxon" ? under : ""}>${escHtml(ln)}</text>`;
      lineY += FLOW_LINE_HEIGHT;
    }
    for (const ln of p.shareLines) {
      s += `<text x="${p.labelX}" y="${lineY}" fill="#4b5563">${escHtml(ln)}</text>`;
      lineY += FLOW_LINE_HEIGHT;
    }
    s += `</g>`;
    s += `<rect class="hit" x="${p.x - 2}" y="${p.y - 3}" width="${hitW}" height="${Math.max(p.height, textH) + 6}"/>`;
    s += `</g>`;
  }
  s += `</g></svg>`;
  return `<div class="flow-plot" style="margin:1rem 0; padding:.7rem .9rem; background:#fff; color:#111; border-radius:10px; overflow-x:auto">` +
         `<div style="font-weight:600; font-size:13px; margin-bottom:.2rem; font-family: -apple-system, system-ui, 'Segoe UI', sans-serif">${escHtml(label)}</div>${s}</div>`;
}
