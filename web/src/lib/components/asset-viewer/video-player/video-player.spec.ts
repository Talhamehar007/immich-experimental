import { alwaysLoadOriginalVideo } from '#lib/stores/preferences.store.ts';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import VideoControlsBar from './VideoControlsBar.svelte';
import VideoFeedbackOverlay from './VideoFeedbackOverlay.svelte';
import VideoScrubber from './VideoScrubber.svelte';
import VideoSettingsMenu from './VideoSettingsMenu.svelte';
import VideoStatsForNerds from './VideoStatsForNerds.svelte';

const text = (container: HTMLElement) => container.textContent ?? '';

describe('YouTube Video Player Components', () => {
  describe('VideoScrubber', () => {
    it('renders with correct aria attributes and progress', async () => {
      const { container } = await render(VideoScrubber, {
        currentTime: 30,
        duration: 120,
        buffered: null,
        onSeek: vi.fn(),
      });

      const slider = container.querySelector('[role="slider"]');
      expect(slider).not.toBeNull();
      expect(slider!.getAttribute('aria-valuemax')).toBe('120');
      expect(slider!.getAttribute('aria-valuenow')).toBe('30');
    });

    it('triggers seek on pointer click', async () => {
      const onSeek = vi.fn();
      const { container } = await render(VideoScrubber, {
        currentTime: 0,
        duration: 100,
        buffered: null,
        onSeek,
      });

      const slider = container.querySelector('[role="slider"]') as HTMLElement;
      const rect = slider.getBoundingClientRect();
      slider.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          clientX: rect.left + rect.width / 2,
          pointerId: 1,
        }),
      );
      expect(onSeek).toHaveBeenCalled();
    });

    it('renders trickplay sprite preview with correct sheet and background offset on hover', async () => {
      const { container } = await render(VideoScrubber, {
        currentTime: 0,
        duration: 100,
        buffered: null,
        trickplay: {
          version: 1,
          interval: 2,
          width: 320,
          height: 180,
          cols: 5,
          rows: 5,
          count: 50,
          sheets: 2,
        },
        trickplaySheetUrl: (idx: number) => `/api/assets/test/video/trickplay/${idx}`,
        onSeek: vi.fn(),
      });

      const slider = container.querySelector('[role="slider"]') as HTMLElement;
      const rect = slider.getBoundingClientRect();
      slider.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
      slider.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          clientX: rect.left + rect.width * 0.6,
        }),
      );
      await tick();

      const preview = container.querySelector('[data-testid="trickplay-preview"]');
      expect(preview).not.toBeNull();
      const sprite = preview!.firstElementChild as HTMLElement;
      expect(sprite.style.backgroundImage).toContain('/api/assets/test/video/trickplay/1');
      expect(preview!.textContent).toContain('1:00');
    });
  });

  describe('VideoSettingsMenu', () => {
    const baseProps = {
      isOpen: true,
      currentSpeed: 1,
      activeQualityId: 'auto',
      isLooping: false,
      isLiveTranscoding: true,
      canLiveTranscode: true,
      showStatsForNerds: false,
      onClose: vi.fn(),
      onSelectSpeed: vi.fn(),
      onSelectQuality: vi.fn(),
      onToggleLoop: vi.fn(),
      onToggleLiveTranscoding: vi.fn(),
      onToggleStatsForNerds: vi.fn(),
    };

    it('renders main menu items when open', async () => {
      const { container } = await render(VideoSettingsMenu, {
        ...baseProps,
        qualities: [
          { id: 'auto', label: 'Auto (1080p)' },
          { id: '1080p', label: '1080p HD' },
          { id: '720p', label: '720p' },
        ],
      });

      expect(text(container)).toContain('Quality');
      expect(text(container)).toContain('Playback speed');
      expect(text(container)).toContain('Live Transcoding');
      expect(text(container)).toContain('Loop video');
      expect(text(container)).toContain('Stats for nerds');
    });

    it('navigates to quality submenu and triggers onSelectQuality', async () => {
      const onSelectQuality = vi.fn();
      const qualities = [
        { id: 'auto', label: 'Auto' },
        { id: '1080p', label: '1080p HD' },
      ];
      const { container } = await render(VideoSettingsMenu, { ...baseProps, qualities, onSelectQuality });

      const buttonWithText = (needle: string) =>
        [...container.querySelectorAll('button')].find((el) => (el.textContent ?? '').includes(needle)) as
          HTMLButtonElement | undefined;

      buttonWithText('Quality')!.click();
      await tick();
      expect(text(container)).toContain('1080p HD');

      buttonWithText('1080p HD')!.click();
      await tick();
      expect(onSelectQuality).toHaveBeenCalledWith(qualities[1]);
    });

    it('shows Direct Play Source header and supports 1-tap quick speed chips', async () => {
      const onSelectSpeed = vi.fn();
      const { container } = await render(VideoSettingsMenu, {
        ...baseProps,
        activeQualityId: 'original',
        isLiveTranscoding: false,
        qualities: [
          {
            id: 'original',
            label: 'Original (4K)',
            description: 'Direct Play · 3840×2160',
            resolutionLabel: 'SOURCE',
          },
        ],
        onSelectSpeed,
      });

      expect(text(container)).toContain('Direct Play · Source');
      expect(text(container)).toContain('4K');

      const speedChip = [...container.querySelectorAll('button')].find((el) => el.textContent?.trim() === '1.5x');
      expect(speedChip).not.toBeUndefined();
      speedChip!.click();
      await tick();
      expect(onSelectSpeed).toHaveBeenCalledWith(1.5);
    });
  });

  describe('Default Video Quality Preference', () => {
    it('defaults alwaysLoadOriginalVideo to false (smart direct-play with HDR live-transcoding fallback)', () => {
      localStorage.removeItem('always-load-original-video');
      expect(get(alwaysLoadOriginalVideo)).toBe(false);
    });
  });

  describe('VideoStatsForNerds', () => {
    it('displays video diagnostics accurately', async () => {
      const stats = {
        assetId: '12345-67890-test',
        viewport: '1920x1080',
        currentResolution: '1920x1080',
        optimalResolution: '1920x1080',
        droppedFrames: '0 / 1200',
        streamType: 'HLS Live Transcode',
        codecs: 'avc1.640028 / mp4a',
        currentTime: '45.0s',
        duration: '180.0s',
        bufferHealth: '12.5s',
        volume: '100% (unmuted)',
        playbackRate: '1x',
      };

      const { container } = await render(VideoStatsForNerds, { stats, onClose: vi.fn() });

      expect(text(container)).toContain('Stats for nerds');
      expect(text(container)).toContain('12345-67890-test');
      expect(text(container)).toContain('HLS Live Transcode');
      expect(text(container)).toContain('12.5s');
    });
  });

  describe('VideoFeedbackOverlay', () => {
    it('renders seek feedback badge when seeking', async () => {
      const { container } = await render(VideoFeedbackOverlay, {
        showPlayFlash: false,
        isPaused: false,
        seekFeedback: { direction: 'right', seconds: 10 },
        isSpeedBoostActive: false,
        volumeFeedback: null,
      });

      expect(text(container)).toContain('+10 seconds');
    });

    it('renders 2x speed pill when speed boost is active', async () => {
      const { container } = await render(VideoFeedbackOverlay, {
        showPlayFlash: false,
        isPaused: false,
        seekFeedback: null,
        isSpeedBoostActive: true,
        volumeFeedback: null,
      });

      expect(text(container)).toContain('Speed');
    });
  });

  describe('VideoControlsBar', () => {
    it('renders play button, time display, and triggers actions', async () => {
      const onTogglePlay = vi.fn();
      const onToggleFullscreen = vi.fn();

      const { container } = await render(VideoControlsBar, {
        isPaused: true,
        currentTime: 25,
        duration: 100,
        buffered: null,
        volume: 0.8,
        isMuted: false,
        playbackRate: 1,
        fitMode: 'contain',
        isAutoplayNext: true,
        isFullscreen: false,
        isSettingsOpen: false,
        qualities: [{ id: 'auto', label: 'Auto' }],
        activeQualityId: 'auto',
        isLooping: false,
        isLiveTranscoding: true,
        canLiveTranscode: true,
        showStatsForNerds: false,
        onTogglePlay,
        onSeek: vi.fn(),
        onVolumeChange: vi.fn(),
        onToggleMute: vi.fn(),
        onToggleAutoplayNext: vi.fn(),
        onTogglePiP: vi.fn(),
        onToggleFitMode: vi.fn(),
        onToggleSettings: vi.fn(),
        onCloseSettings: vi.fn(),
        onToggleFullscreen,
        onSelectSpeed: vi.fn(),
        onSelectQuality: vi.fn(),
        onToggleLoop: vi.fn(),
        onToggleLiveTranscoding: vi.fn(),
        onToggleStatsForNerds: vi.fn(),
      });

      expect(text(container)).toContain('0:25 / 1:40');

      (container.querySelector('[aria-label="Play (k)"]') as HTMLElement).click();
      await tick();
      expect(onTogglePlay).toHaveBeenCalledTimes(1);

      (container.querySelector('[aria-label="Fullscreen (Shift+F)"]') as HTMLElement).click();
      await tick();
      expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    });

    it.each([
      {
        quality: { id: 'original', label: 'Original (4K)', width: 3840, height: 2160 },
        expected: '4K',
      },
      {
        quality: { id: 'original', label: 'Original (4K)', width: 2160, height: 3840 },
        expected: '4K',
      },
      {
        quality: { id: 'hls-2k', label: '2K 1440p', width: 2560, height: 1440 },
        expected: '2K',
      },
      {
        quality: { id: 'hls-1080', label: '1080p HD', width: 1920, height: 1080 },
        expected: 'HD',
      },
      {
        quality: { id: 'hls-480', label: '480p', width: 854, height: 480 },
        expected: '',
      },
    ])('shows "$expected" badge on settings gear for $quality.label', async ({ quality, expected }) => {
      const { container } = await render(VideoControlsBar, {
        isPaused: true,
        currentTime: 0,
        duration: 60,
        buffered: null,
        volume: 1,
        isMuted: false,
        playbackRate: 1,
        fitMode: 'contain',
        isAutoplayNext: false,
        isFullscreen: false,
        isSettingsOpen: false,
        qualities: [quality],
        activeQualityId: quality.id,
        isLooping: false,
        isLiveTranscoding: false,
        canLiveTranscode: true,
        showStatsForNerds: false,
        onTogglePlay: vi.fn(),
        onSeek: vi.fn(),
        onVolumeChange: vi.fn(),
        onToggleMute: vi.fn(),
        onToggleAutoplayNext: vi.fn(),
        onTogglePiP: vi.fn(),
        onToggleFitMode: vi.fn(),
        onToggleSettings: vi.fn(),
        onCloseSettings: vi.fn(),
        onToggleFullscreen: vi.fn(),
        onSelectSpeed: vi.fn(),
        onSelectQuality: vi.fn(),
        onToggleLoop: vi.fn(),
        onToggleLiveTranscoding: vi.fn(),
        onToggleStatsForNerds: vi.fn(),
      });

      const settingsBtn = container.querySelector('[aria-label="Settings"]') as HTMLElement;
      expect(settingsBtn.textContent?.trim() ?? '').toBe(expected);
    });
  });
});
