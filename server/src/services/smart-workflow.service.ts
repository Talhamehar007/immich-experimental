import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ASSET_VISIBILITY_DEPENDENT_PATHS } from 'src/constants.js';
import { OnEvent, OnJob } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import {
  AssetSensitivityResponseDto,
  BulkSetAssetSensitivityDto,
  BulkSetAssetSensitivityResponseDto,
  SensitiveAssetsResponseDto,
  SetAssetSensitivityDto,
  SmartWorkflowAction,
  SmartWorkflowCondition,
  SmartWorkflowCreateDto,
  SmartWorkflowListResponseDto,
  SmartWorkflowPreviewDto,
  SmartWorkflowPreviewResponseDto,
  SmartWorkflowResponseDto,
  SmartWorkflowRunResponseDto,
  SmartWorkflowTrigger,
  SmartWorkflowUpdateDto,
} from 'src/dtos/smart-workflow.dto.js';
import { AssetVisibility, JobName, JobStatus, Permission, QueueName } from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import type { SmartWorkflowMatchRow, SmartWorkflowRecord } from 'src/repositories/workflow.repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobOf } from 'src/types.js';
import { isGranted } from 'src/utils/access.js';
import { updateLockedColumns } from 'src/utils/database.js';
import { isSmartSearchEnabled } from 'src/utils/misc.js';

const L1_PROMPT_CACHE_MAX_ENTRIES = 1000;
const MAX_REGEX_PATTERN_LENGTH = 256;
const TAG_UPSERT_CHUNK_SIZE = 5000;

const getModelSimilarityGuidance = (modelName: string) => {
  const lower = modelName.toLowerCase();
  if (lower.includes('siglip')) {
    return {
      recommendedMinSimilarity: 0.11,
      typicalSimilarityRange: '0.08 – 0.18 (SigLIP / SigLIP2)',
    };
  }
  return {
    recommendedMinSimilarity: 0.24,
    typicalSimilarityRange: '0.20 – 0.35 (CLIP)',
  };
};

const normalizePrompt = (prompt: string) => prompt.trim().toLowerCase().replaceAll(/\s+/g, ' ');

const isValidIsoCalendarDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

const mapSmartWorkflow = (record: SmartWorkflowRecord): SmartWorkflowResponseDto => ({
  id: record.id,
  name: record.name,
  description: record.description,
  enabled: record.enabled,
  matchMode: record.matchMode,
  triggers: record.triggers,
  conditions: record.conditions,
  actions: record.actions,
  lastRunAt: record.lastRunAt ? record.lastRunAt.toISOString() : null,
  lastMatchedCount: record.lastMatchedCount,
  lastAppliedCount: record.lastAppliedCount,
  createdAt: record.createdAt.toISOString(),
  updatedAt: record.updatedAt.toISOString(),
});

const getActionRequiredPermissions = (actions: SmartWorkflowAction[]): Permission[] => {
  const required = new Set<Permission>();
  for (const action of actions) {
    switch (action.type) {
      case 'addToAlbum': {
        required.add(Permission.AlbumCreate);
        required.add(Permission.AlbumAssetCreate);
        if (action.syncAlbum) {
          required.add(Permission.AlbumAssetDelete);
        }
        break;
      }
      case 'addTags': {
        required.add(Permission.TagCreate);
        required.add(Permission.TagAsset);
        break;
      }
      case 'setSensitive':
      case 'setFavorite':
      case 'setVisibility': {
        required.add(Permission.AssetUpdate);
        break;
      }
    }
  }
  return [...required];
};

@Injectable()
export class SmartWorkflowService extends BaseService {
  private readonly promptVectorCache = new Map<string, string>();
  private readonly activeFullRuns = new Set<string>();

  async list(auth: AuthDto): Promise<SmartWorkflowListResponseDto> {
    const [workflows, config] = await Promise.all([
      this.workflowRepository.listSmartWorkflows(auth.user.id),
      this.getConfig({ withCache: true }),
    ]);
    const clipModelName = config.machineLearning.clip.modelName;
    const guidance = getModelSimilarityGuidance(clipModelName);

    return {
      workflows: workflows.map((workflow) => mapSmartWorkflow(workflow)),
      clipModelName,
      ...guidance,
    };
  }

  async create(auth: AuthDto, dto: SmartWorkflowCreateDto): Promise<SmartWorkflowResponseDto> {
    this.assertApiKeyPermissions(auth, [Permission.AssetRead, ...getActionRequiredPermissions(dto.actions)]);
    this.validateConditions(dto.conditions);
    const created = await this.workflowRepository.createSmartWorkflow({
      ownerId: auth.user.id,
      name: dto.name,
      description: dto.description ?? null,
      enabled: dto.enabled ?? true,
      matchMode: dto.matchMode ?? 'all',
      triggers: [...new Set(dto.triggers)],
      conditions: dto.conditions,
      actions: dto.actions,
    });
    return mapSmartWorkflow(created);
  }

  async update(auth: AuthDto, id: string, dto: SmartWorkflowUpdateDto): Promise<SmartWorkflowResponseDto> {
    const requiredPerms: Permission[] = [];
    if (dto.conditions) {
      requiredPerms.push(Permission.AssetRead);
      this.validateConditions(dto.conditions);
    }
    if (dto.actions) {
      requiredPerms.push(...getActionRequiredPermissions(dto.actions));
    }
    this.assertApiKeyPermissions(auth, requiredPerms);

    const updated = await this.workflowRepository.updateSmartWorkflow(id, auth.user.id, {
      name: dto.name,
      description: dto.description,
      enabled: dto.enabled,
      matchMode: dto.matchMode,
      triggers: dto.triggers ? [...new Set(dto.triggers)] : undefined,
      conditions: dto.conditions,
      actions: dto.actions,
    });
    if (!updated) {
      throw new NotFoundException('Smart workflow not found');
    }
    return mapSmartWorkflow(updated);
  }

  async delete(auth: AuthDto, id: string): Promise<void> {
    const deleted = await this.workflowRepository.deleteSmartWorkflow(id, auth.user.id);
    if (!deleted) {
      throw new NotFoundException('Smart workflow not found');
    }
  }

  async preview(auth: AuthDto, dto: SmartWorkflowPreviewDto): Promise<SmartWorkflowPreviewResponseDto> {
    this.assertApiKeyPermissions(auth, [Permission.AssetRead]);
    this.validateConditions(dto.conditions);
    const startedAt = Date.now();
    const config = await this.getConfig({ withCache: true });
    const clipModelName = config.machineLearning.clip.modelName;
    const guidance = getModelSimilarityGuidance(clipModelName);

    const resolvedClipVectors = await this.resolveClipPromptVectors(dto.conditions);
    const result = await this.workflowRepository.querySmartWorkflowMatches({
      userId: auth.user.id,
      matchMode: dto.matchMode ?? 'all',
      conditions: dto.conditions,
      resolvedClipVectors,
      limit: dto.limit ?? 24,
      includeDetails: true,
    });

    return {
      totalMatches: result.totalMatches,
      clipModelName,
      ...guidance,
      durationMs: Date.now() - startedAt,
      samples: result.matches.map((match) => ({
        id: match.id,
        originalFileName: match.originalFileName,
        type: match.type,
        thumbhash: match.thumbhash ? match.thumbhash.toString('base64') : null,
        fileCreatedAt: match.fileCreatedAt.toISOString(),
        similarityScore: match.similarityScore,
        matchedPrompt: match.matchedPrompt,
        isSensitive: match.isSensitive,
      })),
    };
  }

  async run(auth: AuthDto, id: string): Promise<SmartWorkflowRunResponseDto> {
    const workflow = await this.workflowRepository.getSmartWorkflow(id, auth.user.id);
    if (!workflow) {
      throw new NotFoundException('Smart workflow not found');
    }
    this.assertApiKeyPermissions(auth, [Permission.AssetRead, ...getActionRequiredPermissions(workflow.actions)]);

    if (this.activeFullRuns.has(workflow.id)) {
      throw new ConflictException('This smart workflow is already running');
    }

    this.activeFullRuns.add(workflow.id);
    try {
      return await this.executeWorkflow(workflow, { isFullRun: true });
    } finally {
      this.activeFullRuns.delete(workflow.id);
    }
  }

  async getSensitiveAssets(auth: AuthDto): Promise<SensitiveAssetsResponseDto> {
    const assetIds = await this.workflowRepository.getSensitiveAssetIds(auth.user.id, {
      includeLocked: Boolean(auth.session?.hasElevatedPermission),
    });
    return { assetIds };
  }

  async getAssetSensitivity(auth: AuthDto, assetId: string): Promise<AssetSensitivityResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [assetId] });
    const record = await this.workflowRepository.getAssetSensitivity(auth.user.id, assetId, {
      includeLocked: Boolean(auth.session?.hasElevatedPermission),
    });
    if (!record) {
      return {
        assetId,
        isSensitive: false,
        manualOverride: false,
        matchedPrompt: null,
        confidence: null,
        updatedAt: null,
      };
    }

    return {
      assetId: record.assetId,
      isSensitive: record.isSensitive,
      manualOverride: record.manualOverride,
      matchedPrompt: record.matchedPrompt,
      confidence: record.confidence,
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  async setAssetSensitivity(
    auth: AuthDto,
    assetId: string,
    dto: SetAssetSensitivityDto,
  ): Promise<AssetSensitivityResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AssetUpdate, ids: [assetId] });
    const updated = await this.workflowRepository.setAssetSensitivity(auth.user.id, assetId, {
      isSensitive: dto.isSensitive,
      manualOverride: true,
      includeLocked: Boolean(auth.session?.hasElevatedPermission),
    });
    if (!updated) {
      throw new NotFoundException('Asset not found');
    }
    this.resourceRepository.send({
      userIds: [auth.user.id],
      changed: [Resource.asset({ id: assetId })],
    });
    return {
      assetId: updated.assetId,
      isSensitive: updated.isSensitive,
      manualOverride: updated.manualOverride,
      matchedPrompt: updated.matchedPrompt,
      confidence: updated.confidence,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async bulkSetAssetSensitivity(
    auth: AuthDto,
    dto: BulkSetAssetSensitivityDto,
  ): Promise<BulkSetAssetSensitivityResponseDto> {
    const allowedIds = await this.checkAccess({
      auth,
      permission: Permission.AssetUpdate,
      ids: dto.assetIds,
    });
    const entries = [...allowedIds].map((assetId) => ({
      assetId,
      isSensitive: dto.isSensitive,
      matchedPrompt: null,
      confidence: null,
    }));
    const { appliedCount } = await this.workflowRepository.bulkSetAssetSensitivity(auth.user.id, entries, {
      manualOverride: true,
      includeLocked: Boolean(auth.session?.hasElevatedPermission),
    });
    if (appliedCount > 0) {
      this.resourceRepository.send({
        userIds: [auth.user.id],
        changed: [Resource.assets()],
      });
    }
    return { appliedCount };
  }

  @OnEvent({ name: 'AssetMetadataExtracted' })
  async onAssetMetadataExtracted({ userId, assetId, source }: ArgOf<'AssetMetadataExtracted'>) {
    if (source === 'sidecar-write') {
      return;
    }
    await this.enqueueSingleAssetTrigger(userId, assetId, ['onUpload', 'onMetadataChange']);
  }

  @OnEvent({ name: 'AssetSmartSearchIndexed' })
  async onAssetSmartSearchIndexed({ userId, assetId }: ArgOf<'AssetSmartSearchIndexed'>) {
    await this.enqueueSingleAssetTrigger(userId, assetId, ['onUpload', 'onMetadataChange']);
  }

  @OnEvent({ name: 'AssetTag' })
  async onAssetTag({ userId, assetId }: ArgOf<'AssetTag'>) {
    await this.enqueueSingleAssetTrigger(userId, assetId, ['onMetadataChange']);
  }

  @OnEvent({ name: 'AssetOcrExtracted' })
  async onAssetOcrExtracted({ userId, assetId }: ArgOf<'AssetOcrExtracted'>) {
    await this.enqueueSingleAssetTrigger(userId, assetId, ['onUpload', 'onMetadataChange']);
  }

  @OnJob({ name: JobName.SmartWorkflowEvaluate, queue: QueueName.Workflow })
  async handleEvaluateAsset(job: JobOf<JobName.SmartWorkflowEvaluate>): Promise<JobStatus> {
    await this.evaluateSingleAssetTrigger(job.userId, job.assetId, job.triggers);
    return JobStatus.Success;
  }

  private async enqueueSingleAssetTrigger(
    userId: string,
    assetId: string,
    triggers: SmartWorkflowTrigger[],
  ): Promise<void> {
    try {
      await this.jobRepository.queue({
        name: JobName.SmartWorkflowEvaluate,
        data: { userId, assetId, triggers },
      });
    } catch (error) {
      this.logger.warn(`Failed enqueueing smart workflow evaluation for asset ${assetId}: ${error}`);
    }
  }

  private async evaluateSingleAssetTrigger(
    userId: string,
    assetId: string,
    triggers: SmartWorkflowTrigger[],
  ): Promise<void> {
    try {
      const workflowMap = new Map<string, SmartWorkflowRecord>();
      for (const trigger of triggers) {
        const list = await this.workflowRepository.findEnabledSmartWorkflowsByTrigger(userId, trigger);
        for (const workflow of list) {
          workflowMap.set(workflow.id, workflow);
        }
      }

      if (workflowMap.size === 0) {
        return;
      }

      let indexData: { hasClip: boolean; hasOcr: boolean } | undefined;

      for (const workflow of workflowMap.values()) {
        try {
          const needsClip = workflow.conditions.some((c) => c.type === 'clipSimilarity');
          const needsOcr = workflow.conditions.some((c) => c.type === 'ocrText');
          let allowSyncRemoval = true;

          if (needsClip || needsOcr) {
            indexData ??= await this.workflowRepository.hasAssetIndexData(assetId);
            if ((needsClip && !indexData.hasClip) || (needsOcr && !indexData.hasOcr)) {
              allowSyncRemoval = false;
            }
          }

          await this.executeWorkflow(workflow, { isFullRun: false, assetId, allowSyncRemoval });
        } catch (error) {
          this.logger.warn(`Smart workflow ${workflow.id} failed for asset ${assetId}: ${error}`);
        }
      }
    } catch (error) {
      this.logger.warn(`Failed evaluating smart workflows for asset ${assetId}: ${error}`);
    }
  }

  private async executeWorkflow(
    workflow: SmartWorkflowRecord,
    options: { isFullRun: boolean; assetId?: string; allowSyncRemoval?: boolean },
  ): Promise<SmartWorkflowRunResponseDto> {
    const startedAt = Date.now();
    this.validateConditions(workflow.conditions);
    const resolvedClipVectors = await this.resolveClipPromptVectors(workflow.conditions);

    const queryResult = await this.workflowRepository.querySmartWorkflowMatches({
      userId: workflow.ownerId,
      matchMode: workflow.matchMode,
      conditions: workflow.conditions,
      resolvedClipVectors,
      assetId: options.assetId,
      includeDetails: false,
    });

    const matches = queryResult.matches;
    const matchedIds = matches.map((match) => match.id);

    let appliedCount = 0;
    let skippedManualOverrides = 0;
    let removedFromAlbums = 0;
    const createdAlbums: string[] = [];
    const createdTags: string[] = [];
    const changedResources: (string | false)[] = [];

    for (const action of workflow.actions) {
      switch (action.type) {
        case 'addToAlbum': {
          const albumResult = await this.applyAddToAlbumAction(
            workflow.ownerId,
            action,
            matchedIds,
            options,
          );
          appliedCount += albumResult.addedCount;
          removedFromAlbums += albumResult.removedCount;
          if (albumResult.createdAlbumName) {
            createdAlbums.push(albumResult.createdAlbumName);
          }
          if (albumResult.albumId && (albumResult.addedCount > 0 || albumResult.removedCount > 0 || albumResult.createdAlbumName)) {
            changedResources.push(Resource.albums(), Resource.album({ id: albumResult.albumId }));
          }
          break;
        }
        case 'addTags': {
          if (matchedIds.length === 0) {
            break;
          }
          const tagResult = await this.applyAddTagsAction(workflow.ownerId, action.tags, matchedIds);
          appliedCount += tagResult.taggedCount;
          createdTags.push(...tagResult.createdTags);
          if (tagResult.taggedCount > 0 || tagResult.createdTags.length > 0) {
            changedResources.push(Resource.tags(), Resource.assets());
          }
          break;
        }
        case 'setSensitive': {
          if (matchedIds.length === 0) {
            break;
          }
          const sensitivityResult = await this.applySetSensitiveAction(
            workflow.ownerId,
            action.isSensitive,
            matches,
          );
          appliedCount += sensitivityResult.appliedCount;
          skippedManualOverrides += sensitivityResult.skippedManualOverrides;
          if (sensitivityResult.appliedCount > 0) {
            changedResources.push(Resource.assets());
          }
          break;
        }
        case 'setFavorite': {
          if (matchedIds.length === 0) {
            break;
          }
          await this.assetRepository.updateAll(matchedIds, { isFavorite: action.isFavorite });
          appliedCount += matchedIds.length;
          changedResources.push(Resource.assets(), Resource.assetStatistics());
          break;
        }
        case 'setVisibility': {
          if (matchedIds.length === 0) {
            break;
          }
          const visibility =
            action.visibility === 'archive' ? AssetVisibility.Archive : AssetVisibility.Timeline;
          await this.assetRepository.updateAll(matchedIds, { visibility });
          appliedCount += matchedIds.length;
          changedResources.push(Resource.assets(), Resource.assetStatistics(), ...ASSET_VISIBILITY_DEPENDENT_PATHS);
          break;
        }
      }
    }

    if (changedResources.length > 0) {
      this.resourceRepository.send({
        userIds: [workflow.ownerId],
        changed: [...new Set(changedResources)],
      });
    }

    if (options.isFullRun) {
      await this.workflowRepository.recordSmartWorkflowRun(
        workflow.id,
        workflow.ownerId,
        matchedIds.length,
        appliedCount,
      );
    }

    return {
      workflowId: workflow.id,
      matchedCount: matchedIds.length,
      appliedCount,
      skippedManualOverrides,
      createdAlbums,
      createdTags,
      removedFromAlbums,
      durationMs: Date.now() - startedAt,
    };
  }

  private async applyAddToAlbumAction(
    ownerId: string,
    action: { albumName: string; albumId?: string; syncAlbum?: boolean },
    matchedIds: string[],
    options: { isFullRun: boolean; assetId?: string; allowSyncRemoval?: boolean },
  ): Promise<{ albumId?: string; addedCount: number; removedCount: number; createdAlbumName?: string }> {
    const album = await this.workflowRepository.findOrCreateOwnedAlbum(ownerId, action.albumName, {
      albumId: action.albumId,
      allowCreate: matchedIds.length > 0,
    });

    if (!album) {
      return { addedCount: 0, removedCount: 0 };
    }

    const createdAlbumName = album.created ? action.albumName : undefined;
    const addedCount =
      matchedIds.length > 0 ? await this.workflowRepository.addAlbumAssets(album.id, matchedIds) : 0;

    let removedCount = 0;
    if (action.syncAlbum) {
      if (options.isFullRun) {
        removedCount = await this.workflowRepository.removeAlbumAssetsNotIn(album.id, ownerId, matchedIds);
      } else if (options.assetId && matchedIds.length === 0 && options.allowSyncRemoval !== false) {
        removedCount = await this.workflowRepository.removeOwnerAlbumAsset(album.id, ownerId, options.assetId);
      }
    }

    if (addedCount > 0 || removedCount > 0) {
      await this.workflowRepository.updateAlbumThumbnail(album.id);
    }

    return { albumId: album.id, addedCount, removedCount, createdAlbumName };
  }

  private async applyAddTagsAction(
    ownerId: string,
    rawTags: string[],
    matchedIds: string[],
  ): Promise<{ taggedCount: number; createdTags: string[] }> {
    const createdTags: string[] = [];
    const tagIds: string[] = [];
    const uniqueTags = [...new Set(rawTags.map((tag) => tag.trim()).filter(Boolean))];

    for (const value of uniqueTags) {
      let tag = await this.tagRepository.getByValue(ownerId, value);
      if (!tag) {
        tag = await this.tagRepository.upsertValue({ userId: ownerId, value });
        createdTags.push(value);
      }
      tagIds.push(tag.id);
    }

    if (tagIds.length === 0) {
      return { taggedCount: 0, createdTags };
    }

    let taggedCount = 0;
    const changedAssetIds = new Set<string>();
    const assetsPerChunk = Math.max(1, Math.floor(TAG_UPSERT_CHUNK_SIZE / tagIds.length));

    for (let i = 0; i < matchedIds.length; i += assetsPerChunk) {
      const assetChunk = matchedIds.slice(i, i + assetsPerChunk);
      const pairs = tagIds.flatMap((tagId) => assetChunk.map((assetId) => ({ tagId, assetId })));
      const inserted = await this.tagRepository.upsertAssetIds(pairs);
      taggedCount += inserted.length;
      for (const row of inserted) {
        changedAssetIds.add(row.assetId);
      }
    }

    if (changedAssetIds.size > 0) {
      for (const assetId of changedAssetIds) {
        const assetWithTags = await this.assetRepository.getForUpdateTags(assetId);
        if (assetWithTags) {
          await this.assetRepository.upsertExif({
            exif: updateLockedColumns({ assetId, tags: assetWithTags.tags.map(({ value }) => value) }),
            lockedPropertiesBehavior: 'append',
          });
        }
      }
      await this.jobRepository.queueAll(
        [...changedAssetIds].map((id) => ({ name: JobName.SidecarWrite, data: { id } })),
      );
    }

    return { taggedCount, createdTags };
  }

  private async applySetSensitiveAction(
    ownerId: string,
    isSensitive: boolean,
    matches: SmartWorkflowMatchRow[],
  ): Promise<{ appliedCount: number; skippedManualOverrides: number }> {
    const entries = matches.map((match) => ({
      assetId: match.id,
      isSensitive,
      matchedPrompt: match.matchedPrompt,
      confidence: match.similarityScore,
    }));
    return this.workflowRepository.bulkSetAssetSensitivity(ownerId, entries, { manualOverride: false });
  }

  private assertApiKeyPermissions(auth: AuthDto, required: Permission[]): void {
    if (!auth.apiKey || required.length === 0) {
      return;
    }
    for (const permission of required) {
      if (!isGranted({ requested: [permission], current: auth.apiKey.permissions })) {
        throw new ForbiddenException(`Missing required permission: ${permission}`);
      }
    }
  }

  private validateRegexPattern(pattern: string, label: string): void {
    if (pattern.length > MAX_REGEX_PATTERN_LENGTH) {
      throw new BadRequestException(
        `${label} regex pattern exceeds maximum length of ${MAX_REGEX_PATTERN_LENGTH} characters`,
      );
    }
    // Disallow backreferences (\1..\9) which trigger exponential backtracking in PostgreSQL ARE
    if (/(^|[^\\])(\\\\)*\\[1-9]/.test(pattern)) {
      throw new BadRequestException(`${label} regex backreferences are not supported for performance safety`);
    }
    try {
      new RegExp(pattern);
    } catch {
      throw new BadRequestException(`Invalid ${label} regex pattern: ${pattern}`);
    }
  }

  private validateConditions(conditions: SmartWorkflowCondition[]): void {
    for (const condition of conditions) {
      if (condition.type === 'filename' && condition.matchType === 'regex') {
        this.validateRegexPattern(condition.pattern, 'filename');
      }
      if (condition.type === 'ocrText' && condition.matchType === 'regex') {
        this.validateRegexPattern(condition.pattern, 'OCR');
      }
      if (condition.type === 'dateRange') {
        if (!condition.startDate && !condition.endDate) {
          throw new BadRequestException('Date range condition requires startDate or endDate');
        }
        if (condition.startDate && !isValidIsoCalendarDate(condition.startDate)) {
          throw new BadRequestException(`Invalid startDate: ${condition.startDate}`);
        }
        if (condition.endDate && !isValidIsoCalendarDate(condition.endDate)) {
          throw new BadRequestException(`Invalid endDate: ${condition.endDate}`);
        }
        if (condition.startDate && condition.endDate && condition.startDate > condition.endDate) {
          throw new BadRequestException('startDate must be less than or equal to endDate');
        }
      }
      if (condition.type === 'camera' && !condition.make?.trim() && !condition.model?.trim()) {
        throw new BadRequestException('Camera condition requires make or model');
      }
      if (
        condition.type === 'location' &&
        !condition.country?.trim() &&
        !condition.state?.trim() &&
        !condition.city?.trim()
      ) {
        throw new BadRequestException('Location condition requires country, state, or city');
      }
    }
  }

  private getL1CachedVector(key: string): string | undefined {
    const vector = this.promptVectorCache.get(key);
    if (vector !== undefined) {
      this.promptVectorCache.delete(key);
      this.promptVectorCache.set(key, vector);
    }
    return vector;
  }

  private setL1CachedVector(key: string, vector: string): void {
    if (this.promptVectorCache.has(key)) {
      this.promptVectorCache.delete(key);
    } else if (this.promptVectorCache.size >= L1_PROMPT_CACHE_MAX_ENTRIES) {
      const oldestKey = this.promptVectorCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.promptVectorCache.delete(oldestKey);
      }
    }
    this.promptVectorCache.set(key, vector);
  }

  private async resolveClipPromptVectors(conditions: SmartWorkflowCondition[]): Promise<Map<string, string>> {
    const prompts = new Set<string>();
    for (const condition of conditions) {
      if (condition.type !== 'clipSimilarity') {
        continue;
      }
      for (const prompt of condition.prompts) {
        prompts.add(prompt);
      }
      for (const negative of condition.negativePrompts ?? []) {
        prompts.add(negative);
      }
    }

    const resolved = new Map<string, string>();
    if (prompts.size === 0) {
      return resolved;
    }

    const { machineLearning } = await this.getConfig({ withCache: true });
    if (!isSmartSearchEnabled(machineLearning)) {
      throw new BadRequestException('Smart search (CLIP) is disabled in machine learning settings');
    }

    const clipConfig = machineLearning.clip;
    const modelName = clipConfig.modelName;
    const searchCacheConfig = machineLearning.searchCache;
    const dbCacheEnabled = searchCacheConfig?.enabled ?? true;
    const dbCacheMaxEntries = searchCacheConfig?.maxEntries ?? 10_000;

    const missingAfterL1: Array<{ prompt: string; normalized: string; l1Key: string }> = [];
    for (const prompt of prompts) {
      const normalized = normalizePrompt(prompt);
      const l1Key = `${modelName}::${normalized}`;
      if (dbCacheEnabled) {
        const l1Hit = this.getL1CachedVector(l1Key);
        if (l1Hit) {
          resolved.set(prompt, l1Hit);
          continue;
        }
      }
      missingAfterL1.push({ prompt, normalized, l1Key });
    }

    if (missingAfterL1.length === 0) {
      return resolved;
    }

    const dbHits = dbCacheEnabled
      ? await this.searchRepository.getCachedTextEmbeddingsReadOnly(
          modelName,
          '',
          missingAfterL1.map((item) => item.normalized),
        )
      : new Map<string, string>();

    for (const { prompt, normalized, l1Key } of missingAfterL1) {
      let vector = dbHits.get(normalized);
      if (vector) {
        if (dbCacheEnabled) {
          this.setL1CachedVector(l1Key, vector);
        }
      } else {
        vector = await this.machineLearningRepository.encodeText(prompt, clipConfig);
        if (dbCacheEnabled) {
          this.setL1CachedVector(l1Key, vector);
          await this.searchRepository.upsertCachedTextEmbedding(
            modelName,
            '',
            normalized,
            vector,
            dbCacheMaxEntries,
          );
        }
      }
      resolved.set(prompt, vector);
    }

    return resolved;
  }
}
