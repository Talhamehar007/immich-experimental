import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AlbumUserRole, AssetVisibility } from 'src/enum.js';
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

  describe('create', () => {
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

  describe('preview', () => {
    it('should reuse cached CLIP text embeddings and encode missing prompts', async () => {
      mocks.search.getCachedTextEmbedding.mockResolvedValueOnce('[0.1,0.2]').mockResolvedValueOnce(null);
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

      expect(mocks.machineLearning.encodeText).toHaveBeenCalledTimes(1);
      expect(mocks.machineLearning.encodeText).toHaveBeenCalledWith(
        'phone capture',
        expect.objectContaining({ modelName: 'ViT-SO400M-16-SigLIP2-384__webli' }),
      );
      expect(mocks.search.upsertCachedTextEmbedding).toHaveBeenCalledTimes(1);
      expect(response.totalMatches).toBe(2);
      expect(response.samples[0]).toEqual(
        expect.objectContaining({
          id: '22222222-2222-4222-8222-222222222222',
          similarityScore: 0.132,
          matchedPrompt: 'screenshot',
        }),
      );
    });
  });

  describe('run', () => {
    it('should run single DB query across all assets, auto-create album and tags, and preserve manual sensitivity overrides', async () => {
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
      mocks.search.getCachedTextEmbedding.mockResolvedValue('[0.5,0.5]');
      mocks.workflow.querySmartWorkflowMatches.mockResolvedValue({
        totalMatches: 2,
        matches: [
          {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            originalFileName: 'a.jpg',
            type: 'IMAGE',
            thumbhash: null,
            fileCreatedAt: now,
            similarityScore: 0.15,
            matchedPrompt: 'nudity',
            isSensitive: false,
          },
          {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            originalFileName: 'b.jpg',
            type: 'IMAGE',
            thumbhash: null,
            fileCreatedAt: now,
            similarityScore: 0.13,
            matchedPrompt: 'nudity',
            isSensitive: false,
          },
        ],
      });
      mocks.album.getAll.mockResolvedValue([]);
      mocks.album.create.mockResolvedValue({ id: 'album-1' } as any);
      mocks.workflow.removeAlbumAssetsNotIn.mockResolvedValue(1);
      mocks.tag.getByValue.mockResolvedValue(undefined);
      mocks.tag.upsertValue.mockResolvedValue({ id: 'tag-1', value: 'nsfw' } as any);
      mocks.workflow.bulkSetAssetSensitivity.mockResolvedValue({ appliedCount: 1, skippedManualOverrides: 1 });
      mocks.workflow.recordSmartWorkflowRun.mockResolvedValue(undefined);

      const result = await sut.run(authStub.user1, workflow.id);

      expect(mocks.album.create).toHaveBeenCalledWith(
        { albumName: 'Sensitive / NSFW' },
        [],
        [{ userId: authStub.user1.user.id, role: AlbumUserRole.Owner }],
        authStub.user1.user.id,
      );
      expect(mocks.album.addAssetIds).toHaveBeenCalledWith('album-1', [
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      ]);
      expect(mocks.workflow.removeAlbumAssetsNotIn).toHaveBeenCalledWith('album-1', [
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      ]);
      expect(mocks.tag.upsertAssetIds).toHaveBeenCalledWith([
        { tagId: 'tag-1', assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
        { tagId: 'tag-1', assetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
      ]);
      expect(mocks.workflow.bulkSetAssetSensitivity).toHaveBeenCalledWith(
        authStub.user1.user.id,
        [
          {
            assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            isSensitive: true,
            matchedPrompt: 'nudity',
            confidence: 0.15,
          },
          {
            assetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            isSensitive: true,
            matchedPrompt: 'nudity',
            confidence: 0.13,
          },
        ],
        { manualOverride: false },
      );
      expect(mocks.asset.updateAll).toHaveBeenCalledWith(
        ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
        { visibility: AssetVisibility.Archive },
      );
      expect(mocks.workflow.recordSmartWorkflowRun).toHaveBeenCalledWith(workflow.id, 2, 9);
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
  });

  describe('sensitivity overrides', () => {
    it('should mark asset sensitive with manualOverride true', async () => {
      mocks.workflow.setAssetSensitivity.mockResolvedValue({
        assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        isSensitive: true,
        manualOverride: true,
        matchedPrompt: null,
        confidence: null,
        updatedAt: now,
      });

      const response = await sut.setAssetSensitivity(authStub.user1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
        isSensitive: true,
      });

      expect(mocks.workflow.setAssetSensitivity).toHaveBeenCalledWith(
        authStub.user1.user.id,
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        { isSensitive: true, manualOverride: true },
      );
      expect(response.isSensitive).toBe(true);
      expect(response.manualOverride).toBe(true);
    });

    it('should throw NotFoundException if asset does not belong to user', async () => {
      mocks.workflow.setAssetSensitivity.mockResolvedValue(undefined);

      await expect(
        sut.setAssetSensitivity(authStub.user1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', { isSensitive: true }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('event triggers', () => {
    it('should ignore sidecar-write metadata events to prevent loops', async () => {
      await sut.onAssetMetadataExtracted({
        userId: authStub.user1.user.id,
        assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        source: 'sidecar-write',
      });

      expect(mocks.workflow.findEnabledSmartWorkflowsByTrigger).not.toHaveBeenCalled();
    });

    it('should evaluate matching smart workflows on AssetSmartSearchIndexed for the single asset', async () => {
      const workflow = makeWorkflow();
      mocks.workflow.findEnabledSmartWorkflowsByTrigger
        .mockResolvedValueOnce([workflow])
        .mockResolvedValueOnce([]);
      mocks.search.getCachedTextEmbedding.mockResolvedValue('[0.1,0.2]');
      mocks.workflow.querySmartWorkflowMatches.mockResolvedValue({
        totalMatches: 1,
        matches: [
          {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            originalFileName: 'shot.png',
            type: 'IMAGE',
            thumbhash: null,
            fileCreatedAt: now,
            similarityScore: 0.14,
            matchedPrompt: 'screenshot',
            isSensitive: false,
          },
        ],
      });
      mocks.album.getAll.mockResolvedValue([{ id: 'album-existing' } as any]);

      await sut.onAssetSmartSearchIndexed({
        userId: authStub.user1.user.id,
        assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      });

      expect(mocks.workflow.querySmartWorkflowMatches).toHaveBeenCalledWith(
        expect.objectContaining({
          assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        }),
      );
      expect(mocks.album.addAssetIds).toHaveBeenCalledWith('album-existing', [
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      ]);
      expect(mocks.workflow.recordSmartWorkflowRun).not.toHaveBeenCalled();
    });
  });
});
