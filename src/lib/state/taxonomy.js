// Loads the taxonomy tree that the flow plot, species explorer and rank counts share.

import { loadTree } from "../engine/engine.js";
import { setFlowTree } from "../engine/flow.js";
import { errorMessage } from "../format.js";
import { app } from "./app.svelte.js";

let loading = false;

export async function loadTaxonomyTree() {
  if (loading) return;
  loading = true;
  // The Retry button is about to go away.
  if (document.activeElement?.id === "tree-retry") document.getElementById("main").focus();
  app.treeStatus = "loading";
  app.treeError = "";
  try {
    const tree = await loadTree();
    setFlowTree(tree);
    app.tree = tree;
    app.treeStatus = "ready";
  } catch (err) {
    app.treeError = errorMessage(err);
    app.treeStatus = "error";
  }
  loading = false;
}
