<script>
  import { CONFIDENCE_LONG_LABEL } from "../confidence.js";
  import { taxonName } from "../format.js";
  import { keepFocus } from "../keep-focus.js";
  import { app } from "../state/app.svelte.js";
  import { focusById } from "../state/navigation.js";
  import { clearFilters, list, SAMPLE_GROUPS, toggleGroup } from "../state/sample-list.svelte.js";
  import SampleRow from "./SampleRow.svelte";

  const openId = $derived(app.view === "files" || app.view === "settings" ? null : app.selectedId);
  const openVisible = $derived(list.visible.some((sample) => sample.id === openId));

  // The pressed control goes away with its filter, so focus moves to the search field.
  function removeFilter(key, value) {
    app.filter[key] = value;
    focusById("search");
  }

  function clearAll() {
    clearFilters();
    focusById("search");
  }
</script>

{#snippet pill(label, remove)}
  <button type="button" class="chip" aria-label="Remove filter: {label}" onclick={remove}>{label} <span aria-hidden="true">×</span></button>
{/snippet}

<aside class="side" id="side" aria-label="Samples" hidden={!app.samples.length}>
  <h2 class="side-head">Samples <span class="count num" id="side-count">{list.counts.all}</span></h2>
  <div class="toolbar" id="toolbar" role="search">
    <input class="input" type="search" id="search" placeholder="Search file or taxon" aria-label="Search samples by file name or taxon" autocomplete="off" spellcheck="false" bind:value={app.filter.query}>
    <label class="sort"><span>Group by</span><select class="input select" id="group" bind:value={app.group}>
      {#each Object.entries(SAMPLE_GROUPS) as [key, { label }] (key)}
        <option value={key}>{label}</option>
      {/each}
    </select></label>
    <div class="filters" id="filters" hidden={!list.isFiltered}>
      {#if app.filter.confidence !== "all"}
        {@render pill(`${CONFIDENCE_LONG_LABEL[app.filter.confidence]} only`, () => removeFilter("confidence", "all"))}
      {/if}
      {#if app.filter.taxon}
        {@render pill(taxonName(app.filter.taxon), () => removeFilter("taxon", ""))}
      {/if}
      <span class="help num">{list.shownText}</span>
    </div>
  </div>
  <div class="sample-list" id="sample-list" role="listbox" tabindex="0" aria-label="Samples" hidden={!list.filtered.length} aria-activedescendant={openVisible ? `opt-${openId}` : undefined} {@attach keepFocus}>
    {#each list.groups as group, index (group.key)}
      {#if group.collapseKey === null}
        {#each group.samples as sample (sample.id)}
          <SampleRow {sample} selected={sample.id === openId} />
        {/each}
      {:else}
        <div class="sample-group" role="presentation">
          <button type="button" class="group-head" id="side-group-{index}" aria-expanded={!group.collapsed} aria-controls="side-group-rows-{index}" onclick={() => toggleGroup(group.collapseKey)}>
            <span class="group-label" title={group.title}>{group.label}</span>
            <span class="group-count num">{group.samples.length}</span>
            <span class="group-chevron" aria-hidden="true"></span>
          </button>
          <div class="group-rows" id="side-group-rows-{index}" role="group" aria-labelledby="side-group-{index}" hidden={group.collapsed}>
            {#if !group.collapsed}
              {#each group.samples as sample (sample.id)}
                <SampleRow {sample} selected={sample.id === openId} />
              {/each}
            {/if}
          </div>
        </div>
      {/if}
    {/each}
  </div>
  <div class="side-empty" id="side-empty" hidden={list.filtered.length > 0}><p>No samples match</p><button type="button" class="btn btn-small" onclick={clearAll}>Clear filter</button></div>
</aside>
