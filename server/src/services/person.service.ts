import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Insertable } from 'kysely';
import { isUndefined, omitBy } from 'lodash-es';
import { basename, dirname, join } from 'node:path';
import { Chunked, OnJob } from 'src/decorators.js';
import { BulkIdErrorReason, BulkIdResponseDto } from 'src/dtos/asset-ids.response.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import {
  AssetFaceCreateDto,
  AssetFaceDeleteDto,
  AssetFaceResponseDto,
  AssetFaceUpdateDto,
  FaceDto,
  MergePersonDto,
  PeopleDeleteDto,
  PeopleResponseDto,
  PeopleUpdateDto,
  PeopleUsersUpsertDto,
  PersonCreateDto,
  PersonDeleteDto,
  PersonResponseDto,
  PersonSearchDto,
  PersonStatisticsResponseDto,
  PersonUpdateDto,
  PersonUserRole,
  PersonUsersDeleteDto,
  PersonUsersResponseDto,
  PersonUsersSearchDto,
  mapFaces,
  mapPerson,
  mapPersonUsers,
} from 'src/dtos/person.dto.js';
import {
  AssetFileType,
  AssetType,
  AssetVisibility,
  CacheControl,
  DatabaseLock,
  JobName,
  JobStatus,
  Permission,
  PersonPathType,
  QueueName,
  SharingDirection,
  SourceType,
  SystemMetadataKey,
  VectorIndex,
} from 'src/enum.js';
import { Face } from 'src/repositories/machine-learning.repository.js';
import { PersonId } from 'src/repositories/person.repository.js';
import { Resource } from 'src/resource-paths.js';
import { DB } from 'src/schema/index.js';
import { AssetFaceTable } from 'src/schema/tables/asset-face.table.js';
import { FaceSearchTable } from 'src/schema/tables/face-search.table.js';
import { PersonUserTable } from 'src/schema/tables/person-user.table.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobItem, JobOf } from 'src/types.js';
import { getDimensions, getMyPartnerIds } from 'src/utils/asset.util.js';
import { ImmichFileResponse } from 'src/utils/file.js';
import { isHttpException } from 'src/utils/logger.js';
import { mimeTypes } from 'src/utils/mime-types.js';
import {
  batched,
  combineEmbeddings,
  cosineSimilarity,
  findOrFail,
  hasSomeDefined,
  isFacialRecognitionEnabled,
  parseDurationToSeconds,
  parseEmbeddingVector,
} from 'src/utils/misc.js';
import { FaceBoundingBox, getOutputDimensions, inverseTransformFaceBoundingBox } from 'src/utils/transform.js';

const VIDEO_SAMPLE_FRAMES = 30;
const FRAME_ML_CONCURRENCY = 4;
const VIDEO_FACE_RECOVERY_COOLDOWN_MS = 5 * 60 * 1000;
const VIDEO_FACE_RECOVERY_CACHE_MAX = 500;
const isMultiFrameMedia = (type: AssetType | undefined, originalPath: string | null | undefined) =>
  type === AssetType.Video || Boolean(originalPath?.toLowerCase().endsWith('.gif'));
const personKey = ({ ownerId, personGroupId }: PersonId) => `${ownerId}/${personGroupId}`;
const shareKey = ({ personId, sharedWithId }: { personId: string; sharedWithId: string }) =>
  `${personId}/${sharedWithId}`;

@Injectable()
export class PersonService extends BaseService {
  private readonly pendingVideoFaceFrameRecoveries = new Map<string, Promise<Map<string, FaceBoundingBox>>>();
  private readonly recentVideoFaceFrameRecoveries = new Map<string, number>();
  async getAll(auth: AuthDto, dto: PersonSearchDto): Promise<PeopleResponseDto> {
    const { withHidden = false, closestAssetId, closestPersonId, page, size, ...filters } = dto;
    const pagination = {
      take: size,
      skip: (page - 1) * size,
    };
    const partnerIds = await getMyPartnerIds({
      userId: auth.user.id,
      repository: this.partnerRepository,
    });
    const { items, hasNextPage, total, hidden } = await this.personRepository.getAllForUser(pagination, auth.user.id, {
      withHidden,
      partnerIds,
      closestFaceAssetId: closestAssetId,
      closestPersonId,
      ...filters,
    });

    return {
      people: items.map((person) => mapPerson(person)),
      hasNextPage,
      total,
      hidden,
    };
  }

  async reassignFaces(auth: AuthDto, personGroupId: string, dto: AssetFaceUpdateDto): Promise<PersonResponseDto[]> {
    const ids = dto.data.map((item) => ({ personGroupId: item.personId, ownerId: item.userId ?? auth.user.id }));

    await this.requirePersonAccess({
      auth,
      permission: Permission.PersonUpdate,
      ids: [{ personGroupId, ownerId: auth.user.id }, ...ids],
    });

    const person = await this.findOrFail(auth, personGroupId);

    const result: PersonResponseDto[] = [];
    const changedGroupIds = new Set<string>();
    const changeFeaturePhoto = new Map<string, PersonId>();
    for (const data of dto.data) {
      const faces = await this.personRepository.getFacesByIds(
        [{ personGroupId: data.personId, assetId: data.assetId }],
        { viewingUserId: auth.user.id },
      );

      for (const face of faces) {
        const ids = await this.checkAccess({ auth, permission: Permission.PersonCreate, ids: [face.id] });

        if (ids.size !== 1) {
          continue;
        }

        if (person.faceAssetId === null) {
          changeFeaturePhoto.set(personKey(person), person);
        }
        if (face.person && face.person.faceAssetId === face.id) {
          changeFeaturePhoto.set(personKey(face.person), face.person);
        }

        await this.personRepository.reassignFace(face.id, person.personGroupId);
        changedGroupIds.add(person.personGroupId).add(data.personId);
      }

      result.push(mapPerson(person));
    }
    if (changeFeaturePhoto.size > 0) {
      await this.createNewFeaturePhoto(changeFeaturePhoto.values().toArray());
    }

    if (changedGroupIds.size > 0) {
      this.resourceRepository.send({
        userIds: await this.getOwnerIds([...changedGroupIds]),
        changed: [Resource.people()],
      });
      this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.faces()] });
    }

    return result;
  }

  async reassignFacesById(auth: AuthDto, personGroupId: string, dto: FaceDto): Promise<PersonResponseDto> {
    await this.requirePersonAccess({
      auth,
      permission: Permission.PersonUpdate,
      ids: [{ personGroupId, ownerId: auth.user.id }],
    });
    await this.requireAccess({ auth, permission: Permission.PersonCreate, ids: [dto.id] });
    const face = await this.personRepository.getFaceById(dto.id, { viewingUserId: auth.user.id });
    const person = await this.findOrFail(auth, personGroupId);

    await this.personRepository.reassignFace(face.id, person.personGroupId);
    if (person.faceAssetId === null) {
      await this.createNewFeaturePhoto([person]);
    }
    if (face.person && face.person.faceAssetId === face.id) {
      await this.createNewFeaturePhoto([face.person]);
    }

    const groupIds = [...new Set([personGroupId, face.personGroupId])].filter((id) => id !== null);
    this.resourceRepository.send({
      userIds: await this.getOwnerIds(groupIds),
      changed: groupIds.map((id) => Resource.person({ id })),
    });
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.faces()] });

    return mapPerson(await this.findOrFail(auth, personGroupId));
  }

  async getFacesById(auth: AuthDto, dto: FaceDto): Promise<AssetFaceResponseDto[]> {
    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [dto.id] });
    const faces = await this.personRepository.getFaces(dto.id, { viewingUserId: auth.user.id, isVisible: true });
    const asset = await this.assetRepository.getForFaces(dto.id);
    const assetDimensions = getDimensions(asset);

    return faces.map((face) => mapFaces(face, asset.edits, assetDimensions));
  }

  async getFaceFrame(
    auth: AuthDto,
    id: string,
  ): Promise<{ file: ImmichFileResponse; rollAngle: number | null; boundingBox?: FaceBoundingBox | null }> {
    const face = await this.personRepository.getFaceById(id, { viewingUserId: auth.user.id }).catch(() => null);
    if (!face) {
      throw new NotFoundException('Face not found');
    }

    await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [face.assetId] });

    const asset = await this.assetRepository.getById(face.assetId, { files: true });
    const previewFile =
      asset?.files?.find((file) => file.type === AssetFileType.Preview && !file.isEdited) ??
      asset?.files?.find((file) => file.type === AssetFileType.Preview);
    if (!previewFile?.path) {
      throw new NotFoundException('Face frame not found');
    }

    const sidecarBasePath = previewFile.isEdited
      ? previewFile.path.replace(/_edited(\.[^.]+)$/, '$1')
      : previewFile.path;
    let faceFramePath = `${sidecarBasePath}.face-${face.boundingBoxX1}-${face.boundingBoxY1}-${face.boundingBoxX2}-${face.boundingBoxY2}.jpg`;
    let hasFaceFrame = await this.storageRepository.checkFileExists(faceFramePath);
    let recoveredBoundingBox: FaceBoundingBox | null = null;

    const { machineLearning } = await this.getConfig({ withCache: true });
    const multiFrameMedia = isMultiFrameMedia(asset?.type, asset?.originalPath);

    if (!hasFaceFrame && multiFrameMedia && asset?.originalPath && isFacialRecognitionEnabled(machineLearning)) {
      const recoveredBoxes = await this.recoverMissingVideoFaceFrames(
        { id: asset.id, originalPath: asset.originalPath, duration: asset.duration },
        sidecarBasePath,
        machineLearning,
      );
      const updatedBox = recoveredBoxes.get(face.id) ?? null;
      if (updatedBox) {
        const updatedPath = `${sidecarBasePath}.face-${updatedBox.boundingBoxX1}-${updatedBox.boundingBoxY1}-${updatedBox.boundingBoxX2}-${updatedBox.boundingBoxY2}.jpg`;
        if (await this.storageRepository.checkFileExists(updatedPath)) {
          faceFramePath = updatedPath;
          hasFaceFrame = true;
          recoveredBoundingBox = updatedBox;
        }
      }
      if (!hasFaceFrame) {
        hasFaceFrame = await this.storageRepository.checkFileExists(faceFramePath);
      }
    }

    const targetPath = hasFaceFrame ? faceFramePath : previewFile.path;

    let rollAngle: number | null = null;
    const canUseStoredRollAngle = hasFaceFrame || !multiFrameMedia;
    if (canUseStoredRollAngle && machineLearning.facialRecognition.autoStraightenThumbnails) {
      try {
        const storedRoll = (await this.personRepository.getFaceRollAngle(face.id)) ?? null;
        if (storedRoll !== null && Math.abs(storedRoll) >= machineLearning.facialRecognition.straightenMinAngle) {
          rollAngle = storedRoll;
        }
      } catch {
        rollAngle = null;
      }
    }

    return {
      file: new ImmichFileResponse({
        path: targetPath,
        contentType: mimeTypes.lookup(targetPath),
        cacheControl: CacheControl.PrivateWithoutCache,
      }),
      rollAngle,
      boundingBox: recoveredBoundingBox,
    };
  }

  private async recoverMissingVideoFaceFrames(
    asset: { id: string; originalPath: string; duration: string | number | null },
    sidecarBasePath: string,
    machineLearning: Awaited<ReturnType<PersonService['getConfig']>>['machineLearning'],
  ): Promise<Map<string, FaceBoundingBox>> {
    const existing = this.pendingVideoFaceFrameRecoveries.get(asset.id);
    if (existing) {
      return existing;
    }

    const lastAttempt = this.recentVideoFaceFrameRecoveries.get(asset.id);
    if (lastAttempt !== undefined && Date.now() - lastAttempt < VIDEO_FACE_RECOVERY_COOLDOWN_MS) {
      return new Map();
    }

    const recoveryPromise = this.runVideoFaceFrameRecovery(asset, sidecarBasePath, machineLearning)
      .catch((error: any) => {
        this.logger.warn(
          `On-demand video face frame recovery failed for asset ${asset.id}: ${error?.message ?? error}`,
        );
        return new Map<string, FaceBoundingBox>();
      })
      .finally(() => {
        this.pendingVideoFaceFrameRecoveries.delete(asset.id);
        this.recentVideoFaceFrameRecoveries.set(asset.id, Date.now());
        if (this.recentVideoFaceFrameRecoveries.size <= VIDEO_FACE_RECOVERY_CACHE_MAX) {
          return;
        }
        const oldestKey = this.recentVideoFaceFrameRecoveries.keys().next().value;
        if (oldestKey) {
          this.recentVideoFaceFrameRecoveries.delete(oldestKey);
        }
      });

    this.pendingVideoFaceFrameRecoveries.set(asset.id, recoveryPromise);
    return recoveryPromise;
  }

  private async runVideoFaceFrameRecovery(
    asset: { id: string; originalPath: string; duration: string | number | null },
    sidecarBasePath: string,
    machineLearning: Awaited<ReturnType<PersonService['getConfig']>>['machineLearning'],
  ): Promise<Map<string, FaceBoundingBox>> {
    const updatedBoxes = new Map<string, FaceBoundingBox>();
    const allFaces = (await this.personRepository.getFacesWithEmbeddingsForAsset(asset.id)) ?? [];
    if (allFaces.length === 0) {
      return updatedBoxes;
    }

    const missingFaces: Array<{
      id: string;
      boundingBoxX1: number;
      boundingBoxY1: number;
      boundingBoxX2: number;
      boundingBoxY2: number;
      imageWidth: number;
      imageHeight: number;
      sourceType: SourceType;
      embeddingVec: number[] | null;
      bestIouMatch: { iou: number; rank: number; framePath: string; rollAngle?: number } | null;
      bestEmbedMatch: {
        distance: number;
        rank: number;
        framePath: string;
        box: FaceBoundingBox;
        rollAngle?: number;
      } | null;
    }> = [];

    for (const face of allFaces) {
      const target = `${sidecarBasePath}.face-${face.boundingBoxX1}-${face.boundingBoxY1}-${face.boundingBoxX2}-${face.boundingBoxY2}.jpg`;
      if (await this.storageRepository.checkFileExists(target)) {
        continue;
      }
      missingFaces.push({
        id: face.id,
        boundingBoxX1: face.boundingBoxX1,
        boundingBoxY1: face.boundingBoxY1,
        boundingBoxX2: face.boundingBoxX2,
        boundingBoxY2: face.boundingBoxY2,
        imageWidth: face.imageWidth,
        imageHeight: face.imageHeight,
        sourceType: face.sourceType,
        embeddingVec: face.embedding ? parseEmbeddingVector(face.embedding) : null,
        bestIouMatch: null,
        bestEmbedMatch: null,
      });
    }

    if (missingFaces.length === 0) {
      return updatedBoxes;
    }

    const preferUpright = machineLearning.facialRecognition.preferUprightFaces;
    const maxDistance = machineLearning.facialRecognition.maxDistance ?? 0.5;
    const durationSeconds = parseDurationToSeconds(asset.duration);
    const rollAnglesToSave: Array<{ faceId: string; rollAngle: number }> = [];

    await this.mediaRepository.withVideoSampleFrames(
      asset.originalPath,
      VIDEO_SAMPLE_FRAMES,
      durationSeconds,
      async (sampleFrames) => {
        if (!sampleFrames || sampleFrames.length === 0) {
          return;
        }

        for (let i = 0; i < sampleFrames.length; i += FRAME_ML_CONCURRENCY) {
          const batch = sampleFrames.slice(i, i + FRAME_ML_CONCURRENCY);
          const batchResults = await Promise.all(
            batch.map(async (framePath) => {
              try {
                const frameRes = await this.machineLearningRepository.detectFaces(
                  framePath,
                  machineLearning.facialRecognition,
                );
                return { framePath, frameRes };
              } catch (error: any) {
                this.logger.debug(
                  `Skipping recovery frame ${framePath} for video ${asset.id}: ${error?.message ?? error}`,
                );
                return null;
              }
            }),
          );

          for (const entry of batchResults) {
            if (!entry) {
              continue;
            }
            const { framePath, frameRes } = entry;

            for (const detected of frameRes.faces) {
              const detectedBox: FaceBoundingBox = {
                boundingBoxX1: detected.boundingBox.x1,
                boundingBoxY1: detected.boundingBox.y1,
                boundingBoxX2: detected.boundingBox.x2,
                boundingBoxY2: detected.boundingBox.y2,
                imageWidth: frameRes.imageWidth,
                imageHeight: frameRes.imageHeight,
              };
              const detectedVec = parseEmbeddingVector(detected.embedding);
              const rank = this.scoreVideoFaceCandidate(
                detected,
                frameRes.imageWidth,
                frameRes.imageHeight,
                preferUpright,
              );

              for (const targetFace of missingFaces) {
                const iou = this.iou(targetFace, detectedBox);
                const distance =
                  targetFace.embeddingVec && detectedVec
                    ? 1 - cosineSimilarity(targetFace.embeddingVec, detectedVec)
                    : null;

                if (iou >= 0.5 && (distance === null || distance <= maxDistance + 0.15)) {
                  const prev = targetFace.bestIouMatch;
                  if (!prev || iou > prev.iou + 0.05 || (Math.abs(iou - prev.iou) <= 0.05 && rank > prev.rank)) {
                    targetFace.bestIouMatch = { iou, rank, framePath, rollAngle: detected.rollAngle };
                  }
                }

                if (
                  targetFace.sourceType !== SourceType.MachineLearning ||
                  distance === null ||
                  distance > maxDistance
                ) {
                  continue;
                }
                const prev = targetFace.bestEmbedMatch;
                if (!prev || rank > prev.rank) {
                  targetFace.bestEmbedMatch = {
                    distance,
                    rank,
                    framePath,
                    box: detectedBox,
                    rollAngle: detected.rollAngle,
                  };
                }
              }
            }

            if (missingFaces.every((f) => f.bestIouMatch && f.bestIouMatch.iou >= 0.92)) {
              break;
            }
          }

          if (missingFaces.every((f) => f.bestIouMatch && f.bestIouMatch.iou >= 0.92)) {
            break;
          }
        }

        for (const targetFace of missingFaces) {
          if (targetFace.bestIouMatch) {
            const targetPath = `${sidecarBasePath}.face-${targetFace.boundingBoxX1}-${targetFace.boundingBoxY1}-${targetFace.boundingBoxX2}-${targetFace.boundingBoxY2}.jpg`;
            try {
              await this.storageRepository.copyFile(targetFace.bestIouMatch.framePath, targetPath);
              if (
                typeof targetFace.bestIouMatch.rollAngle === 'number' &&
                Number.isFinite(targetFace.bestIouMatch.rollAngle)
              ) {
                rollAnglesToSave.push({ faceId: targetFace.id, rollAngle: targetFace.bestIouMatch.rollAngle });
              }
            } catch (error: any) {
              this.logger.warn(`Failed to save recovered video face sidecar ${targetPath}: ${error?.message ?? error}`);
            }
          } else if (targetFace.bestEmbedMatch) {
            const { box, framePath, rollAngle } = targetFace.bestEmbedMatch;
            const targetPath = `${sidecarBasePath}.face-${box.boundingBoxX1}-${box.boundingBoxY1}-${box.boundingBoxX2}-${box.boundingBoxY2}.jpg`;
            try {
              await this.storageRepository.copyFile(framePath, targetPath);
              await this.personRepository.updateFaceBoundingBox(targetFace.id, box);
              updatedBoxes.set(targetFace.id, box);
              if (typeof rollAngle === 'number' && Number.isFinite(rollAngle)) {
                rollAnglesToSave.push({ faceId: targetFace.id, rollAngle });
              }
            } catch (error: any) {
              this.logger.warn(
                `Failed to re-anchor recovered video face sidecar ${targetPath}: ${error?.message ?? error}`,
              );
            }
          }
        }
      },
      { fullDecodeMaxDurationSeconds: machineLearning.facialRecognition.videoFullDecodeMaxDuration },
    );

    if (rollAnglesToSave.length > 0) {
      try {
        await this.personRepository.upsertFaceRollAngles(rollAnglesToSave);
      } catch (error) {
        this.logger.warn(`Failed to save recovered face roll metadata for asset ${asset.id}: ${error}`);
      }
    }

    return updatedBoxes;
  }

  async createNewFeaturePhoto(changeFeaturePhoto: PersonId[]) {
    this.logger.debug(
      `Changing feature photos for ${changeFeaturePhoto.length} ${changeFeaturePhoto.length > 1 ? 'people' : 'person'}`,
    );

    const jobs: JobItem[] = [];
    for (const { ownerId, personGroupId } of changeFeaturePhoto) {
      const assetFace = await this.personRepository.getRandomFace(personGroupId);

      if (!assetFace) {
        continue;
      }

      await this.personRepository.update({ ownerId, personGroupId, faceAssetId: assetFace.id });
      jobs.push({ name: JobName.PersonGenerateThumbnail, data: { ownerId, personGroupId } });
    }

    await this.jobRepository.queueAll(jobs);
  }

  async getById(auth: AuthDto, personGroupId: string): Promise<PersonResponseDto> {
    await this.requirePersonAccess({
      auth,
      permission: Permission.PersonRead,
      ids: [{ personGroupId, ownerId: auth.user.id }],
    });
    return mapPerson(
      await findOrFail(() => this.personRepository.getByGroupId({ ownerId: auth.user.id, personGroupId }), 'Person'),
    );
  }

  async getStatistics(auth: AuthDto, personGroupId: string): Promise<PersonStatisticsResponseDto> {
    await this.requirePersonAccess({
      auth,
      permission: Permission.PersonRead,
      ids: [{ personGroupId, ownerId: auth.user.id }],
    });

    const partnerIds = await getMyPartnerIds({
      userId: auth.user.id,
      repository: this.partnerRepository,
    });
    return this.personRepository.getStatistics(personGroupId, { ownerId: auth.user.id, partnerIds });
  }

  async getThumbnail(auth: AuthDto, personGroupId: string): Promise<ImmichFileResponse> {
    await this.requirePersonAccess({
      auth,
      permission: Permission.PersonRead,
      ids: [{ personGroupId, ownerId: auth.user.id }],
    });
    const personGroup = await this.personRepository.getForThumbnail({ ownerId: auth.user.id, personGroupId });
    const thumbnailPath = personGroup?.thumbnailPath || personGroup?.sharedThumbnailPath;
    if (!thumbnailPath) {
      throw new NotFoundException();
    }

    return new ImmichFileResponse({
      path: thumbnailPath,
      contentType: mimeTypes.lookup(thumbnailPath),
      cacheControl: CacheControl.PrivateWithoutCache,
    });
  }

  async create(auth: AuthDto, dto: PersonCreateDto): Promise<PersonResponseDto> {
    const group = await this.personRepository.createGroup(auth.user.id);
    const person = await this.personRepository.create({
      ownerId: auth.user.id,
      personGroupId: group.id,
      name: dto.name,
      birthDate: dto.birthDate,
      isHidden: dto.isHidden,
      isFavorite: dto.isFavorite,
      color: dto.color,
    });
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.people(), Resource.searchPerson()] });

    return mapPerson(person);
  }

  async update(auth: AuthDto, personGroupId: string, dto: PersonUpdateDto): Promise<PersonResponseDto> {
    const { person, userIds } = await this.updatePerson(auth, personGroupId, dto);
    this.resourceRepository.send({
      userIds,
      changed: [Resource.person({ id: personGroupId }), Resource.searchPerson()],
    });

    return mapPerson(person);
  }

  delete(auth: AuthDto, id: string, dto: PersonDeleteDto): Promise<void> {
    return this.deleteAll(auth, { ids: [id], ...dto });
  }

  async updateAll(auth: AuthDto, dto: PeopleUpdateDto): Promise<BulkIdResponseDto[]> {
    const results: BulkIdResponseDto[] = [];
    const userIds = new Set<string>();
    for (const person of dto.people) {
      try {
        const updated = await this.updatePerson(auth, person.id, {
          isHidden: person.isHidden,
          name: person.name,
          birthDate: person.birthDate,
          featureFaceAssetId: person.featureFaceAssetId,
          isFavorite: person.isFavorite,
          userId: person.userId,
        });
        for (const userId of updated.userIds) {
          userIds.add(userId);
        }
        results.push({ id: person.id, success: true });
      } catch (error: Error | any) {
        if (!isHttpException(error)) {
          this.logger.error(`Unable to update ${person.id} : ${error}`, error?.stack);
        }
        results.push({ id: person.id, success: false, error: BulkIdErrorReason.UNKNOWN });
      }
    }

    if (userIds.size > 0) {
      this.resourceRepository.send({ userIds: [...userIds], changed: [Resource.people(), Resource.searchPerson()] });
    }

    return results;
  }

  async deleteAll(auth: AuthDto, { ids, userId }: PeopleDeleteDto): Promise<void> {
    const ownerId = userId ?? auth.user.id;
    await this.requirePersonAccess({
      auth,
      permission: Permission.PersonDelete,
      ids: ids.map((id) => ({ personGroupId: id, ownerId })),
    });

    const groupIds = new Set(ids);
    const shares = await this.personUserRepository.searchPeopleUsers(ownerId, { direction: SharingDirection.SharedBy });
    const sharedWithIds = shares
      .filter(({ personId }) => groupIds.has(personId))
      .map(({ sharedWithId }) => sharedWithId);

    await this.removeAllPersonGroups(ids, ownerId);
    await this.personRepository.deleteEmptyGroups();
    const userIds = [ownerId, ...sharedWithIds];
    this.resourceRepository.send({
      userIds,
      changed: [Resource.searchPerson()],
      deleted: ids.map((id) => Resource.person({ id })),
    });
  }

  private async updatePerson(auth: AuthDto, personGroupId: string, dto: PersonUpdateDto) {
    const { userId: userIdOverride, name, birthDate, isHidden, featureFaceAssetId: assetId, isFavorite, color } = dto;
    const targetOwnerId = userIdOverride ?? auth.user.id;
    const hasSharedProperties = hasSomeDefined([name, birthDate]);
    const hasPersonalProperties = hasSomeDefined([isHidden, isFavorite, color, assetId]);

    if (targetOwnerId !== auth.user.id && hasPersonalProperties) {
      throw new BadRequestException('Only name and birthDate can be updated for other users');
    }

    await this.requirePersonAccess({
      auth,
      permission: Permission.PersonUpdate,
      ids: [{ personGroupId, ownerId: targetOwnerId }],
    });

    if (!userIdOverride && hasSharedProperties) {
      await this.personRepository.updateForWritableOwners({ userId: auth.user.id, personGroupId }, { name, birthDate });
    }

    let faceId: string | undefined;

    if (assetId) {
      await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [assetId] });
      const face = await this.personRepository.getForFeatureFaceUpdate({ personGroupId, assetId });
      if (!face) {
        throw new BadRequestException('Invalid assetId for feature face or asset is offline');
      }

      faceId = face.id;
    }

    const person = await this.personRepository.update({
      ownerId: targetOwnerId,
      personGroupId,
      faceAssetId: faceId,
      name,
      birthDate,
      isHidden,
      isFavorite,
      color,
    });

    if (assetId) {
      await this.jobRepository.queue({
        name: JobName.PersonGenerateThumbnail,
        data: { ownerId: targetOwnerId, personGroupId },
      });
    }

    if (!hasSharedProperties) {
      return { person, userIds: [person.ownerId] };
    }

    const writableOwnerIds = userIdOverride
      ? []
      : person.sharedBy.filter(({ role }) => role !== PersonUserRole.Read).map(({ id }) => id);
    const writableOwnerShares = await Promise.all(
      writableOwnerIds.map((ownerId) =>
        this.personUserRepository.searchPeopleUsers(ownerId, {
          personId: personGroupId,
          direction: SharingDirection.SharedBy,
        }),
      ),
    );

    const userIds = [
      person.ownerId,
      ...person.sharedWith.map(({ id }) => id),
      ...writableOwnerIds,
      ...writableOwnerShares.flat().map(({ sharedWithId }) => sharedWithId),
    ];

    return { person, userIds };
  }

  @Chunked()
  private async removeAllPersonGroups(groupIds: string[], ownerId?: string) {
    if (groupIds.length === 0) {
      return;
    }

    const people = await this.personRepository.delete(groupIds, ownerId);
    await Promise.all(people.map((person) => this.storageRepository.unlink(person.thumbnailPath)));
    this.logger.debug(`Deleted ${groupIds.length} people`);
  }

  @OnJob({ name: JobName.PersonCleanup, queue: QueueName.BackgroundTask })
  async handlePersonCleanup(): Promise<JobStatus> {
    // each step can leave the next one something to clean up, so the order matters
    const people = await this.personRepository.getAllWithoutFaces();
    await this.removeAllPersonGroups(people.map((person) => person.personGroupId));

    const personGroups = await this.personRepository.deleteEmptyGroups();
    const clusterGroups = await this.personRepository.deleteOrphanedClusterGroups();

    this.logger.debug(`Deleted ${personGroups} empty person groups and ${clusterGroups} orphaned cluster groups`);

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.AssetDetectFacesQueueAll, queue: QueueName.FaceDetection })
  async handleQueueDetectFaces({ force }: JobOf<JobName.AssetDetectFacesQueueAll>): Promise<JobStatus> {
    const { machineLearning } = await this.getConfig({ withCache: false });
    if (!isFacialRecognitionEnabled(machineLearning)) {
      return JobStatus.Skipped;
    }

    if (force) {
      await this.personRepository.deleteFaces({ sourceType: SourceType.MachineLearning });
      await this.handlePersonCleanup();
      await this.vacuum('asset_face', 'person', 'face_search');
    }

    for await (const assets of batched(this.assetJobRepository.streamForDetectFacesJob(force))) {
      await this.jobRepository.queueAll(
        assets.map((asset) => ({ name: JobName.AssetDetectFaces, data: { id: asset.id } })),
      );
    }

    if (force === undefined) {
      await this.jobRepository.queue({ name: JobName.PersonCleanup });
    }

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.AssetDetectFaces, queue: QueueName.FaceDetection })
  async handleDetectFaces({ id }: JobOf<JobName.AssetDetectFaces>): Promise<JobStatus> {
    const { machineLearning } = await this.getConfig({ withCache: true });
    if (!isFacialRecognitionEnabled(machineLearning)) {
      return JobStatus.Skipped;
    }

    const asset = await this.assetJobRepository.getForDetectFacesJob(id);
    const previewFile = asset?.previewFile;
    if (!asset || !previewFile) {
      return JobStatus.Failed;
    }

    if (asset.visibility === AssetVisibility.Hidden) {
      return JobStatus.Skipped;
    }

    let detectionResult: { imageHeight: number; imageWidth: number; faces: Face[] } | undefined;
    let detectedFromOriginalVideo = false;
    let videoSidecarBasePath: string | null = null;
    const writtenVideoSidecars = new Set<string>();

    if (isMultiFrameMedia(asset.type, asset.originalPath) && asset.originalPath) {
      const durationSeconds = parseDurationToSeconds(asset.duration);
      await this.mediaRepository.withVideoSampleFrames(
        asset.originalPath,
        VIDEO_SAMPLE_FRAMES,
        durationSeconds,
        async (sampleFrames) => {
          if (sampleFrames.length === 0) {
            return;
          }
          const preferUpright = machineLearning.facialRecognition.preferUprightFaces;
          const maxDistance = machineLearning.facialRecognition.maxDistance ?? 0.5;
          const maxClusters = 50;
          const clusters: Array<{
            bestFace: Face;
            bestRank: number;
            bestFramePath: string;
            imageHeight: number;
            imageWidth: number;
            embeddings: string[];
            anchorVector: number[] | null;
            sumVector: number[] | null;
          }> = [];
          let firstHeight = 0;
          let firstWidth = 0;
          let processedFrames = 0;

          for (let i = 0; i < sampleFrames.length; i += FRAME_ML_CONCURRENCY) {
            const batch = sampleFrames.slice(i, i + FRAME_ML_CONCURRENCY);
            const batchResults = await Promise.all(
              batch.map(async (framePath) => {
                try {
                  const frameRes = await this.machineLearningRepository.detectFaces(
                    framePath,
                    machineLearning.facialRecognition,
                  );
                  return { framePath, frameRes };
                } catch (error: any) {
                  this.logger.warn(`Failed to detect faces in video frame ${framePath} for asset ${asset.id}: ${error}`);
                  return null;
                }
              }),
            );

            for (const entry of batchResults) {
              if (!entry) {
                continue;
              }
              const { framePath, frameRes } = entry;
              processedFrames++;
              if (!firstHeight && frameRes.imageHeight) {
                firstHeight = frameRes.imageHeight;
                firstWidth = frameRes.imageWidth;
              }

              for (const face of frameRes.faces) {
                const vec = parseEmbeddingVector(face.embedding);
                let bestClusterIndex = -1;
                let bestDistance = Infinity;

                if (vec) {
                  for (const [idx, cluster] of clusters.entries()) {
                    if (!cluster.sumVector || !cluster.anchorVector) {
                      continue;
                    }
                    const meanDistance = 1 - cosineSimilarity(vec, cluster.sumVector);
                    const anchorDistance = 1 - cosineSimilarity(vec, cluster.anchorVector);
                    const distance = Math.max(meanDistance, anchorDistance);
                    if (!(distance <= maxDistance && distance < bestDistance)) {
                      continue;
                    }

                    bestDistance = distance;
                    bestClusterIndex = idx;
                  }
                }

                const candidateRank = this.scoreVideoFaceCandidate(
                  face,
                  frameRes.imageWidth,
                  frameRes.imageHeight,
                  preferUpright,
                );
                if (bestClusterIndex !== -1) {
                  const cluster = clusters[bestClusterIndex];
                  cluster.embeddings.push(face.embedding);
                  if (vec && cluster.sumVector && vec.length === cluster.sumVector.length) {
                    for (let idxVec = 0; idxVec < vec.length; idxVec++) {
                      cluster.sumVector[idxVec] += vec[idxVec];
                    }
                  }
                  if (candidateRank > cluster.bestRank) {
                    cluster.bestFace = face;
                    cluster.bestRank = candidateRank;
                    cluster.bestFramePath = framePath;
                    cluster.imageHeight = frameRes.imageHeight;
                    cluster.imageWidth = frameRes.imageWidth;
                    if (vec) {
                      cluster.anchorVector = vec;
                    }
                  }
                } else if (clusters.length < maxClusters) {
                  clusters.push({
                    bestFace: face,
                    bestRank: candidateRank,
                    bestFramePath: framePath,
                    imageHeight: frameRes.imageHeight,
                    imageWidth: frameRes.imageWidth,
                    embeddings: [face.embedding],
                    anchorVector: vec,
                    sumVector: vec ? [...vec] : null,
                  });
                }
              }
            }
          }

          if (processedFrames === 0) {
            return;
          }

          const sidecarBasePath = previewFile.isEdited
            ? previewFile.path.replace(/_edited(\.[^.]+)$/, '$1')
            : previewFile.path;
          videoSidecarBasePath = sidecarBasePath;
          await this.cleanupFaceFrameSidecars(sidecarBasePath);
          if (sidecarBasePath !== previewFile.path) {
            await this.cleanupFaceFrameSidecars(previewFile.path);
          }
          const attemptedFaceSidecars = new Set<string>();
          const clustersByScore = [...clusters].sort((a, b) => b.bestRank - a.bestRank);
          for (const cluster of clustersByScore) {
            const { x1, y1, x2, y2 } = cluster.bestFace.boundingBox;
            const faceFrameTarget = `${sidecarBasePath}.face-${x1}-${y1}-${x2}-${y2}.jpg`;
            if (attemptedFaceSidecars.has(faceFrameTarget)) {
              continue;
            }
            attemptedFaceSidecars.add(faceFrameTarget);
            try {
              await this.storageRepository.copyFile(cluster.bestFramePath, faceFrameTarget);
              writtenVideoSidecars.add(faceFrameTarget);
            } catch (error: any) {
              if (error?.code === 'ENOENT') {
                this.logger.debug(`Skipped copying video face frame sidecar ${faceFrameTarget}: ${error.message}`);
              } else {
                this.logger.warn(
                  `Failed to copy video face frame sidecar ${faceFrameTarget}: ${error?.message ?? error}`,
                );
              }
            }
          }
          const imageHeight = clusters[0]?.imageHeight || firstHeight || 1;
          const imageWidth = clusters[0]?.imageWidth || firstWidth || 1;
          const faces: Face[] = clusters.map((cluster) => ({
            boundingBox: cluster.bestFace.boundingBox,
            score: cluster.bestFace.score,
            rollAngle: cluster.bestFace.rollAngle,
            embedding:
              combineEmbeddings(cluster.embeddings, (warning) => {
                this.logger.warn(
                  `Dropped face embeddings while finalizing video cluster for asset ${asset.id}: valid=${warning.validCount}/${warning.totalCount}, expectedDim=${warning.expectedDim}, mismatchedDims=[${warning.mismatchedDims.join(',')}], invalid=${warning.invalidCount}`,
                );
              }) ?? cluster.bestFace.embedding,
          }));
          detectionResult = { imageHeight, imageWidth, faces };
          detectedFromOriginalVideo = true;
          this.logger.debug(
            `${faces.length} unique face(s) clustered across ${processedFrames} sampled frames for video ${asset.id}`,
          );
        },
        { fullDecodeMaxDurationSeconds: machineLearning.facialRecognition.videoFullDecodeMaxDuration },
      );
    }

    if (!detectionResult) {
      detectionResult = await this.machineLearningRepository.detectFaces(
        previewFile.path,
        machineLearning.facialRecognition,
      );
      this.logger.debug(`${detectionResult.faces.length} faces detected in ${previewFile.path}`);
    }

    const { imageHeight, imageWidth, faces } = detectionResult;

    const edits = !detectedFromOriginalVideo && previewFile.isEdited ? asset.edits : [];
    const originalDimensions = getDimensions(asset.exifInfo);
    const editedDimensions = getOutputDimensions(edits, originalDimensions);

    const facesToAdd: (Insertable<AssetFaceTable> & { id: string })[] = [];
    const embeddings: FaceSearchTable[] = [];
    const rollAnglesToSave: Array<{ faceId: string; rollAngle: number }> = [];
    const mlFaceIds = new Set<string>();
    const claimedFaceIds = new Set<string>();

    for (const face of asset.faces) {
      if (face.sourceType === SourceType.MachineLearning) {
        mlFaceIds.add(face.id);
      }
    }

    const persistedVideoSidecars = new Set<string>();
    const sidecarCopies: Array<{ source: string; target: string }> = [];

    for (const { boundingBox, embedding, rollAngle } of faces) {
      const box = inverseTransformFaceBoundingBox(
        {
          boundingBoxX1: boundingBox.x1,
          boundingBoxY1: boundingBox.y1,
          boundingBoxX2: boundingBox.x2,
          boundingBoxY2: boundingBox.y2,
          imageWidth,
          imageHeight,
        },
        edits,
        { editedDimensions, originalDimensions },
      );
      const matches = asset.faces.filter((face) => !claimedFaceIds.has(face.id) && this.iou(face, box) > 0.5);
      // prefer metadata faces over machine learning duplicates
      const match = matches.find((face) => face.sourceType !== SourceType.MachineLearning) ?? matches[0];
      const detectedSidecar =
        detectedFromOriginalVideo && videoSidecarBasePath
          ? `${videoSidecarBasePath}.face-${boundingBox.x1}-${boundingBox.y1}-${boundingBox.x2}-${boundingBox.y2}.jpg`
          : null;

      if (match) {
        claimedFaceIds.add(match.id);
        if (!mlFaceIds.delete(match.id)) {
          embeddings.push({ faceId: match.id, embedding });
        }
        if (typeof rollAngle === 'number' && Number.isFinite(rollAngle)) {
          rollAnglesToSave.push({ faceId: match.id, rollAngle });
        }
        if (detectedSidecar && videoSidecarBasePath) {
          const matchedSidecar = `${videoSidecarBasePath}.face-${match.boundingBoxX1}-${match.boundingBoxY1}-${match.boundingBoxX2}-${match.boundingBoxY2}.jpg`;
          persistedVideoSidecars.add(matchedSidecar);
          if (detectedSidecar !== matchedSidecar && writtenVideoSidecars.has(detectedSidecar)) {
            sidecarCopies.push({ source: detectedSidecar, target: matchedSidecar });
          }
        }
      } else {
        const faceId = this.cryptoRepository.randomUUID();
        facesToAdd.push({ ...box, id: faceId, assetId: asset.id });
        embeddings.push({ faceId, embedding });
        if (typeof rollAngle === 'number' && Number.isFinite(rollAngle)) {
          rollAnglesToSave.push({ faceId, rollAngle });
        }
        if (detectedSidecar) {
          persistedVideoSidecars.add(detectedSidecar);
        }
      }
    }

    if (detectedFromOriginalVideo && writtenVideoSidecars.size > 0) {
      const stagedCopies: Array<{ tempPath: string; target: string }> = [];
      const copySources = new Set(sidecarCopies.map(({ source }) => source));
      for (const [index, { source, target }] of sidecarCopies.entries()) {
        try {
          if (copySources.has(target)) {
            const tempPath = `${target}.tmp-align-${index}`;
            await this.storageRepository.copyFile(source, tempPath);
            stagedCopies.push({ tempPath, target });
          } else {
            await this.storageRepository.copyFile(source, target);
          }
        } catch (error: any) {
          this.logger.warn(`Failed to align video face frame sidecar ${target}: ${error?.message ?? error}`);
        }
      }
      for (const { tempPath, target } of stagedCopies) {
        try {
          await this.storageRepository.rename(tempPath, target);
        } catch (error: any) {
          this.logger.warn(`Failed to finalize staged video face frame sidecar ${target}: ${error?.message ?? error}`);
          await this.storageRepository.unlink(tempPath).catch(() => {});
        }
      }
      await Promise.all(
        [...writtenVideoSidecars]
          .filter((sidecar) => !persistedVideoSidecars.has(sidecar))
          .map((sidecar) => this.storageRepository.unlink(sidecar).catch(() => {})),
      );
    }
    const faceIdsToRemove = [...mlFaceIds];

    if (facesToAdd.length > 0 || faceIdsToRemove.length > 0 || embeddings.length > 0) {
      await this.personRepository.refreshFaces(facesToAdd, faceIdsToRemove, embeddings);
    }

    if (rollAnglesToSave.length > 0) {
      try {
        await this.personRepository.upsertFaceRollAngles(rollAnglesToSave);
      } catch (error) {
        this.logger.warn(`Failed to save face roll metadata for asset ${id}: ${error}`);
      }
    }

    if (faceIdsToRemove.length > 0) {
      this.logger.log(`Removed ${faceIdsToRemove.length} faces below detection threshold in asset ${id}`);
    }

    if (facesToAdd.length > 0) {
      this.logger.log(`Detected ${facesToAdd.length} new faces in asset ${id}`);
      const jobs = facesToAdd.map((face) => ({ name: JobName.FacialRecognition, data: { id: face.id } }) as const);
      await this.jobRepository.queueAll([{ name: JobName.FacialRecognitionQueueAll, data: { force: false } }, ...jobs]);
    } else if (embeddings.length > 0) {
      this.logger.log(`Added ${embeddings.length} face embeddings for asset ${id}`);
    }

    await this.assetRepository.upsertJobStatus({ assetId: asset.id, facesRecognizedAt: new Date() });

    return JobStatus.Success;
  }

  private scoreVideoFaceCandidate(face: Face, imageWidth: number, imageHeight: number, preferUpright: boolean): number {
    const baseScore = face.score ?? 0;
    if (!preferUpright) {
      return baseScore;
    }

    const absRoll = Math.min(180, Math.abs(face.rollAngle ?? 0));
    const uprightFactor = Math.max(0.35, 1 - Math.max(0, absRoll - 10) / 90);
    const boxWidth = Math.max(0, face.boundingBox.x2 - face.boundingBox.x1);
    const boxHeight = Math.max(0, face.boundingBox.y2 - face.boundingBox.y1);
    const imageArea = Math.max(1, imageWidth * imageHeight);
    const sizeRatio = Math.min(0.5, Math.sqrt((boxWidth * boxHeight) / imageArea));
    return baseScore * uprightFactor + sizeRatio * 0.15;
  }

  private iou(face: FaceBoundingBox, newFace: FaceBoundingBox): number {
    const box1 = {
      x1: face.boundingBoxX1 / face.imageWidth,
      y1: face.boundingBoxY1 / face.imageHeight,
      x2: face.boundingBoxX2 / face.imageWidth,
      y2: face.boundingBoxY2 / face.imageHeight,
    };
    const box2 = {
      x1: newFace.boundingBoxX1 / newFace.imageWidth,
      y1: newFace.boundingBoxY1 / newFace.imageHeight,
      x2: newFace.boundingBoxX2 / newFace.imageWidth,
      y2: newFace.boundingBoxY2 / newFace.imageHeight,
    };

    const x1 = Math.max(box1.x1, box2.x1);
    const y1 = Math.max(box1.y1, box2.y1);
    const x2 = Math.min(box1.x2, box2.x2);
    const y2 = Math.min(box1.y2, box2.y2);

    const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const area1 = (box1.x2 - box1.x1) * (box1.y2 - box1.y1);
    const area2 = (box2.x2 - box2.x1) * (box2.y2 - box2.y1);
    const union = area1 + area2 - intersection;

    return intersection / union;
  }

  @OnJob({ name: JobName.FacialRecognitionQueueAll, queue: QueueName.FacialRecognition })
  async handleQueueRecognizeFaces({
    force,
    nightly,
    clusterGroupId,
  }: JobOf<JobName.FacialRecognitionQueueAll>): Promise<JobStatus> {
    return this.databaseRepository.withLock(DatabaseLock.FacialRecognition, async () => {
      const { machineLearning } = await this.getConfig({ withCache: false });
      if (!isFacialRecognitionEnabled(machineLearning)) {
        return JobStatus.Skipped;
      }

      await this.jobRepository.waitForQueueCompletion(QueueName.ThumbnailGeneration, QueueName.FaceDetection);

      if (nightly) {
        const [state, latestFaceDate] = await Promise.all([
          this.systemMetadataRepository.get(SystemMetadataKey.FacialRecognitionState),
          this.personRepository.getLatestFaceDate(),
        ]);

        if (state?.lastRun && latestFaceDate && state.lastRun > latestFaceDate) {
          this.logger.debug('Skipping facial recognition nightly since no face has been added since the last run');
          return JobStatus.Skipped;
        }
      }

      const { waiting } = await this.jobRepository.getJobCounts(QueueName.FacialRecognition);

      if (force) {
        await this.personRepository.unassignFaces({ clusterGroupId, sourceType: SourceType.MachineLearning });
        await this.handlePersonCleanup();
        await this.vacuum('asset_face', 'person');
      } else if (waiting) {
        this.logger.debug(
          `Skipping facial recognition queueing because ${waiting} job${waiting > 1 ? 's are' : ' is'} already queued`,
        );
        return JobStatus.Skipped;
      }

      await this.databaseRepository.prewarm(VectorIndex.Face);

      const lastRun = new Date().toISOString();

      const faces = this.personRepository.getAllFaces(
        force
          ? { clusterGroupId, sourceType: clusterGroupId ? SourceType.MachineLearning : undefined }
          : { personGroupId: null, clusterGroupId, sourceType: SourceType.MachineLearning },
      );
      for await (const batch of batched(faces)) {
        await this.jobRepository.queueAll(
          batch.map((face) => ({ name: JobName.FacialRecognition, data: { id: face.id, deferred: false } })),
        );
      }

      await this.systemMetadataRepository.set(SystemMetadataKey.FacialRecognitionState, { lastRun });

      return JobStatus.Success;
    });
  }

  @OnJob({ name: JobName.FacialRecognition, queue: QueueName.FacialRecognition })
  async handleRecognizeFaces({ id, deferred }: JobOf<JobName.FacialRecognition>): Promise<JobStatus> {
    return this.databaseRepository.withLock(DatabaseLock.FacialRecognition, async () => {
      const { machineLearning } = await this.getConfig({ withCache: true });
      if (!isFacialRecognitionEnabled(machineLearning)) {
        return JobStatus.Skipped;
      }

      const face = await this.personRepository.getFaceForFacialRecognitionJob(id);
      if (!face || !face.asset) {
        this.logger.warn(`Face ${id} not found`);
        return JobStatus.Failed;
      }

      if (face.sourceType !== SourceType.MachineLearning) {
        this.logger.warn(`Skipping face ${id} due to source ${face.sourceType}`);
        return JobStatus.Skipped;
      }

      if (!face.faceSearch?.embedding) {
        this.logger.warn(`Face ${id} does not have an embedding`);
        return JobStatus.Failed;
      }

      if (face.personGroupId) {
        this.logger.debug(`Face ${id} already has a person assigned`);
        return JobStatus.Skipped;
      }

      const { ownerId, clusterGroupId } = face.asset;
      const matches = await this.searchRepository.searchFaces({
        clusterGroupId,
        embedding: face.faceSearch.embedding,
        maxDistance: machineLearning.facialRecognition.maxDistance,
        numResults: machineLearning.facialRecognition.minFaces,
        minBirthDate: new Date(face.asset.fileCreatedAt),
      });

      // `matches` also includes the face itself
      if (machineLearning.facialRecognition.minFaces > 1 && matches.length <= 1) {
        this.logger.debug(`Face ${id} only matched the face itself, skipping`);
        return JobStatus.Skipped;
      }

      this.logger.debug(`Face ${id} has ${matches.length} matches`);

      const isCore =
        matches.length >= machineLearning.facialRecognition.minFaces &&
        face.asset.visibility === AssetVisibility.Timeline;
      if (!isCore && !deferred) {
        this.logger.debug(`Deferring non-core face ${id} for later processing`);
        await this.jobRepository.queue({ name: JobName.FacialRecognition, data: { id, deferred: true } });
        return JobStatus.Skipped;
      }

      let personGroupId = matches.find((match) => match.personGroupId)?.personGroupId;
      if (!personGroupId) {
        const [matchWithPerson] = await this.searchRepository.searchFaces({
          clusterGroupId,
          embedding: face.faceSearch.embedding,
          maxDistance: machineLearning.facialRecognition.maxDistance,
          numResults: 1,
          hasPerson: true,
          minBirthDate: new Date(face.asset.fileCreatedAt),
        });

        personGroupId = matchWithPerson?.personGroupId ?? undefined;
      }

      if (!personGroupId && isCore) {
        const group = await this.personRepository.createGroup(ownerId);
        personGroupId = group.id;
        this.logger.log(`Created person group ${personGroupId} for face ${id}`);
      }

      if (personGroupId) {
        const person = await this.personRepository.getByGroupId({ ownerId, personGroupId });
        if (person) {
          this.logger.debug(`Face ${id} matched person ${person.personGroupId}`);
        } else {
          await this.personRepository.create({ ownerId, faceAssetId: face.id, personGroupId });
          this.logger.log(`Created person for face ${id} in group ${personGroupId}`);
          await this.jobRepository.queue({
            name: JobName.PersonGenerateThumbnail,
            data: { ownerId, personGroupId },
          });
        }

        this.logger.debug(`Assigning face ${id} to person group ${personGroupId}`);
        await this.personRepository.reassignFaces({ faceIds: [id], newPersonGroupId: personGroupId });
      }

      return JobStatus.Success;
    });
  }

  @OnJob({ name: JobName.PersonFileMigration, queue: QueueName.Migration })
  async handlePersonMigration({ ownerId, personGroupId }: JobOf<JobName.PersonFileMigration>): Promise<JobStatus> {
    const person = await this.personRepository.getByGroupId({ ownerId, personGroupId });
    if (!person) {
      return JobStatus.Failed;
    }

    await this.storageCore.movePersonFile(person, PersonPathType.Face);

    return JobStatus.Success;
  }

  async mergePeople(auth: AuthDto, { ids }: MergePersonDto): Promise<BulkIdResponseDto[]> {
    if (ids.length < 2) {
      throw new BadRequestException('At least two people are required for merging');
    }

    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Cannot merge a person into themselves');
    }

    const allowed = await this.checkPersonAccess({
      auth,
      permission: Permission.PersonMerge,
      ids: ids.map((id) => ({ personGroupId: id, ownerId: auth.user.id })),
    });
    const allowedIds = new Set(allowed.values().map((item) => item.personGroupId));
    const results = new Map<string, BulkIdResponseDto>(
      ids.map((id) => [
        id,
        {
          id,
          success: false,
          error: allowedIds.has(id) ? BulkIdErrorReason.NOT_FOUND : BulkIdErrorReason.NO_PERMISSION,
        },
      ]),
    );

    const orderedIds = ids.filter((id) => allowedIds.has(id));
    const [targetId, ...sourceIds] = orderedIds;
    const people = targetId ? await this.personRepository.getForMergePerson(orderedIds) : [];
    const lookup = new Map(people.map((person) => [personKey(person), person]));
    const ownerIds = new Set([auth.user.id, ...people.map((person) => person.ownerId)]);
    const targets = new Map(
      people.filter((person) => person.personGroupId === targetId).map((person) => [person.ownerId, person]),
    );
    const merged: { ownerId: string; id: string }[] = [];

    if (targets.has(auth.user.id)) {
      results.set(targetId, { id: targetId, success: true });
    }

    for (const id of sourceIds) {
      for (const ownerId of ownerIds) {
        const isAuthUser = ownerId === auth.user.id;
        const source = lookup.get(personKey({ ownerId, personGroupId: id }));
        let target = targets.get(ownerId);
        if (!source) {
          continue;
        }

        // skip other users when there are conflicts
        if (!isAuthUser && target && ((target.name && source.name) || (target.birthDate && source.birthDate))) {
          continue;
        }

        try {
          if (!target) {
            // user has no person in the target group yet, so this one is updated to it
            targets.set(
              ownerId,
              await this.personRepository.updateGroupId({ ownerId, oldPersonGroupId: id, newPersonGroupId: targetId }),
            );
            merged.push({ ownerId, id });
            continue;
          }

          const changes = omitBy(
            {
              name: source.name && !target.name ? source.name : undefined,
              birthDate: source.birthDate && !target.birthDate ? source.birthDate : undefined,
            },
            isUndefined,
          );
          if (Object.keys(changes).length > 0) {
            target = await this.personRepository.update({ ownerId, personGroupId: targetId, ...changes });
            targets.set(ownerId, target);
          }

          await this.personRepository.reassignFaces({ oldPersonGroupId: id, newPersonGroupId: targetId, ownerId });
          await this.removeAllPersonGroups([id], ownerId);
          merged.push({ ownerId, id });
          this.logger.log(`Merged ${source.name || id} into ${target.name || targetId}`);

          if (isAuthUser) {
            results.set(id, { id, success: true });
          }
        } catch (error: any) {
          this.logger.error(`Unable to merge ${id} into ${targetId}: ${error}`, error?.stack);
          if (isAuthUser) {
            results.set(id, { id, success: false, error: BulkIdErrorReason.UNKNOWN });
          }
        }
      }
    }

    await this.personRepository.deleteEmptyGroups();

    if (merged.length > 0) {
      this.resourceRepository.send({ userIds: [...ownerIds], changed: [Resource.people(), Resource.searchPerson()] });
      this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.faces()] });
    }

    for (const [ownerId, people] of Map.groupBy(merged, ({ ownerId }) => ownerId)) {
      this.resourceRepository.send({ userIds: [ownerId], deleted: people.map(({ id }) => Resource.person({ id })) });
    }

    return results.values().toArray();
  }

  private findOrFail(auth: AuthDto, personGroupId: string) {
    return findOrFail(() => this.personRepository.getByGroupId({ ownerId: auth.user.id, personGroupId }), 'Person');
  }

  private async getOwnerIds(personGroupIds: string[]) {
    const people = await this.personRepository.getForMergePerson(personGroupIds);
    return people.map(({ ownerId }) => ownerId);
  }

  // TODO return a asset face response
  async createFace(auth: AuthDto, dto: AssetFaceCreateDto): Promise<void> {
    await Promise.all([
      this.requireAccess({ auth, permission: Permission.AssetUpdate, ids: [dto.assetId] }),
      this.requirePersonAccess({
        auth,
        permission: Permission.PersonRead,
        ids: [{ personGroupId: dto.personId, ownerId: auth.user.id }],
      }),
    ]);

    const [asset, person] = await Promise.all([
      this.assetRepository.getById(dto.assetId, { edits: true, exifInfo: true }),
      this.findOrFail(auth, dto.personId),
    ]);

    if (!asset) {
      throw new NotFoundException('Asset not found');
    }

    const edits = asset.edits || [];
    if (
      edits.length > 0 &&
      (!asset.width || !asset.height || !asset.exifInfo?.exifImageWidth || !asset.exifInfo?.exifImageHeight)
    ) {
      throw new BadRequestException('Asset does not have valid dimensions');
    }

    const box = inverseTransformFaceBoundingBox(
      {
        boundingBoxX1: dto.x,
        boundingBoxY1: dto.y,
        boundingBoxX2: dto.x + dto.width,
        boundingBoxY2: dto.y + dto.height,
        imageWidth: dto.imageWidth,
        imageHeight: dto.imageHeight,
      },
      edits,
      {
        editedDimensions: { width: asset.width ?? 0, height: asset.height ?? 0 },
        originalDimensions: asset.exifInfo ? getDimensions(asset.exifInfo) : { width: 0, height: 0 },
      },
    );

    await this.personRepository.createAssetFace({
      ...box,
      personGroupId: person.personGroupId,
      assetId: dto.assetId,
      sourceType: SourceType.Manual,
    });

    if (!person.faceAssetId) {
      await this.createNewFeaturePhoto([person]);
    }

    this.resourceRepository.send({
      userIds: await this.getOwnerIds([person.personGroupId]),
      changed: [Resource.person({ id: person.personGroupId })],
    });
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.faces()] });
  }

  async deleteFace(auth: AuthDto, id: string, dto: AssetFaceDeleteDto): Promise<void> {
    await this.requireAccess({ auth, permission: Permission.FaceDelete, ids: [id] });

    const face = await this.personRepository.getFaceForFacialRecognitionJob(id);
    await (dto.force ? this.personRepository.deleteAssetFace(id) : this.personRepository.softDeleteAssetFaces(id));
    if (!face) {
      return;
    }

    if (face.personGroupId) {
      this.resourceRepository.send({
        userIds: await this.getOwnerIds([face.personGroupId]),
        changed: [Resource.person({ id: face.personGroupId })],
      });
    }
    this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.faces()] });
  }

  async getUsersForPeople(auth: AuthDto, dto: PersonUsersSearchDto): Promise<PersonUsersResponseDto> {
    const sharedUsers = await this.personUserRepository.searchPeopleUsers(auth.user.id, dto);

    return mapPersonUsers(sharedUsers);
  }

  async upsertPeopleUsers(auth: AuthDto, dto: PeopleUsersUpsertDto) {
    if (dto.sharedWithIds.includes(auth.user.id)) {
      throw new BadRequestException('Cannot share a person with yourself');
    }

    if (dto.personIds) {
      await this.requirePersonAccess({
        auth,
        permission: Permission.PersonUpdate,
        ids: dto.personIds.map((item) => ({ personGroupId: item, ownerId: auth.user.id })),
      });
    }

    const user = await findOrFail(() => this.userRepository.get(auth.user.id, {}), 'User');
    const clusterGroupUsers = await this.clusterGroupRepository.getUsers({
      clusterGroupId: user.clusterGroupId,
      userId: user.id,
    });
    const clusterGroupUserIds = new Set(clusterGroupUsers.map(({ id }) => id));

    for (const sharedWithId of dto.sharedWithIds) {
      if (!clusterGroupUserIds.has(sharedWithId)) {
        throw new BadRequestException('All users must be in the same cluster group');
      }
    }

    const sharedById = auth.user.id;

    let shares: { sharedById: string; sharedWithId: string }[];
    if (dto.personIds) {
      const items: Insertable<PersonUserTable>[] = [];
      for (const sharedWithId of dto.sharedWithIds) {
        for (const personGroupId of dto.personIds) {
          items.push({ personGroupId, sharedById, sharedWithId, role: dto.role });
        }
      }

      shares = await this.personUserRepository.createAll(items);
    } else {
      shares = await this.personUserRepository.createAllForOwner({
        ownerId: sharedById,
        sharedWithIds: dto.sharedWithIds,
        role: dto.role,
      });
    }

    if (shares.length > 0) {
      this.resourceRepository.send({
        userIds: shares.flatMap((share) => [share.sharedById, share.sharedWithId]),
        changed: [Resource.people(), Resource.searchPerson()],
      });
    }
  }

  async removeUsersFromPeople(auth: AuthDto, dto: PersonUsersDeleteDto) {
    await this.requirePersonAccess({
      auth,
      permission: Permission.PersonUpdate,
      ids: dto.map((item) => ({ personGroupId: item.personId, ownerId: item.sharedById ?? auth.user.id })),
    });

    const removedKeys = new Set(dto.map((item) => shareKey(item)));
    const shares = await this.personUserRepository.searchPeopleUsers(auth.user.id, {
      direction: SharingDirection.SharedBy,
    });
    const removedUserIds = shares
      .filter((share) => removedKeys.has(shareKey(share)))
      .map(({ sharedWithId }) => sharedWithId);

    await this.personUserRepository.deleteAll(auth.user.id, dto);
    if (removedUserIds.length > 0) {
      this.resourceRepository.send({
        userIds: [auth.user.id, ...removedUserIds],
        changed: [Resource.people(), Resource.searchPerson()],
      });
    }
  }

  private async cleanupFaceFrameSidecars(previewPath: string): Promise<void> {
    const dir = dirname(previewPath);
    const prefix = `${basename(previewPath)}.face-`;
    try {
      const entries = (await this.storageRepository.readdir(dir)) ?? [];
      await Promise.all(
        entries
          .filter((entry) => entry.startsWith(prefix) && entry.endsWith('.jpg'))
          .map((entry) => this.storageRepository.unlink(join(dir, entry))),
      );
    } catch (error: any) {
      if (error?.code !== 'ENOENT') {
        this.logger.debug(`Could not clean up face frame sidecars for ${previewPath}: ${error?.message ?? error}`);
      }
    }
  }

  private vacuum(...tables: (keyof DB)[]): Promise<unknown> {
    return Promise.all(
      tables.map((table) =>
        this.databaseRepository
          .vacuum({ analyze: true, table })
          .then(() => this.databaseRepository.reindex(table, { concurrently: true })),
      ),
    );
  }
}
