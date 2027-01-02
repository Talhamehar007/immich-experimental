import request from 'supertest';
import { SmartWorkflowController } from 'src/controllers/smart-workflow.controller.js';
import { SmartWorkflowService } from 'src/services/smart-workflow.service.js';
import { factory } from 'test/small.factory.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(SmartWorkflowController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(SmartWorkflowService);

  beforeAll(async () => {
    ctx = await controllerSetup(SmartWorkflowController, [{ provide: SmartWorkflowService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  it('GET /smart-workflows returns workflows list', async () => {
    service.list.mockResolvedValue({
      workflows: [],
      clipModelName: 'ViT-SO400M-16-SigLIP2-384__webli',
      recommendedMinSimilarity: 0.11,
      typicalSimilarityRange: '0.08 – 0.18 (SigLIP / SigLIP2)',
    });

    const { status, body } = await request(ctx.getHttpServer()).get('/smart-workflows');

    expect(status).toBe(200);
    expect(body.recommendedMinSimilarity).toBe(0.11);
  });

  it('POST /smart-workflows validates required fields', async () => {
    const { status } = await request(ctx.getHttpServer())
      .post('/smart-workflows')
      .send({ name: '', conditions: [], actions: [] });

    expect(status).toBe(400);
  });

  it('POST /smart-workflows/preview executes preview query', async () => {
    service.preview.mockResolvedValue({
      totalMatches: 4,
      clipModelName: 'ViT-SO400M-16-SigLIP2-384__webli',
      recommendedMinSimilarity: 0.11,
      typicalSimilarityRange: '0.08 – 0.18',
      durationMs: 12,
      samples: [],
    });

    const { status, body } = await request(ctx.getHttpServer())
      .post('/smart-workflows/preview')
      .send({
        matchMode: 'all',
        conditions: [{ type: 'dateYear', years: [2025] }],
      });

    expect(status).toBe(200);
    expect(body.totalMatches).toBe(4);
  });

  it('PUT /smart-workflows/sensitive-assets/:id sets asset sensitivity', async () => {
    const assetId = factory.uuid();
    service.setAssetSensitivity.mockResolvedValue({
      assetId,
      isSensitive: true,
      manualOverride: true,
      matchedPrompt: null,
      confidence: null,
      updatedAt: '2027-01-01T12:00:00.000Z',
    });

    const { status, body } = await request(ctx.getHttpServer())
      .put(`/smart-workflows/sensitive-assets/${assetId}`)
      .send({ isSensitive: true });

    expect(status).toBe(200);
    expect(body.isSensitive).toBe(true);
    expect(body.manualOverride).toBe(true);
  });

  it('POST /smart-workflows/:id/run invokes workflow run', async () => {
    const workflowId = factory.uuid();
    service.run.mockResolvedValue({
      workflowId,
      matchedCount: 10,
      appliedCount: 10,
      skippedManualOverrides: 0,
      createdAlbums: ['2025'],
      createdTags: [],
      removedFromAlbums: 0,
      durationMs: 25,
    });

    const { status, body } = await request(ctx.getHttpServer()).post(`/smart-workflows/${workflowId}/run`);

    expect(status).toBe(200);
    expect(body.matchedCount).toBe(10);
    expect(body.createdAlbums).toEqual(['2025']);
  });
});
