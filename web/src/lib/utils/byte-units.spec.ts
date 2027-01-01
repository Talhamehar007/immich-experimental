import {
  ByteUnit,
  DecimalByteUnit,
  getByteUnitString,
  getBytesWithUnit,
  getDecimalByteUnitString,
  getDecimalBytesWithUnit,
} from '#lib/utils/byte-units.ts';

describe('getBytesWithUnit', () => {
  const tests = [
    { bytes: 0, expected: [0, ByteUnit.B] },
    { bytes: 42 * 2 ** 20, expected: [42, ByteUnit.MiB] },
    { bytes: 69 * 2 ** 20 + 420 * 2 ** 19, expected: [279, ByteUnit.MiB] },
    { bytes: 42 + 1337, maxPrecision: 3, expected: [1.347, ByteUnit.KiB] },
    { bytes: 42 + 69, expected: [111, ByteUnit.B] },
    { bytes: 2 ** 30 - 1, expected: [1024, ByteUnit.MiB] },
    { bytes: 2 ** 30, expected: [1, ByteUnit.GiB] },
    { bytes: 2 ** 30 + 1, expected: [1, ByteUnit.GiB] },
  ];
  for (const { bytes, maxPrecision, expected } of tests) {
    it(`${bytes} should be split up in the factor ${expected[0]} and unit ${expected[1]}`, () => {
      expect(getBytesWithUnit(bytes, maxPrecision)).toEqual(expected);
    });
  }
});

describe('asByteUnitString', () => {
  it('should correctly return string', () => {
    expect(getByteUnitString(42 * 2 ** 20)).toEqual('42 MiB');
  });
});

describe('getDecimalBytesWithUnit', () => {
  const tests = [
    { bytes: 0, expected: [0, DecimalByteUnit.B] },
    { bytes: 500, expected: [500, DecimalByteUnit.B] },
    { bytes: 500_000_000_000, expected: [500, DecimalByteUnit.GB] },
    { bytes: 268_790_362_112, expected: [268.8, DecimalByteUnit.GB] },
    { bytes: 1_778_530_156_544, maxPrecision: 2, expected: [1.78, DecimalByteUnit.TB] },
    { bytes: 2_500_189_179_904, maxPrecision: 2, expected: [2.5, DecimalByteUnit.TB] },
  ];
  for (const { bytes, maxPrecision, expected } of tests) {
    it(`${bytes} should convert to ${expected[0]} ${expected[1]}`, () => {
      expect(getDecimalBytesWithUnit(bytes, maxPrecision)).toEqual(expected);
    });
  }
});

describe('getDecimalByteUnitString', () => {
  it('should format GB and TB with decimal SI units', () => {
    expect(getDecimalByteUnitString(268_790_362_112, 'en-US')).toEqual('268.8 GB');
    expect(getDecimalByteUnitString(2_047_320_518_656, 'en-US')).toEqual('2.05 TB');
    expect(getDecimalByteUnitString(2_500_189_179_904, 'en-US')).toEqual('2.5 TB');
  });
});
