/**
 * Shrinks a camera photo before it is stored or sent (DESIGN 6.1): at most 1280 px on
 * the long side, JPEG quality lowered in steps until it is under about 300 KB.
 */
const MAX_SIDE = 1280;
const TARGET_BYTES = 300 * 1024;

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

export async function compressPhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) return file;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let best: Blob | null = null;
  for (const quality of [0.82, 0.7, 0.6, 0.5, 0.4]) {
    best = await toBlob(canvas, quality);
    if (best && best.size <= TARGET_BYTES) break;
  }
  return best ?? file;
}

/** Sends a stored photo to the API (PUT /v1/photos/:clientId). */
export async function uploadPhoto(
  clientId: string,
  blob: Blob,
  deviceId: string,
): Promise<boolean> {
  try {
    const res = await fetch(`/v1/photos/${clientId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/jpeg',
        'X-Requested-With': 'setorsampah',
        'X-Device-Id': deviceId,
      },
      credentials: 'same-origin',
      body: blob,
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Sends a compressed image to an API path that takes a raw JPEG body (a payout slip). */
export async function putImage(path: string, blob: Blob, deviceId: string): Promise<boolean> {
  try {
    const res = await fetch(path, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/jpeg',
        'X-Requested-With': 'setorsampah',
        'X-Device-Id': deviceId,
      },
      credentials: 'same-origin',
      body: blob,
    });
    return res.ok;
  } catch {
    return false;
  }
}
