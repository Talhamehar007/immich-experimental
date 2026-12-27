<script lang="ts">
  import { focusOutside } from '#lib/actions/focus-outside.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { searchManager } from '#lib/managers/search-manager.svelte.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import { Route } from '#lib/route.ts';
  import { searchStore } from '#lib/stores/search.svelte.ts';
  import { handlePromiseError } from '#lib/utils.ts';
  import { IconButton, shortcuts } from '@immich/ui';
  import { mdiArrowLeft, mdiClose, mdiMagnify } from '@mdi/js';
  import { onDestroy, onMount, tick } from 'svelte';
  import { t } from 'svelte-i18n';
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import SearchFilters from './SearchFilters.svelte';
  import { getSearchTypePlaceholder, isPopoverContent } from './search-bar-utils';

  type Props = {
    grayTheme: boolean;
    onBack?: () => void;
  };

  let { grayTheme, onBack }: Props = $props();

  const userConfigQuery = createQuery(() => ({ ...getUserConfigQuery(), enabled: authManager.authenticated }));
  let historyEnabled = $derived(userConfigQuery.data?.machineLearning.searchCache.historyEnabled ?? true);
  let recentLimit = $derived(userConfigQuery.data?.machineLearning.searchCache.recentLimit ?? 5);

  let showClearIcon = $derived(searchManager.filter.query.length > 0);
  let placeholder = $derived(
    searchStore.isSearchEnabled ? getSearchTypePlaceholder(searchManager.filter.queryType) : $t('search_your_photos'),
  );

  let input = $state<HTMLInputElement>();
  let searchFilters = $state<ReturnType<typeof SearchFilters>>();
  let showSuggestions = $state(false);
  let selectedId: string | undefined = $state();
  let filterDebounceTimer: ReturnType<typeof setTimeout> | undefined;

  const listboxId = $props.id();

  const isSearchPathname = (pathname?: string | null) =>
    pathname === '/search' || Boolean(pathname?.startsWith('/search/'));

  afterNavigate(({ to }) => {
    if (to?.url && !isSearchPathname(to.url.pathname)) {
      searchManager.reset();
      searchStore.clearFilteredHistory();
    }
  });

  onMount(() => {
    if (!isSearchPathname(page.url.pathname) && searchManager.filter.query) {
      searchManager.reset();
      searchStore.clearFilteredHistory();
    }
    if (authManager.authenticated && historyEnabled) {
      void searchStore.loadRecent(recentLimit);
    }
  });

  onDestroy(() => {
    if (filterDebounceTimer) {
      clearTimeout(filterDebounceTimer);
    }
    searchStore.isSearchEnabled = false;
  });

  const handleSearch = async () => {
    closeDropdown();
    searchStore.isSearchEnabled = false;
    if (authManager.authenticated && historyEnabled && searchManager.filter.query.trim()) {
      const persistRemote = searchManager.filter.queryType !== 'smart';
      void searchStore.recordTerm(searchManager.filter.query, recentLimit, persistRemote);
    }
    await searchManager.submit();
  };

  const clearSearchTerm = (searchTerm: string) => {
    input?.focus();
    void searchStore.removeTerm(searchTerm, recentLimit);
  };

  const clearAllSearchTerms = () => {
    input?.focus();
    void searchStore.clearAll();
  };

  const onFocusIn = () => {
    searchStore.isSearchEnabled = true;
  };

  const onFocusOut = (event: FocusEvent) => {
    if (isPopoverContent(event)) {
      return;
    }

    searchStore.isSearchEnabled = false;
  };

  const onDropdownFocusOut = (event: FocusEvent) => {
    if (isPopoverContent(event)) {
      return;
    }

    closeDropdown();
  };

  const onHistoryTermClick = async (searchTerm: string) => {
    searchManager.filter.query = searchTerm;
    await handleSearch();
  };

  const onSubmit = () => {
    handlePromiseError(handleSearch());
  };

  const onClear = () => {
    searchManager.filter.query = '';
    searchStore.clearFilteredHistory();
    input?.focus();
  };

  const onEscape = () => {
    closeDropdown();
  };

  const onArrow = async (direction: 1 | -1) => {
    openDropdown();
    await tick();
    searchFilters?.moveSelection(direction);
  };

  const onEnter = (event: KeyboardEvent) => {
    if (!selectedId) {
      return;
    }

    event.preventDefault();
    searchFilters?.selectActiveOption();
  };

  const onInput = () => {
    openDropdown();
    searchFilters?.clearSelection();
    if (filterDebounceTimer) {
      clearTimeout(filterDebounceTimer);
    }
    const query = searchManager.filter.query.trim();
    if (!query || !authManager.authenticated || !historyEnabled) {
      searchStore.clearFilteredHistory();
      return;
    }
    filterDebounceTimer = setTimeout(() => {
      void searchStore.searchHistory(query, Math.max(recentLimit, 8));
    }, 120);
  };

  const openDropdown = () => {
    showSuggestions = true;
    if (authManager.authenticated && historyEnabled) {
      void searchStore.loadRecent(recentLimit);
    }
  };

  const closeDropdown = () => {
    showSuggestions = false;
    searchFilters?.clearSelection();
  };

  const onsubmit = (event: Event) => {
    event.preventDefault();
    onSubmit();
  };
</script>

<svelte:window {@attach shortcuts([{ shortcut: { ctrl: true, key: 'k' }, onShortcut: () => input?.select() }])} />

<div class="relative z-auto w-full" {@attach focusOutside({ onFocusOut })} tabindex="-1">
  <form
    draggable="false"
    autocomplete="off"
    class="text-sm select-text"
    action={Route.search()}
    onreset={() => (searchManager.filter.query = '')}
    {onsubmit}
    onfocusin={onFocusIn}
    role="search"
  >
    <div {@attach focusOutside({ onFocusOut: onDropdownFocusOut })} tabindex="-1">
      <label for="main-search-bar" class="sr-only">{$t('search_your_photos')}</label>
      <input
        type="text"
        name="q"
        id="main-search-bar"
        class="w-full border-b py-4 text-ellipsis text-immich-fg/75 transition-all max-md:py-2 dark:text-immich-dark-fg
        {onBack ? 'h-12 ps-24 text-base' : 'ps-14'}
        {showClearIcon ? 'pe-22.5' : 'pe-14'}
        {grayTheme || showSuggestions ? 'dark:bg-immich-dark-gray' : 'dark:bg-immich-dark-bg'}
        {showSuggestions ? 'rounded-t-3xl shadow-[0_8px_20px_rgba(0,0,0,0.12)]' : 'rounded-3xl bg-gray-200'}
        {searchStore.isSearchEnabled ? 'border-light-200 bg-white dark:border-dark-600' : 'border-transparent'}"
        {placeholder}
        required
        pattern="^(?!m:$).*$"
        bind:value={searchManager.filter.query}
        bind:this={input}
        onfocus={openDropdown}
        oninput={onInput}
        role="combobox"
        aria-controls={listboxId}
        aria-activedescendant={selectedId ?? ''}
        aria-expanded={showSuggestions}
        aria-autocomplete="list"
        {@attach shortcuts([
          { shortcut: { key: 'Escape' }, onShortcut: onEscape },
          { shortcut: { key: 'ArrowUp' }, onShortcut: () => onArrow(-1) },
          { shortcut: { key: 'ArrowDown' }, onShortcut: () => onArrow(1) },
          { shortcut: { key: 'Enter' }, onShortcut: onEnter, preventDefault: false },
          { shortcut: { key: 'ArrowDown', alt: true }, onShortcut: openDropdown },
        ])}
      />

      <SearchFilters
        bind:this={searchFilters}
        id={listboxId}
        isOpen={showSuggestions}
        onClearAllSearchTerms={clearAllSearchTerms}
        onClearSearchTerm={(searchTerm) => clearSearchTerm(searchTerm)}
        onSelectSearchTerm={(searchTerm) => handlePromiseError(onHistoryTermClick(searchTerm))}
        onActiveSelectionChange={(id) => (selectedId = id)}
        onSearch={() => handleSearch()}
      />
    </div>

    {#if showClearIcon}
      <div class="absolute inset-y-0 inset-e-0 flex items-center pe-2">
        <IconButton
          onclick={onClear}
          icon={mdiClose}
          aria-label={$t('clear')}
          size="medium"
          color="secondary"
          variant="ghost"
          shape="round"
        />
      </div>
    {/if}
    <div class="absolute inset-y-0 inset-s-0 flex items-center ps-2">
      {#if onBack}
        <IconButton
          onclick={onBack}
          icon={mdiArrowLeft}
          directional
          aria-label={$t('back')}
          color="secondary"
          variant="ghost"
          shape="round"
        />
      {/if}
      <IconButton
        type="submit"
        aria-label={$t('search')}
        icon={mdiMagnify}
        size="medium"
        onclick={() => {}}
        shape="round"
        color="secondary"
        variant="ghost"
      />
    </div>
  </form>
</div>
