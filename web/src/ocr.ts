import { createWorker, PSM, type Worker } from 'tesseract.js';
import { mapZoneToVideoPixels, QUESTION_ZONE, type NormalizedRect } from './camera';

const MAX_OCR_WIDTH = 1000;

export class OcrEngine {
  private workerPromise: Promise<Worker> | null = null;

  private getAssetUrl(relativePath: string): string {
    return new URL(relativePath, window.location.href).href;
  }

  async ensureReady(): Promise<Worker> {
    if (!this.workerPromise) {
      this.workerPromise = (async () => {
        const worker = await createWorker('eng', 1, {
          workerPath: this.getAssetUrl('./ocr/worker.min.js'),
          corePath: this.getAssetUrl('./ocr/core'),
          langPath: this.getAssetUrl('./ocr/lang').replace(/\/$/, ''),
          cacheMethod: 'none',
        });
        await worker.setParameters({
          tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
          user_defined_dpi: '150',
        });
        return worker;
      })().catch((err) => {
        this.workerPromise = null;
        throw err;
      });
    }
    return this.workerPromise;
  }

  async recognizeVideoZone(
    video: HTMLVideoElement,
    zone: NormalizedRect = QUESTION_ZONE,
    invert = false
  ): Promise<string> {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error('Camera frame is not ready yet.');
    }

    const { sx, sy, sw, sh } = mapZoneToVideoPixels(video, zone);
    const scale = sw > MAX_OCR_WIDTH ? MAX_OCR_WIDTH / sw : 1;
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = dw;
    canvas.height = dh;

    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');

      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
      preprocessForOcr(ctx, dw, dh, invert);

      const worker = await this.ensureReady();
      const { data } = await worker.recognize(canvas);
      return data.text.trim();
    } finally {
      // Release canvas backing store immediately for iOS Safari memory safety
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  async recognizeImageFile(file: Blob, invert = false): Promise<string> {
    const bitmap = await createImageBitmap(file);
    const scale = bitmap.width > MAX_OCR_WIDTH ? MAX_OCR_WIDTH / bitmap.width : 1;
    const dw = Math.max(1, Math.round(bitmap.width * scale));
    const dh = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = dw;
    canvas.height = dh;

    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');

      ctx.drawImage(bitmap, 0, 0, dw, dh);
      preprocessForOcr(ctx, dw, dh, invert);

      const worker = await this.ensureReady();
      const { data } = await worker.recognize(canvas);
      return data.text.trim();
    } finally {
      bitmap.close();
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  async terminate(): Promise<void> {
    if (!this.workerPromise) return;
    const worker = await this.workerPromise.catch(() => null);
    this.workerPromise = null;
    if (worker) {
      await worker.terminate();
    }
  }
}

/**
 * Converts a cropped frame to high-contrast grayscale (and optionally inverts
 * light text on dark game dialogue boxes so Tesseract sees dark-on-light text).
 */
function preprocessForOcr(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  invert: boolean
): void {
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Compute luminance range for gentle contrast stretch
  let minL = 255;
  let maxL = 0;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < minL) minL = lum;
    if (lum > maxL) maxL = lum;
  }

  const range = Math.max(1, maxL - minL);
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    let norm = ((lum - minL) / range) * 255;
    // Slight contrast boost around midpoint
    norm = Math.max(0, Math.min(255, (norm - 128) * 1.25 + 128));
    if (invert) {
      norm = 255 - norm;
    }
    data[i] = norm;
    data[i + 1] = norm;
    data[i + 2] = norm;
  }

  ctx.putImageData(imageData, 0, 0);
}
