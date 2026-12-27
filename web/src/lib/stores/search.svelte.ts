import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { deleteSearchHistory, getSearchHistory, recordSearchHistory } from '@immich/sdk';

const STORAGE_KEY = 'lumina_recent_searches_v1';

const normalizeTerm = (term: string) => term.trim().toLowerCase().replaceAll(/\s+/g, ' ');

const readStoredTerms = (): string[] => {
  try {
    if (typeof localStorage === 'undefined') {
      return [];
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return [];
  }
};

const writeStoredTerms = (terms: string[]) => {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(terms));
  } catch {
    return;
  }
};

const removeStoredTerms = () => {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    return;
  }
};

class SearchStore {
  savedSearchTerms = $state<string[]>(readStoredTerms());
  matchedHistoryTerms = $state<string[] | null>(null);
  totalHistoryCount = $state(0);
  isSearchEnabled = $state(false);
  private searchSeq = 0;

  constructor() {
    eventManager.on({
      AuthLogout: () => this.clearCache(),
    });
  }

  async loadRecent(limit = 5): Promise<void> {
    try {
      const { items, total } = await getSearchHistory({ limit });
      this.savedSearchTerms = items;
      this.totalHistoryCount = total;
      writeStoredTerms(items);
    } catch {
      return;
    }
  }

  async searchHistory(query: string, limit = 10): Promise<void> {
    const trimmed = query.trim();
    if (!trimmed) {
      this.matchedHistoryTerms = null;
      return;
    }
    const seq = ++this.searchSeq;
    try {
      const { items, total } = await getSearchHistory({ query: trimmed, limit });
      if (seq === this.searchSeq) {
        this.matchedHistoryTerms = items;
        this.totalHistoryCount = total;
      }
    } catch {
      return;
    }
  }

  clearFilteredHistory(): void {
    this.searchSeq++;
    this.matchedHistoryTerms = null;
  }

  async recordTerm(term: string, recentLimit = 5, persistRemote = true): Promise<void> {
    const trimmed = term.trim();
    const normalized = normalizeTerm(trimmed);
    if (!normalized) {
      return;
    }

    const filtered = this.savedSearchTerms.filter((item) => normalizeTerm(item) !== normalized);
    const updated = [trimmed, ...filtered].slice(0, Math.max(1, recentLimit));
    this.savedSearchTerms = updated;
    writeStoredTerms(updated);

    if (!persistRemote) {
      return;
    }

    try {
      await recordSearchHistory({ searchHistoryCreateDto: { query: trimmed } });
    } catch {
      return;
    }
  }

  async removeTerm(term: string, recentLimit = 5): Promise<void> {
    const normalized = normalizeTerm(term);
    this.savedSearchTerms = this.savedSearchTerms.filter((item) => normalizeTerm(item) !== normalized);
    if (this.matchedHistoryTerms) {
      this.matchedHistoryTerms = this.matchedHistoryTerms.filter((item) => normalizeTerm(item) !== normalized);
    }
    writeStoredTerms(this.savedSearchTerms);

    try {
      await deleteSearchHistory({ query: term });
      await this.loadRecent(recentLimit);
    } catch {
      return;
    }
  }

  async clearAll(): Promise<void> {
    this.savedSearchTerms = [];
    this.matchedHistoryTerms = null;
    this.totalHistoryCount = 0;
    removeStoredTerms();

    try {
      await deleteSearchHistory({});
    } catch {
      return;
    }
  }

  clearCache() {
    this.savedSearchTerms = [];
    this.matchedHistoryTerms = null;
    this.totalHistoryCount = 0;
    this.isSearchEnabled = false;
    removeStoredTerms();
  }
}

export const searchStore = new SearchStore();
