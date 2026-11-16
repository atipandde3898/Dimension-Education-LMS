import { MAX_DOCUMENT_BYTES, isImageFile } from './domain';

const MAX_IMAGE_DIMENSION_PX = 1600;
const JPEG_EXPORT_QUALITY = 0.85;

function toJpgFilename(originalName: string): string {
  const trimmed = originalName.trim() || 'photo';
  const base = trimmed.replace(/\.[a-z0-9]+$/i, '') || 'photo';
  return `${base}.jpg`;
}

/**
 * Reads EXIF orientation tag (1..8) from JPEG binary headers when available.
 * Used as fallback if `createImageBitmap(..., { imageOrientation: 'from-image' })` is unavailable.
 */
async function readJpegExifOrientation(file: File): Promise<number> {
  try {
    const headerSlice = file.slice(0, 65536);
    const buffer = await headerSlice.arrayBuffer();
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return 1;
    }

    let offset = 2;
    const length = view.byteLength;
    while (offset + 4 <= length) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        if (offset + 8 > length) return 1;
        // "Exif\0\0"
        if (view.getUint32(offset + 2, false) !== 0x45786966) {
          return 1;
        }
        const tiffOffset = offset + 8;
        if (tiffOffset + 8 > length) return 1;
        const littleEndian = view.getUint16(tiffOffset, false) === 0x4949;
        const firstIfdOffset = view.getUint32(tiffOffset + 4, littleEndian);
        const ifdStart = tiffOffset + firstIfdOffset;
        if (ifdStart + 2 > length) return 1;
        const entries = view.getUint16(ifdStart, littleEndian);
        for (let i = 0; i < entries; i++) {
          const entryOffset = ifdStart + 2 + i * 12;
          if (entryOffset + 12 > length) break;
          if (view.getUint16(entryOffset, littleEndian) === 0x0112) {
            return view.getUint16(entryOffset + 8, littleEndian) || 1;
          }
        }
        return 1;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        const segmentSize = view.getUint16(offset, false);
        if (segmentSize < 2) break;
        offset += segmentSize;
      }
    }
  } catch {
    return 1;
  }
  return 1;
}

function drawHtmlImageWithExifOrientation(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  orientation: number,
  targetW: number,
  targetH: number,
) {
  const swapAxes = orientation >= 5 && orientation <= 8;
  const drawW = swapAxes ? targetH : targetW;
  const drawH = swapAxes ? targetW : targetH;

  ctx.save();
  switch (orientation) {
    case 2:
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
      break;
    case 3:
      ctx.translate(targetW, targetH);
      ctx.rotate(Math.PI);
      break;
    case 4:
      ctx.translate(0, targetH);
      ctx.scale(1, -1);
      break;
    case 5:
      ctx.rotate(0.5 * Math.PI);
      ctx.scale(1, -1);
      break;
    case 6:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(0, -targetW);
      break;
    case 7:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(targetH, -targetW);
      ctx.scale(-1, 1);
      break;
    case 8:
      ctx.rotate(-0.5 * Math.PI);
      ctx.translate(-targetH, 0);
      break;
    default:
      break;
  }
  ctx.drawImage(img, 0, 0, drawW, drawH);
  ctx.restore();
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(
        new Error(
          'Could not process this image. If you chose an HEIC photo that your browser cannot open, please take a JPG screenshot or upload a JPG or PNG file.',
        ),
      );
    };
    img.src = objectUrl;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(
            new Error(
              'Could not process this image for upload. Please try another photo.',
            ),
          );
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      JPEG_EXPORT_QUALITY,
    );
  });
}

/**
 * Resizes an image so its longer side is at most 1600 px, honors EXIF rotation,
 * and exports a JPEG file at quality 0.85.
 */
export async function compressImageToJpeg(file: File): Promise<File> {
  if (file.size <= 0) {
    throw new Error('The selected file is empty.');
  }

  let targetW = 0;
  let targetH = 0;
  let canvas: HTMLCanvasElement | null = null;

  let bitmap: ImageBitmap | null = null;
  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      });
    }
  } catch {
    bitmap = null;
  }

  try {
    if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
      const longest = Math.max(bitmap.width, bitmap.height);
      const scale =
        longest > MAX_IMAGE_DIMENSION_PX
          ? MAX_IMAGE_DIMENSION_PX / longest
          : 1;
      targetW = Math.max(1, Math.round(bitmap.width * scale));
      targetH = Math.max(1, Math.round(bitmap.height * scale));

      canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Your browser cannot process images right now.');
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    } else {
      const [img, orientation] = await Promise.all([
        loadImageElement(file),
        readJpegExifOrientation(file),
      ]);
      const naturalW = img.naturalWidth || img.width;
      const naturalH = img.naturalHeight || img.height;
      if (!naturalW || !naturalH) {
        throw new Error('Could not read the selected image.');
      }
      const swapAxes = orientation >= 5 && orientation <= 8;
      const orientedW = swapAxes ? naturalH : naturalW;
      const orientedH = swapAxes ? naturalW : naturalH;

      const longest = Math.max(orientedW, orientedH);
      const scale =
        longest > MAX_IMAGE_DIMENSION_PX
          ? MAX_IMAGE_DIMENSION_PX / longest
          : 1;
      targetW = Math.max(1, Math.round(orientedW * scale));
      targetH = Math.max(1, Math.round(orientedH * scale));

      canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Your browser cannot process images right now.');
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      drawHtmlImageWithExifOrientation(ctx, img, orientation, targetW, targetH);
    }
  } finally {
    bitmap?.close();
  }

  const jpegBlob = await canvasToJpegBlob(canvas);
  if (jpegBlob.size > MAX_DOCUMENT_BYTES) {
    throw new Error(
      'This file is too large to upload even after shrinking. Maximum allowed size is 5 MB.',
    );
  }

  return new File([jpegBlob], toJpgFilename(file.name), {
    type: 'image/jpeg',
    lastModified: Date.now(),
  });
}

/**
 * Prepares any user-picked file for upload:
 * - Images (by MIME type or extension including empty MIME on mobile) are resized to <=1600px,
 *   rotated according to EXIF orientation, and encoded as JPEG (0.85).
 * - Non-image files (such as PDF/DOC/DOCX) are returned unchanged.
 */
export async function prepareUploadFile(
  file: File,
  options?: { imagesOnly?: boolean },
): Promise<File> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'No internet connection. Please check your network and try again.',
    );
  }

  if (isImageFile(file)) {
    return compressImageToJpeg(file);
  }

  if (options?.imagesOnly) {
    throw new Error('Please choose an image file (JPG, PNG, HEIC, or WEBP).');
  }

  if (file.size <= 0) {
    throw new Error('The selected file is empty.');
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error(
      'This file is too large to upload. Maximum allowed size is 5 MB.',
    );
  }

  return file;
}
