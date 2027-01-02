export type SmartTrigger = 'onUpload' | 'onMetadataChange' | 'manual';
export type SmartMatchMode = 'all' | 'any';

export type SmartCondition =
  | { type: 'dateYear'; years: number[] }
  | { type: 'dateRange'; startDate?: string; endDate?: string }
  | {
      type: 'clipSimilarity';
      prompts: string[];
      minSimilarity: number;
      matchMode: 'any' | 'all';
      negativePrompts?: string[];
      negativeMargin?: number;
    }
  | { type: 'assetType'; assetTypes: ('IMAGE' | 'VIDEO')[] }
  | {
      type: 'filename';
      pattern: string;
      matchType: 'contains' | 'startsWith' | 'exact' | 'regex';
      usePath?: boolean;
      caseSensitive?: boolean;
    }
  | { type: 'camera'; make?: string; model?: string }
  | { type: 'location'; country?: string; state?: string; city?: string }
  | { type: 'tag'; tagValues: string[]; matchMode: 'any' | 'all' | 'none' }
  | { type: 'ocrText'; pattern: string; matchType: 'contains' | 'regex'; minScore?: number }
  | { type: 'favorite'; isFavorite: boolean }
  | { type: 'rating'; minRating?: number; maxRating?: number }
  | { type: 'dimensions'; minWidth?: number; minHeight?: number; orientation?: 'landscape' | 'portrait' | 'square' };

export type SmartAction =
  | { type: 'addToAlbum'; albumName: string; albumId?: string; syncAlbum?: boolean }
  | { type: 'addTags'; tags: string[] }
  | { type: 'setSensitive'; isSensitive: boolean }
  | { type: 'setFavorite'; isFavorite: boolean }
  | { type: 'setVisibility'; visibility: 'timeline' | 'archive' };

export interface SmartWorkflowDraft {
  id?: string;
  name: string;
  description: string;
  enabled: boolean;
  matchMode: SmartMatchMode;
  triggers: SmartTrigger[];
  conditions: SmartCondition[];
  actions: SmartAction[];
}

export interface SmartWorkflowItem {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  matchMode: SmartMatchMode;
  triggers: SmartTrigger[];
  conditions: SmartCondition[];
  actions: SmartAction[];
  lastRunAt: string | null;
  lastMatchedCount: number;
  lastAppliedCount: number;
  createdAt: string;
  updatedAt: string;
}
