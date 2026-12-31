# BarbetWeb — bacterial taxonomic classification

[![Deploy GitHub Pages](https://github.com/houndry/barbet-web/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/houndry/barbet-web/actions/workflows/pages.yml)

**Browser-based bacterial taxonomy classification.** BarbetWeb runs compressed
[Barbet](https://github.com/houndry/barbet) models entirely in your browser using WebAssembly —
no uploads, no backend, no install.

**Live app:** https://barbet.cpg.org.au/

## What it does

Drop one or more bacterial genome assemblies (`.fa`, `.fasta`, `.fna`, `.ffn`, `.txt`, `.gz`) and
BarbetWeb, entirely client-side:

1. predicts genes (Prodigal),
2. searches the 120 BAC120 marker profiles (HMMER),
3. embeds marker proteins (ESM2) and classifies taxonomy with the Barbet hierarchical-softmax model,
4. shows the species call with **High / Medium / Low confidence**, GTDB r232 lineage, taxonomy flow,
   per-stack predictions and batch summary.

Files never leave the browser. Model weights, marker databases and taxonomy data load from the
public asset host and are cached in the browser for fast repeat runs and reruns.

## Models

| Model | Size | Species accuracy | Genus accuracy | High-conf greedy | Availability |
|---|---:|---:|---:|---:|---|
| **Distilled (fast, 73 MB)** *(default)* | 73 MB | 94.9% | 98.6% | 98.4% | All devices, including phones |
| Full 4-bit (more accurate, 233 MB) | 233 MB | 95.7% | 98.5% | 99.0% | Desktop only |
| Full int8 (most accurate, 436 MB) | 436 MB | 97.7% | 99.5% | 99.4% | Desktop only |
| Full 8-bit (higher accuracy, 469 MB) | 469 MB | 96.9% | 98.8% | 99.0% | Desktop only |

All models use the **GTDB r232 (no singletons)** taxonomy and can predict **57,613 species**
across 13,847 genera, 3,313 families, 1,340 orders, 395 classes and 127 phyla. Accuracies are on
the 1,000-genome validation sample. **High-conf greedy** is top-1 species accuracy on calls the
app labels High confidence at the default cutoffs (p ≥ 0.70, ≥ 32 embedded markers, stack
agreement ≥ 0.75 with 2+ stacks; the validation sample is one 32-marker stack per genome, so the
agreement check does not apply there).

For full models with the best accuracy, use the
[Barbet CLI tool](https://github.com/houndry/barbet) or run on the
[CPG Portal](https://portal.cpg.unimelb.edu.au/tools/barbet).

## Features

- **Batch workbench** — drop multiple genomes, queue and run them in parallel within desktop or
  phone resource budgets, with live stage progress and per-sample results.
- **Confidence-aware calls** — High / Medium / Low confidence levels (thresholds editable in
  Settings), full lineage, taxonomy flow with hover tracing, per-stack predictions and call reasons.
- **Overview table** — sortable columns (Sample, Species, Confidence, Settings, p, Agreement,
  Markers, Time), confidence filters and grouping by species, identical sequence hash, confidence,
  run settings or none.
- **Embedding model choice** — choose ESM2 t6 fp32 (exact parity, 30 MB; desktop default) or int8
  (compact, 7.9 MB; phone default) in Settings → Run settings.
- **Model card & species explorer** — click any model name/link to inspect its metadata, including the
  active embedding model, and search the 57,613 predictable species by name or lineage.
- **Rerun & browser cache** — reruns reuse cached gene predictions, marker hits and embeddings;
  model/data assets and rerun caches live in IndexedDB, with configurable rerun cache size and a
  one-click **Clear cache** in Settings.
- **Exports** — `taxonomy.tsv`, `top_taxa.tsv`, `results.json` and `run_config.json`, with previews.
- **Responsive** — usable on desktop and phones; phones use the 73 MB Distilled model and limit the
  run to one active sample.

## Confidence levels

- **High confidence** — p ≥ 0.70, ≥ 32 embedded markers and stack agreement ≥ 0.75 (when 2+ stacks
  are drawn).
- **Medium confidence** — below a High cutoff but above Low.
- **Low confidence** — p < 0.50, < 16 embedded markers, or a pipeline error.

Cutoffs are editable in **Settings → Confidence cutoffs**.

## Links

- **Live app:** https://barbet.cpg.org.au/
- **GitHub Pages mirror:** https://houndry.github.io/barbet-web/
- **BarbetWeb source:** https://github.com/houndry/barbet-web
- **Barbet CLI / core project:** https://github.com/houndry/barbet
- **CPG Portal:** https://portal.cpg.unimelb.edu.au/tools/barbet

## Development

See [DEVELOPMENT.md](DEVELOPMENT.md) for architecture, local setup (`npm install`, `npm run dev`,
`npm run build`), workers and caching details, deployment and verification notes.
