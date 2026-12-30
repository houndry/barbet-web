// Hover tracing in the taxonomy flow plot: a taxon's upstream lineage and downstream descendants are
// highlighted and everything else is dimmed.

// Traces `nodeEl` (null clears the trace) and returns what the readout line shows for it.
export function traceFlow(host, nodeEl) {
  const svg = host.querySelector("svg.flow-svg");
  if (!svg) return null;
  const nodes = [...svg.querySelectorAll(".node")];
  const bands = [...svg.querySelectorAll(".band")];
  svg.classList.toggle("tracing", Boolean(nodeEl));
  const on = new Set();
  if (nodeEl) {
    on.add(nodeEl.dataset.id);
    const walk = (id, dir) => {
      for (const b of bands) {
        const next = dir === "up" ? b.dataset.b : b.dataset.a;
        const prev = dir === "up" ? b.dataset.a : b.dataset.b;
        if (next === id && !on.has(prev)) { on.add(prev); walk(prev, dir); }
      }
    };
    walk(nodeEl.dataset.id, "up");
    walk(nodeEl.dataset.id, "down");
  }
  nodes.forEach((n) => n.classList.toggle("on", on.has(n.dataset.id)));
  bands.forEach((b) => b.classList.toggle("on", on.has(b.dataset.a) && on.has(b.dataset.b)));
  if (!nodeEl) return null;
  const { rankTitle: rank, name, p, kind } = nodeEl.dataset;
  return { rank, name, p, italic: kind === "taxon" && (rank === "Genus" || rank === "Species") };
}
