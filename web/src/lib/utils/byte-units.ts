export const enum ByteUnit {
  B = 'B',
  KiB = 'KiB',
  MiB = 'MiB',
  GiB = 'GiB',
  TiB = 'TiB',
  PiB = 'PiB',
  EiB = 'EiB',
}

export const enum DecimalByteUnit {
  B = 'B',
  KB = 'KB',
  MB = 'MB',
  GB = 'GB',
  TB = 'TB',
  PB = 'PB',
  EB = 'EB',
}

const byteUnits = [ByteUnit.B, ByteUnit.KiB, ByteUnit.MiB, ByteUnit.GiB, ByteUnit.TiB, ByteUnit.PiB, ByteUnit.EiB];
const decimalByteUnits = [
  DecimalByteUnit.B,
  DecimalByteUnit.KB,
  DecimalByteUnit.MB,
  DecimalByteUnit.GB,
  DecimalByteUnit.TB,
  DecimalByteUnit.PB,
  DecimalByteUnit.EB,
];

/**
Convert bytes to best human readable unit and number of that unit.

* For `1024` bytes, returns `1` and `KiB`.
* For `1536` bytes, returns `1.5` and `KiB`.

@param bytes number of bytes
@param maxPrecision maximum number of decimal places, default is `1`
@returns size (number) and unit (string)
*/
export function getBytesWithUnit(bytes: number, maxPrecision = 1): [number, ByteUnit] {
  const magnitude = Math.floor(Math.log(bytes === 0 ? 1 : bytes) / Math.log(1024));

  return [Number((bytes / 1024 ** magnitude).toFixed(maxPrecision)), byteUnits[magnitude]];
}

/**
Localized number of bytes with a unit.

For `1536` bytes:
* en: `1.5 KiB`
* de: `1,5 KiB`

@param bytes number of bytes
@param locale locale to use, default is `navigator.language`
@param maxPrecision maximum number of decimal places, default is `1`
@returns localized bytes with unit as string
*/
export function getByteUnitString(bytes: number, locale?: string, maxPrecision = 1): string {
  const [size, unit] = getBytesWithUnit(bytes, maxPrecision);
  return `${size.toLocaleString(locale)} ${unit}`;
}

/**
Convert to bytes from on a specified unit.

* `1, 'GiB'`, returns `1073741824` bytes

@param size value to be converted
@param unit unit to convert from
@returns bytes (number)
*/
export function convertToBytes(size: number, unit: ByteUnit): number {
  return size * 1024 ** byteUnits.indexOf(unit);
}

/**
Convert from bytes to a specified unit.

* `11073741824, 'GiB'`, returns `1` GiB

@param bytes value to be converted
@param unit unit to convert to
@returns bytes (number)
*/
export function getDecimalBytesWithUnit(bytes: number, maxPrecision = 1): [number, DecimalByteUnit] {
  if (bytes <= 0) {
    return [0, DecimalByteUnit.B];
  }
  const magnitude = Math.min(Math.floor(Math.log10(bytes) / 3), decimalByteUnits.length - 1);
  return [Number((bytes / 1000 ** magnitude).toFixed(magnitude === 0 ? 0 : maxPrecision)), decimalByteUnits[magnitude]];
}

export function getDecimalByteUnitString(bytes: number, locale?: string, maxPrecision?: number): string {
  const effectivePrecision = maxPrecision ?? (bytes >= 1000 ** 4 ? 2 : 1);
  const [size, unit] = getDecimalBytesWithUnit(bytes, effectivePrecision);
  return `${size.toLocaleString(locale)} ${unit}`;
}

export function convertFromBytes(bytes: number, unit: ByteUnit): number {
  return bytes / 1024 ** byteUnits.indexOf(unit);
}
