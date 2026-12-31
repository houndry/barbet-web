# BarbetWeb development guide

Developer documentation for BarbetWeb. For the user overview, live links and model summary see
[README.md](README.md).

BarbetWeb is the browser (onnxruntime-web WASM) version of the trained Barbet classifier plus the
ESM2 embedding front-end and the hierarchical-softmax taxonomy decoder. It is a client-side SvelteKit
app (Svelte 5, `@sveltejs/adapter-static`, plain JavaScript): one prerendered HTML shell, no server
runtime and no back end.

## Architecture and files

- `src/app.html` — page template: description, Open Graph/Twitter tags with the Barbet logo
  (`https://data.barbet.cpg.org.au/assets/barbet-logo.png`), favicons, and the classic `cache-store.js` script
- `src/app.css` — Field Ledger design system, one global stylesheet with all responsive rules
- `src/hooks.js` — lets the app also load as `/index.html`
- `src/routes/` — the single route `/` (`ssr = false`, `prerender = true`); views are chosen by the URL hash
- `src/lib/components/` — `App.svelte` (shell, page-wide keyboard/drag/unload events), `TopBar`, `Sidebar`,
  `ExportDialog`, `ModelView`, `Toasts`, …, and one folder per larger view: `files/`, `overview/`, `sample/`, `settings/`
- `src/lib/state/` — reactive state and the actions that change it: `app.svelte.js` (all application
  state), `sample.svelte.js` (`Sample` / `StagedFile` records), `sample-list.svelte.js` (filter, sort,
  groups), `ui.svelte.js` (toasts, announcements, drawer), `navigation.js` (hash views, history, focus),
  `intake.js`, `queue.js`, `settings.js`, `taxonomy.js`, `browser-cache.svelte.js`
- `src/lib/*.js` — helpers without UI state: `models.js`, `run-settings.js`, `confidence.js`, `stages.js`
  (progress model), `fasta.js` (sniffing, gzip/bgzip), `pipeline-memo.js`, `taxonomy.js`, `exports.js`, `format.js`, …
- `src/lib/engine/engine.js` — ORT classifier sessions, taxonomy tree, hierarchical-softmax decode, barbet stack
  builder, shared stage workers + resource scheduler, `setCpuBudget`/`resourceBudget`/`runSample`
- `src/lib/engine/flow.js` — cpg-portal-style per-sample taxonomy flow renderer (`setFlowTree`, `renderSampleFlow`)
- `static/` — files copied into the build as they are:
  - `worker.js` — streaming pipeline in a classic Web Worker: Prodigal → marker-only Pfam + TIGRFAM hmmsearch
   (pressed DBs) → ESM2 t6 embeddings (fp32 or int8, selectable in Settings; desktop default fp32,
   phones default int8) → returns marker embeddings
  - `classify-worker.js`, `wasm-shim.js`, `cache-store.js` — classifier worker, `WebAssembly.Memory` shim, IndexedDB cache
  - `ort/` — onnxruntime-web 1.31.1 CPU-only bundle (`ort.wasm.min.js` + `ort-wasm-simd-threaded.{mjs,wasm}`),
    copied from the `onnxruntime-web` dev dependency
  - `wasm-tools/` — Prodigal and hmmsearch wasm builds
  - `assets/barbet-dog.png` — cropped transparent dog from the logo (brand mark + Files illustration);
    `assets/barbet-logo.png` is the original logo (used by the social tags through R2)
  - favicons (`.ico` 16/32/48 + PNG 16/32/192 + 180 px apple-touch-icon, all generated from the dog logo)
- `serve.py` — local server for the built site: COOP/COEP headers (SharedArrayBuffer / threaded wasm), gzip-on-the-fly for
  `.wasm/.js/.mjs/.css/.json/.svg` + pressed HMM files (prodigal.wasm 11.3 MB → 0.58 MB), immutable
  caching for successful `/_app/immutable /assets /ort /wasm-tools` responses only (404s are `no-store`), binds 127.0.0.1

The remaining `assets/` files are the local, gitignored mirror of the R2 bucket. They are never part of a build:
- `assets/rank1024_int8.onnx` — knowledge-distilled rank-512 low-rank classifier, `MatMulNBits` 8-bit weights (block 32, symmetric) after QAT (73 MB; genus 0.986 / species 0.949 / high-conf greedy 0.984 on the 1,000-genome validation sample; **default model everywhere**, labeled `Distilled (fast, 73 MB)`; only model on phones)
- `assets/nbits4_bs128_asym_acc4.onnx` — full model, 4-bit `MatMulNBits` (block 128, asymmetric, accuracy_level 4), non-distilled (233 MB; genus 0.985 / species 0.957 / high-conf greedy 0.990; desktop only), labeled `Full 4-bit (more accurate, 233 MB)`
- `assets/full_dynint8.onnx` — full model, dynamic int8 (`quantize_dynamic`, QInt8 per-channel), non-distilled; most accurate and fast in ORT-web (436 MB; genus 0.995 / species 0.977 / high-conf greedy 0.994; desktop only), labeled `Full int8 (most accurate, 436 MB)`
- `assets/nbits8_asym_b64.onnx` — full model, `MatMulNBits` 8-bit asymmetric (block 64, accuracy_level 4), non-distilled (469 MB; genus 0.988 / species 0.969 / high-conf greedy 0.990; desktop only; slower than Full int8 in wasm), labeled `Full 8-bit (higher accuracy, 469 MB)`
- `assets/esm2_t6_8M_layer6.onnx` — ESM2 t6 8M, layer-6 representations fp32 (30 MB; desktop default — exact parity with the training embeddings, 187 ms per 300-aa / 566 ms per 700-aa sequence at 1 thread); selectable as `esm_fp32`
- `assets/esm2_t6_8M_layer6_int8.onnx` — ESM2 t6 8M, layer-6 representations dynamic int8 (7.9 MB; phone default; pooled embedding vs fp32 max abs diff 0.056, cosine 0.9991–0.9995); selectable as `esm_int8`
- `assets/bac120-pfam.hmm.h3*`, `assets/bac120-tigrfam.hmm.h3*` — pressed BAC120 marker HMM databases
  (6 Pfam + 114 TIGRFAM = 120 models, 20.8 MB vs 35.7 MB for the full GTDB-Tk marker sets; `hmmpress`)
- `assets/tree.json.gz` — hierarchical-softmax taxonomy tree (76,636 nodes, 66,345 slots)
- `test/` — sample files (`ecoli.fna`, `ecoli.orfs.faa`, globin HMMs, demo stacks)
  `ecoli.fna` is *E. coli* K-12 MG1655 (RS_GCF_000005845.2), which GTDB r232 (the tree's taxonomy)
  labels `g__G047199095;s__G047199095 sp047199095` — an acknowledged r232 WitChi-filtering artifact
  that moved several K-12 strains out of `Escherichia` (GTDB forum topic 827; to be fixed in the next
  release). The r232-trained model sits near the boundary for this genome: fresh runs call it
  `G047199095 sp047199095` (p ≈ 0.51 with the 120-marker default, 0.60 at 64 markers; 3/8 stacks
  agree), while some run states call it `Escherichia coli` (p ≈ 0.76) — the biological name, but not
  the r232 training label. ESM2 int8 vs fp32 gives the same call.

## Local development and run
```bash
npm install
npm run dev                  # development server with hot reload, http://127.0.0.1:8766/
npm run check                # svelte-check

npm run build                # static site in build/
python3 serve.py 8766        # serve build/ (or: npm run preview)
```
All three servers send the COOP/COEP headers that threaded wasm needs. Another port works with
`npm run dev -- --port 8767` or `python3 serve.py 8767`, but the R2 bucket's CORS rules allow
`http://127.0.0.1:8766` as the only local origin: on other ports models and taxonomy do not load
unless `ASSET_BASE` points at the local mirror (below).

## Deployment (GitHub Pages)
Pushes to `main` run `npm ci && npm run build` in `.github/workflows/pages.yml` and deploy `build/` to
**https://houndry.github.io/barbet-web/** (also runnable manually with `workflow_dispatch`).
The build uses relative URLs, so the same files work under `/barbet-web/` and at the root of a custom
domain such as `https://barbet.cpg.org.au`. Vite hashes the app's scripts and styles; `cache-store.js` and
the workers are requested with `?v=<commit>` (`kit.version.name` in `svelte.config.js`).
GitHub Pages cannot send COOP/COEP headers, so the app falls back to single-threaded wasm there.
Model/data assets stay on the `barbet-models` R2 bucket, so the bucket's CORS allowed origins must
include **`https://houndry.github.io`** (and any custom Pages domain) or browser fetches of
`https://data.barbet.cpg.org.au/assets/...` are blocked.

Model/data assets (classifier + ESM2 ONNX weights, pressed BAC120 marker HMM DBs, `tree.json.gz`,
`demo_esm.json`) are served from the `barbet-models` Cloudflare R2 bucket behind the custom domain
`https://data.barbet.cpg.org.au/assets/` (`ASSET_BASE` in `static/cache-store.js`). To run against the local
`assets/` directory instead, set `ASSET_BASE` to `new URL("assets/", global.location.href).href`; the
dev and preview servers and `serve.py` expose the mirror at `/assets/`.
Upload/refresh the bucket with the helper script (uses the global `rclone` `r2:` remote;
override the target with `BARBET_ASSETS_REMOTE` if needed):

```bash
./sync-assets.sh              # rclone copy assets + static/assets -> r2:barbet-models/assets (checksum + immutable cache header)
./sync-assets.sh --dry-run    # preview changes; extra flags are passed through to rclone
```

## App UI — Files intake + Lab Workbench (Field Ledger style, Mission components)
Single-page client-side flow; no back end. Views are driven by the hash (`#/new`, `#/settings`,
`#/model`, or empty for the workbench; old `#/new/configure` links open `#/new`).
- **Files** (`#/new`; also the zero-sample landing): heading + Barbet dog (first run only); big
  dropzone "Drop FASTA files here, or click to browse" (compresses to "Add more files" once staged),
  followed (only while landing is empty: no staged files and no samples) by a note that this is the
  WebAssembly (WASM) Barbet running compressed models in the browser, with GitHub + Barbet portal
  (`https://portal.cpg.unimelb.edu.au/tools/barbet`) links for full-accuracy CLI/portal use;
  staged rows (name, size, remove; duplicate names get a `(2)` label), rejected files listed inline
  with reasons (protein FASTA, binary/ZIP, empty, broken gzip/bgzip). Once files are staged the sticky
  footer shows the compact run settings (Markers 32–120, CPU 1–32, Model select
  Distilled (fast, 73 MB)/Full 4-bit (more accurate, 233 MB)/Full int8 (most accurate, 436 MB)/Full 8-bit (higher accuracy, 469 MB) — the full models are disabled on phones; Repeats and
  the other full controls live on the Settings page), an
  `All settings` link to `#/settings`, inline validation hints and the
  primary `Run N genomes` button (starts immediately; no separate Configure screen).
  **`.gz` files are supported**: gzip/bgzip is detected by magic bytes and decompressed in the browser
  via `DecompressionStream("gzip")` for format sniffing and at run time (BGZF blocks are unpacked
  one member at a time; binary files with NUL bytes are rejected with "Not a text FASTA file.
  Unzip it first."). Zero samples hides the sidebar,
  Export and top-bar buttons (top bar = brand + Settings); dropping FASTA anywhere adds to the view.
- **Run settings** (full controls live on the **Settings** page, `#/settings`): one ledger sheet
  with four rows — Markers (presets 32/64/96/120 + exact 32–120), Repeats (presets 1/2/4/8 + exact 1–10),
  CPU budget (presets 2/4/8/16 + exact 1–32 threads shared by all running stages; memory budget
  is derived automatically: ~half reported RAM, floor 4 GB desktop / 2 GB phones), Model (radio list
  with size, species/genus/high-conf greedy accuracy and a `Model card` link per model), Embedding model (radio list for
  ESM2 t6 fp32 30 MB vs int8 7.9 MB; default is device-dependent, desktop fp32 / phones int8; stored as
  `embeddingModel` in `barbet.settings.v1`) — validation messages instead of silent clamping,
  `Reset to defaults` (restores built-in values: 64 markers × 2 repeats, Distilled (fast, 73 MB)
  default on desktop and phones, device-default ESM2 t6 embedding model (fp32 desktop / int8 phones),
  auto CPU budget). Every valid change is saved immediately as the
  default in this browser (localStorage `barbet.settings.v1`); there is no Save button. The footer
  on Files edits the same settings and also updates the saved defaults. Esc/Back returns to the
  previous view; ⌘/Ctrl+Enter starts the run from Files (or opens Add samples from the workbench).
- **Workbench**: top bar (brand, running spinner, `＋ Add samples` / `Add samples · N`, Export, Settings; the Add samples button is hidden while already on the Add samples / Files page),
  left sample sidebar (search, **Group by** select — Species default, Sequence hash [identical
  normalized nucleotide sequence hashed: FASTA headers, line wrapping, case and whitespace ignored,
  so file name / re-wrapped / renamed copies / different-model reruns of the same sequence group
  together to compare; group label = `Sequence <8-char hash> · genome size`, full hash in title,
  no file names; pending hashing joins `Sequence pending`], Confidence [Running/Low/Medium/Queued/High], Run settings
  [model · markers × repeats], and **None** (flat list, no group headers) — with sticky group
  headings, counts and a chevron button to collapse/expand each group (aria-expanded/aria-controls;
  collapsed groups hide rows and are skipped by list keyboard navigation; collapse state is kept
  per group dimension/key while the page lives). Group order and sample order within each group
  follow the **Overview table's current sort** (group appears at the position of its first sorted
  sample; None = sorted table order flat), so clicking any Overview header reorders the sidebar too;
  active-filter pill when confidence-filtered; live rows with confidence badge + probability meter;
  hidden at zero samples), centre pane:
  - **Overview**: Mission-style clickable KPI strip (Samples / High confidence / Medium confidence /
    Low confidence filter with pressed state, Mean species p with rug + `High at 0.70`, Elapsed) +
    results table with the sample-list status glyphs in front of each sample name (green high
    circle, amber medium triangle, red low diamond, queued ring, running spinner). Every column header
    is a sort button (Sample, Species, Confidence, optional Settings, p, Agreement, Markers, Time —
    **no Genus column**) with `aria-sort` + ▲/▼/↕ indicator; clicking toggles asc/desc (numeric columns
    p/Agreement/Markers/Time default descending), missing pending values sort last, tie-break newest
    first; table order is independent of sidebar groups. Pending rows show live stage/download
    progress in a fixed-width `.live-note` cell (34ch, tabular numerals, ellipsis + title tooltip),
    so marker/download progress changes never shift table columns. Confidence thresholds: **High** p ≥ 0.70,
    ≥ 32 embedded markers and stack agreement ≥ 0.75; **Medium** below a High cutoff (p < 0.70,
    < 32 markers, or agreement < 0.75 when 2+ stacks) but above Low; **Low** below the Low cutoffs
    (p < 0.50 or < 16 markers) or on a pipeline error. Internal keys use the same confidence
    vocabulary: state/localStorage `barbet.confidence.v1` with `highP`, `highMarkers`, `lowP`,
    `lowMarkers`, `agreeMin`; persisted state values `high` / `medium` / `low`; filter/group/sort
    keys `confidence`; CSS classes `.badge-high/.badge-medium/.badge-low`, `.is-high/.is-medium/.is-low`,
    `.v-high/.v-medium/.v-low`, `.confidence-form/.confidence-row/.confidence-rule/.confidence-input/.confidence-error`;
    color tokens `--success*`, `--caution*`, `--danger*`. Old `barbet.qc.v1` (`warnP/warnMarkers/failP/failMarkers`)
    is migrated to the new key and removed on load. UI cutoffs editable in Settings → Confidence
    cutoffs (agreement is Medium-only and ignored for a single stack; Reset restores 0.70/32/0.75 and 0.50/16).
  - **Model page** (`#/model`, opened by clicking the model name on a sample or in Settings → Models):
    model card (species/genus/high-conf greedy accuracy, taxonomy, predictable ranks, input, active embedding model) + searchable list of the 57,613
    predictable species with their lineage, to check whether a species is in the model's taxonomy.
  - **Sample**: species as the h1 (italic serif, linked to its GTDB entry
    `https://gtdb.ecogenomic.org/tree?r=…` in a new tab) with file name + confidence badge above, lineage
    breadcrumb, key stat tiles (Taxonomy first; Model and Stacks moved to the Model panel at the
    bottom with accuracy, taxonomy release, predictable rank counts — 57,613 species / 13,847
    genera … — and stack details) + Run details section with one `.kpis` grid containing the six
    runtime tiles (chunks, gene prediction, marker finding + embedding, classification, model load,
    mean marker length) followed directly by **six cache KPI tiles** (cache hits/lookups and %,
    gene-prediction genome memo hit/miss with memory/IndexedDB source, marker chunks reused vs
    newly scanned, embedding hits by level: genome memo / memory LRU / IndexedDB sequence cache /
    ESM computed, classifier cache level memory/IndexedDB/download, ESM model cache level), taxonomy flow with hover
    tracing (upstream lineage + downstream descendants highlighted, readout line below) and
    "Largest taxa per rank" slider — initial render scrolls the host to the right edge so the species
    call is visible on narrow screens — per-stack predictions; `Rerun` (puts the sample file back on
    Files with its markers/repeats/model settings and reuses its memoized gene predictions, marker
    search results and marker embeddings; disabled while the sample is running) and `Remove`
    actions; running samples show the stage lane with overall %, segment bars + per-stage counts and timings and a
    ticking timer (continuous time-based fill for uncounted stages, no log lines); failed samples
    show the error with guidance. Asset downloads fill the bar and rename the stage that owns them
    — classifier weights in Classifying (when not loaded in the classifier worker or browser cache),
    ESM2 weights in Embedding markers and pressed marker DBs in Finding markers (when not in the
    browser cache) — to `Downloading…` with byte counts (e.g. `12.0 MB / 69.3 MB`), then switch
    back to the stage's name and reset the bar so the stage's own counts / time curve fill it
    again.
  - **Export dialog** (taxonomy.tsv, top_taxa.tsv, results.json, run_config.json — previews,
    per-file Download, Download all; `?debug=1` exposes `window.__barbetExport` for tests) and
    **Settings & about** (`#/settings`: about text below the header — WASM BarbetWeb note with
    GitHub + CPG Portal links, plus `BarbetWeb on GitHub ↗` repo link — full Run settings + auto-saved defaults, Confidence cutoffs,
    model accuracies + predictable species count + taxonomy rank counts, editable confidence cutoffs, Browser cache
    (models & data + rerun cache + marker embeddings counts/sizes, Clear cache), runtime/tree
    node count, keyboard shortcuts). `run_config.json` includes `taxonomy`, `confidence` cutoffs and `resources`.
  - Top bar shows taxonomy-tree loading/error status (hidden once ready); running samples show
    progress in the lane and top-bar spinner. `beforeunload` warns while a run is active or results
    are unexported.

## HMMER SSE scoring bug (fixed)
The first wasm hmmsearch build returned 0 hits on known homologs. Diagnosis:
- All SSE intrinsics used by HMMER matched native gcc (tested 30+ intrinsics incl. packus/packs/subs/adds).
- Instrumented `p7_SSVFilter`: wasm gave `xE=128` (baseline) vs native `253`; the `om->sbv`/`om->rbv` lookup tables differed — negative bytes were 0 in wasm.
- Root cause: `biased_byteify()` / `unbiased_byteify()` in `src/impl_sse/p7_oprofile.c` do
  `(uint8_t) sc` on a **negative float** (UB). x86 wraps (e.g. -4 → 252), wasm's saturating
  truncation gives 0, corrupting the SSV/MSV score tables.
- Fix (HMMER_WASM_FIX): compute `int sc_i = (int) sc; ... (uint8_t)(sc_i & 0xFF)` explicitly.
  After fix: globin tutorial 45/45 hits, identical scores to native; E. coli ORFs + Pfam-A → 18
  rows, + tigrfam → 128 rows, 120/120 BAC120 markers.

Patches applied in `/data/scratch/projects/punim2199/onnx/wasm/hmmer-3.4`:
- `easel/esl_cpu.c`: wasm `cpuid` branch reporting SSE/SSE2 bits
- `src/impl_sse/p7_oprofile.c`: HMMER_WASM_FIX in biased_byteify/unbiased_byteify
- shim `x86intrin.h` (`#include <emmintrin.h>`) via `-I`
- configure `--enable-sse --disable-threads`, CFLAGS `-O2 -msimd128 -msse2`, LDFLAGS modularize.

## Full genome pipeline in the browser (streaming, Web Worker + threaded wasm)
Drag a nucleotide genome FASTA onto the drop zone. Everything heavy runs in shared stage workers
started from `worker.js` (one Prodigal worker per job, persistent HMM worker pools per marker DB, one
persistent ESM2 ORT worker; `classify-worker.js` for the 30–90 ms classifier), admitted by a
CPU/memory resource scheduler in `src/lib/engine/engine.js`:

1. **Prodigal** (WASM, in a sub-worker) — `-p single` for complete genomes (≥2 Mb total) or `-p meta`
   for short/fragmented input; built with `-O3 -flto -msimd128` (byte-identical output, ~23 % faster
   than `-O2`). While Prodigal computes, the HMM DB workers and the ESM2 session preload in parallel.
2. **Streamed HMMER** — predicted proteins are shuffled and streamed in chunks of 400 through
   **shared, persistent** hmmsearch workers (`hmm` stage: Pfam `-E 0.001 --domE 0.001`, TIGRFAM
   `--cut_nc`) using **pressed marker-only** HMM databases
   (`assets/bac120-{pfam,tigrfam}.hmm.h3{f,i,m,p}`: the exact 120 BAC120 stems, built with `hmmpress`):
   20.8 MB instead of 35.7 MB, 120 profiles instead of 210. Each DB keeps a worker pool that grows on
   demand (up to 4 workers per DB) while chunks from different samples overlap and the memory budget
   allows; loaded DBs are reused across chunks and samples.
3. **Streamed ESM2** — each chunk's BAC120 marker proteins are embedded immediately with ESM2 t6
   (`assets/esm2_t6_8M_layer6{,_int8}.onnx`: selected in Settings, desktop default fp32, phone
   default 7.9 MB int8; pooled embedding vs fp32 max abs diff 0.056, cosine 0.9991–0.9995;
   simulated int8-level embedding noise
   does not change classifier accuracy) in a single persistent ESM2 worker whose ORT thread count is half the CPU budget
   (1–4 threads), overlapping the next chunk's hmmsearch. Batching was evaluated and reverted:
   microbenchmarks showed only ~9–25% ESM-stage gain and a few % end-to-end (HMMER dominates), while
   dynamic int8 batch scaling shifted probabilities (E. coli 64 markers p 0.8107 → 0.8263), so the
   single-sequence embedding path is kept for deterministic, lower-complexity results.
   Streaming stops once **markers to embed** (control, default 120, 32–120) marker embeddings are
   accumulated; genomes with fewer markers scan all chunks. Marker-budget ablation on the
   1,000-genome validation sample (app stack + logit-averaging flow, 3 subset seeds, mean species
   accuracy): `nbits4_asym` 94.9 % at 32 markers / 96.5 % at 64 / 96.9 % at 96 / 97.1 % at 120;
   `rank1024_int8` 94.1 / 95.8 / 96.0 / 96.3 %. More markers is monotonically better (the gain is
   marker-pool coverage per stack, not extra averaging — `repeats` above 2 at fixed markers adds
   nothing), hence the 120-marker default.
4. **Resampling + classifier** — the embedded markers are packed into 32-marker stacks following
   barbet's `BarbetPredictionDataset` with the `repeats` control (default 2 = barbet default, minimum
   number of times each embedding is used): chunks of the index set, remainder carried into the next
   stack, without replacement where possible (with replacement if <32 markers); n embeddings × repeats
   r → ≈ ceil(r·n/32) stacks. All stacks run through the classifier in one batch (distilled rank-512
   nbits8, full nbits4, or full dynamic int8; ~30–450 ms at 1 wasm thread for a 4-stack batch), each
   stack's greedy prediction is logged, then the per-rank taxon
   probability distributions (hierarchical softmax) are averaged across stacks: consensus path per
   rank, probability = mean per-rank probability, species agreement k/n stacks reported → per-genome
   Sankey flows + top-N per-rank taxa.

**Mobile wasm memory.** The iPhone Safari error
`no available backend found ... [wasm] RangeError: Out of memory` was a refused *address-space
reservation*, not a RAM shortage: ORT asks for a shared `WebAssembly.Memory` with a 4 GiB maximum,
but WebKit/iOS only allows three "fast" wasm memories (each reserving 4 GiB + 8 MiB) per process, and
Prodigal + Pfam + TIGRFAM already take those slots. Fixes now in the app:
- `wasm-shim.js` (imported by `worker.js` and `classify-worker.js`; the main thread creates no wasm)
  installs a `WebAssembly.Memory` proxy that tries the original request first and, only on a `RangeError`
  for a shared memory with `maximum > 16384`, retries with 1 GiB then 512 MiB. ORT's 4 GiB request is
  the only one affected; Emscripten's unshared memories pass through.
- Phones process one genome at a time (active-sample cap 1) with the same concurrent preload; if a
  stage still fails with an OOM-class error, `runSample` resets the stage pools and retries once on
  the serial schedule (`serial: true`), and a `sessionStorage` marker makes the next run start
  serial if iOS killed the page mid-run.
- On phones the HMM and ESM2 stage workers are torn down after each sample's embeddings so their
  heaps are freed before the classifier session loads and before the next sample; Prodigal's worker
  is terminated right after gene calling on every device.
- The app loads the CPU-only ORT bundle (`ort/ort.wasm.min.js`, 14.8 MB wasm) instead of the
  webgpu/jsep build; the classifier session stays cached.
- Four models are shipped for comparison (all browser-tested with ORT-web WASM, batch-4 warm times at
  1 thread in WebKit): distilled rank-512 (73 MB, 8-bit blockwise `MatMulNBits` after QAT; wasm heap
  ~350 MB; runs on phones; ~300 ms), non-distilled full 4-bit (233 MB; ~2.3 GB heap; desktop only;
  ~1700 ms), non-distilled full dynamic int8 (436 MB; ~2.3 GB heap; desktop only; ~285 ms — the
  most accurate model, 0.995 genus / 0.977 species, and faster than the blockwise models because it
  uses `MatMulInteger` instead of blockwise dequantisation), and non-distilled full `nbits8` asymmetric
  block-64 (469 MB; 0.988 / 0.969; ~1750 ms — MatMulNBits 8-bit, dominated by Full int8 but kept for
  comparison).
Measured in WebKit/WKWebView with an iPhone UA on a 6 Mb genome: concurrent+shim 11.7–13.3 s vs
22.5–25.2 s for the earlier serial phone path (desktop 12.2–15.0 s); peak WebContent ~1.4–1.6 GB.
Real-device verification is still recommended: 5 genomes in a row, OOM fallback, and the page-kill
marker.

**Rerun memoization (memory + IndexedDB).** Each sample keeps its original `File` reference and a
pipeline memo object: predicted proteins from Prodigal, the deduped Bac120 marker hits found per
scanned gene chunk, and ESM embeddings keyed by marker stem (`Float32Array(320)`, ~1.25 KB/marker;
proteins are the bulk at ~1–2 MB for a 4.6 Mb genome). A rerun from the sample `Rerun` button stages
the file on Files and replays the memo: fully cached settings (same marker target/repeats/model, or
lower marker target) only resample + classify (~0.2 s); changing markers upward scans only the
remaining chunks and embeds only missing markers. Results are bit-identical to a fresh run at the
same settings. The memo records its `embeddingModel`: switching fp32/int8 clears only the
memoized marker embeddings and recomputes them with the selected ESM2 build while reusing gene
predictions and marker hits. Completed/failed runs persist the memo in IndexedDB (`barbet-cache` → `pipeline`,
keyed by SHA-256 of the genome text, most recent 100 genomes kept by default; configurable in Settings); re-uploading the same genome after
a page reload restores it, so a fresh upload can also hit the cached protein/marker/embedding path.
The memo is freed from page memory when the sample and its staged copies are removed; the persisted
copy stays until it is pruned (LRU) or cleared from Settings → Browser cache.

**Sequence-keyed marker embedding cache.** ESM embeddings are also cached by embedding model + exact
marker protein sequence (`barbet-cache` → `embeddings`, `e2:<embeddingModel>:<sequence>` key,
320-float vector + length), with an
in-memory LRU (1024 sequences) in front of IndexedDB (LRU 2048 sequences, trimmed to 1536). A genome
never seen before still runs Prodigal + HMM, but any marker protein whose exact sequence was
embedded by an earlier genome (fragments, duplicate assemblies, re-wrapped/renamed files, identical
marker alleles in related strains) resolves from the sequence cache and never enters the ESM worker.
Verified with a renamed-header copy of the 150 kb fixture after reload: the genome hash missed
(pipeline cache stored 2 genomes) but all 11 marker embeddings hit the sequence cache (stayed at 11
entries, 23.8 KB), marker+embedding time fell from 1.42 s to 269 ms and total run from 3.14 s to
1.59 s with the same call/p. Settings → **Browser cache** shows `Marker embeddings N proteins · size`.
Cross-genome HMM search results and Prodigal proteins are still per-genome (HMM runs on 400-protein
chunks), so only the expensive per-protein ESM embeddings are shared by sequence.

**Model & data cache (IndexedDB).** `cache-store.js` (classic script loaded by `src/app.html` and the
workers) wraps asset fetches in a best-effort IndexedDB cache (`barbet-cache` → `assets`,
`ASSET_VERSION` prefix, bump it when replacing an asset at the same path). Cached assets:
classifier ONNX weights actually used (`rank1024_int8.onnx` 73 MB or `nbits4_bs128_asym_acc4.onnx`
233 MB; quota failures are ignored gracefully), ESM2 model (30 MB fp32 / 7.9 MB int8; both cacheable
as selected), ESM vocab, all 8 pressed Bac120
HMM files (~20.8 MB), and `tree.json.gz` (~0.8 MB). On a later visit the page/workers read those
from IndexedDB instead of the network (verified: no asset requests on rerun/reload, model load
reported 0 ms). ORT/wasm-tools scripts and wasm binaries still load through `importScripts`/ORT
internal fetch and rely on the browser HTTP cache. IndexedDB is best-effort: if unavailable or
blocked, calls fall back to network without failing the run. Settings → **Browser cache** shows
stored file counts/sizes, rerun-cache genomes and sequence-embedding proteins, a **Rerun cache limit**
select (0/4/8/16/32/64/100/200/500 genomes, default 100; stored in `barbet.cache.v1`; lowering prunes older pipeline
memos immediately; 0 disables loading/persisting rerun memos in IndexedDB, while in-memory sample
caches remain until reload), and **Clear cache** clearing all six `barbet-cache` stores (`assets`,
`assetMeta`, `pipeline`, `pipelineMeta`, `embeddings`, `embeddingMeta`), dropping per-sample
in-memory memos and the in-memory sequence LRU, and (when no run is active) releasing loaded worker
sessions (`clearRuntimeCache()`, so the next run reloads models from the network). IndexedDB rerun
memo sizes: measured 150 kb fragment ≈115 KB; full 4.64 Mb *E. coli* ≈3 MB worst case (protein
strings dominate), so 100 full genomes can hold ≈300 MB and 100 fragments ~10–40 MB; `cache-store.js`
`putPipeline(record, limit)` prunes by `updatedAt` LRU and `prunePipeline(limit)` is exported.
Marker-embedding cache limit: IndexedDB LRU max **2048 sequences**, trimmed to **1536** when
exceeded (one Float32Array(320) + sequence key each; measured 11 proteins = 23.8 KB ≈ 2.2 KB/protein
→ ~4.5 MB max); in-memory LRU is 1024 sequences. That limit is currently fixed, not in Settings
(the embedding cache is small relative to models/rerun memos).

**Resource scheduler (Snakemake-style).** Every running stage requests resources from
`ResourceScheduler`: Prodigal `1 CPU + 500 MB` (one worker per job, terminated after gene calling),
each HMM search `1 CPU` on a per-DB worker pool (`80 MB` reservation per worker, up to 4 workers per
DB), each ESM embed `esmThreads` CPU (`650 MB` per worker, single worker/session because ESM2 is
memory-bandwidth bound), each classify `half the budget` CPU (`350 MB` Distilled / `2300 MB` full
models reserved per loaded model). Exclusive locks serialize the one ESM worker, the classifier and each HMM
slot. CPU budget is the Settings/footer setting (`hardwareConcurrency` by default, 1–32); memory
budget is automatic: `max(4096, min(8192, deviceMemory*512))` MB desktop (4096 MB when Safari does not
expose `deviceMemory`) and 2000 MB on phones. The queue caps genomes in flight at the CPU budget
(1 on phones) so e.g. CPU budget 8 can run up to 8 Prodigal jobs concurrently when memory allows,
while HMM/ESM jobs of the first finishers interleave with later Prodigal jobs.

Measured on E. coli K-12 (64 markers, Chromium, 8 logical cores): serial 2 samples 21.7 s; 4 concurrent
samples **26.9 s** vs ~43 s serial (**~1.6×**): all four Prodigal jobs run together (~4.3 s), then the
shared HMM pools keep 2 DB work queues saturated; the single ESM2 session (~5 s per sample) and its
memory-bandwidth-bound ORT threads are the remaining ceiling. CPU budget 2 works with everything
serializing safely (ESM 1 thread). Scaling stays sublinear because ESM2 and HMMER already saturate
the cores/memory bandwidth at one or two samples.

E. coli K-12 (4.6 Mb, 4319 proteins, 64 markers, Chromium on an 8-logical-core M-series):
Prodigal ~4.5 s + streamed HMMER/ESM ~5.7–6.2 s + classifier 0.1 s = **~10.4 s warm / ~11.3 s cold**
(previous full-marker DBs with per-sample HMM sub-workers: ~15.4 s cold).

**Server**: serve the build with `python3 serve.py 8766` (not `python3 -m http.server`). It adds
`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, making the
page cross-origin isolated so SharedArrayBuffer enables multi-threaded onnxruntime-web
(`ort.env.wasm.numThreads` = the scheduler's thread budget), plus `Cache-Control: no-cache` for local dev.

Note: a pthread HMMER wasm build (`--enable-threads`, `-pthread`) deadlocks when `callMain` runs
synchronously in a Web Worker (Emscripten's main-runtime thread must service proxied calls from pthread
children; blocking it in `callMain` stalls them), so Pfam/TIGRFAM run as single-thread HMM stage
workers (in per-DB pools) instead of `--cpu`.

Marker HMM databases: pressed `bac120-pfam.hmm.h3*` / `bac120-tigrfam.hmm.h3*` filtered from barbet's
GTDB-Tk release95 marker HMMs (`tests/data/markers/{pfam,tigrfam}/*.hmm`) to the 120 BAC120 stems and
`hmmpress`-ed with HMMER 3.4; WASM in `static/wasm-tools/{prodigal,hmmsearch}.{js,wasm}`. Note: filtering
removes non-BAC120 models that previously competed in the best-hit-per-protein step, so results can
differ slightly from the earlier DBs (E. coli K-12 p 0.8113 → 0.8107, same lineage/counts).
