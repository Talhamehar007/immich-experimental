import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AssetVisibility, JobName, JobStatus, Permission } from 'src/enum.js';
import type { SmartWorkflowRecord } from 'src/repositories/workflow.repository.js';
import { SmartWorkflowService } from 'src/services/smart-workflow.service.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { systemConfigStub } from 'test/fixtures/system-config.stub.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

const now = new Date('2027-01-01T12:00:00.000Z');

const makeWorkflow = (overrides: Partial<SmartWorkflowRecord> = {}): SmartWorkflowRecord => ({
  id: '11111111-1111-4111-8111-111111111111',
  ownerId: authStub.user1.user.id,
  name: 'Smart Screenshots',
  description: 'Detect screenshots via CLIP',
  enabled: true,
  matchMode: 'all',
  triggers: ['onUpload', 'manual'],
  conditions: [
    {
      type: 'clipSimilarity',
      prompts: ['screenshot'],
      minSimilarity: 0.11,
      matchMode: 'any',
    },
  ],
  actions: [{ type: 'addToAlbum', albumName: 'Screenshots', syncAlbum: false }],
  lastRunAt: null,
  lastMatchedCount: 0,
  lastAppliedCount: 0,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

describe(SmartWorkflowService.name, () => {
  let sut: SmartWorkflowService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(SmartWorkflowService));
    mocks.systemMetadata.get.mockResolvedValue({
      ...systemConfigStub.machineLearningEnabled,
      machineLearning: {
        ...systemConfigStub.machineLearningEnabled.machineLearning,
        clip: {
          ...systemConfigStub.machineLearningEnabled.machineLearning.clip,
          modelName: 'ViT-SO400M-16-SigLIP2-384__webli',
        },
        searchCache: {
          enabled: true,
          maxEntries: 25_000,
          historyEnabled: true,
          recentLimit: 5,
          historyMaxEntries: 10_000,
        },
      },
    });
  });

  describe('list', () => {
    it('should return SigLIP recommended similarity guidance for SigLIP2 models', async () => {
      mocks.workflow.listSmartWorkflows.mockResolvedValue([makeWorkflow()]);

      const response = await sut.list(authStub.user1);

      expect(response.clipModelName).toBe('ViT-SO400M-16-SigLIP2-384__webli');
      expect(response.recommendedMinSimilarity).toBe(0.11);
      expect(response.workflows).toHaveLength(1);
    });

    it('should return standard CLIP recommended similarity for OpenAI CLIP models', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        ...systemConfigStub.machineLearningEnabled,
        machineLearning: {
          ...systemConfigStub.machineLearningEnabled.machineLearning,
          clip: {
            ...systemConfigStub.machineLearningEnabled.machineLearning.clip,
            modelName: 'ViT-B-32__openai',
          },
        },
      });
      mocks.workflow.listSmartWorkflows.mockResolvedValue([]);

      const response = await sut.list(authStub.user1);

      expect(response.recommendedMinSimilarity).toBe(0.24);
    });
  });

  describe('create & validation', () => {
    it('should reject invalid regex patterns', async () => {
      await expect(
        sut.create(authStub.user1, {
          name: 'Bad Regex',
          enabled: true,
          matchMode: 'all',
          triggers: ['manual'],
          conditions: [{ type: 'filename', pattern: '[unclosed', matchType: 'regex' }],
          actions: [{ type: 'setFavorite', isFavorite: true }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should reject regex backreferences and overly long regex patterns', async () => {
      await expect(
        sut.create(authStub.user1, {
          name: 'Backref Regex',
          enabled: true,
          matchMode: 'all',
          triggers: ['manual'],
          conditions: [{ type: 'ocrText', pattern: '(a+)\\1', matchType: 'regex' }],
          actions: [{ type: 'setFavorite', isFavorite: true }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        sut.create(authStub.user1, {
          name: 'Huge Regex',
          enabled: true,
          matchMode: 'all',
          triggers: ['manual'],
          conditions: [{ type: 'filename', pattern: 'a'.repeat(300), matchType: 'regex' }],
          actions: [{ type: 'setFavorite', isFavorite: true }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should reject invalid calendar dates and inverted date ranges', async () => {
      await expect(
        sut.create(authStub.user1, {
          name: 'Bad Date',
          enabled: true,
          matchMode: 'all',
          triggers: ['manual'],
          conditions: [{ type: 'dateRange', startDate: '2026-02-31' }],
          actions: [{ type: 'setFavorite', isFavorite: true }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        sut.create(authStub.user1, {
          name: 'Inverted Range',
          enabled: true,
          matchMode: 'all',
          triggers: ['manual'],
          conditions: [{ type: 'dateRange', startDate: '2026-12-31', endDate: '2026-01-01' }],
          actions: [{ type: 'setFavorite', isFavorite: true }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should enforce API key capability scopes on create, preview, and run', async () => {
      const workflowOnlyKey = {
        ...authStub.user1,
        apiKey: {
          id: 'key-1',
          name: 'Workflow Only',
          permissions: [Permission.WorkflowRead, Permission.WorkflowCreate, Permission.WorkflowUpdate],
        },
      };

      await expect(
        sut.preview(workflowOnlyKey, {
          matchMode: 'all',
          limit: 10,
          conditions: [{ type: 'dateYear', years: [2025] }],
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      await expect(
        sut.create(workflowOnlyKey, {
          name: 'Escalated',
          enabled: true,
          matchMode: 'all',
          triggers: ['manual'],
          conditions: [{ type: 'dateYear', years: [2025] }],
          actions: [{ type: 'addToAlbum', albumName: '2025', syncAlbum: true }],
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      mocks.workflow.getSmartWorkflow.mockResolvedValue(
        makeWorkflow({ actions: [{ type: 'setSensitive', isSensitive: true }] }),
      );
      await expect(sut.run(workflowOnlyKey, '11111111-1111-4111-8111-111111111111')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('should deduplicate triggers and create workflow', async () => {
      mocks.workflow.createSmartWorkflow.mockResolvedValue(makeWorkflow({ triggers: ['onUpload', 'manual'] }));

      const created = await sut.create(authStub.user1, {
        name: '2025 Photos',
        enabled: true,
        matchMode: 'all',
        triggers: ['onUpload', 'onUpload', 'manual'],
        conditions: [{ type: 'dateYear', years: [2025] }],
        actions: [{ type: 'addToAlbum', albumName: '2025' }],
      });

      expect(mocks.workflow.createSmartWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          ownerId: authStub.user1.user.id,
          triggers: ['onUpload', 'manual'],
        }),
      );
      expect(created.id).toBe('11111111-1111-4111-8111-111111111111');
    });
  });

  describe('preview & search cache settings', () => {
    it('should batch-read cached CLIP text embeddings, encode missing prompts, and honor searchCache.maxEntries', async () => {
      mocks.search.getCachedTextEmbeddingsReadOnly.mockResolvedValueOnce(new Map([['screenshot', '[0.1,0.2]']]));
      mocks.machineLearning.encodeText.mockResolvedValue('[0.3,0.4]');
      mocks.workflow.querySmartWorkflowMatches.mockResolvedValue({
        totalMatches: 2,
        matches: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            originalFileName: 'Screenshot_2025.png',
            type: 'IMAGE',
            thumbhash: Buffer.from('abc'),
            fileCreatedAt: now,
            similarityScore: 0.132,
            matchedPrompt: 'screenshot',
            isSensitive: false,
          },
        ],
      });

      const response = await sut.preview(authStub.user1, {
        matchMode: 'all',
        limit: 24,
        conditions: [
          {
            type: 'clipSimilarity',
            prompts: ['screenshot', 'phone capture'],
            minSimilarity: 0.11,
            matchMode: 'any',
          },
        ],
      });

      expect(mocks.search.getCachedTextEmbeddingsReadOnly).toHaveBeenCalledWith('ViT-SO400M-16-SigLIP2-384__webli', '', [
        'screenshot',
        'phone capture',
      ]);
      expect(mocks.machineLearning.encodeText).toHaveBeenCalledTimes(1);
      expect(mocks.search.upsertCachedTextEmbedding).toHaveBeenCalledWith(
        'ViT-SO400M-16-SigLIP2-384__webli',
        '',
        'phone capture',
        '[0.3,0.4]',
        25_000,
      );
      expect(response.totalMatches).toBe(2);
      expect(response.samples[0]).toEqual(
        expect.objectContaining({
          id: '22222222-2222-4222-8222-222222222222',
          similarityScore: 0.132,
          matchedPrompt: 'screenshot',
        }),
      );

      // Second preview hits L1 cache with zero additional DB or ML calls
      await sut.preview(authStub.user1, {
        matchMode: 'all',
        limit: 24,
        conditions: [
          {
            type: 'clipSimilarity',
            prompts: ['screenshot', 'phone capture'],
            minSimilarity: 0.11,
            matchMode: 'any',
          },
        ],
      });
      expect(mocks.search.getCachedTextEmbeddingsReadOnly).toHaveBeenCalledTimes(1);
      expect(mocks.machineLearning.encodeText).toHaveBeenCalledTimes(1);
    });

    it('should bypass DB embedding cache completely when searchCache.enabled is false', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        ...systemConfigStub.machineLearningEnabled,
        machineLearning: {
          ...systemConfigStub.machineLearningEnabled.machineLearning,
          searchCache: {
            enabled: false,
            maxEntries: 0,
            historyEnabled: false,
            recentLimit: 5,
            historyMaxEntries: 0,
          },
        },
      });
      mocks.machineLearning.encodeText.mockResolvedValue('[0.9,0.1]');
      mocks.workflow.querySmartWorkflowMatches.mockResolvedValue({ totalMatches: 0, matches: [] });

      await sut.preview(authStub.user1, {
        matchMode: 'all',
        limit: 10,
        conditions: [{ type: 'clipSimilarity', prompts: ['private prompt'], minSimilarity: 0.2, matchMode: 'any' }],
      });

      expect(mocks.search.getCachedTextEmbeddingsReadOnly).not.toHaveBeenCalled();
      expect(mocks.search.upsertCachedTextEmbedding).not.toHaveBeenCalled();
      expect(mocks.machineLearning.encodeText).toHaveBeenCalledTimes(1);
    });
  });

  describe('run', () => {
    it('should run lightweight query, scope album sync to owner, sync EXIF tags/sidecars, and emit resource events', async () => {
      const workflow = makeWorkflow({
        conditions: [
          {
            type: 'clipSimilarity',
            prompts: ['nudity'],
            minSimilarity: 0.12,
            matchMode: 'any',
          },
        ],
        actions: [
          { type: 'addToAlbum', albumName: 'Sensitive / NSFW', syncAlbum: true },
          { type: 'addTags', tags: ['nsfw'] },
          { type: 'setSensitive', isSensitive: true },
          { type: 'setFavorite', isFavorite: false },
          { type: 'setVisibility', visibility: 'archive' },
        ],
      });

      mocks.workflow.getSmartWorkflow.mockResolvedValue(workflow);
      mocks.workflow.findOrCreateOwnedAlbum.mockResolvedValue(undefined);
      mocks.workflow.recordSmartWorkflowRun.mockResolvedValue(undefined);
      mocks.search.getCachedTextEmbeddingsReadOnly.mockResolvedValue(new Map([['nudity', '[0.5,0.5]']]));
      mocks.workflow.querySmartWorkflowMatches.mockResolvedValue({
        totalMatches: 2,
        matches: [
          {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            originalFileName: '',
            type: 'IMAGE',
            thumbhash: null,
            fileCreatedAt: now,
            similarityScore: 0.15,
            matchedPrompt: 'nudity',
            isSensitive: false,
          },
          {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            originalFileName: '',
            type: 'IMAGE',
            thumbhash: null,
            fileCreatedAt: now,
            similarityScore: 0.13,
            matchedPrompt: 'nudity',
            isSensitive: false,
          },
        ],
      });
      mocks.workflow.findOrCreateOwnedAlbum.mockResolvedValue({ id: 'album-1', created: true });
      mocks.workflow.addAlbumAssets.mockResolvedValue(2);
      mocks.workflow.removeAlbumAssetsNotIn.mockResolvedValue(1);
      mocks.workflow.updateAlbumThumbnail.mockResolvedValue(undefined);
      mocks.tag.getByValue.mockResolvedValue(undefined);
      mocks.tag.upsertValue.mockResolvedValue({ id: 'tag-1', value: 'nsfw' } as any);
      mocks.tag.upsertAssetIds.mockResolvedValue([
        { tagId: 'tag-1', assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
        { tagId: 'tag-1', assetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
      ] as any);
      mocks.asset.getForUpdateTags.mockResolvedValue({ tags: [{ value: 'nsfw' }] } as any);
      mocks.workflow.bulkSetAssetSensitivity.mockResolvedValue({ appliedCount: 1, skippedManualOverrides: 1 });
      mocks.workflow.recordSmartWorkflowRun.mockResolvedValue(undefined);

      const result = await sut.run(authStub.user1, workflow.id);

      expect(mocks.workflow.querySmartWorkflowMatches).toHaveBeenCalledWith(
        expect.objectContaining({ includeDetails: false }),
      );
      expect(mocks.workflow.findOrCreateOwnedAlbum).toHaveBeenCalledWith(authStub.user1.user.id, 'Sensitive / NSFW', {
        albumId: undefined,
        allowCreate: true,
      });
      expect(mocks.workflow.addAlbumAssets).toHaveBeenCalledWith('album-1', [
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      ]);
      expect(mocks.workflow.removeAlbumAssetsNotIn).toHaveBeenCalledWith('album-1', authStub.user1.user.id, [
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      ]);
      expect(mocks.workflow.updateAlbumThumbnail).toHaveBeenCalledWith('album-1');
      expect(mocks.album.updateThumbnails).not.toHaveBeenCalled();
      expect(mocks.asset.upsertExif).toHaveBeenCalledTimes(2);
      expect(mocks.job.queueAll).toHaveBeenCalledWith([
        { name: JobName.SidecarWrite, data: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } },
        { name: JobName.SidecarWrite, data: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } },
      ]);
      expect(mocks.resource.send).toHaveBeenCalledWith(
        expect.objectContaining({
          userIds: [authStub.user1.user.id],
        }),
      );
      expect(mocks.asset.updateAll).toHaveBeenCalledWith(
        ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
        { visibility: AssetVisibility.Archive },
      );
      expect(mocks.workflow.recordSmartWorkflowRun).toHaveBeenCalledWith(workflow.id, authStub.user1.user.id, 2, 9);
      expect(result).toEqual(
        expect.objectContaining({
          matchedCount: 2,
          skippedManualOverrides: 1,
          createdAlbums: ['Sensitive / NSFW'],
          createdTags: ['nsfw'],
          removedFromAlbums: 1,
        }),
      );
    });

    it('should reject concurrent overlapping full runs of the same workflow', async () => {
      const workflow = makeWorkflow({ conditions: [{ type: 'dateYear', years: [2025] }] });
      mocks.workflow.getSmartWorkflow.mockResolvedValue(workflow);
      mocks.workflow.findOrCreateOwnedAlbum.mockResolvedValue(undefined);
      mocks.workflow.recordSmartWorkflowRun.mockResolvedValue(undefined);

      let releaseQuery!: () => void;
      const blockingQuery = new Promise<{ totalMatches: number; matches: [] }>((resolve) => {
        releaseQuery = () => resolve({ totalMatches: 0, matches: [] });
      });
      mocks.workflow.querySmartWorkflowMatches.mockReturnValue(blockingQuery as any);

      const firstRun = sut.run(authStub.user1, workflow.id);
      await expect(sut.run(authStub.user1, workflow.id)).rejects.toBeInstanceOf(ConflictException);

      releaseQuery();
      await firstRun;
    });
  });

  describe('sensitivity overrides & locked folder isolation', () => {
    it('should enforce AssetUpdate access and locked-folder elevation on setAssetSensitivity', async () => {
      const assetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([assetId]));
      mocks.workflow.setAssetSensitivity.mockResolvedValue({
        assetId,
        isSensitive: true,
        manualOverride: true,
        matchedPrompt: null,
        confidence: null,
        updatedAt: now,
      });

      const response = await sut.setAssetSensitivity(authStub.user1, assetId, { isSensitive: true });

      expect(mocks.access.asset.checkOwnerAccess).toHaveBeenCalledWith(
        authStub.user1.user.id,
        new Set([assetId]),
        undefined,
      );
      expect(mocks.workflow.setAssetSensitivity).toHaveBeenCalledWith(authStub.user1.user.id, assetId, {
        isSensitive: true,
        manualOverride: true,
        includeLocked: false,
      });
      expect(response.isSensitive).toBe(true);
      expect(response.manualOverride).toBe(true);
    });

    it('should exclude locked assets from getSensitiveAssets when session is not elevated', async () => {
      mocks.workflow.getSensitiveAssetIds.mockResolvedValue(['asset-visible']);

      await sut.getSensitiveAssets(authStub.user1);
      expect(mocks.workflow.getSensitiveAssetIds).toHaveBeenCalledWith(authStub.user1.user.id, {
        includeLocked: false,
      });

      await sut.getSensitiveAssets({
        ...authStub.user1,
        session: { id: 'sess-1', hasElevatedPermission: true, explicit: false },
      });
      expect(mocks.workflow.getSensitiveAssetIds).toHaveBeenCalledWith(authStub.user1.user.id, {
        includeLocked: true,
      });
    });

    it('should throw NotFoundException if asset sensitivity upsert returns undefined', async () => {
      const assetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([assetId]));
      mocks.workflow.setAssetSensitivity.mockResolvedValue(undefined);

      await expect(sut.setAssetSensitivity(authStub.user1, assetId, { isSensitive: true })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('async event queueing & worker evaluation', () => {
    it('should ignore sidecar-write metadata events to prevent loops', async () => {
      await sut.onAssetMetadataExtracted({
        userId: authStub.user1.user.id,
        assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        source: 'sidecar-write',
      });

      expect(mocks.job.queue).not.toHaveBeenCalled();
    });

    it('should enqueue SmartWorkflowEvaluate onto BullMQ instead of executing synchronously on events', async () => {
      await sut.onAssetSmartSearchIndexed({
        userId: authStub.user1.user.id,
        assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      });

      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.SmartWorkflowEvaluate,
        data: {
          userId: authStub.user1.user.id,
          assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          triggers: ['onUpload', 'onMetadataChange'],
        },
      });
      expect(mocks.workflow.querySmartWorkflowMatches).not.toHaveBeenCalled();
    });

    it('should evaluate matching workflows in handleEvaluateAsset and skip syncAlbum removal before CLIP is indexed', async () => {
      const workflow = makeWorkflow({
        actions: [{ type: 'addToAlbum', albumName: 'Screenshots', syncAlbum: true }],
      });
      mocks.workflow.findEnabledSmartWorkflowsByTrigger
        .mockResolvedValueOnce([workflow])
        .mockResolvedValueOnce([]);
      mocks.workflow.hasAssetIndexData.mockResolvedValue({ hasClip: false, hasOcr: false });
      mocks.search.getCachedTextEmbeddingsReadOnly.mockResolvedValue(new Map([['screenshot', '[0.1,0.2]']]));
      mocks.workflow.querySmartWorkflowMatches.mockResolvedValue({ totalMatches: 0, matches: [] });
      mocks.workflow.findOrCreateOwnedAlbum.mockResolvedValue({ id: 'album-existing', created: false });

      const status = await sut.handleEvaluateAsset({
        userId: authStub.user1.user.id,
        assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        triggers: ['onUpload', 'onMetadataChange'],
      });

      expect(status).toBe(JobStatus.Success);
      expect(mocks.workflow.removeOwnerAlbumAsset).not.toHaveBeenCalled();
      expect(mocks.workflow.updateAlbumThumbnail).not.toHaveBeenCalled();
    });
  });
});
