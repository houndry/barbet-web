// Taxonomy tree summaries: node counts per rank and the searchable list of predictable species.

import { taxonName } from "./format.js";

export const RANK_NAMES = ["Domain", "Phylum", "Class", "Order", "Family", "Genus", "Species"];

export function rankCountsFromTree(tree) {
  const counts = new Array(RANK_NAMES.length).fill(0);
  const stack = [[tree.root, 0]];
  while (stack.length) {
    const [i, depth] = stack.pop();
    if (depth < counts.length) counts[depth]++;
    const kids = tree.nodes[i]?.c;
    if (kids) for (const k of kids) stack.push([k, depth + 1]);
  }
  return counts;
}

function buildSpeciesIndex(tree) {
  const out = [];
  const walk = (idx, lineage) => {
    const node = tree.nodes[idx];
    const raw = String(node?.n || "").trim();
    const path = raw ? lineage.concat(raw) : lineage;
    if (path.length >= RANK_NAMES.length) {
      if (path.length === RANK_NAMES.length && raw) {
        const display = taxonName(raw);
        const lineageNames = path.slice(1, 6).reverse().map(taxonName);
        out.push({
          display,
          lineage: lineageNames.join(" · "),
          search: path.map(taxonName).join(" ").toLowerCase(),
        });
      }
      return;
    }
    for (const k of node?.c || []) walk(k, path);
  };
  walk(tree.root, []);
  out.sort((a, b) => a.display.localeCompare(b.display));
  return out;
}

let indexed = { tree: null, species: null };

// Sorted list of predictable species, built on first use for a tree.
export function speciesIndex(tree) {
  if (indexed.tree !== tree) indexed = { tree, species: buildSpeciesIndex(tree) };
  return indexed.species;
}

export function searchSpecies(index, query) {
  const tokens = query.toLowerCase().replace(/[a-z]__/g, "").replace(/_/g, " ").split(/\s+/).filter(Boolean);
  return tokens.length ? index.filter((sp) => tokens.every((t) => sp.search.includes(t))) : index;
}
