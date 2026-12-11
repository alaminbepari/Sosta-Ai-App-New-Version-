const ALLOWED_LOGO_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

const MAX_RAW_FILE_BYTES = 4 * 1024 * 1024;
const TARGET_LOGO_DIMENSION = 128;

/**
 * Validates a user-selected raster image file (PNG/JPG/WebP/GIF — blocks SVG)
 * and resizes it cleanly onto a 128x128 square canvas for crisp, lightweight
 * provider and model brand icons.
 */
export async function processLogoImageFile(file: File): Promise<string> {
  if (!ALLOWED_LOGO_MIME_TYPES.has(file.type.toLowerCase())) {
    throw new Error('Please upload a PNG, JPG, WebP, or GIF image.');
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('Logo image must be under 4 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = TARGET_LOGO_DIMENSION;
    canvas.height = TARGET_LOGO_DIMENSION;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas image processing is unavailable in this browser.');
    }

    ctx.clearRect(0, 0, TARGET_LOGO_DIMENSION, TARGET_LOGO_DIMENSION);
    const scale = Math.min(
      TARGET_LOGO_DIMENSION / Math.max(1, img.naturalWidth || img.width),
      TARGET_LOGO_DIMENSION / Math.max(1, img.naturalHeight || img.height)
    );
    const drawW = Math.round((img.naturalWidth || img.width) * scale);
    const drawH = Math.round((img.naturalHeight || img.height) * scale);
    const offsetX = Math.floor((TARGET_LOGO_DIMENSION - drawW) / 2);
    const offsetY = Math.floor((TARGET_LOGO_DIMENSION - drawH) / 2);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);

    // Prefer PNG to preserve crisp transparency; fall back to WebP/JPEG if unusually large
    let dataUrl = canvas.toDataURL('image/png');
    if (dataUrl.length > 180_000) {
      dataUrl = canvas.toDataURL('image/webp', 0.9);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
