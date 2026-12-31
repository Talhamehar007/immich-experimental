export function isValidDatabaseBackupName(filename: string) {
  return /^[\d\w-.]+\.sql(?:\.gz)?$/.exec(filename);
}

export function isLuminaDatabaseBackupName(filename: string) {
  return /^(?:restore-point-|uploaded-)?lumina-db-backup-/.test(filename);
}

export function isValidDatabaseRoutineBackupName(filename: string) {
  const oldBackupStyle = /^(?:immich|lumina)-db-backup-\d+\.sql\.gz$/.exec(filename);
  const newBackupStyle = /^(?:immich|lumina)-db-backup-\d{8}T\d{6}-v.*-pg.*\.sql\.gz$/.exec(filename);
  return oldBackupStyle || newBackupStyle;
}

export function isFailedDatabaseBackupName(filename: string) {
  return /^(?:immich|lumina)-db-backup-.*\.sql\.gz\.tmp$/.exec(filename);
}

export function getDatabaseBackupSortKey(filename: string) {
  return filename.replace(/^(?:immich|lumina)-db-backup-/, '');
}

export function normalizeDatabaseBackupVersion(rawVersion: string | undefined, fallbackVersion: string) {
  const normalizedFallback = fallbackVersion.replace(/^lumina-/, '').replace(/^v?/, 'v');
  if (!rawVersion) {
    return normalizedFallback;
  }

  const cleaned = rawVersion.trim().replace(/^lumina-/, '');
  if (!/^v?\d+\.\d+\.\d+(?:-[\d.A-Za-z-]+)?$/.test(cleaned)) {
    return normalizedFallback;
  }

  return cleaned.startsWith('v') ? cleaned : `v${cleaned}`;
}

export function findDatabaseBackupVersion(filename: string) {
  return /-v(.*)-/.exec(filename)?.[1];
}

export class UnsupportedPostgresError extends Error {
  constructor(databaseVersion: string) {
    super(`Unsupported PostgreSQL version: ${databaseVersion}`);
  }
}
