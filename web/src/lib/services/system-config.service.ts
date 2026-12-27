import { executeMutation, queryClient } from '#lib/queries/client.ts';
import {
  getAdminConfigFieldsQuery,
  getAdminConfigQuery,
  updateAdminConfigMutation,
} from '#lib/queries/config-admin.query.ts';
import { copyToClipboard, downloadJson } from '#lib/utils.ts';
import type { AdminConfigDto, AdminConfigFieldDto } from '@immich/sdk';
import type { ActionItem } from '@immich/ui';
import { mdiContentCopy, mdiDownload, mdiUpload } from '@mdi/js';
import { cloneDeep, get, mergeWith, set } from 'lodash-es';
import type { MessageFormatter } from 'svelte-i18n';

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const replaceArrays = (_objValue: unknown, srcValue: unknown) => (Array.isArray(srcValue) ? srcValue : undefined);

export const mergeImportedAdminConfig = (
  imported: Partial<AdminConfigDto>,
  current: AdminConfigDto,
  fields: AdminConfigFieldDto[],
): Partial<AdminConfigDto> => {
  const merged = cloneDeep(imported);
  const hydratedSections = new Set<string>();

  for (const field of fields) {
    if (field.isEditable) {
      continue;
    }

    const [section] = field.key.split('.', 1);
    if (!section || !Object.hasOwn(merged, section)) {
      continue;
    }

    if (!hydratedSections.has(section)) {
      hydratedSections.add(section);
      const currentSection = get(current, section);
      const importedSection = get(merged, section);
      if (isPlainRecord(currentSection) && isPlainRecord(importedSection)) {
        set(merged, section, mergeWith(cloneDeep(currentSection), importedSection, replaceArrays));
      }
    }

    const currentValue = get(current, field.key);
    if (currentValue !== undefined) {
      set(merged, field.key, cloneDeep(currentValue));
    }
  }
  return merged;
};

export const getSystemConfigActions = ($t: MessageFormatter, config: AdminConfigDto) => {
  const CopyToClipboard: ActionItem = {
    title: $t('copy_to_clipboard'),
    description: $t('admin.copy_config_to_clipboard_description'),
    icon: mdiContentCopy,
    onAction: () => copyToClipboard(config),
    shortcuts: { shift: true, key: 'c' },
  };

  const Download: ActionItem = {
    title: $t('export_as_json'),
    description: $t('admin.export_config_as_json_description'),
    icon: mdiDownload,
    onAction: () => downloadJson(config, 'immich-config.json'),
    shortcuts: [
      { shift: true, key: 's' },
      { shift: true, key: 'd' },
    ],
  };

  const Upload: ActionItem = {
    title: $t('import_from_json'),
    description: $t('admin.import_config_from_json_description'),
    icon: mdiUpload,
    onAction: () => handleUploadConfig(),
    shortcuts: { shift: true, key: 'u' },
  };

  return { CopyToClipboard, Download, Upload };
};

const handleUploadConfig = () => {
  const input = document.createElement('input');
  input.setAttribute('type', 'file');
  input.setAttribute('accept', '.json');
  input.setAttribute('style', 'display: none');

  input.addEventListener('change', ({ target }) => {
    const file = (target as HTMLInputElement).files?.[0];
    if (!file) {
      return;
    }
    const reader = async () => {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<AdminConfigDto>;
      const [current, fields] = await Promise.all([
        queryClient.fetchQuery(getAdminConfigQuery()),
        queryClient.fetchQuery(getAdminConfigFieldsQuery()),
      ]);
      await executeMutation(updateAdminConfigMutation, mergeImportedAdminConfig(parsed, current, fields));
    };
    reader()
      .catch((error) => console.error('Error handling JSON config upload', error))
      .finally(() => input.remove());
  });
  document.body.append(input);
  input.click();
};
