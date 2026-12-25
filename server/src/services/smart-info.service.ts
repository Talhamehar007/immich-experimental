import { Injectable } from '@nestjs/common';
import { OnEvent, OnJob } from 'src/decorators.js';
import { SystemConfig } from 'src/dtos/config.dto.js';
import { AssetType, AssetVisibility, DatabaseLock, ImmichWorker, JobName, JobStatus, QueueName } from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobOf } from 'src/types.js';
import {
  batched,
  combineEmbeddings,
  getCLIPModelInfo,
  isSmartSearchEnabled,
  parseDurationToSeconds,
} from 'src/utils/misc.js';

const VIDEO_SAMPLE_FRAMES = 30;

@Injectable()
export class SmartInfoService extends BaseService {
  @OnEvent({ name: 'ConfigInit', workers: [ImmichWorker.Microservices] })
  async onConfigInit({ newConfig }: ArgOf<'ConfigInit'>) {
    await this.init(newConfig);
  }

  @OnEvent({ name: 'ConfigUpdate', workers: [ImmichWorker.Microservices], server: true })
  async onConfigUpdate({ oldConfig, newConfig }: ArgOf<'ConfigUpdate'>) {
    await this.init(newConfig, oldConfig);
  }

  @OnEvent({ name: 'ConfigValidate' })
  onConfigValidate({ newConfig }: ArgOf<'ConfigValidate'>) {
    try {
      getCLIPModelInfo(newConfig.machineLearning.clip.modelName);
    } catch {
      throw new Error(
        `Unknown CLIP model: ${newConfig.machineLearning.clip.modelName}. Please check the model name for typos and confirm this is a supported model.`,
      );
    }
  }

  private async init(newConfig: SystemConfig, oldConfig?: SystemConfig) {
    if (!isSmartSearchEnabled(newConfig.machineLearning)) {
      return;
    }

    await this.databaseRepository.withLock(DatabaseLock.CLIPDimSize, async () => {
      const { dimSize } = getCLIPModelInfo(newConfig.machineLearning.clip.modelName);
      const dbDimSize = await this.databaseRepository.getDimensionSize('smart_search');
      this.logger.verbose(`Current database CLIP dimension size is ${dbDimSize}`);

      const modelChange =
        oldConfig && oldConfig.machineLearning.clip.modelName !== newConfig.machineLearning.clip.modelName;
      const isDimSizeChange = dbDimSize !== dimSize;
      if (!modelChange && !isDimSizeChange) {
        return;
      }

      if (isDimSizeChange) {
        this.logger.log(
          `Dimension size of model ${newConfig.machineLearning.clip.modelName} is ${dimSize}, but database expects ${dbDimSize}.`,
        );
        this.logger.log(`Updating database CLIP dimension size to ${dimSize}.`);
        await this.databaseRepository.setDimensionSize(dimSize);
        this.logger.log(`Successfully updated database CLIP dimension size from ${dbDimSize} to ${dimSize}.`);
      } else {
        await this.databaseRepository.deleteAllSearchEmbeddings();
      }

      // TODO: A job to reindex all assets should be scheduled, though user
      // confirmation should probably be requested before doing that.
    });
  }

  @OnJob({ name: JobName.SmartSearchQueueAll, queue: QueueName.SmartSearch })
  async handleQueueEncodeClip({ force }: JobOf<JobName.SmartSearchQueueAll>): Promise<JobStatus> {
    const { machineLearning } = await this.getConfig({ withCache: false });
    if (!isSmartSearchEnabled(machineLearning)) {
      return JobStatus.Skipped;
    }

    if (force) {
      const { dimSize } = getCLIPModelInfo(machineLearning.clip.modelName);
      // in addition to deleting embeddings, update the dimension size in case it failed earlier
      await this.databaseRepository.setDimensionSize(dimSize);
    }

    for await (const assets of batched(this.assetJobRepository.streamForEncodeClip(force))) {
      await this.jobRepository.queueAll(assets.map((asset) => ({ name: JobName.SmartSearch, data: { id: asset.id } })));
    }

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.SmartSearch, queue: QueueName.SmartSearch })
  async handleEncodeClip({ id }: JobOf<JobName.SmartSearch>): Promise<JobStatus> {
    const { machineLearning } = await this.getConfig({ withCache: true });
    if (!isSmartSearchEnabled(machineLearning)) {
      return JobStatus.Skipped;
    }

    const asset = await this.assetJobRepository.getForClipEncoding(id);
    const previewFile = asset?.files.find((file) => file.isEdited) ?? asset?.files[0];
    if (!asset || !previewFile) {
      return JobStatus.Failed;
    }

    if (asset.visibility === AssetVisibility.Hidden) {
      return JobStatus.Skipped;
    }

    let embedding: string | undefined;

    if (asset.type === AssetType.Video && asset.originalPath) {
      const durationSeconds = parseDurationToSeconds(asset.duration);
      const sampleFrames =
        (await this.mediaRepository.extractVideoSampleFrames(
          asset.originalPath,
          VIDEO_SAMPLE_FRAMES,
          durationSeconds,
        )) ?? [];

      try {
        if (sampleFrames.length > 0) {
          const frameEmbeddings: string[] = [];
          for (const framePath of sampleFrames) {
            try {
              const frameEmb = await this.machineLearningRepository.encodeImage(framePath, machineLearning.clip);
              if (frameEmb) {
                frameEmbeddings.push(frameEmb);
              }
            } catch (error: any) {
              this.logger.warn(`Failed to encode video frame ${framePath} for asset ${asset.id}: ${error}`);
            }
          }

          if (frameEmbeddings.length > 0) {
            const combined = combineEmbeddings(frameEmbeddings, (warning) => {
              this.logger.warn(
                `Dropped embeddings while combining CLIP vectors for asset ${asset.id}: valid=${warning.validCount}/${warning.totalCount}, expectedDim=${warning.expectedDim}, mismatchedDims=[${warning.mismatchedDims.join(',')}], invalid=${warning.invalidCount}`,
              );
            });
            if (combined) {
              embedding = combined;
              this.logger.debug(`Combined ${frameEmbeddings.length} video frame embeddings for asset ${asset.id}`);
            }
          }
        }
      } finally {
        if (sampleFrames.length > 0) {
          await this.mediaRepository.cleanupVideoSampleFrames(sampleFrames);
        }
      }
    }

    if (!embedding) {
      embedding = await this.machineLearningRepository.encodeImage(previewFile.path, machineLearning.clip);
    }

    if (this.databaseRepository.isBusy(DatabaseLock.CLIPDimSize)) {
      this.logger.verbose(`Waiting for CLIP dimension size to be updated`);
      await this.databaseRepository.wait(DatabaseLock.CLIPDimSize);
    }

    const newConfig = await this.getConfig({ withCache: true });
    if (machineLearning.clip.modelName !== newConfig.machineLearning.clip.modelName) {
      // Skip the job if the model has changed since the embedding was generated.
      return JobStatus.Skipped;
    }

    await this.searchRepository.upsert(asset.id, embedding);

    return JobStatus.Success;
  }
}
