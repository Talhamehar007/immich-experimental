import { Route } from '#lib/route.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import Page from './+page.svelte';
import { load } from './+page.ts';

test('deletes a workflow', async ({ data, router, render, settle, api, app }) => {
  const workflow = factory.workflow({ name: 'Favorites' });
  data.addWorkflows(workflow);
  await router.goto(Route.workflows());
  await render(Page, load);
  await settle();

  await app.workflows.menuButton(0).click();
  await app.workflows.deleteMenuItem.click();
  await app.cancelButton.click();
  await settle();

  expect(api.deleteWorkflow).not.toHaveBeenCalled();

  await app.workflows.menuButton(0).click();
  await app.workflows.deleteMenuItem.click();
  await app.confirmButton.click();
  await settle();

  expect(api.deleteWorkflow).toHaveBeenCalledWith({ params: { id: workflow.id } });
});

test('creates, previews, saves, runs, and edits a smart workflow from presets', async ({
  router,
  render,
  settle,
  api,
}) => {
  await router.goto(Route.workflows());
  await render(Page, load);
  await settle();

  const { page } = await import('vitest/browser');

  await page.getByText('2025 Auto-Album').click();
  await settle();

  await expect.element(page.getByRole('button', { name: 'preview_matches' })).toBeVisible();
  await page.getByRole('button', { name: 'preview_matches' }).click();
  await settle();

  expect(api.previewSmartWorkflow).toHaveBeenCalled();

  api.on({
    listSmartWorkflows: () => ({
      json: {
        workflows: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            name: '2025 Auto-Album',
            description: 'All photos from 2025',
            enabled: true,
            matchMode: 'all',
            triggers: ['onUpload', 'manual'],
            conditions: [{ type: 'dateYear', years: [2025] }],
            actions: [{ type: 'addToAlbum', albumName: '2025', syncAlbum: false }],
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

  await page.getByRole('button', { name: 'save' }).click();
  await settle();

  expect(api.createSmartWorkflow).toHaveBeenCalled();

  await expect.element(page.getByRole('button', { name: 'run_on_all_assets' })).toBeVisible();
  await page.getByRole('button', { name: 'run_on_all_assets' }).click();
  await settle();

  expect(api.runSmartWorkflow).toHaveBeenCalled();

  await page.getByRole('button', { name: 'edit' }).click();
  await settle();

  await expect.element(page.getByText('edit_smart_workflow')).toBeVisible();
  await page.getByRole('button', { name: 'cancel' }).click();
  await settle();

  await page.getByText('NSFW / Nudity Auto-Blur').click();
  await settle();

  await expect.element(page.getByRole('button', { name: 'preview_matches' })).toBeVisible();
});
