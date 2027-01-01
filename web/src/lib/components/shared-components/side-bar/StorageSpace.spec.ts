import StorageSpace from '#lib/components/shared-components/side-bar/StorageSpace.svelte';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';

test('shows personal usage without a meter when the quota is unlimited', async ({ data, api }) => {
  data.user.isAdmin = false;
  data.user.quotaSizeInBytes = null;
  data.user.quotaUsageInBytes = 5_000_000_000;
  await authManager.load();
  await render(StorageSpace);

  await expect.element(page.getByText('storage_usage_unlimited', { exact: true })).toBeVisible();
  await expect.element(page.getByLabelText('unlimited')).toBeVisible();
  await expect.element(page.getByRole('meter')).not.toBeInTheDocument();
  expect(api.getStorage).not.toHaveBeenCalled();
});

test('shows a meter of personal usage against the quota', async ({ data }) => {
  data.user.isAdmin = true;
  data.user.quotaSizeInBytes = 10_000_000_000;
  data.user.quotaUsageInBytes = 5_000_000_000;
  await authManager.load();
  await render(StorageSpace);

  await expect.element(page.getByRole('meter')).toHaveAttribute('aria-valuenow', '0.5');
  await expect.element(page.getByLabelText('unlimited')).not.toBeInTheDocument();
});

test('shows a meter of server disk usage for an admin with an unlimited quota', async ({ data, api }) => {
  data.user.isAdmin = true;
  data.user.quotaSizeInBytes = null;
  data.user.quotaUsageInBytes = 5_000_000_000;
  data.storage.diskUseRaw = 25_000_000_000;
  data.storage.diskSizeRaw = 100_000_000_000;
  await authManager.load();
  await render(StorageSpace);

  await expect.element(page.getByRole('meter')).toHaveAttribute('aria-valuenow', '0.25');
  await expect.element(page.getByLabelText('unlimited')).not.toBeInTheDocument();
  expect(api.getStorage).toHaveBeenCalled();
});

test('hides per-volume breakdown by default and toggles it on click', async ({ data }) => {
  data.user.isAdmin = true;
  data.user.quotaSizeInBytes = null;
  data.storage.diskUseRaw = 2_047_320_518_656;
  data.storage.diskSizeRaw = 2_500_189_179_904;
  data.storage.diskAvailableRaw = 452_868_661_248;
  data.storage.diskUsagePercentage = 81.89;
  data.storage.volumes = [
    {
      label: 'T7_Sheild',
      path: '/Volumes/T7_Sheild/immich-server/library',
      diskUse: '1.8 TB',
      diskSize: '2.0 TB',
      diskAvailable: '221.7 GB',
      diskUseRaw: 1_778_530_156_544,
      diskSizeRaw: 2_000_189_177_856,
      diskAvailableRaw: 221_659_021_312,
      diskUsagePercentage: 88.92,
    },
    {
      label: 'Immich_500G',
      path: '/Volumes/Immich_500G/immich-server/library',
      diskUse: '268.8 GB',
      diskSize: '500.0 GB',
      diskAvailable: '231.2 GB',
      diskUseRaw: 268_790_362_112,
      diskSizeRaw: 500_000_002_048,
      diskAvailableRaw: 231_209_639_936,
      diskUsagePercentage: 53.76,
    },
  ];
  await authManager.load();
  await render(StorageSpace);

  const toggleButton = page.getByRole('button');
  await expect.element(toggleButton).toHaveAttribute('aria-expanded', 'false');
  await expect.element(page.getByText('T7_Sheild', { exact: true })).not.toBeInTheDocument();

  await userEvent.click(toggleButton);
  await expect.element(toggleButton).toHaveAttribute('aria-expanded', 'true');
  await expect.element(page.getByText('T7_Sheild', { exact: true })).toBeVisible();
  await expect.element(page.getByText('Immich_500G', { exact: true })).toBeVisible();
  await expect.element(page.getByText('1.78 TB / 2 TB')).toBeVisible();
  await expect.element(page.getByText('268.8 GB / 500 GB')).toBeVisible();

  await userEvent.click(toggleButton);
  await expect.element(toggleButton).toHaveAttribute('aria-expanded', 'false');
  await expect.element(page.getByText('T7_Sheild', { exact: true })).not.toBeInTheDocument();
});
