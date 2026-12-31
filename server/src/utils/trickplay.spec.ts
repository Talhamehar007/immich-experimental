import {
  chooseTrickplayPlan,
  computeKeyframeCoverage,
  computeTrickplayTimeoutMs,
  hasAdequateKeyframeDensity,
  parseDurationMs,
  parseDurationString,
  qualityToFfmpegQ,
  shouldSkipNonKeyframes,
} from 'src/utils/trickplay.js';

describe('trickplay utilities', () => {
  describe('qualityToFfmpegQ', () => {
    it('maps 1-100 JPEG quality scale to FFmpeg qscale 2-31', () => {
      expect(qualityToFfmpegQ(85)).toBe(5);
      expect(qualityToFfmpegQ(100)).toBe(2);
      expect(qualityToFfmpegQ(50)).toBe(12);
    });
  });

  describe('computeTrickplayTimeoutMs', () => {
    it('keeps a 2-minute floor and scales up to 10 minutes for multi-hour recordings', () => {
      expect(computeTrickplayTimeoutMs(0)).toBe(120_000);
      expect(computeTrickplayTimeoutMs(120)).toBe(120_000);
      expect(computeTrickplayTimeoutMs(2400)).toBe(360_000);
      expect(computeTrickplayTimeoutMs(5880)).toBe(600_000);
    });
  });

  describe('parseDurationMs', () => {
    it('converts database millisecond durations to seconds', () => {
      expect(parseDurationMs(16_530)).toBeCloseTo(16.53);
      expect(parseDurationMs(5533)).toBeCloseTo(5.533);
      expect(parseDurationMs(0)).toBe(0);
      expect(parseDurationMs(-100)).toBe(0);
      expect(parseDurationMs(null)).toBe(0);
    });
  });

  describe('shouldSkipNonKeyframes', () => {
    it('uses full decode for <=2m non-4K clips and keyframe-only decode for >2m or 4K videos', () => {
      expect(shouldSkipNonKeyframes(0.5, 12, 1080, 1920)).toBe(false);
      expect(shouldSkipNonKeyframes(1, 45, 1080, 1920)).toBe(false);
      expect(shouldSkipNonKeyframes(0.5, 15, 3840, 2160)).toBe(true);
      expect(shouldSkipNonKeyframes(2, 300, 1920, 1080)).toBe(true);
      expect(shouldSkipNonKeyframes(5, 2400, 1920, 1080)).toBe(true);
    });
  });

  describe('parseDurationString', () => {
    it('parses HH:MM:SS.mmm duration strings', () => {
      expect(parseDurationString('00:01:30.500')).toBeCloseTo(90.5);
      expect(parseDurationString('01:00:00.000')).toBe(3600);
      expect(parseDurationString(42)).toBe(42);
      expect(parseDurationString(null)).toBe(0);
    });
  });

  describe('chooseTrickplayPlan', () => {
    it('uses 0.5s intervals and compact grids for short landscape clips', () => {
      const plan = chooseTrickplayPlan(15, 3840, 2160);
      expect(plan).toEqual({
        interval: 0.5,
        width: 320,
        height: 180,
        cols: 10,
        rows: 3,
        expectedCount: 30,
      });
    });

    it('caps height at 320 and uses 1s intervals for medium vertical 9:16 portrait videos', () => {
      const plan = chooseTrickplayPlan(45, 1080, 1920);
      expect(plan).toEqual({
        interval: 1,
        width: 180,
        height: 320,
        cols: 10,
        rows: 5,
        expectedCount: 45,
      });
    });

    it('scales interval up cleanly for feature-length videos without exceeding 1200 tiles', () => {
      const plan = chooseTrickplayPlan(14_400, 1920, 1080);
      expect(plan?.interval).toBe(12);
      expect(plan?.expectedCount).toBeLessThanOrEqual(1200);
      expect(plan?.cols).toBe(10);
      expect(plan?.rows).toBe(10);
    });

    it('respects custom tileSize, intervalScale, and maxTiles settings', () => {
      const plan = chooseTrickplayPlan(15, 1920, 1080, { tileSize: 480, intervalScale: 2, maxTiles: 500 });
      expect(plan).toEqual({
        interval: 1,
        width: 480,
        height: 270,
        cols: 10,
        rows: 2,
        expectedCount: 15,
      });
    });

    it('returns null for zero or invalid durations', () => {
      expect(chooseTrickplayPlan(0, 1920, 1080)).toBeNull();
      expect(chooseTrickplayPlan(-5, 1920, 1080)).toBeNull();
    });
  });

  describe('computeKeyframeCoverage & hasAdequateKeyframeDensity', () => {
    it('rejects sparse-keyframe 4K 5fps videos (50s GOP -> 2 keyframes in 60s) to prevent frozen single-frame sheets', () => {
      const plan = chooseTrickplayPlan(60, 3840, 2160)!;
      const coverage = computeKeyframeCoverage([0, 50], 60);
      expect(coverage).toEqual({ keyframeCount: 2, maxGapSeconds: 50, tailGapSeconds: 10 });
      expect(hasAdequateKeyframeDensity(coverage, plan, 60)).toBe(false);
    });

    it('rejects short 4K clips with sparse GOPs (2 keyframes in 5.3s for 0.5s interval)', () => {
      const plan = chooseTrickplayPlan(5.3, 2160, 2164)!;
      const coverage = computeKeyframeCoverage([-0.0417, 2.9613], 5.3);
      expect(coverage.keyframeCount).toBe(2);
      expect(hasAdequateKeyframeDensity(coverage, plan, 5.3)).toBe(false);
    });

    it('rejects null or zero-keyframe coverage and falls back to full decode', () => {
      const plan = chooseTrickplayPlan(60, 3840, 2160)!;
      expect(hasAdequateKeyframeDensity(null, plan, 60)).toBe(false);
      expect(hasAdequateKeyframeDensity(computeKeyframeCoverage([], 60), plan, 60)).toBe(false);
    });

    it('accepts dense-keyframe 4K camera clips (1s GOP across 65s) for fast keyframe-only decode', () => {
      const plan = chooseTrickplayPlan(65, 3840, 2160)!;
      const keyframes = Array.from({ length: 65 }, (_, i) => i);
      const coverage = computeKeyframeCoverage(keyframes, 65);
      expect(coverage.maxGapSeconds).toBe(1);
      expect(coverage.tailGapSeconds).toBe(1);
      expect(hasAdequateKeyframeDensity(coverage, plan, 65)).toBe(true);
    });

    it('accepts long VP9/MKV videos with 4-5s GOPs when interval is 4s', () => {
      const plan = chooseTrickplayPlan(1380, 1920, 1080)!;
      const keyframes = Array.from({ length: 276 }, (_, i) => i * 5);
      const coverage = computeKeyframeCoverage(keyframes, 1380);
      expect(hasAdequateKeyframeDensity(coverage, plan, 1380)).toBe(true);
    });
  });
});
