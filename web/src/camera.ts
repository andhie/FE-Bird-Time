export interface NormalizedRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const GAME_SCREEN_ZONE: NormalizedRect = {
  left: 0.04,
  top: 0.04,
  right: 0.96,
  bottom: 0.96,
};

export const QUESTION_ZONE: NormalizedRect = {
  left: 0.15,
  top: 0.70,
  right: 0.85,
  bottom: 0.95,
};

export interface ZoomCapabilities {
  min: number;
  max: number;
  step: number;
  current: number;
}

export class CameraController {
  private stream: MediaStream | null = null;
  private videoTrack: MediaStreamTrack | null = null;
  private videoEl: HTMLVideoElement | null = null;

  get isActive(): boolean {
    return this.stream !== null && this.videoTrack?.readyState === 'live';
  }

  async start(videoEl: HTMLVideoElement): Promise<ZoomCapabilities | null> {
    this.stop();
    this.videoEl = videoEl;

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        'Camera access requires HTTPS (or localhost) and a browser with camera support.'
      );
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });

    this.stream = stream;
    this.videoTrack = stream.getVideoTracks()[0] ?? null;
    videoEl.srcObject = stream;
    videoEl.playsInline = true;
    videoEl.muted = true;
    videoEl.autoplay = true;

    await new Promise<void>((resolve, reject) => {
      if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
        resolve();
        return;
      }
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Could not start video preview.'));
      };
      const cleanup = () => {
        videoEl.removeEventListener('loadedmetadata', onLoaded);
        videoEl.removeEventListener('error', onError);
      };
      videoEl.addEventListener('loadedmetadata', onLoaded);
      videoEl.addEventListener('error', onError);
    });

    try {
      await videoEl.play();
    } catch {
      // Autoplay may already be active or handled by browser
    }

    return this.getZoomCapabilities();
  }

  getZoomCapabilities(): ZoomCapabilities | null {
    if (!this.videoTrack || typeof this.videoTrack.getCapabilities !== 'function') {
      return null;
    }
    const caps = this.videoTrack.getCapabilities() as MediaTrackCapabilities & {
      zoom?: { min: number; max: number; step?: number };
    };
    if (!caps.zoom || caps.zoom.max <= caps.zoom.min) {
      return null;
    }
    const settings = this.videoTrack.getSettings() as MediaTrackSettings & { zoom?: number };
    return {
      min: caps.zoom.min,
      max: caps.zoom.max,
      step: caps.zoom.step ?? 0.1,
      current: settings.zoom ?? caps.zoom.min,
    };
  }

  async setZoom(zoom: number): Promise<void> {
    if (!this.videoTrack) return;
    try {
      await this.videoTrack.applyConstraints({
        advanced: [{ zoom } as MediaTrackConstraintSet],
      });
    } catch {
      // Ignore unsupported zoom constraint errors
    }
  }

  stop(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
      this.videoTrack = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }
}

/**
 * Maps a normalized rect in the displayed `<video>` box (rendered with `object-fit: cover`)
 * to pixel coordinates in the native video frame (`videoWidth` x `videoHeight`).
 */
export function mapZoneToVideoPixels(
  video: HTMLVideoElement,
  zone: NormalizedRect
): { sx: number; sy: number; sw: number; sh: number } {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const rect = video.getBoundingClientRect();
  const cw = rect.width || vw;
  const ch = rect.height || vh;

  const videoAspect = vw / vh;
  const containerAspect = cw / ch;

  let visibleW = vw;
  let visibleH = vh;
  let offsetX = 0;
  let offsetY = 0;

  if (videoAspect > containerAspect) {
    // Video is wider than container: cropped left & right
    visibleW = vh * containerAspect;
    offsetX = (vw - visibleW) / 2;
  } else {
    // Video is taller than container: cropped top & bottom
    visibleH = vw / containerAspect;
    offsetY = (vh - visibleH) / 2;
  }

  const sx = Math.max(0, Math.round(offsetX + zone.left * visibleW));
  const sy = Math.max(0, Math.round(offsetY + zone.top * visibleH));
  const sw = Math.min(vw - sx, Math.max(1, Math.round((zone.right - zone.left) * visibleW)));
  const sh = Math.min(vh - sy, Math.max(1, Math.round((zone.bottom - zone.top) * visibleH)));

  return { sx, sy, sw, sh };
}
