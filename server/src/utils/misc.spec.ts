import { describe, expect, it } from 'vitest';
import { getKeysDeep, parseDurationToSeconds, unsetDeep } from 'src/utils/misc.js';

describe('getKeysDeep', () => {
  it('should handle an empty object', () => {
    expect(getKeysDeep({})).toEqual([]);
  });

  it('should list properties', () => {
    expect(
      getKeysDeep({
        foo: 'bar',
        flag: true,
        count: 42,
        date: new Date(),
      }),
    ).toEqual(['foo', 'flag', 'count', 'date']);
  });

  it('should skip undefined properties', () => {
    expect(getKeysDeep({ foo: 'bar', hello: undefined })).toEqual(['foo']);
  });

  it('should skip array indices', () => {
    expect(getKeysDeep({ foo: 'bar', hello: ['foo', 'bar'] })).toEqual(['foo', 'hello']);
    expect(getKeysDeep({ foo: 'bar', nested: { hello: ['foo', 'bar'] } })).toEqual(['foo', 'nested.hello']);
  });

  it('should list nested properties', () => {
    expect(getKeysDeep({ foo: 'bar', hello: { world: true } })).toEqual(['foo', 'hello.world']);
  });
});

describe('unsetDeep', () => {
  it('should remove a property', () => {
    expect(unsetDeep({ hello: 'world', foo: 'bar' }, 'foo')).toEqual({ hello: 'world' });
  });

  it('should remove the last property', () => {
    expect(unsetDeep({ foo: 'bar' }, 'foo')).toBeUndefined();
  });

  it('should remove a nested property', () => {
    expect(unsetDeep({ foo: 'bar', nested: { enabled: true, count: 42 } }, 'nested.enabled')).toEqual({
      foo: 'bar',
      nested: { count: 42 },
    });
  });

  it('should clean up an empty property', () => {
    expect(unsetDeep({ foo: 'bar', nested: { enabled: true } }, 'nested.enabled')).toEqual({ foo: 'bar' });
  });
});

describe('parseDurationToSeconds', () => {
  it('should parse null or empty duration as 0', () => {
    expect(parseDurationToSeconds(null)).toBe(0);
    expect(parseDurationToSeconds(undefined)).toBe(0);
    expect(parseDurationToSeconds('')).toBe(0);
  });

  it('should parse database millisecond values into seconds', () => {
    expect(parseDurationToSeconds(111244)).toBe(111.244);
    expect(parseDurationToSeconds(7019)).toBe(7.019);
    expect(parseDurationToSeconds(2475)).toBe(2.475);
    expect(parseDurationToSeconds('111244')).toBe(111.244);
  });

  it('should convert sub-500ms database durations into fractional seconds', () => {
    expect(parseDurationToSeconds(300)).toBe(0.3);
    expect(parseDurationToSeconds(15)).toBe(0.015);
    expect(parseDurationToSeconds('250')).toBe(0.25);
  });

  it('should parse HH:MM:SS format', () => {
    expect(parseDurationToSeconds('0:00:15.000000')).toBe(15);
    expect(parseDurationToSeconds('0:01:30')).toBe(90);
    expect(parseDurationToSeconds('1:00:00')).toBe(3600);
  });
});

