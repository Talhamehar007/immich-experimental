import { join } from 'node:path';
import { StorageCore } from 'src/cores/storage.core.js';
import { IntegrityReport } from 'src/enum.js';
import { Resource } from 'src/resource-paths.js';
import { IntegrityService } from 'src/services/integrity.service.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { getForAsset } from 'test/mappers.js';
import { mockAdmins } from 'test/repositories/user.repository.mock.js';
import { newUuid } from 'test/small.factory.js';
import { ServiceMocks, expectResourceEvents, newTestService } from 'test/utils.js';

describe(IntegrityService.name, () => {
  let sut: IntegrityService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(IntegrityService));
    mocks.user.getAdminIds.mockResolvedValue([]);
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('handleUntrackedFiles', () => {
    const decomposedPath = '/data/upload/upload/user-id/Cafe\u{301}.jpg';
    const composedPath = '/data/upload/upload/user-id/Caf\u{E9}.jpg';

    beforeEach(() => {
      mocks.integrityReport.getAssetPathsByPaths.mockResolvedValue([]);
      mocks.integrityReport.getAssetFilePathsByPaths.mockResolvedValue([]);
      mocks.integrityReport.getPersonThumbnailPathsByPaths.mockResolvedValue([]);
    });

    it.each([
      { scannedPath: decomposedPath, storedPath: composedPath },
      { scannedPath: composedPath, storedPath: decomposedPath },
    ])(
      'should not report a tracked asset whose path differs only by unicode normalization',
      async ({ scannedPath, storedPath }) => {
        mocks.integrityReport.getAssetPathsByPaths.mockResolvedValue([
          { originalPath: storedPath, encodedVideoPath: null },
        ]);

        await sut.handleUntrackedFiles({ type: 'asset', paths: [scannedPath] });

        expect(mocks.integrityReport.getAssetPathsByPaths).toHaveBeenCalledWith(
          expect.arrayContaining([decomposedPath, composedPath]),
        );
        expect(mocks.integrityReport.create).not.toHaveBeenCalled();
      },
    );

    it('should not report face-frame sidecars whose preview asset_file is tracked', async () => {
      const previewPath = '/data/thumbs/user-id/03/8e/038eb403-1df7-4a6d-9167-8472a56c5674_preview.jpeg';
      const sidecarPath = `${previewPath}.face-282-515-357-639.jpg`;
      mocks.integrityReport.getAssetFilePathsByPaths
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ path: previewPath }]);

      await sut.handleUntrackedFiles({ type: 'asset_file', paths: [sidecarPath] });

      expect(mocks.integrityReport.create).not.toHaveBeenCalled();
    });

    it('should not report face-frame sidecars with signed negative bounding-box coordinates when preview is tracked', async () => {
      const previewPath = '/data/thumbs/user-id/3b/9a/3b9a4f31-4b19-417b-b8d3-c0fbc027f478_preview.jpeg';
      const sidecarPath = `${previewPath}.face-597--30-692-90.jpg`;
      mocks.integrityReport.getAssetFilePathsByPaths
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ path: previewPath }]);

      await sut.handleUntrackedFiles({ type: 'asset_file', paths: [sidecarPath] });

      expect(mocks.integrityReport.create).not.toHaveBeenCalled();
    });

    it('should not report face-frame sidecars whose edited preview asset_file is tracked', async () => {
      const basePreviewPath = '/data/thumbs/user-id/03/8e/038eb403-1df7-4a6d-9167-8472a56c5674_preview.jpeg';
      const editedPreviewPath = '/data/thumbs/user-id/03/8e/038eb403-1df7-4a6d-9167-8472a56c5674_preview_edited.jpeg';
      const sidecarPath = `${basePreviewPath}.face-10-20-30-40.jpg`;
      mocks.integrityReport.getAssetFilePathsByPaths
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ path: editedPreviewPath }]);

      await sut.handleUntrackedFiles({ type: 'asset_file', paths: [sidecarPath] });

      expect(mocks.integrityReport.create).not.toHaveBeenCalled();
    });

    it('should report orphaned face-frame sidecars when no matching preview asset_file exists', async () => {
      const sidecarPath =
        '/data/thumbs/user-id/03/8e/038eb403-1df7-4a6d-9167-8472a56c5674_preview.jpeg.face-10-20-30-40.jpg';
      mocks.integrityReport.getAssetFilePathsByPaths.mockResolvedValue([]);

      await sut.handleUntrackedFiles({ type: 'asset_file', paths: [sidecarPath] });

      expect(mocks.integrityReport.create).toHaveBeenCalledWith([
        { type: IntegrityReport.UntrackedFile, path: sidecarPath },
      ]);
    });

    it('should not report trickplay manifest and sprite sheets for existing assets', async () => {
      const asset = AssetFactory.create({
        id: '03a8fea3-f67b-48f0-af65-0f8bc64c41eb',
        ownerId: 'e0325390-2292-40bc-8373-ab5d8f159778',
      });
      const trickplayDir = StorageCore.getTrickplayFolder(asset);
      const manifestPath = join(trickplayDir, 'manifest.json');
      const sheetPath = join(trickplayDir, 'sheet_0.jpg');
      mocks.asset.getByIds.mockResolvedValue([asset]);

      await sut.handleUntrackedFiles({ type: 'asset_file', paths: [manifestPath, sheetPath] });

      expect(mocks.asset.getByIds).toHaveBeenCalledWith([asset.id]);
      expect(mocks.integrityReport.create).not.toHaveBeenCalled();
    });

    it('should still report orphaned trickplay files and unrecognized files inside trickplay folders', async () => {
      const liveAsset = AssetFactory.create({
        id: '03a8fea3-f67b-48f0-af65-0f8bc64c41eb',
        ownerId: 'e0325390-2292-40bc-8373-ab5d8f159778',
      });
      const missingAsset = {
        id: '11111111-2222-4333-8444-555555555555',
        ownerId: liveAsset.ownerId,
      };
      const orphanedSheet = join(StorageCore.getTrickplayFolder(missingAsset), 'sheet_0.jpg');
      const junkFile = join(StorageCore.getTrickplayFolder(liveAsset), 'junk.txt');
      mocks.asset.getByIds.mockResolvedValue([liveAsset]);

      await sut.handleUntrackedFiles({ type: 'asset_file', paths: [orphanedSheet, junkFile] });

      expect(mocks.integrityReport.create).toHaveBeenCalledWith([
        { type: IntegrityReport.UntrackedFile, path: orphanedSheet },
        { type: IntegrityReport.UntrackedFile, path: junkFile },
      ]);
    });
  });

  describe('handleUntrackedRefresh', () => {
    beforeEach(() => {
      mocks.integrityReport.getTrackedPaths.mockResolvedValue([]);
    });

    it('should delete a report whose path is now referenced by an asset', async () => {
      const path = '/data/upload/admin/ab/asset.mov';
      mocks.integrityReport.getTrackedPaths.mockResolvedValue([{ path }] as never);

      await sut.handleUntrackedRefresh({ items: [{ reportId: 'report-id', path }] });

      expect(mocks.integrityReport.deleteByIds).toHaveBeenCalledWith(['report-id']);
      expect(mocks.storage.stat).not.toHaveBeenCalled();
    });

    it('should keep a report whose path is still untracked and present on disk', async () => {
      mocks.storage.stat.mockResolvedValue({} as never);

      await sut.handleUntrackedRefresh({ items: [{ reportId: 'report-id', path: '/data/upload/orphan.mov' }] });

      expect(mocks.integrityReport.deleteByIds).not.toHaveBeenCalled();
    });

    it('should delete stale reports for live face-frame and trickplay sidecars', async () => {
      const asset = AssetFactory.create({
        id: '03a8fea3-f67b-48f0-af65-0f8bc64c41eb',
        ownerId: 'e0325390-2292-40bc-8373-ab5d8f159778',
      });
      const previewPath = '/data/thumbs/user-id/03/8e/038eb403-1df7-4a6d-9167-8472a56c5674_preview.jpeg';
      const faceSidecar = `${previewPath}.face-10-20-30-40.jpg`;
      const trickplaySheet = join(StorageCore.getTrickplayFolder(asset), 'sheet_0.jpg');
      mocks.integrityReport.getAssetFilePathsByPaths.mockResolvedValue([{ path: previewPath }]);
      mocks.asset.getByIds.mockResolvedValue([asset]);

      await sut.handleUntrackedRefresh({
        items: [
          { reportId: 'face-report', path: faceSidecar },
          { reportId: 'trickplay-report', path: trickplaySheet },
        ],
      });

      expect(mocks.integrityReport.deleteByIds).toHaveBeenCalledWith(['face-report', 'trickplay-report']);
      expect(mocks.storage.stat).not.toHaveBeenCalled();
    });

    it('should not query for references when the batch is empty', async () => {
      await sut.handleUntrackedRefresh({ items: [] });

      expect(mocks.integrityReport.getTrackedPaths).not.toHaveBeenCalled();
      expect(mocks.integrityReport.deleteByIds).not.toHaveBeenCalled();
    });
  });

  describe('deleteIntegrityReport', () => {
    it('should not unlink a path that is now tracked', async () => {
      const path = '/data/upload/admin/ab/asset.mov';
      mocks.integrityReport.getById.mockResolvedValue({ path } as never);
      mocks.integrityReport.getTrackedPaths.mockResolvedValue([{ path }] as never);

      await sut.deleteIntegrityReport('user-id', 'report-id');

      expect(mocks.storage.unlink).not.toHaveBeenCalled();
      expect(mocks.integrityReport.deleteById).toHaveBeenCalledWith('report-id');
    });

    it('should not unlink a live face-frame sidecar on single report delete', async () => {
      const previewPath = '/data/thumbs/user-id/03/8e/038eb403-1df7-4a6d-9167-8472a56c5674_preview.jpeg';
      const sidecarPath = `${previewPath}.face-10-20-30-40.jpg`;
      mocks.integrityReport.getById.mockResolvedValue({ path: sidecarPath } as never);
      mocks.integrityReport.getTrackedPaths.mockResolvedValue([]);
      mocks.integrityReport.getAssetFilePathsByPaths.mockResolvedValue([{ path: previewPath }]);

      await sut.deleteIntegrityReport('user-id', 'report-id');

      expect(mocks.storage.unlink).not.toHaveBeenCalled();
      expect(mocks.integrityReport.deleteById).toHaveBeenCalledWith('report-id');
    });

    it('should tell every admin when a file is deleted', async () => {
      const adminIds = mockAdmins(mocks.user);
      const id = newUuid();
      mocks.integrityReport.getById.mockResolvedValue({ id, path: '/data/upload/orphan.mov' } as never);
      mocks.integrityReport.getTrackedPaths.mockResolvedValue([]);

      await sut.deleteIntegrityReport(adminIds[0], id);

      expectResourceEvents(mocks, {
        userIds: adminIds,
        changed: [Resource.integrityReport(), Resource.integrityReportSummary()],
      });
    });

    it('should tell every admin and the asset owner when an asset is trashed', async () => {
      const adminIds = mockAdmins(mocks.user);
      const asset = AssetFactory.create();
      const id = newUuid();
      mocks.integrityReport.getById.mockResolvedValue({ id, path: asset.originalPath, assetId: asset.id } as never);
      mocks.asset.getById.mockResolvedValue(getForAsset(asset));

      await sut.deleteIntegrityReport(adminIds[0], id);

      expectResourceEvents(
        mocks,
        { userIds: adminIds, changed: [Resource.integrityReport(), Resource.integrityReportSummary()] },
        {
          userIds: [asset.ownerId],
          changed: [
            Resource.asset(asset),
            Resource.assetStatistics(),
            Resource.albums(),
            Resource.duplicates(),
            Resource.mapMarkers(),
            Resource.memories(),
            Resource.people(),
            Resource.search(),
            Resource.view(),
          ],
        },
      );
    });
  });

  describe('handleDeleteIntegrityReports', () => {
    it('should unlink only paths that are still untracked', async () => {
      const tracked = '/data/upload/admin/ab/asset.mov';
      const untracked = '/data/upload/orphan.mov';
      mocks.integrityReport.getTrackedPaths.mockResolvedValue([{ path: tracked }] as never);
      mocks.storage.unlink.mockResolvedValue();

      await sut.handleDeleteIntegrityReports({
        reports: [
          { id: 'tracked-report', path: tracked },
          { id: 'untracked-report', path: untracked },
        ] as never,
      });

      expect(mocks.storage.unlink).toHaveBeenCalledExactlyOnceWith(untracked);
      expect(mocks.integrityReport.deleteByIds).toHaveBeenCalledWith(['tracked-report', 'untracked-report']);
    });

    it('should not unlink a live trickplay or face-frame sidecar on bulk delete', async () => {
      const asset = AssetFactory.create({
        id: '03a8fea3-f67b-48f0-af65-0f8bc64c41eb',
        ownerId: 'e0325390-2292-40bc-8373-ab5d8f159778',
      });
      const previewPath = '/data/thumbs/user-id/03/8e/038eb403-1df7-4a6d-9167-8472a56c5674_preview.jpeg';
      const faceSidecar = `${previewPath}.face-10-20-30-40.jpg`;
      const trickplaySheet = join(StorageCore.getTrickplayFolder(asset), 'sheet_0.jpg');
      const orphan = '/data/thumbs/user-id/orphan.jpg';
      mocks.integrityReport.getTrackedPaths.mockResolvedValue([]);
      mocks.integrityReport.getAssetFilePathsByPaths.mockResolvedValue([{ path: previewPath }]);
      mocks.asset.getByIds.mockResolvedValue([asset]);
      mocks.storage.unlink.mockResolvedValue();

      await sut.handleDeleteIntegrityReports({
        reports: [
          { id: 'face-report', path: faceSidecar },
          { id: 'trickplay-report', path: trickplaySheet },
          { id: 'orphan-report', path: orphan },
        ] as never,
      });

      expect(mocks.storage.unlink).toHaveBeenCalledExactlyOnceWith(orphan);
      expect(mocks.integrityReport.deleteByIds).toHaveBeenCalledWith([
        'face-report',
        'trickplay-report',
        'orphan-report',
      ]);
    });
  });

  describe('handleDeleteAllIntegrityReports', () => {
    beforeEach(() => {
      mocks.integrityReport.streamIntegrityReportsByProperty.mockReturnValue((function* () {})() as never);
    });

    it('should query all property types when no type specified', async () => {
      await sut.handleDeleteAllIntegrityReports({});

      expect(mocks.integrityReport.streamIntegrityReportsByProperty).toHaveBeenCalledWith(undefined, undefined);
      expect(mocks.integrityReport.streamIntegrityReportsByProperty).toHaveBeenCalledWith('assetId', undefined);
      expect(mocks.integrityReport.streamIntegrityReportsByProperty).toHaveBeenCalledWith('fileAssetId', undefined);
    });
  });
});
