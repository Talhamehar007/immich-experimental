import type { Faces } from '#lib/managers/asset-viewer-manager.svelte.ts';
import { getAssetMediaUrl, getFaceFrameUrl } from '#lib/utils.ts';
import { mapNormalizedRectToContent, type Rect, type Size } from '#lib/utils/container-utils.ts';
import { AssetTypeEnum, type AssetFaceResponseDto } from '@immich/sdk';

export type BoundingBox = Rect & { id: string; labelWidth: number };

const FACE_PREVIEW_OUTPUT_SIZE = 180;
const FACE_PREVIEW_PADDING_SCALE = 1.25;

export const getBoundingBox = (faces: Faces[], imageSize: Size): BoundingBox[] => {
  const boxes: BoundingBox[] = [];

  for (const face of faces) {
    const rect = mapNormalizedRectToContent(
      { x: face.boundingBoxX1 / face.imageWidth, y: face.boundingBoxY1 / face.imageHeight },
      { x: face.boundingBoxX2 / face.imageWidth, y: face.boundingBoxY2 / face.imageHeight },
      imageSize,
    );

    boxes.push({ id: face.id, ...rect, labelWidth: rect.width });
  }

  return boxes;
};

const loadImage = (src: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new Image();
    img.addEventListener('load', () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null));
    img.addEventListener('error', () => resolve(null));
    img.src = src;
  });

const loadFaceFrameWithRoll = async (
  faceId: string,
): Promise<{ image: HTMLImageElement; rollAngle: number | null } | null> => {
  try {
    const response = await fetch(getFaceFrameUrl(faceId), { credentials: 'include' });
    if (!response.ok) {
      return null;
    }
    const header = response.headers.get('X-Face-Roll-Angle');
    const parsedRoll = header === null ? null : Number(header);
    const rollAngle = parsedRoll !== null && Number.isFinite(parsedRoll) ? parsedRoll : null;
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const image = await loadImage(objectUrl);
      return image ? { image, rollAngle } : null;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
};

const clampNonNegative = (value: number, max: number) => Math.min(Math.max(value, 0), max);

export const zoomImageToBase64 = async (
  face: AssetFaceResponseDto,
  assetId: string,
  assetType: AssetTypeEnum,
  photoViewer: HTMLImageElement | undefined,
): Promise<string | null> => {
  let image: HTMLImageElement | null = null;
  let rollAngle: number | null = null;

  if (assetType === AssetTypeEnum.Image) {
    image = photoViewer && photoViewer.naturalWidth > 0 && photoViewer.naturalHeight > 0 ? photoViewer : null;
  } else if (assetType === AssetTypeEnum.Video) {
    const frameResult = await loadFaceFrameWithRoll(face.id);
    if (frameResult) {
      image = frameResult.image;
      rollAngle = frameResult.rollAngle;
    } else {
      image = await loadImage(getAssetMediaUrl({ id: assetId }));
    }
  }

  if (!image || face.imageWidth <= 0 || face.imageHeight <= 0) {
    return null;
  }

  const clampedX1 = clampNonNegative(face.boundingBoxX1, face.imageWidth);
  const clampedY1 = clampNonNegative(face.boundingBoxY1, face.imageHeight);
  const clampedX2 = clampNonNegative(face.boundingBoxX2, face.imageWidth);
  const clampedY2 = clampNonNegative(face.boundingBoxY2, face.imageHeight);

  const widthScale = image.naturalWidth / face.imageWidth;
  const heightScale = image.naturalHeight / face.imageHeight;

  const halfWidth = (widthScale * (clampedX2 - clampedX1)) / 2;
  const halfHeight = (heightScale * (clampedY2 - clampedY1)) / 2;
  if (halfWidth <= 0 || halfHeight <= 0) {
    return null;
  }

  const middleX = widthScale * clampedX1 + halfWidth;
  const middleY = heightScale * clampedY1 + halfHeight;

  const targetHalfSize = Math.max(halfWidth, halfHeight) * FACE_PREVIEW_PADDING_SCALE;
  const maxHalfSize = Math.min(image.naturalWidth, image.naturalHeight) / 2;
  const halfSize = Math.min(targetHalfSize, maxHalfSize);
  const cropSize = halfSize * 2;

  const canvas = document.createElement('canvas');
  canvas.width = FACE_PREVIEW_OUTPUT_SIZE;
  canvas.height = FACE_PREVIEW_OUTPUT_SIZE;

  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }

  context.imageSmoothingEnabled = true;

  if (rollAngle !== null && Math.abs(rollAngle) >= 0.5) {
    const scale = FACE_PREVIEW_OUTPUT_SIZE / cropSize;
    context.save();
    context.translate(FACE_PREVIEW_OUTPUT_SIZE / 2, FACE_PREVIEW_OUTPUT_SIZE / 2);
    context.rotate((-rollAngle * Math.PI) / 180);
    context.drawImage(
      image,
      -middleX * scale,
      -middleY * scale,
      image.naturalWidth * scale,
      image.naturalHeight * scale,
    );
    context.restore();
    return canvas.toDataURL();
  }

  const cropX = clampNonNegative(middleX - halfSize, Math.max(0, image.naturalWidth - cropSize));
  const cropY = clampNonNegative(middleY - halfSize, Math.max(0, image.naturalHeight - cropSize));
  context.drawImage(image, cropX, cropY, cropSize, cropSize, 0, 0, FACE_PREVIEW_OUTPUT_SIZE, FACE_PREVIEW_OUTPUT_SIZE);
  return canvas.toDataURL();
};
