import { chooseTrickplayPlan, parseDurationString } from 'src/utils/trickplay.js';

describe('trickplay utilities', () => {
  describe('parseDurationString', () => {
    it('parses HH:MM:SS.mmm duration strings', () => {
      expect(parseDurationString('00:01:30.500')).toBeCloseTo(90.5);
      expect(parseDurationString('01:00:00.000')).toBe(3600);
      expect(parseDurationString(42)).toBe(42);
      expect(parseDurationString(null)).toBe(0);
    });
  });

  describe('chooseTrickplayPlan', () => {
    it('uses 1s intervals and compact grids for short landscape clips', () => {
      const plan = chooseTrickplayPlan(15, 3840, 2160);
      expect(plan).toEqual({
        interval: 1,
        width: 320,
        height: 180,
        cols: 10,
        rows: 2,
        expectedCount: 15,
      });
    });

    it('caps height at 320 for vertical 9:16 portrait videos', () => {
      const plan = chooseTrickplayPlan(45, 1080, 1920);
      expect(plan).toEqual({
        interval: 2,
        width: 180,
        height: 320,
        cols: 10,
        rows: 3,
        expectedCount: 23,
      });
    });

    it('scales interval up cleanly for feature-length videos without exceeding 1000 tiles', () => {
      const plan = chooseTrickplayPlan(14_400, 1920, 1080);
      expect(plan?.interval).toBe(15);
      expect(plan?.expectedCount).toBeLessThanOrEqual(1000);
      expect(plan?.cols).toBe(10);
      expect(plan?.rows).toBe(10);
    });

    it('returns null for zero or invalid durations', () => {
      expect(chooseTrickplayPlan(0, 1920, 1080)).toBeNull();
      expect(chooseTrickplayPlan(-5, 1920, 1080)).toBeNull();
    });
  });
});
