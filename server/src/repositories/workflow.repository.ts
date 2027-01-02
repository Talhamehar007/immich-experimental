import { WorkflowTrigger } from '@immich/plugin-sdk';
import { BadRequestException, Injectable } from '@nestjs/common';
import { sql, type Insertable, type Kysely, type RawBuilder, type Updateable } from 'kysely';
import { jsonArrayFrom, jsonObjectFrom } from 'kysely/helpers/postgres';
import { InjectKysely } from 'nestjs-kysely';
import { columns } from 'src/database.js';
import { DummyValue, GenerateSql } from 'src/decorators.js';
import type {
  SmartWorkflowAction,
  SmartWorkflowCondition,
  SmartWorkflowMatchMode,
  SmartWorkflowTrigger,
} from 'src/dtos/smart-workflow.dto.js';
import { WorkflowGetLogsDto, WorkflowSearchDto } from 'src/dtos/workflow.dto.js';
import { AlbumUserRole } from 'src/enum.js';
import { DB } from 'src/schema/index.js';
import { WorkflowLogTable } from 'src/schema/tables/workflow-log.table.js';
import { WorkflowStepTable } from 'src/schema/tables/workflow-step.table.js';
import { WorkflowTable } from 'src/schema/tables/workflow.table.js';
import { asUuid, withTags } from 'src/utils/database.js';

export type WorkflowStepUpsert = Omit<Insertable<WorkflowStepTable>, 'workflowId' | 'order'>;

export interface SmartWorkflowRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string | null;
  enabled: boolean;
  matchMode: SmartWorkflowMatchMode;
  triggers: SmartWorkflowTrigger[];
  conditions: SmartWorkflowCondition[];
  actions: SmartWorkflowAction[];
  lastRunAt: Date | null;
  lastMatchedCount: number;
  lastAppliedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SmartWorkflowCreateRecord {
  ownerId: string;
  name: string;
  description: string | null;
  enabled: boolean;
  matchMode: SmartWorkflowMatchMode;
  triggers: SmartWorkflowTrigger[];
  conditions: SmartWorkflowCondition[];
  actions: SmartWorkflowAction[];
}

export interface SmartWorkflowUpdateRecord {
  name?: string;
  description?: string | null;
  enabled?: boolean;
  matchMode?: SmartWorkflowMatchMode;
  triggers?: SmartWorkflowTrigger[];
  conditions?: SmartWorkflowCondition[];
  actions?: SmartWorkflowAction[];
}

export interface SmartWorkflowMatchRow {
  id: string;
  originalFileName: string;
  type: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'OTHER';
  thumbhash: Buffer | null;
  fileCreatedAt: Date;
  similarityScore: number | null;
  matchedPrompt: string | null;
  isSensitive: boolean;
}

export interface SmartWorkflowQueryResult {
  totalMatches: number;
  matches: SmartWorkflowMatchRow[];
}

export interface AssetSensitivityRecord {
  assetId: string;
  isSensitive: boolean;
  manualOverride: boolean;
  matchedPrompt: string | null;
  confidence: number | null;
  updatedAt: Date;
}

export interface SensitivityUpsertEntry {
  assetId: string;
  isSensitive: boolean;
  matchedPrompt: string | null;
  confidence: number | null;
}

type SmartWorkflowDbRow = {
  id: string;
  owner_id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  match_mode: SmartWorkflowMatchMode;
  triggers: SmartWorkflowTrigger[];
  conditions: SmartWorkflowCondition[];
  actions: SmartWorkflowAction[];
  last_run_at: Date | null;
  last_matched_count: number;
  last_applied_count: number;
  created_at: Date;
  updated_at: Date;
};

const escapeLike = (value: string) => value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');

const parseJsonArray = <T>(value: unknown): T[] => {
  if (Array.isArray(value)) {
    return value as T[];
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
};

const mapSmartWorkflowRow = (row: SmartWorkflowDbRow): SmartWorkflowRecord => ({
  id: row.id,
  ownerId: row.owner_id,
  name: row.name,
  description: row.description,
  enabled: row.enabled,
  matchMode: row.match_mode,
  triggers: parseJsonArray<SmartWorkflowTrigger>(row.triggers),
  conditions: parseJsonArray<SmartWorkflowCondition>(row.conditions),
  actions: parseJsonArray<SmartWorkflowAction>(row.actions),
  lastRunAt: row.last_run_at,
  lastMatchedCount: row.last_matched_count,
  lastAppliedCount: row.last_applied_count,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

@Injectable()
export class WorkflowRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  private queryBuilder(db?: Kysely<DB>) {
    return (db ?? this.db)
      .selectFrom('workflow')
      .select([
        'workflow.id',
        'workflow.name',
        'workflow.description',
        'workflow.trigger',
        'workflow.enabled',
        'workflow.createdAt',
        'workflow.updatedAt',
        'workflow.logging',
      ])
      .select((eb) => [
        jsonArrayFrom(
          eb
            .selectFrom('workflow_step')
            .innerJoin('plugin_method', 'plugin_method.id', 'workflow_step.pluginMethodId')
            .innerJoin('plugin', 'plugin.id', 'plugin_method.pluginId')
            .whereRef('workflow.id', '=', 'workflow_step.workflowId')
            .select([
              'plugin.name as pluginName',
              'plugin_method.name as methodName',
              'workflow_step.config',
              'workflow_step.enabled',
            ])
            .orderBy('workflow_step.order', 'asc'),
        ).as('steps'),
      ]);
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  search(dto: WorkflowSearchDto & { userId?: string }) {
    return this.queryBuilder()
      .$if(!!dto.id, (qb) => qb.where('id', '=', dto.id!))
      .$if(!!dto.userId, (qb) => qb.where('ownerId', '=', dto.userId!))
      .$if(!!dto.trigger, (qb) => qb.where('trigger', '=', dto.trigger!))
      .$if(dto.enabled !== undefined, (qb) => qb.where('enabled', '=', dto.enabled!))
      .orderBy('createdAt', 'desc')
      .execute();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  get(id: string) {
    return this.queryBuilder().where('id', '=', id).executeTakeFirst();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  getForWorkflowRun(id: string) {
    return this.db
      .selectFrom('workflow')
      .select(['workflow.id', 'workflow.name', 'workflow.trigger', 'workflow.logging'])
      .select((eb) => [
        jsonArrayFrom(
          eb
            .selectFrom('workflow_step')
            .innerJoin('plugin_method', 'plugin_method.id', 'workflow_step.pluginMethodId')
            .whereRef('workflow_step.workflowId', '=', 'workflow.id')
            .where('workflow_step.enabled', '=', true)
            .orderBy('workflow_step.order', 'asc')
            .select([
              'workflow_step.id',
              'workflow_step.config',
              'plugin_method.pluginId as pluginId',
              'plugin_method.name as methodName',
              'plugin_method.types as types',
              'plugin_method.hostFunctions',
              'plugin_method.allowedHosts',
            ]),
        ).as('steps'),
      ])
      .where('id', '=', id)
      .where('enabled', '=', true)
      .executeTakeFirst();
  }

  create(dto: Insertable<WorkflowTable>, steps?: WorkflowStepUpsert[]) {
    return this.db.transaction().execute(async (tx) => {
      const { id } = await tx.insertInto('workflow').values(dto).returning(['id']).executeTakeFirstOrThrow();
      return this.replaceAndReturn(tx, id, steps);
    });
  }

  update(id: string, dto: Updateable<WorkflowTable>, steps?: WorkflowStepUpsert[]) {
    return this.db.transaction().execute(async (tx) => {
      if (dto.logging === false) {
        await tx.deleteFrom('workflow_log').where('workflowId', '=', id).execute();
      }
      if (Object.values(dto).some((prop) => prop !== undefined)) {
        await tx.updateTable('workflow').set(dto).where('id', '=', id).executeTakeFirstOrThrow();
      }
      return this.replaceAndReturn(tx, id, steps);
    });
  }

  @GenerateSql({ params: [DummyValue.UUID, { result: undefined }] })
  getLogs(id: string, dto: WorkflowGetLogsDto) {
    return this.db
      .selectFrom('workflow_log')
      .select([
        'workflow_log.id',
        'workflow_log.createdAt',
        'workflow_log.result',
        'workflow_log.workflowId',
        'workflow_log.workflowStepId',
        'workflow_log.triggerDataId',
      ])
      .where('workflow_log.workflowId', '=', id)
      .select((eb) => [
        jsonObjectFrom(
          eb
            .selectFrom('workflow_step')
            .whereRef('workflow_step.id', '=', 'workflow_log.workflowStepId')
            .innerJoin('plugin_method', 'plugin_method.id', 'workflow_step.pluginMethodId')
            .select(['plugin_method.pluginId', 'plugin_method.name as methodName', 'workflow_step.order']),
        ).as('step'),
      ])
      .$if(dto.result !== undefined, (qb) => qb.where('workflow_log.result', '=', dto.result!))
      .$if(dto.before !== undefined, (qb) => qb.where('workflow_log.createdAt', '<', dto.before!))
      .orderBy('workflow_log.createdAt', 'desc')
      .limit(dto.limit)
      .execute();
  }

  log(dto: Insertable<WorkflowLogTable>) {
    return this.db.insertInto('workflow_log').values(dto).execute();
  }

  async updateStep(id: string, dto: Updateable<WorkflowStepTable>) {
    await this.db.updateTable('workflow_step').where('workflow_step.id', '=', id).set(dto).execute();
  }

  private async replaceAndReturn(tx: Kysely<DB>, workflowId: string, steps?: WorkflowStepUpsert[]) {
    if (steps) {
      await tx.deleteFrom('workflow_step').where('workflowId', '=', workflowId).execute();
      if (steps.length > 0) {
        await tx
          .insertInto('workflow_step')
          .values(
            steps.map((step, i) => ({
              workflowId,
              enabled: step.enabled ?? true,
              pluginMethodId: step.pluginMethodId,
              config: step.config,
              order: i,
            })),
          )
          .returningAll()
          .execute();
      }
    }

    return this.queryBuilder(tx).where('id', '=', workflowId).executeTakeFirstOrThrow();
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  async delete(id: string) {
    await this.db.deleteFrom('workflow').where('id', '=', id).execute();
  }

  getForAssetV1(assetId: string, trigger: WorkflowTrigger) {
    return this.db
      .selectFrom('asset')
      .leftJoin('asset_exif', 'asset_exif.assetId', 'asset.id')
      .select((eb) => [
        ...columns.workflowAssetV1,
        withTags,
        jsonObjectFrom(
          eb
            .selectFrom('asset_exif')
            .select([
              'asset_exif.make',
              'asset_exif.model',
              'asset_exif.orientation',
              'asset_exif.dateTimeOriginal',
              'asset_exif.modifyDate',
              'asset_exif.exifImageWidth',
              'asset_exif.exifImageHeight',
              'asset_exif.fileSizeInByte',
              'asset_exif.lensModel',
              'asset_exif.fNumber',
              'asset_exif.focalLength',
              'asset_exif.iso',
              'asset_exif.latitude',
              'asset_exif.longitude',
              'asset_exif.city',
              'asset_exif.state',
              'asset_exif.country',
              'asset_exif.description',
              'asset_exif.fps',
              'asset_exif.exposureTime',
              'asset_exif.livePhotoCID',
              'asset_exif.timeZone',
              'asset_exif.projectionType',
              'asset_exif.profileDescription',
              'asset_exif.colorspace',
              'asset_exif.bitsPerSample',
              'asset_exif.autoStackId',
              'asset_exif.rating',
              'asset_exif.tags',
              'asset_exif.updatedAt',
            ])
            .whereRef('asset_exif.assetId', '=', 'asset.id'),
        ).as('exifInfo'),
        ...(trigger === WorkflowTrigger.AssetOcrExtraction
          ? [
              jsonArrayFrom(
                eb
                  .selectFrom('asset_ocr')
                  .select(['asset_ocr.text', 'asset_ocr.textScore', 'asset_ocr.boxScore'])
                  .whereRef('asset_ocr.assetId', '=', 'asset.id')
                  .where('isVisible', '=', true),
              ).as('ocr'),
            ]
          : []),
      ])
      .where('id', '=', assetId)
      .executeTakeFirstOrThrow();
  }

  private smartTablesInitPromise?: Promise<void>;

  private ensureLuminaSmartTables(): Promise<void> {
    if (!this.smartTablesInitPromise) {
      this.smartTablesInitPromise = this.db
        .transaction()
        .execute(async (tx) => {
          await sql`SELECT pg_advisory_xact_lock(734918291)`.execute(tx);
          await sql`
            CREATE TABLE IF NOT EXISTS lumina_smart_workflows (
              id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
              owner_id uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
              name text NOT NULL,
              description text,
              enabled boolean NOT NULL DEFAULT true,
              match_mode text NOT NULL DEFAULT 'all',
              triggers jsonb NOT NULL DEFAULT '["onUpload","manual"]'::jsonb,
              conditions jsonb NOT NULL DEFAULT '[]'::jsonb,
              actions jsonb NOT NULL DEFAULT '[]'::jsonb,
              last_run_at timestamptz,
              last_matched_count integer NOT NULL DEFAULT 0,
              last_applied_count integer NOT NULL DEFAULT 0,
              created_at timestamptz NOT NULL DEFAULT now(),
              updated_at timestamptz NOT NULL DEFAULT now()
            )
          `.execute(tx);
          await sql`
            CREATE INDEX IF NOT EXISTS idx_lumina_smart_workflows_owner
            ON lumina_smart_workflows (owner_id, created_at DESC)
          `.execute(tx);
          await sql`
            CREATE TABLE IF NOT EXISTS lumina_asset_sensitivity (
              asset_id uuid PRIMARY KEY REFERENCES asset(id) ON DELETE CASCADE,
              is_sensitive boolean NOT NULL DEFAULT false,
              manual_override boolean NOT NULL DEFAULT false,
              matched_prompt text,
              confidence double precision,
              updated_at timestamptz NOT NULL DEFAULT now()
            )
          `.execute(tx);
          await sql`
            CREATE INDEX IF NOT EXISTS idx_lumina_asset_sensitivity_active
            ON lumina_asset_sensitivity (asset_id)
            WHERE is_sensitive = true
          `.execute(tx);
          await sql`
            UPDATE lumina_smart_workflows
            SET
              triggers = CASE WHEN jsonb_typeof(triggers) = 'string' THEN (triggers #>> '{}')::jsonb ELSE triggers END,
              conditions = CASE WHEN jsonb_typeof(conditions) = 'string' THEN (conditions #>> '{}')::jsonb ELSE conditions END,
              actions = CASE WHEN jsonb_typeof(actions) = 'string' THEN (actions #>> '{}')::jsonb ELSE actions END
            WHERE jsonb_typeof(triggers) = 'string'
               OR jsonb_typeof(conditions) = 'string'
               OR jsonb_typeof(actions) = 'string'
          `.execute(tx);
        })
        .catch((error) => {
          this.smartTablesInitPromise = undefined;
          throw error;
        });
    }
    return this.smartTablesInitPromise;
  }

  async listSmartWorkflows(ownerId: string): Promise<SmartWorkflowRecord[]> {
    await this.ensureLuminaSmartTables();
    const result = await sql<SmartWorkflowDbRow>`
      SELECT
        id,
        owner_id,
        name,
        description,
        enabled,
        match_mode,
        triggers,
        conditions,
        actions,
        last_run_at,
        last_matched_count,
        last_applied_count,
        created_at,
        updated_at
      FROM lumina_smart_workflows
      WHERE owner_id = ${asUuid(ownerId)}
      ORDER BY created_at DESC
    `.execute(this.db);
    return result.rows.map((row) => mapSmartWorkflowRow(row));
  }

  async getSmartWorkflow(id: string, ownerId: string): Promise<SmartWorkflowRecord | undefined> {
    await this.ensureLuminaSmartTables();
    const result = await sql<SmartWorkflowDbRow>`
      SELECT
        id,
        owner_id,
        name,
        description,
        enabled,
        match_mode,
        triggers,
        conditions,
        actions,
        last_run_at,
        last_matched_count,
        last_applied_count,
        created_at,
        updated_at
      FROM lumina_smart_workflows
      WHERE id = ${asUuid(id)}
        AND owner_id = ${asUuid(ownerId)}
    `.execute(this.db);
    const row = result.rows[0];
    return row ? mapSmartWorkflowRow(row) : undefined;
  }

  async findEnabledSmartWorkflowsByTrigger(
    ownerId: string,
    trigger: SmartWorkflowTrigger,
  ): Promise<SmartWorkflowRecord[]> {
    await this.ensureLuminaSmartTables();
    const triggerJson = JSON.stringify([trigger]);
    const result = await sql<SmartWorkflowDbRow>`
      SELECT
        id,
        owner_id,
        name,
        description,
        enabled,
        match_mode,
        triggers,
        conditions,
        actions,
        last_run_at,
        last_matched_count,
        last_applied_count,
        created_at,
        updated_at
      FROM lumina_smart_workflows
      WHERE owner_id = ${asUuid(ownerId)}
        AND enabled = true
        AND triggers @> (${triggerJson}::text)::jsonb
      ORDER BY created_at ASC
    `.execute(this.db);
    return result.rows.map((row) => mapSmartWorkflowRow(row));
  }

  async createSmartWorkflow(input: SmartWorkflowCreateRecord): Promise<SmartWorkflowRecord> {
    await this.ensureLuminaSmartTables();
    const result = await sql<SmartWorkflowDbRow>`
      INSERT INTO lumina_smart_workflows (
        owner_id,
        name,
        description,
        enabled,
        match_mode,
        triggers,
        conditions,
        actions
      )
      VALUES (
        ${asUuid(input.ownerId)},
        ${input.name},
        ${input.description},
        ${input.enabled},
        ${input.matchMode},
        (${JSON.stringify(input.triggers)}::text)::jsonb,
        (${JSON.stringify(input.conditions)}::text)::jsonb,
        (${JSON.stringify(input.actions)}::text)::jsonb
      )
      RETURNING
        id,
        owner_id,
        name,
        description,
        enabled,
        match_mode,
        triggers,
        conditions,
        actions,
        last_run_at,
        last_matched_count,
        last_applied_count,
        created_at,
        updated_at
    `.execute(this.db);
    return mapSmartWorkflowRow(result.rows[0]);
  }

  async updateSmartWorkflow(
    id: string,
    ownerId: string,
    input: SmartWorkflowUpdateRecord,
  ): Promise<SmartWorkflowRecord | undefined> {
    await this.ensureLuminaSmartTables();
    const assignments: RawBuilder<unknown>[] = [sql`updated_at = now()`];

    if (input.name !== undefined) {
      assignments.push(sql`name = ${input.name}`);
    }
    if (input.description !== undefined) {
      assignments.push(sql`description = ${input.description}`);
    }
    if (input.enabled !== undefined) {
      assignments.push(sql`enabled = ${input.enabled}`);
    }
    if (input.matchMode !== undefined) {
      assignments.push(sql`match_mode = ${input.matchMode}`);
    }
    if (input.triggers !== undefined) {
      assignments.push(sql`triggers = (${JSON.stringify(input.triggers)}::text)::jsonb`);
    }
    if (input.conditions !== undefined) {
      assignments.push(sql`conditions = (${JSON.stringify(input.conditions)}::text)::jsonb`);
    }
    if (input.actions !== undefined) {
      assignments.push(sql`actions = (${JSON.stringify(input.actions)}::text)::jsonb`);
    }

    const result = await sql<SmartWorkflowDbRow>`
      UPDATE lumina_smart_workflows
      SET ${sql.join(assignments, sql`, `)}
      WHERE id = ${asUuid(id)}
        AND owner_id = ${asUuid(ownerId)}
      RETURNING
        id,
        owner_id,
        name,
        description,
        enabled,
        match_mode,
        triggers,
        conditions,
        actions,
        last_run_at,
        last_matched_count,
        last_applied_count,
        created_at,
        updated_at
    `.execute(this.db);
    const row = result.rows[0];
    return row ? mapSmartWorkflowRow(row) : undefined;
  }

  async deleteSmartWorkflow(id: string, ownerId: string): Promise<boolean> {
    await this.ensureLuminaSmartTables();
    const result = await sql<{ id: string }>`
      DELETE FROM lumina_smart_workflows
      WHERE id = ${asUuid(id)}
        AND owner_id = ${asUuid(ownerId)}
      RETURNING id
    `.execute(this.db);
    return result.rows.length > 0;
  }

  async recordSmartWorkflowRun(
    id: string,
    ownerId: string,
    matchedCount: number,
    appliedCount: number,
  ): Promise<void> {
    await this.ensureLuminaSmartTables();
    await sql`
      UPDATE lumina_smart_workflows
      SET
        last_run_at = now(),
        last_matched_count = ${matchedCount},
        last_applied_count = ${appliedCount},
        updated_at = now()
      WHERE id = ${asUuid(id)}
        AND owner_id = ${asUuid(ownerId)}
    `.execute(this.db);
  }

  async getSensitiveAssetIds(ownerId: string, options?: { includeLocked?: boolean }): Promise<string[]> {
    await this.ensureLuminaSmartTables();
    const lockedFilter = options?.includeLocked ? sql`` : sql`AND a.visibility != 'locked'`;
    const result = await sql<{ asset_id: string }>`
      SELECT las.asset_id
      FROM lumina_asset_sensitivity las
      INNER JOIN asset a ON a.id = las.asset_id
      WHERE a."ownerId" = ${asUuid(ownerId)}
        AND a."deletedAt" IS NULL
        ${lockedFilter}
        AND las.is_sensitive = true
    `.execute(this.db);
    return result.rows.map((row) => row.asset_id);
  }

  async getAssetSensitivity(
    ownerId: string,
    assetId: string,
    options?: { includeLocked?: boolean },
  ): Promise<AssetSensitivityRecord | undefined> {
    await this.ensureLuminaSmartTables();
    const lockedFilter = options?.includeLocked ? sql`` : sql`AND a.visibility != 'locked'`;
    const result = await sql<{
      asset_id: string;
      is_sensitive: boolean;
      manual_override: boolean;
      matched_prompt: string | null;
      confidence: number | null;
      updated_at: Date;
    }>`
      SELECT
        las.asset_id,
        las.is_sensitive,
        las.manual_override,
        las.matched_prompt,
        las.confidence,
        las.updated_at
      FROM lumina_asset_sensitivity las
      INNER JOIN asset a ON a.id = las.asset_id
      WHERE las.asset_id = ${asUuid(assetId)}
        AND a."ownerId" = ${asUuid(ownerId)}
        ${lockedFilter}
    `.execute(this.db);
    const row = result.rows[0];
    if (!row) {
      return undefined;
    }
    return {
      assetId: row.asset_id,
      isSensitive: row.is_sensitive,
      manualOverride: row.manual_override,
      matchedPrompt: row.matched_prompt,
      confidence: row.confidence,
      updatedAt: row.updated_at,
    };
  }

  async setAssetSensitivity(
    ownerId: string,
    assetId: string,
    options: {
      isSensitive: boolean;
      manualOverride: boolean;
      includeLocked?: boolean;
      matchedPrompt?: string | null;
      confidence?: number | null;
    },
  ): Promise<AssetSensitivityRecord | undefined> {
    await this.ensureLuminaSmartTables();
    const lockedFilter = options.includeLocked ? sql`` : sql`AND visibility != 'locked'`;
    const owned = await sql<{ id: string }>`
      SELECT id FROM asset WHERE id = ${asUuid(assetId)} AND "ownerId" = ${asUuid(ownerId)} ${lockedFilter}
    `.execute(this.db);
    if (owned.rows.length === 0) {
      return undefined;
    }

    const matchedPrompt = options.manualOverride ? null : (options.matchedPrompt ?? null);
    const confidence = options.manualOverride ? null : (options.confidence ?? null);

    const result = options.manualOverride
      ? await sql<{
          asset_id: string;
          is_sensitive: boolean;
          manual_override: boolean;
          matched_prompt: string | null;
          confidence: number | null;
          updated_at: Date;
        }>`
          INSERT INTO lumina_asset_sensitivity (
            asset_id,
            is_sensitive,
            manual_override,
            matched_prompt,
            confidence,
            updated_at
          )
          VALUES (
            ${asUuid(assetId)},
            ${options.isSensitive},
            true,
            NULL,
            NULL,
            now()
          )
          ON CONFLICT (asset_id) DO UPDATE SET
            is_sensitive = EXCLUDED.is_sensitive,
            manual_override = true,
            matched_prompt = NULL,
            confidence = NULL,
            updated_at = now()
          RETURNING asset_id, is_sensitive, manual_override, matched_prompt, confidence, updated_at
        `.execute(this.db)
      : await sql<{
          asset_id: string;
          is_sensitive: boolean;
          manual_override: boolean;
          matched_prompt: string | null;
          confidence: number | null;
          updated_at: Date;
        }>`
          INSERT INTO lumina_asset_sensitivity (
            asset_id,
            is_sensitive,
            manual_override,
            matched_prompt,
            confidence,
            updated_at
          )
          VALUES (
            ${asUuid(assetId)},
            ${options.isSensitive},
            false,
            ${matchedPrompt},
            ${confidence},
            now()
          )
          ON CONFLICT (asset_id) DO UPDATE SET
            is_sensitive = EXCLUDED.is_sensitive,
            matched_prompt = EXCLUDED.matched_prompt,
            confidence = EXCLUDED.confidence,
            updated_at = now()
          WHERE lumina_asset_sensitivity.manual_override = false
          RETURNING asset_id, is_sensitive, manual_override, matched_prompt, confidence, updated_at
        `.execute(this.db);

    const row = result.rows[0];
    if (!row) {
      return this.getAssetSensitivity(ownerId, assetId);
    }

    return {
      assetId: row.asset_id,
      isSensitive: row.is_sensitive,
      manualOverride: row.manual_override,
      matchedPrompt: row.matched_prompt,
      confidence: row.confidence,
      updatedAt: row.updated_at,
    };
  }

  async bulkSetAssetSensitivity(
    ownerId: string,
    entries: SensitivityUpsertEntry[],
    options: { manualOverride: boolean; includeLocked?: boolean },
  ): Promise<{ appliedCount: number; skippedManualOverrides: number }> {
    await this.ensureLuminaSmartTables();
    if (entries.length === 0) {
      return { appliedCount: 0, skippedManualOverrides: 0 };
    }

    let appliedCount = 0;
    let skippedManualOverrides = 0;
    const chunkSize = 1000;
    const lockedFilter = options.includeLocked ? sql`` : sql`AND a.visibility != 'locked'`;

    for (let i = 0; i < entries.length; i += chunkSize) {
      const chunk = entries.slice(i, i + chunkSize);
      const assetIds = chunk.map((entry) => entry.assetId);
      const flags = chunk.map((entry) => entry.isSensitive);
      const prompts = chunk.map((entry) => (options.manualOverride ? null : entry.matchedPrompt));
      const confidences = chunk.map((entry) => (options.manualOverride ? null : entry.confidence));

      if (options.manualOverride) {
        const result = await sql<{ applied: number }>`
          WITH input AS (
            SELECT
              u.asset_id,
              u.is_sensitive
            FROM unnest(${assetIds}::uuid[], ${flags}::boolean[]) AS u(asset_id, is_sensitive)
            INNER JOIN asset a ON a.id = u.asset_id AND a."ownerId" = ${asUuid(ownerId)} ${lockedFilter}
          ),
          upserted AS (
            INSERT INTO lumina_asset_sensitivity (
              asset_id,
              is_sensitive,
              manual_override,
              matched_prompt,
              confidence,
              updated_at
            )
            SELECT asset_id, is_sensitive, true, NULL, NULL, now()
            FROM input
            ON CONFLICT (asset_id) DO UPDATE SET
              is_sensitive = EXCLUDED.is_sensitive,
              manual_override = true,
              matched_prompt = NULL,
              confidence = NULL,
              updated_at = now()
            RETURNING asset_id
          )
          SELECT COUNT(*)::int AS applied FROM upserted
        `.execute(this.db);
        appliedCount += result.rows[0]?.applied ?? 0;
      } else {
        const result = await sql<{ applied: number; skipped: number }>`
          WITH input AS (
            SELECT
              u.asset_id,
              u.is_sensitive,
              u.matched_prompt,
              u.confidence
            FROM unnest(
              ${assetIds}::uuid[],
              ${flags}::boolean[],
              ${prompts}::text[],
              ${confidences}::double precision[]
            ) AS u(asset_id, is_sensitive, matched_prompt, confidence)
            INNER JOIN asset a ON a.id = u.asset_id AND a."ownerId" = ${asUuid(ownerId)} ${lockedFilter}
          ),
          skipped_rows AS (
            SELECT i.asset_id
            FROM input i
            INNER JOIN lumina_asset_sensitivity las ON las.asset_id = i.asset_id
            WHERE las.manual_override = true
          ),
          upserted AS (
            INSERT INTO lumina_asset_sensitivity (
              asset_id,
              is_sensitive,
              manual_override,
              matched_prompt,
              confidence,
              updated_at
            )
            SELECT asset_id, is_sensitive, false, matched_prompt, confidence, now()
            FROM input
            ON CONFLICT (asset_id) DO UPDATE SET
              is_sensitive = EXCLUDED.is_sensitive,
              matched_prompt = EXCLUDED.matched_prompt,
              confidence = EXCLUDED.confidence,
              updated_at = now()
            WHERE lumina_asset_sensitivity.manual_override = false
            RETURNING asset_id
          )
          SELECT
            (SELECT COUNT(*)::int FROM upserted) AS applied,
            (SELECT COUNT(*)::int FROM skipped_rows) AS skipped
        `.execute(this.db);
        appliedCount += result.rows[0]?.applied ?? 0;
        skippedManualOverrides += result.rows[0]?.skipped ?? 0;
      }
    }

    return { appliedCount, skippedManualOverrides };
  }

  async findOrCreateOwnedAlbum(
    ownerId: string,
    albumName: string,
    options?: { albumId?: string; allowCreate?: boolean },
  ): Promise<{ id: string; created: boolean } | undefined> {
    const lockKey = `lumina_smart_album:${ownerId}:${albumName}`;
    return this.db.transaction().execute(async (tx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(tx);

      if (options?.albumId) {
        const byId = await sql<{ id: string }>`
          SELECT al.id
          FROM album al
          INNER JOIN album_user au ON au."albumId" = al.id
          WHERE al.id = ${asUuid(options.albumId)}
            AND al."deletedAt" IS NULL
            AND au."userId" = ${asUuid(ownerId)}
            AND au.role = ${AlbumUserRole.Owner}
          LIMIT 1
        `.execute(tx);
        if (byId.rows[0]) {
          return { id: byId.rows[0].id, created: false };
        }
      }

      const byName = await sql<{ id: string }>`
        SELECT al.id
        FROM album al
        INNER JOIN album_user au ON au."albumId" = al.id
        WHERE al."albumName" = ${albumName}
          AND al."deletedAt" IS NULL
          AND au."userId" = ${asUuid(ownerId)}
          AND au.role = ${AlbumUserRole.Owner}
        ORDER BY al."createdAt" ASC
        LIMIT 1
      `.execute(tx);
      if (byName.rows[0]) {
        return { id: byName.rows[0].id, created: false };
      }

      if (!options?.allowCreate) {
        return undefined;
      }

      const created = await sql<{ id: string }>`
        INSERT INTO album ("albumName")
        VALUES (${albumName})
        RETURNING id
      `.execute(tx);
      const albumId = created.rows[0].id;
      await sql`
        INSERT INTO album_user ("albumId", "userId", role)
        VALUES (${asUuid(albumId)}, ${asUuid(ownerId)}, ${AlbumUserRole.Owner}::album_user_role_enum)
      `.execute(tx);
      return { id: albumId, created: true };
    });
  }

  async addAlbumAssets(albumId: string, assetIds: string[]): Promise<number> {
    if (assetIds.length === 0) {
      return 0;
    }
    let added = 0;
    const chunkSize = 5000;
    for (let i = 0; i < assetIds.length; i += chunkSize) {
      const chunk = assetIds.slice(i, i + chunkSize);
      const result = await sql<{ added: number }>`
        WITH inserted AS (
          INSERT INTO album_asset ("albumId", "assetId")
          SELECT ${asUuid(albumId)}, u.asset_id
          FROM unnest(${chunk}::uuid[]) AS u(asset_id)
          ON CONFLICT ("albumId", "assetId") DO NOTHING
          RETURNING "assetId"
        )
        SELECT COUNT(*)::int AS added FROM inserted
      `.execute(this.db);
      added += result.rows[0]?.added ?? 0;
    }
    return added;
  }

  async removeOwnerAlbumAsset(albumId: string, ownerId: string, assetId: string): Promise<number> {
    const result = await sql<{ removed: number }>`
      WITH removed_rows AS (
        DELETE FROM album_asset aa
        USING asset a
        WHERE aa."albumId" = ${asUuid(albumId)}
          AND aa."assetId" = ${asUuid(assetId)}
          AND a.id = aa."assetId"
          AND a."ownerId" = ${asUuid(ownerId)}
        RETURNING aa."assetId"
      )
      SELECT COUNT(*)::int AS removed FROM removed_rows
    `.execute(this.db);
    return result.rows[0]?.removed ?? 0;
  }

  async removeAlbumAssetsNotIn(albumId: string, ownerId: string, keepAssetIds: string[]): Promise<number> {
    if (keepAssetIds.length === 0) {
      const result = await sql<{ removed: number }>`
        WITH removed_rows AS (
          DELETE FROM album_asset aa
          USING asset a
          WHERE aa."albumId" = ${asUuid(albumId)}
            AND a.id = aa."assetId"
            AND a."ownerId" = ${asUuid(ownerId)}
          RETURNING aa."assetId"
        )
        SELECT COUNT(*)::int AS removed FROM removed_rows
      `.execute(this.db);
      return result.rows[0]?.removed ?? 0;
    }

    const result = await sql<{ removed: number }>`
      WITH removed_rows AS (
        DELETE FROM album_asset aa
        USING asset a
        WHERE aa."albumId" = ${asUuid(albumId)}
          AND a.id = aa."assetId"
          AND a."ownerId" = ${asUuid(ownerId)}
          AND NOT (aa."assetId" = ANY(${keepAssetIds}::uuid[]))
        RETURNING aa."assetId"
      )
      SELECT COUNT(*)::int AS removed FROM removed_rows
    `.execute(this.db);
    return result.rows[0]?.removed ?? 0;
  }

  async updateAlbumThumbnail(albumId: string): Promise<void> {
    await sql`
      UPDATE album
      SET "albumThumbnailAssetId" = (
        SELECT aa."assetId"
        FROM album_asset aa
        INNER JOIN asset a ON a.id = aa."assetId" AND a."deletedAt" IS NULL
        WHERE aa."albumId" = album.id
        ORDER BY a."fileCreatedAt" DESC
        LIMIT 1
      )
      WHERE id = ${asUuid(albumId)}
        AND (
          (
            "albumThumbnailAssetId" IS NULL
            AND EXISTS (
              SELECT 1
              FROM album_asset aa
              INNER JOIN asset a ON a.id = aa."assetId" AND a."deletedAt" IS NULL
              WHERE aa."albumId" = album.id
            )
          )
          OR (
            "albumThumbnailAssetId" IS NOT NULL
            AND NOT EXISTS (
              SELECT 1
              FROM album_asset aa
              INNER JOIN asset a ON a.id = aa."assetId" AND a."deletedAt" IS NULL
              WHERE aa."albumId" = album.id
                AND aa."assetId" = album."albumThumbnailAssetId"
            )
          )
        )
    `.execute(this.db);
  }

  async hasAssetIndexData(assetId: string): Promise<{ hasClip: boolean; hasOcr: boolean }> {
    const result = await sql<{ has_clip: boolean; has_ocr: boolean }>`
      SELECT
        EXISTS(SELECT 1 FROM smart_search WHERE "assetId" = ${asUuid(assetId)} AND embedding IS NOT NULL) AS has_clip,
        EXISTS(SELECT 1 FROM asset_ocr WHERE "assetId" = ${asUuid(assetId)}) AS has_ocr
    `.execute(this.db);
    return {
      hasClip: result.rows[0]?.has_clip ?? false,
      hasOcr: result.rows[0]?.has_ocr ?? false,
    };
  }

  async querySmartWorkflowMatches(options: {
    userId: string;
    matchMode: SmartWorkflowMatchMode;
    conditions: SmartWorkflowCondition[];
    resolvedClipVectors: Map<string, string>;
    assetId?: string;
    limit?: number;
    includeDetails?: boolean;
    statementTimeoutMs?: number;
  }): Promise<SmartWorkflowQueryResult> {
    await this.ensureLuminaSmartTables();
    const {
      userId,
      matchMode,
      conditions,
      resolvedClipVectors,
      assetId,
      limit,
      includeDetails = true,
      statementTimeoutMs,
    } = options;

    const allClipPrompts: string[] = [];
    const allClipVectors: string[] = [];
    const seenClipPrompts = new Set<string>();
    const clipLateralJoins: RawBuilder<unknown>[] = [];
    const conditionSqlParts: RawBuilder<unknown>[] = [];
    let hasRegex = false;
    let clipCondIndex = 0;

    for (const condition of conditions) {
      switch (condition.type) {
        case 'dateYear': {
          conditionSqlParts.push(
            sql`EXTRACT(YEAR FROM (a."localDateTime" AT TIME ZONE 'UTC'))::int = ANY(${condition.years}::int[])`,
          );
          break;
        }
        case 'dateRange': {
          const rangeParts: RawBuilder<unknown>[] = [];
          if (condition.startDate) {
            rangeParts.push(sql`(a."localDateTime" AT TIME ZONE 'UTC')::date >= ${condition.startDate}::date`);
          }
          if (condition.endDate) {
            rangeParts.push(sql`(a."localDateTime" AT TIME ZONE 'UTC')::date <= ${condition.endDate}::date`);
          }
          if (rangeParts.length > 0) {
            conditionSqlParts.push(sql`(${sql.join(rangeParts, sql` AND `)})`);
          }
          break;
        }
        case 'clipSimilarity': {
          const posPrompts: string[] = [];
          const posVectors: string[] = [];
          for (const prompt of condition.prompts) {
            const vector = resolvedClipVectors.get(prompt);
            if (!vector) {
              continue;
            }
            posPrompts.push(prompt);
            posVectors.push(vector);
            if (seenClipPrompts.has(prompt)) {
              continue;
            }

            seenClipPrompts.add(prompt);
            allClipPrompts.push(prompt);
            allClipVectors.push(vector);
          }

          if (posVectors.length === 0) {
            conditionSqlParts.push(sql`false`);
            continue;
          }

          const negVectors = (condition.negativePrompts ?? [])
            .map((prompt) => resolvedClipVectors.get(prompt))
            .filter((vec): vec is string => Boolean(vec));
          const margin = condition.negativeMargin ?? 0;
          const alias = sql.raw(`clip_c_${clipCondIndex++}`);

          const negSelect =
            negVectors.length > 0
              ? sql`(SELECT MAX(1 - (s.embedding <=> nv.vec))::double precision FROM unnest((${negVectors}::text[])::halfvec[]) AS nv(vec))`
              : sql`NULL::double precision`;

          clipLateralJoins.push(sql`
            LEFT JOIN LATERAL (
              SELECT
                MAX(score)::double precision AS max_pos,
                MIN(score)::double precision AS min_pos,
                (ARRAY_AGG(prompt ORDER BY score DESC))[1] AS best_prompt,
                ${negSelect} AS max_neg
              FROM (
                SELECT
                  pv.prompt,
                  (1 - (s.embedding <=> pv.vec))::double precision AS score
                FROM unnest(${posPrompts}::text[], (${posVectors}::text[])::halfvec[]) AS pv(prompt, vec)
              ) scored
              WHERE s.embedding IS NOT NULL
            ) ${alias} ON true
          `);

          const clipParts: RawBuilder<unknown>[] = [sql`s.embedding IS NOT NULL`];
          if (condition.matchMode === 'all') {
            clipParts.push(sql`${alias}.min_pos >= ${condition.minSimilarity}`);
          } else {
            clipParts.push(sql`${alias}.max_pos >= ${condition.minSimilarity}`);
          }
          if (negVectors.length > 0) {
            clipParts.push(sql`(${alias}.max_pos - ${alias}.max_neg) >= ${margin}`);
          }

          conditionSqlParts.push(sql`(${sql.join(clipParts, sql` AND `)})`);
          break;
        }
        case 'assetType': {
          conditionSqlParts.push(sql`a.type = ANY(${condition.assetTypes}::text[])`);
          break;
        }
        case 'filename': {
          const targetCol = condition.usePath ? sql`a."originalPath"` : sql`a."originalFileName"`;
          switch (condition.matchType) {
            case 'contains': {
              const pattern = `%${escapeLike(condition.pattern)}%`;
              conditionSqlParts.push(
                condition.caseSensitive
                  ? sql`${targetCol} LIKE ${pattern} ESCAPE '\\'`
                  : sql`${targetCol} ILIKE ${pattern} ESCAPE '\\'`,
              );
              break;
            }
            case 'startsWith': {
              const pattern = `${escapeLike(condition.pattern)}%`;
              conditionSqlParts.push(
                condition.caseSensitive
                  ? sql`${targetCol} LIKE ${pattern} ESCAPE '\\'`
                  : sql`${targetCol} ILIKE ${pattern} ESCAPE '\\'`,
              );
              break;
            }
            case 'exact': {
              conditionSqlParts.push(
                condition.caseSensitive
                  ? sql`${targetCol} = ${condition.pattern}`
                  : sql`LOWER(${targetCol}) = LOWER(${condition.pattern})`,
              );
              break;
            }
            case 'regex': {
              hasRegex = true;
              conditionSqlParts.push(
                condition.caseSensitive
                  ? sql`${targetCol} ~ ${condition.pattern}`
                  : sql`${targetCol} ~* ${condition.pattern}`,
              );
              break;
            }
          }
          break;
        }
        case 'camera': {
          const cameraParts: RawBuilder<unknown>[] = [];
          if (condition.make?.trim()) {
            cameraParts.push(sql`e.make ILIKE ${`%${escapeLike(condition.make.trim())}%`} ESCAPE '\\'`);
          }
          if (condition.model?.trim()) {
            cameraParts.push(sql`e.model ILIKE ${`%${escapeLike(condition.model.trim())}%`} ESCAPE '\\'`);
          }
          if (cameraParts.length > 0) {
            conditionSqlParts.push(sql`(${sql.join(cameraParts, sql` AND `)})`);
          }
          break;
        }
        case 'location': {
          const locParts: RawBuilder<unknown>[] = [];
          if (condition.country?.trim()) {
            locParts.push(sql`e.country ILIKE ${`%${escapeLike(condition.country.trim())}%`} ESCAPE '\\'`);
          }
          if (condition.state?.trim()) {
            locParts.push(sql`e.state ILIKE ${`%${escapeLike(condition.state.trim())}%`} ESCAPE '\\'`);
          }
          if (condition.city?.trim()) {
            locParts.push(sql`e.city ILIKE ${`%${escapeLike(condition.city.trim())}%`} ESCAPE '\\'`);
          }
          if (locParts.length > 0) {
            conditionSqlParts.push(sql`(${sql.join(locParts, sql` AND `)})`);
          }
          break;
        }
        case 'tag': {
          const lowerTags = [...new Set(condition.tagValues.map((value) => value.trim().toLowerCase()))];
          switch (condition.matchMode) {
            case 'any': {
              conditionSqlParts.push(
                sql`EXISTS (
                  SELECT 1
                  FROM tag_asset ta
                  INNER JOIN tag t ON t.id = ta."tagId"
                  WHERE ta."assetId" = a.id
                    AND t."userId" = ${asUuid(userId)}
                    AND LOWER(t.value) = ANY(${lowerTags}::text[])
                )`,
              );
              break;
            }
            case 'none': {
              conditionSqlParts.push(
                sql`NOT EXISTS (
                  SELECT 1
                  FROM tag_asset ta
                  INNER JOIN tag t ON t.id = ta."tagId"
                  WHERE ta."assetId" = a.id
                    AND t."userId" = ${asUuid(userId)}
                    AND LOWER(t.value) = ANY(${lowerTags}::text[])
                )`,
              );
              break;
            }
            case 'all': {
              conditionSqlParts.push(
                sql`(
                  SELECT COUNT(DISTINCT LOWER(t.value))::int
                  FROM tag_asset ta
                  INNER JOIN tag t ON t.id = ta."tagId"
                  WHERE ta."assetId" = a.id
                    AND t."userId" = ${asUuid(userId)}
                    AND LOWER(t.value) = ANY(${lowerTags}::text[])
                ) = ${lowerTags.length}`,
              );
              break;
            }
          }
          break;
        }
        case 'ocrText': {
          if (condition.matchType === 'regex') {
            hasRegex = true;
          }
          const textFilter =
            condition.matchType === 'regex'
              ? sql`o.text ~* ${condition.pattern}`
              : sql`o.text ILIKE ${`%${escapeLike(condition.pattern)}%`} ESCAPE '\\'`;
          const scoreFilter =
            condition.minScore === undefined ? sql`` : sql` AND o."textScore" >= ${condition.minScore}`;
          conditionSqlParts.push(
            sql`EXISTS (
              SELECT 1
              FROM asset_ocr o
              WHERE o."assetId" = a.id
                AND o."isVisible" = true
                AND ${textFilter}
                ${scoreFilter}
            )`,
          );
          break;
        }
        case 'favorite': {
          conditionSqlParts.push(sql`a."isFavorite" = ${condition.isFavorite}`);
          break;
        }
        case 'rating': {
          const ratingParts: RawBuilder<unknown>[] = [];
          if (condition.minRating !== undefined) {
            ratingParts.push(sql`e.rating >= ${condition.minRating}`);
          }
          if (condition.maxRating !== undefined) {
            ratingParts.push(sql`e.rating <= ${condition.maxRating}`);
          }
          if (ratingParts.length > 0) {
            conditionSqlParts.push(sql`(${sql.join(ratingParts, sql` AND `)})`);
          }
          break;
        }
        case 'dimensions': {
          const dimParts: RawBuilder<unknown>[] = [];
          if (condition.minWidth !== undefined) {
            dimParts.push(sql`COALESCE(a.width, e."exifImageWidth") >= ${condition.minWidth}`);
          }
          if (condition.minHeight !== undefined) {
            dimParts.push(sql`COALESCE(a.height, e."exifImageHeight") >= ${condition.minHeight}`);
          }
          switch (condition.orientation) {
            case 'landscape': {
              dimParts.push(sql`COALESCE(a.width, e."exifImageWidth") > COALESCE(a.height, e."exifImageHeight")`);
              break;
            }
            case 'portrait': {
              dimParts.push(sql`COALESCE(a.height, e."exifImageHeight") > COALESCE(a.width, e."exifImageWidth")`);
              break;
            }
            case 'square': {
              dimParts.push(
                sql`COALESCE(a.width, e."exifImageWidth") IS NOT NULL AND COALESCE(a.width, e."exifImageWidth") = COALESCE(a.height, e."exifImageHeight")`,
              );
              break;
            }
            case undefined: {
              break;
            }
          }
          if (dimParts.length > 0) {
            conditionSqlParts.push(sql`(${sql.join(dimParts, sql` AND `)})`);
          }
          break;
        }
      }
    }

    if (conditionSqlParts.length === 0) {
      return { totalMatches: 0, matches: [] };
    }

    const combinedConditions =
      matchMode === 'any'
        ? sql`(${sql.join(conditionSqlParts, sql` OR `)})`
        : sql`(${sql.join(conditionSqlParts, sql` AND `)})`;

    const hasClip = allClipVectors.length > 0;
    const clipJoin = hasClip
      ? matchMode === 'all'
        ? sql`INNER JOIN smart_search s ON s."assetId" = a.id`
        : sql`LEFT JOIN smart_search s ON s."assetId" = a.id`
      : sql``;

    const clipJoinsSql = clipLateralJoins.length > 0 ? sql.join(clipLateralJoins, sql`\n`) : sql``;

    let similaritySelect: RawBuilder<unknown> = sql`NULL::double precision`;
    let promptSelect: RawBuilder<unknown> = sql`NULL::text`;
    if (clipCondIndex === 1) {
      similaritySelect = sql`clip_c_0.max_pos`;
      promptSelect = sql`clip_c_0.best_prompt`;
    } else if (clipCondIndex > 1) {
      const scoreExprs = Array.from({ length: clipCondIndex }, (_, i) => sql.raw(`clip_c_${i}.max_pos`));
      similaritySelect = sql`GREATEST(${sql.join(scoreExprs, sql`, `)})`;
      const cases = Array.from(
        { length: clipCondIndex },
        (_, i) =>
          sql`WHEN clip_c_${sql.raw(String(i))}.max_pos = GREATEST(${sql.join(scoreExprs, sql`, `)}) THEN clip_c_${sql.raw(String(i))}.best_prompt`,
      );
      promptSelect = sql`CASE ${sql.join(cases, sql` `)} END`;
    }

    const assetFilter = assetId ? sql`AND a.id = ${asUuid(assetId)}` : sql``;
    const orderByClause = hasClip
      ? sql`ORDER BY similarity_score DESC NULLS LAST, file_created_at DESC`
      : sql`ORDER BY file_created_at DESC`;
    const limitClause = limit === undefined ? sql`` : sql`LIMIT ${limit}`;
    const timeoutMs = statementTimeoutMs ?? (hasRegex ? 10_000 : limit !== undefined ? 15_000 : 30_000);

    type MatchRowRaw = {
      id: string;
      original_file_name: string;
      type: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'OTHER';
      thumbhash: Buffer | null;
      file_created_at: Date;
      similarity_score: number | null;
      matched_prompt: string | null;
      is_sensitive: boolean;
      total_matches?: number;
    };

    try {
      const rows = await this.db.transaction().execute(async (tx) => {
        await sql`SELECT set_config('statement_timeout', ${String(timeoutMs)}, true)`.execute(tx);

        if (!includeDetails && limit === undefined) {
          const lightResult = await sql<MatchRowRaw>`
            SELECT
              a.id,
              ''::text AS original_file_name,
              a.type,
              NULL::bytea AS thumbhash,
              a."fileCreatedAt" AS file_created_at,
              ${similaritySelect} AS similarity_score,
              ${promptSelect} AS matched_prompt,
              COALESCE(las.is_sensitive, false) AS is_sensitive
            FROM asset a
            LEFT JOIN asset_exif e ON e."assetId" = a.id
            LEFT JOIN lumina_asset_sensitivity las ON las.asset_id = a.id
            ${clipJoin}
            ${clipJoinsSql}
            WHERE a."ownerId" = ${asUuid(userId)}
              AND a."deletedAt" IS NULL
              AND a.visibility IN ('timeline', 'archive')
              ${assetFilter}
              AND ${combinedConditions}
          `.execute(tx);
          return lightResult.rows;
        }

        const fullResult = await sql<MatchRowRaw>`
          WITH matched AS (
            SELECT
              a.id,
              a."originalFileName" AS original_file_name,
              a.type,
              a.thumbhash,
              a."fileCreatedAt" AS file_created_at,
              ${similaritySelect} AS similarity_score,
              ${promptSelect} AS matched_prompt,
              COALESCE(las.is_sensitive, false) AS is_sensitive
            FROM asset a
            LEFT JOIN asset_exif e ON e."assetId" = a.id
            LEFT JOIN lumina_asset_sensitivity las ON las.asset_id = a.id
            ${clipJoin}
            ${clipJoinsSql}
            WHERE a."ownerId" = ${asUuid(userId)}
              AND a."deletedAt" IS NULL
              AND a.visibility IN ('timeline', 'archive')
              ${assetFilter}
              AND ${combinedConditions}
          )
          SELECT
            id,
            original_file_name,
            type,
            thumbhash,
            file_created_at,
            similarity_score,
            matched_prompt,
            is_sensitive,
            (SELECT COUNT(*)::int FROM matched) AS total_matches
          FROM matched
          ${orderByClause}
          ${limitClause}
        `.execute(tx);
        return fullResult.rows;
      });

      const totalMatches = rows[0]?.total_matches ?? rows.length;
      return {
        totalMatches,
        matches: rows.map((row) => ({
          id: row.id,
          originalFileName: row.original_file_name,
          type: row.type,
          thumbhash: row.thumbhash,
          fileCreatedAt: row.file_created_at,
          similarityScore: row.similarity_score === null ? null : row.similarity_score,
          matchedPrompt: row.matched_prompt,
          isSensitive: row.is_sensitive,
        })),
      };
    } catch (error: any) {
      const code = error?.code as string | undefined;
      if (code === '2201B') {
        throw new BadRequestException(`Invalid PostgreSQL regular expression: ${error?.message ?? 'syntax error'}`);
      }
      if (code === '22007' || code === '22008') {
        throw new BadRequestException(`Invalid date value in workflow condition: ${error?.message ?? 'date error'}`);
      }
      if (code === '57014') {
        throw new BadRequestException(
          'Smart workflow query timed out; simplify regex patterns or narrow conditions and retry.',
        );
      }
      throw error;
    }
  }
}
