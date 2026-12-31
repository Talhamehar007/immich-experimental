import { computeCenteredScrollTop } from '#lib/utils/timeline-util.ts';
import { describe, expect, it } from 'vitest';

describe('computeCenteredScrollTop', () => {
  it('centers an asset vertically inside the viewport', () => {
    expect(
      computeCenteredScrollTop({
        assetTop: 2000,
        assetHeight: 240,
        viewportHeight: 900,
        totalHeight: 10_000,
      }),
    ).toBe(1670);
  });

  it('clamps to 0 when the asset is near the top of the timeline', () => {
    expect(
      computeCenteredScrollTop({
        assetTop: 120,
        assetHeight: 200,
        viewportHeight: 900,
        totalHeight: 10_000,
      }),
    ).toBe(0);
  });

  it('clamps to max scroll when the asset is near the bottom of the timeline', () => {
    expect(
      computeCenteredScrollTop({
        assetTop: 9700,
        assetHeight: 240,
        viewportHeight: 900,
        totalHeight: 10_000,
      }),
    ).toBe(9100);
  });

  it('returns 0 when the entire timeline fits inside the viewport', () => {
    expect(
      computeCenteredScrollTop({
        assetTop: 300,
        assetHeight: 200,
        viewportHeight: 900,
        totalHeight: 700,
      }),
    ).toBe(0);
  });

  it('falls back to assetTop when viewportHeight is 0', () => {
    expect(
      computeCenteredScrollTop({
        assetTop: 1450.4,
        assetHeight: 200,
        viewportHeight: 0,
        totalHeight: 10_000,
      }),
    ).toBe(1450);
  });
});
