import { mergeImportedAdminConfig } from '#lib/services/system-config.service.ts';
import type { AdminConfigDto, AdminConfigFieldDto } from '@immich/sdk';
import { describe, expect, it } from 'vitest';

describe('mergeImportedAdminConfig', () => {
  it('preserves locked env/file fields from current server config while applying editable fields', () => {
    const current = {
      logging: { enabled: true, level: 'log' },
      machineLearning: {
        enabled: true,
        urls: ['http://127.0.0.1:3004'],
        clip: { enabled: true, modelName: 'ViT-B-16-SigLIP2__webli' },
      },
      newVersionCheck: { enabled: false, channel: 'stable' },
      trash: { enabled: true, days: 30 },
    } as unknown as AdminConfigDto;

    const imported = {
      logging: { enabled: true, level: 'verbose' },
      machineLearning: {
        enabled: true,
        urls: ['http://immich-machine-learning:3003'],
        clip: { enabled: true, modelName: 'ViT-SO400M-16-SigLIP2-384__webli' },
      },
      newVersionCheck: { enabled: true, channel: 'stable' },
      trash: { enabled: true, days: 14 },
    } as unknown as Partial<AdminConfigDto>;

    const fields = [
      { key: 'logging.level', isEditable: false },
      { key: 'machineLearning.urls', isEditable: false },
      { key: 'newVersionCheck.enabled', isEditable: false },
      { key: 'machineLearning.clip.modelName', isEditable: true },
      { key: 'trash.days', isEditable: true },
    ] as unknown as AdminConfigFieldDto[];

    const result = mergeImportedAdminConfig(imported, current, fields);

    expect(result.logging?.level).toBe('log');
    expect(result.machineLearning?.urls).toEqual(['http://127.0.0.1:3004']);
    expect(result.newVersionCheck?.enabled).toBe(false);
    expect(result.machineLearning?.clip?.modelName).toBe('ViT-SO400M-16-SigLIP2-384__webli');
    expect(result.trash?.days).toBe(14);
  });

  it('does not synthesize omitted sections for locked fields on partial JSON imports', () => {
    const current = {
      logging: { enabled: true, level: 'log' },
      machineLearning: {
        enabled: true,
        urls: ['http://127.0.0.1:3004'],
        clip: { enabled: true, modelName: 'ViT-B-16-SigLIP2__webli' },
      },
      trash: { enabled: true, days: 30 },
    } as unknown as AdminConfigDto;

    const imported = {
      trash: { enabled: true, days: 7 },
    } as unknown as Partial<AdminConfigDto>;

    const fields = [
      { key: 'logging.level', isEditable: false },
      { key: 'machineLearning.urls', isEditable: false },
      { key: 'trash.days', isEditable: true },
    ] as unknown as AdminConfigFieldDto[];

    const result = mergeImportedAdminConfig(imported, current, fields);

    expect(result).toEqual({ trash: { enabled: true, days: 7 } });
    expect('logging' in result).toBe(false);
    expect('machineLearning' in result).toBe(false);
  });

  it('hydrates missing siblings when a partial section contains a locked field', () => {
    const current = {
      machineLearning: {
        enabled: true,
        urls: ['http://127.0.0.1:3004'],
        clip: { enabled: true, modelName: 'ViT-B-16-SigLIP2__webli' },
      },
    } as unknown as AdminConfigDto;

    const imported = {
      machineLearning: {
        clip: { modelName: 'ViT-SO400M-16-SigLIP2-384__webli' },
      },
    } as unknown as Partial<AdminConfigDto>;

    const fields = [{ key: 'machineLearning.urls', isEditable: false }] as unknown as AdminConfigFieldDto[];

    const result = mergeImportedAdminConfig(imported, current, fields);

    expect(result.machineLearning).toEqual({
      enabled: true,
      urls: ['http://127.0.0.1:3004'],
      clip: { enabled: true, modelName: 'ViT-SO400M-16-SigLIP2-384__webli' },
    });
  });
});
