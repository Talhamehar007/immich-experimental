import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { OnEvent } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import {
  AssetSensitivityResponseDto,
  BulkSetAssetSensitivityDto,
  BulkSetAssetSensitivityResponseDto,
  SensitiveAssetsResponseDto,
  SetAssetSensitivityDto,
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
import { AlbumUserRole, AssetVisibility } from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import type { SmartWorkflowMatchRow, SmartWorkflowRecord } from 'src/repositories/workflow.repository.js';
import { BaseService } from 'src/services/base.service.js';
import { isSmartSearchEnabled } from 'src/utils/misc.js';

const MAX_EMBEDDING_CACHE_ENTRIES = 10_000;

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

@Injectable()
export class SmartWorkflowService extends BaseService {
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
    if (dto.conditions) {
      this.validateConditions(dto.conditions);
    }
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
    return this.executeWorkflow(workflow, { isFullRun: true });
  }

  async getSensitiveAssets(auth: AuthDto): Promise<SensitiveAssetsResponseDto> {
    const assetIds = await this.workflowRepository.getSensitiveAssetIds(auth.user.id);
    return { assetIds };
  }

  async getAssetSensitivity(auth: AuthDto, assetId: string): Promise<AssetSensitivityResponseDto> {
    const record = await this.workflowRepository.getAssetSensitivity(auth.user.id, assetId);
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
    const updated = await this.workflowRepository.setAssetSensitivity(auth.user.id, assetId, {
      isSensitive: dto.isSensitive,
      manualOverride: true,
    });
    if (!updated) {
      throw new NotFoundException('Asset not found');
    }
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
    const entries = dto.assetIds.map((assetId) => ({
      assetId,
      isSensitive: dto.isSensitive,
      matchedPrompt: null,
      confidence: null,
    }));
    const { appliedCount } = await this.workflowRepository.bulkSetAssetSensitivity(auth.user.id, entries, {
      manualOverride: true,
    });
    return { appliedCount };
  }

  @OnEvent({ name: 'AssetMetadataExtracted' })
  async onAssetMetadataExtracted({ userId, assetId, source }: ArgOf<'AssetMetadataExtracted'>) {
    if (source === 'sidecar-write') {
      return;
    }
    await this.evaluateSingleAssetTrigger(userId, assetId, ['onUpload', 'onMetadataChange']);
  }

  @OnEvent({ name: 'AssetSmartSearchIndexed' })
  async onAssetSmartSearchIndexed({ userId, assetId }: ArgOf<'AssetSmartSearchIndexed'>) {
    await this.evaluateSingleAssetTrigger(userId, assetId, ['onUpload', 'onMetadataChange']);
  }

  @OnEvent({ name: 'AssetTag' })
  async onAssetTag({ userId, assetId }: ArgOf<'AssetTag'>) {
    await this.evaluateSingleAssetTrigger(userId, assetId, ['onMetadataChange']);
  }

  @OnEvent({ name: 'AssetOcrExtracted' })
  async onAssetOcrExtracted({ userId, assetId }: ArgOf<'AssetOcrExtracted'>) {
    await this.evaluateSingleAssetTrigger(userId, assetId, ['onUpload', 'onMetadataChange']);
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

      for (const workflow of workflowMap.values()) {
        try {
          await this.executeWorkflow(workflow, { isFullRun: false, assetId });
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
    options: { isFullRun: boolean; assetId?: string },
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
    });

    const matches = queryResult.matches;
    const matchedIds = matches.map((match) => match.id);

    let appliedCount = 0;
    let skippedManualOverrides = 0;
    let removedFromAlbums = 0;
    const createdAlbums: string[] = [];
    const createdTags: string[] = [];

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
          break;
        }
        case 'addTags': {
          if (matchedIds.length === 0) {
            break;
          }
          const tagResult = await this.applyAddTagsAction(workflow.ownerId, action.tags, matchedIds);
          appliedCount += tagResult.taggedCount;
          createdTags.push(...tagResult.createdTags);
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
          break;
        }
        case 'setFavorite': {
          if (matchedIds.length === 0) {
            break;
          }
          await this.assetRepository.updateAll(matchedIds, { isFavorite: action.isFavorite });
          appliedCount += matchedIds.length;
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
          break;
        }
      }
    }

    if (options.isFullRun) {
      await this.workflowRepository.recordSmartWorkflowRun(workflow.id, matchedIds.length, appliedCount);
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
    options: { isFullRun: boolean; assetId?: string },
  ): Promise<{ addedCount: number; removedCount: number; createdAlbumName?: string }> {
    let album = undefined;
    if (action.albumId) {
      const byId = await this.albumRepository.getAll(ownerId, { id: action.albumId, isOwned: true });
      album = byId[0];
    }

    if (!album) {
      const byName = await this.albumRepository.getAll(ownerId, { name: action.albumName, isOwned: true });
      album = byName[0];
    }

    let createdAlbumName: string | undefined;
    if (!album) {
      if (matchedIds.length === 0) {
        return { addedCount: 0, removedCount: 0 };
      }
      album = await this.albumRepository.create(
        { albumName: action.albumName },
        [],
        [{ userId: ownerId, role: AlbumUserRole.Owner }],
        ownerId,
      );
      createdAlbumName = action.albumName;
    }

    let addedCount = 0;
    if (matchedIds.length > 0) {
      const chunkSize = 5000;
      for (let i = 0; i < matchedIds.length; i += chunkSize) {
        await this.albumRepository.addAssetIds(album.id, matchedIds.slice(i, i + chunkSize));
      }
      addedCount = matchedIds.length;
    }

    let removedCount = 0;
    if (action.syncAlbum) {
      if (options.isFullRun) {
        removedCount = await this.workflowRepository.removeAlbumAssetsNotIn(album.id, matchedIds);
      } else if (options.assetId && matchedIds.length === 0) {
        await this.albumRepository.removeAssetIds(album.id, [options.assetId]);
        removedCount = 1;
      }
    }

    if (addedCount > 0 || removedCount > 0) {
      await this.albumRepository.updateThumbnails();
    }

    return { addedCount, removedCount, createdAlbumName };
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

    const pairs = tagIds.flatMap((tagId) => matchedIds.map((assetId) => ({ tagId, assetId })));
    await this.tagRepository.upsertAssetIds(pairs);

    return { taggedCount: pairs.length, createdTags };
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

  private validateConditions(conditions: SmartWorkflowCondition[]): void {
    for (const condition of conditions) {
      if (condition.type === 'filename' && condition.matchType === 'regex') {
        try {
          new RegExp(condition.pattern);
        } catch {
          throw new BadRequestException(`Invalid filename regex pattern: ${condition.pattern}`);
        }
      }
      if (condition.type === 'ocrText' && condition.matchType === 'regex') {
        try {
          new RegExp(condition.pattern);
        } catch {
          throw new BadRequestException(`Invalid OCR regex pattern: ${condition.pattern}`);
        }
      }
      if (condition.type === 'dateRange' && !condition.startDate && !condition.endDate) {
        throw new BadRequestException('Date range condition requires startDate or endDate');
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

    for (const prompt of prompts) {
      const normalized = normalizePrompt(prompt);
      let vector = await this.searchRepository.getCachedTextEmbedding(modelName, '', normalized);
      if (!vector) {
        vector = await this.machineLearningRepository.encodeText(prompt, clipConfig);
        await this.searchRepository.upsertCachedTextEmbedding(
          modelName,
          '',
          normalized,
          vector,
          MAX_EMBEDDING_CACHE_ENTRIES,
        );
      }
      resolved.set(prompt, vector);
    }

    return resolved;
  }
}
