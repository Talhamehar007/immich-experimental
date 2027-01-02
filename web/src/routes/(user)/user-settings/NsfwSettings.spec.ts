import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { defaultNsfwDisplaySettings, nsfwDisplaySettings } from '#lib/stores/preferences.store.ts';
import { test } from '#test/unit/fixtures.ts';
import { get } from 'svelte/store';
import { afterEach, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import NsfwSettings from './NsfwSettings.svelte';

afterEach(() => {
  nsfwDisplaySettings.set({ ...defaultNsfwDisplaySettings });
});

test('manages NSFW blur display settings, custom keywords, preview, save, and full run', async ({ api, settle }) => {
  api.on({
    listSmartWorkflows: () => ({
      json: {
        workflows: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'NSFW - Auto Album',
            description: 'Detect nudity/NSFW',
            enabled: true,
            matchMode: 'all',
            triggers: ['onUpload', 'onMetadataChange', 'manual'],
            conditions: [
              {
                type: 'clipSimilarity',
                prompts: ['naked body', 'nude photograph'],
                minSimilarity: 0.155,
                matchMode: 'any',
                negativePrompts: ['clothed person portrait'],
                negativeMargin: 0.02,
              },
            ],
            actions: [
              { type: 'setSensitive', isSensitive: true },
              { type: 'addToAlbum', albumName: 'NSFW - Auto Album', syncAlbum: false },
            ],
            lastRunAt: null,
            lastMatchedCount: 0,
            lastAppliedCount: 0,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
        clipModelName: 'ViT-SO400M-16-SigLIP2-384__webli',
        recommendedMinSimilarity: 0.11,
        typicalSimilarityRange: '0.08 – 0.18 (SigLIP / SigLIP2)',
      },
    }),
  });

  await authManager.load();

  const screen = await render(NsfwSettings);
  await settle();

  await expect.element(screen.getByText('naked body')).toBeVisible();
  await expect.element(screen.getByText('nude photograph')).toBeVisible();

  await screen.getByTestId('nsfw-master-blur-switch').click();
  await settle();
  expect(get(nsfwDisplaySettings).enabled).toBe(false);

  await screen.getByRole('radio', { name: 'Medium' }).click();
  await settle();
  expect(get(nsfwDisplaySettings).intensity).toBe('medium');

  const input = screen.getByTestId('nsfw-add-keyword-input');
  await input.fill('custom explicit word');
  await screen.getByRole('button', { name: 'add' }).first().click();
  await settle();

  await expect.element(screen.getByText('custom explicit word')).toBeVisible();

  await screen.getByRole('button', { name: 'preview_matches' }).click();
  await settle();
  expect(api.previewSmartWorkflow).toHaveBeenCalled();

  await screen.getByRole('button', { name: 'nsfw_save_and_run' }).click();
  await settle();

  expect(api.updateSmartWorkflow).toHaveBeenCalled();
  expect(api.runSmartWorkflow).toHaveBeenCalled();
});
