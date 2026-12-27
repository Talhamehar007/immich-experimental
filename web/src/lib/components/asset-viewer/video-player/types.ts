export interface QualityOption {
  id: string;
  label: string;
  description?: string;
  resolutionLabel?: string;
  height?: number;
  width?: number;
  bitrate?: number;
  codec?: string;
  isHls?: boolean;
  levelIndex?: number;
}

export interface SpeedOption {
  label: string;
  rate: number;
}

export type VideoFitMode = 'contain' | 'cover';

export interface TrickplayManifest {
  version: number;
  interval: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  count: number;
  sheets: number;
  generatedAt?: number;
}

export interface VideoStats {
  assetId: string;
  viewport: string;
  optimalResolution: string;
  currentResolution: string;
  droppedFrames: string;
  streamType: string;
  codecs: string;
  currentTime: string;
  duration: string;
  bufferHealth: string;
  volume: string;
  playbackRate: string;
}
