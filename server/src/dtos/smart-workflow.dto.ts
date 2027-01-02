import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';

export const SmartWorkflowTriggerSchema = z
  .enum(['onUpload', 'onMetadataChange', 'manual'])
  .meta({ id: 'SmartWorkflowTrigger' });

export type SmartWorkflowTrigger = z.infer<typeof SmartWorkflowTriggerSchema>;

export const SmartWorkflowMatchModeSchema = z.enum(['all', 'any']).meta({ id: 'SmartWorkflowMatchMode' });

export type SmartWorkflowMatchMode = z.infer<typeof SmartWorkflowMatchModeSchema>;

export const SmartWorkflowDateYearConditionSchema = z
  .object({
    type: z.literal('dateYear'),
    years: z.array(z.int().min(1900).max(2100)).min(1).describe('Years matching asset local date'),
  })
  .meta({ id: 'SmartWorkflowDateYearConditionDto' });

const isValidIsoCalendarDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

const IsoCalendarDateSchema = z
  .string()
  .refine(isValidIsoCalendarDate, { message: 'Date must be a valid YYYY-MM-DD calendar date' });

export const SmartWorkflowDateRangeConditionSchema = z
  .object({
    type: z.literal('dateRange'),
    startDate: IsoCalendarDateSchema.optional().describe('Inclusive start date (YYYY-MM-DD)'),
    endDate: IsoCalendarDateSchema.optional().describe('Inclusive end date (YYYY-MM-DD)'),
  })
  .refine((value) => !value.startDate || !value.endDate || value.startDate <= value.endDate, {
    message: 'startDate must be less than or equal to endDate',
  })
  .meta({ id: 'SmartWorkflowDateRangeConditionDto' });

export const SmartWorkflowClipSimilarityConditionSchema = z
  .object({
    type: z.literal('clipSimilarity'),
    prompts: z.array(z.string().trim().min(1)).min(1).max(60).describe('Positive text prompts to compare via CLIP'),
    minSimilarity: z.number().min(0.01).max(1).meta({ format: 'double' }).describe('Minimum cosine similarity threshold'),
    matchMode: z.enum(['any', 'all']).default('any').describe('Match any prompt or all prompts'),
    negativePrompts: z
      .array(z.string().trim().min(1))
      .max(30)
      .optional()
      .describe('Optional negative prompts to contrast against'),
    negativeMargin: z
      .number()
      .min(0)
      .max(1)
      .meta({ format: 'double' })
      .optional()
      .describe('Required positive minus negative similarity margin'),
  })
  .meta({ id: 'SmartWorkflowClipSimilarityConditionDto' });

export const SmartWorkflowAssetTypeConditionSchema = z
  .object({
    type: z.literal('assetType'),
    assetTypes: z.array(z.enum(['IMAGE', 'VIDEO'])).min(1).describe('Matching asset types'),
  })
  .meta({ id: 'SmartWorkflowAssetTypeConditionDto' });

export const SmartWorkflowFilenameConditionSchema = z
  .object({
    type: z.literal('filename'),
    pattern: z.string().min(1).max(256).describe('Filename or path pattern'),
    matchType: z.enum(['contains', 'startsWith', 'exact', 'regex']).default('contains').describe('Pattern match mode'),
    usePath: z.boolean().optional().describe('Match against full originalPath instead of originalFileName'),
    caseSensitive: z.boolean().optional().describe('Case-sensitive matching'),
  })
  .meta({ id: 'SmartWorkflowFilenameConditionDto' });

export const SmartWorkflowCameraConditionSchema = z
  .object({
    type: z.literal('camera'),
    make: z.string().optional().describe('Camera make substring'),
    model: z.string().optional().describe('Camera model substring'),
  })
  .meta({ id: 'SmartWorkflowCameraConditionDto' });

export const SmartWorkflowLocationConditionSchema = z
  .object({
    type: z.literal('location'),
    country: z.string().optional().describe('Country name substring'),
    state: z.string().optional().describe('State or region substring'),
    city: z.string().optional().describe('City substring'),
  })
  .meta({ id: 'SmartWorkflowLocationConditionDto' });

export const SmartWorkflowTagConditionSchema = z
  .object({
    type: z.literal('tag'),
    tagValues: z.array(z.string().trim().min(1)).min(1).describe('Tag values to check'),
    matchMode: z.enum(['any', 'all', 'none']).default('any').describe('Tag match logic'),
  })
  .meta({ id: 'SmartWorkflowTagConditionDto' });

export const SmartWorkflowOcrTextConditionSchema = z
  .object({
    type: z.literal('ocrText'),
    pattern: z.string().min(1).max(256).describe('OCR text pattern'),
    matchType: z.enum(['contains', 'regex']).default('contains').describe('OCR match mode'),
    minScore: z.number().min(0).max(1).meta({ format: 'double' }).optional().describe('Minimum OCR text confidence score'),
  })
  .meta({ id: 'SmartWorkflowOcrTextConditionDto' });

export const SmartWorkflowFavoriteConditionSchema = z
  .object({
    type: z.literal('favorite'),
    isFavorite: z.boolean().describe('Require favorite status'),
  })
  .meta({ id: 'SmartWorkflowFavoriteConditionDto' });

export const SmartWorkflowRatingConditionSchema = z
  .object({
    type: z.literal('rating'),
    minRating: z.int().min(-1).max(5).optional().describe('Minimum star rating'),
    maxRating: z.int().min(-1).max(5).optional().describe('Maximum star rating'),
  })
  .meta({ id: 'SmartWorkflowRatingConditionDto' });

export const SmartWorkflowDimensionsConditionSchema = z
  .object({
    type: z.literal('dimensions'),
    minWidth: z.int().positive().optional().describe('Minimum width in pixels'),
    minHeight: z.int().positive().optional().describe('Minimum height in pixels'),
    orientation: z.enum(['landscape', 'portrait', 'square']).optional().describe('Aspect orientation'),
  })
  .meta({ id: 'SmartWorkflowDimensionsConditionDto' });

export const SmartWorkflowConditionSchema = z
  .discriminatedUnion('type', [
    SmartWorkflowDateYearConditionSchema,
    SmartWorkflowDateRangeConditionSchema,
    SmartWorkflowClipSimilarityConditionSchema,
    SmartWorkflowAssetTypeConditionSchema,
    SmartWorkflowFilenameConditionSchema,
    SmartWorkflowCameraConditionSchema,
    SmartWorkflowLocationConditionSchema,
    SmartWorkflowTagConditionSchema,
    SmartWorkflowOcrTextConditionSchema,
    SmartWorkflowFavoriteConditionSchema,
    SmartWorkflowRatingConditionSchema,
    SmartWorkflowDimensionsConditionSchema,
  ])
  .meta({ id: 'SmartWorkflowConditionDto' });

export type SmartWorkflowCondition = z.infer<typeof SmartWorkflowConditionSchema>;

export const SmartWorkflowAddToAlbumActionSchema = z
  .object({
    type: z.literal('addToAlbum'),
    albumName: z.string().trim().min(1).describe('Target album name (auto-created if missing)'),
    albumId: z.uuidv4().optional().describe('Optional existing album ID'),
    syncAlbum: z.boolean().optional().describe('Remove non-matching assets from album during full run'),
  })
  .meta({ id: 'SmartWorkflowAddToAlbumActionDto' });

export const SmartWorkflowAddTagsActionSchema = z
  .object({
    type: z.literal('addTags'),
    tags: z.array(z.string().trim().min(1)).min(1).describe('Tag names to apply (auto-created if missing)'),
  })
  .meta({ id: 'SmartWorkflowAddTagsActionDto' });

export const SmartWorkflowSetSensitiveActionSchema = z
  .object({
    type: z.literal('setSensitive'),
    isSensitive: z.boolean().describe('Mark matched assets as sensitive / blurred thumbnail'),
  })
  .meta({ id: 'SmartWorkflowSetSensitiveActionDto' });

export const SmartWorkflowSetFavoriteActionSchema = z
  .object({
    type: z.literal('setFavorite'),
    isFavorite: z.boolean().describe('Set favorite state on matched assets'),
  })
  .meta({ id: 'SmartWorkflowSetFavoriteActionDto' });

export const SmartWorkflowSetVisibilityActionSchema = z
  .object({
    type: z.literal('setVisibility'),
    visibility: z.enum(['timeline', 'archive']).describe('Set visibility on matched assets'),
  })
  .meta({ id: 'SmartWorkflowSetVisibilityActionDto' });

export const SmartWorkflowActionSchema = z
  .discriminatedUnion('type', [
    SmartWorkflowAddToAlbumActionSchema,
    SmartWorkflowAddTagsActionSchema,
    SmartWorkflowSetSensitiveActionSchema,
    SmartWorkflowSetFavoriteActionSchema,
    SmartWorkflowSetVisibilityActionSchema,
  ])
  .meta({ id: 'SmartWorkflowActionDto' });

export type SmartWorkflowAction = z.infer<typeof SmartWorkflowActionSchema>;

export class SmartWorkflowCreateDto extends createZodDto({
  name: z.string().trim().min(1).max(200).describe('Smart workflow name'),
  description: z.string().max(1000).nullable().optional().describe('Smart workflow description'),
  enabled: z.boolean().default(true).describe('Whether triggers are active'),
  matchMode: SmartWorkflowMatchModeSchema.default('all').describe('Combine conditions with AND (all) or OR (any)'),
  triggers: z.array(SmartWorkflowTriggerSchema).min(1).default(['onUpload', 'manual']).describe('Workflow triggers'),
  conditions: z.array(SmartWorkflowConditionSchema).min(1).describe('Rule conditions'),
  actions: z.array(SmartWorkflowActionSchema).min(1).describe('Actions executed on matching assets'),
}) {}

export class SmartWorkflowUpdateDto extends createZodDto({
  name: z.string().trim().min(1).max(200).optional().describe('Smart workflow name'),
  description: z.string().max(1000).nullable().optional().describe('Smart workflow description'),
  enabled: z.boolean().optional().describe('Whether triggers are active'),
  matchMode: SmartWorkflowMatchModeSchema.optional().describe('Combine conditions with AND (all) or OR (any)'),
  triggers: z.array(SmartWorkflowTriggerSchema).min(1).optional().describe('Workflow triggers'),
  conditions: z.array(SmartWorkflowConditionSchema).min(1).optional().describe('Rule conditions'),
  actions: z.array(SmartWorkflowActionSchema).min(1).optional().describe('Actions executed on matching assets'),
}) {}

export const SmartWorkflowItemSchema = z
  .object({
    id: z.uuidv4().describe('Smart workflow ID'),
    name: z.string().describe('Smart workflow name'),
    description: z.string().nullable().describe('Smart workflow description'),
    enabled: z.boolean().describe('Whether triggers are active'),
    matchMode: SmartWorkflowMatchModeSchema.describe('Condition match mode'),
    triggers: z.array(SmartWorkflowTriggerSchema).describe('Active triggers'),
    conditions: z.array(SmartWorkflowConditionSchema).describe('Rule conditions'),
    actions: z.array(SmartWorkflowActionSchema).describe('Rule actions'),
    lastRunAt: z.string().nullable().describe('ISO timestamp of last run'),
    lastMatchedCount: z.int().describe('Matched assets in last run'),
    lastAppliedCount: z.int().describe('Updated assets in last run'),
    createdAt: z.string().describe('Creation ISO timestamp'),
    updatedAt: z.string().describe('Update ISO timestamp'),
  })
  .meta({ id: 'SmartWorkflowResponseDto' });

export class SmartWorkflowResponseDto extends createZodDto(SmartWorkflowItemSchema) {}

export class SmartWorkflowListResponseDto extends createZodDto({
  workflows: z.array(SmartWorkflowItemSchema).describe('User smart workflows'),
  clipModelName: z.string().describe('Active CLIP model name'),
  recommendedMinSimilarity: z
    .number()
    .meta({ format: 'double' })
    .describe('Recommended starting cosine similarity for active model'),
  typicalSimilarityRange: z.string().describe('Human-readable typical cosine similarity range for active model'),
}) {}

export class SmartWorkflowPreviewDto extends createZodDto({
  matchMode: SmartWorkflowMatchModeSchema.default('all').describe('Condition match mode'),
  conditions: z.array(SmartWorkflowConditionSchema).min(1).describe('Conditions to preview'),
  limit: z.int().min(1).max(100).default(24).describe('Maximum sample assets returned'),
}) {}

export const SmartWorkflowPreviewSampleSchema = z
  .object({
    id: z.uuidv4().describe('Asset ID'),
    originalFileName: z.string().describe('Original file name'),
    type: z.enum(['IMAGE', 'VIDEO', 'AUDIO', 'OTHER']).describe('Asset type'),
    thumbhash: z.string().nullable().describe('Base64 thumbhash'),
    fileCreatedAt: z.string().describe('Asset creation ISO timestamp'),
    similarityScore: z
      .number()
      .meta({ format: 'double' })
      .nullable()
      .describe('Best CLIP cosine similarity score when CLIP condition is used'),
    matchedPrompt: z.string().nullable().describe('Best matching CLIP prompt when CLIP condition is used'),
    isSensitive: z.boolean().describe('Whether asset is currently marked sensitive'),
  })
  .meta({ id: 'SmartWorkflowPreviewSampleDto' });

export class SmartWorkflowPreviewResponseDto extends createZodDto({
  totalMatches: z.int().describe('Total matching assets across user library'),
  clipModelName: z.string().describe('Active CLIP model name'),
  recommendedMinSimilarity: z
    .number()
    .meta({ format: 'double' })
    .describe('Recommended starting cosine similarity'),
  typicalSimilarityRange: z.string().describe('Typical cosine similarity range for active model'),
  durationMs: z.int().describe('Query execution time in milliseconds'),
  samples: z.array(SmartWorkflowPreviewSampleSchema).describe('Top matching asset samples'),
}) {}

export class SmartWorkflowRunResponseDto extends createZodDto({
  workflowId: z.uuidv4().describe('Smart workflow ID'),
  matchedCount: z.int().describe('Total matching assets'),
  appliedCount: z.int().describe('Total action applications across assets'),
  skippedManualOverrides: z.int().describe('Assets skipped for auto-sensitivity due to manual override'),
  createdAlbums: z.array(z.string()).describe('Albums automatically created during this run'),
  createdTags: z.array(z.string()).describe('Tags automatically created during this run'),
  removedFromAlbums: z.int().describe('Assets removed from synced albums'),
  durationMs: z.int().describe('Total execution duration in milliseconds'),
}) {}

export class SensitiveAssetsResponseDto extends createZodDto({
  assetIds: z.array(z.uuidv4()).describe('IDs of assets marked as sensitive / blurred thumbnail'),
}) {}

export class AssetSensitivityResponseDto extends createZodDto({
  assetId: z.uuidv4().describe('Asset ID'),
  isSensitive: z.boolean().describe('Whether asset thumbnail should be blurred'),
  manualOverride: z.boolean().describe('Whether user manually set this state'),
  matchedPrompt: z.string().nullable().describe('CLIP prompt that auto-detected sensitivity'),
  confidence: z.number().meta({ format: 'double' }).nullable().describe('Cosine similarity score that triggered detection'),
  updatedAt: z.string().nullable().describe('Last update ISO timestamp'),
}) {}

export class SetAssetSensitivityDto extends createZodDto({
  isSensitive: z.boolean().describe('Desired sensitive / blurred state'),
}) {}

export class BulkSetAssetSensitivityDto extends createZodDto({
  assetIds: z.array(z.uuidv4()).min(1).max(5000).describe('Asset IDs to update'),
  isSensitive: z.boolean().describe('Desired sensitive / blurred state'),
}) {}

export class BulkSetAssetSensitivityResponseDto extends createZodDto({
  appliedCount: z.int().describe('Number of assets updated'),
}) {}
