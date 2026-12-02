import { CameraController, QUESTION_ZONE } from './camera';
import {
  QuestionMatcher,
  validateQuestions,
  type Match,
  type Question,
} from './matcher';
import { OcrEngine } from './ocr';

const SCAN_TIMEOUT_MS = 15_000;

interface AppState {
  mode: 'gate' | 'scanner';
  dataReady: boolean;
  dataError: string | null;
  cameraRequested: boolean;
  cameraReady: boolean;
  cameraError: string | null;
  permissionDenied: boolean;
  scanning: boolean;
  attempted: boolean;
  match: Match | null;
  message: string;
  searchOpen: boolean;
}

const state: AppState = {
  mode: 'gate',
  dataReady: false,
  dataError: null,
  cameraRequested: false,
  cameraReady: false,
  cameraError: null,
  permissionDenied: false,
  scanning: false,
  attempted: false,
  match: null,
  message: '',
  searchOpen: false,
};

let matcher: QuestionMatcher | null = null;
let requestId = 0;
let timeoutHandle: number | null = null;

const camera = new CameraController();
const ocr = new OcrEngine();

// DOM elements
const permissionGate = document.getElementById('permission-gate')!;
const permissionTitle = document.getElementById('permission-title')!;
const permissionBody = document.getElementById('permission-body')!;
const permissionError = document.getElementById('permission-error')!;
const allowCameraBtn = document.getElementById('allow-camera-btn') as HTMLButtonElement;
const gateUploadBtn = document.getElementById('gate-upload-btn') as HTMLButtonElement;
const gateSearchBtn = document.getElementById('gate-search-btn') as HTMLButtonElement;

const scannerView = document.getElementById('scanner-view')!;
const previewPane = document.getElementById('preview-pane')!;
const videoEl = document.getElementById('camera-video') as HTMLVideoElement;
const zoomControl = document.getElementById('zoom-control')!;
const zoomSlider = document.getElementById('zoom-slider') as HTMLInputElement;

const startupStatus = document.getElementById('startup-status')!;
const scanBtn = document.getElementById('scan-btn') as HTMLButtonElement;
const scanProgress = document.getElementById('scan-progress')!;
const cameraErrorBox = document.getElementById('camera-error-box')!;
const cameraErrorText = document.getElementById('camera-error-text')!;
const retryCameraBtn = document.getElementById('retry-camera-btn') as HTMLButtonElement;
const uploadBtn = document.getElementById('upload-btn') as HTMLButtonElement;
const toggleSearchBtn = document.getElementById('toggle-search-btn') as HTMLButtonElement;
const fileInput = document.getElementById('file-input') as HTMLInputElement;

const searchPanel = document.getElementById('search-panel')!;
const searchInput = document.getElementById('search-input') as HTMLInputElement;
const closeSearchBtn = document.getElementById('close-search-btn') as HTMLButtonElement;
const searchResults = document.getElementById('search-results')!;
const resultContent = document.getElementById('result-content')!;

function render(): void {
  const wasPreviewVisible = !scannerView.hidden && !previewPane.hidden;

  permissionGate.hidden = state.mode !== 'gate';
  scannerView.hidden = state.mode !== 'scanner';
  scannerView.classList.toggle('search-open', state.searchOpen);

  // Hide camera preview while searching (or when using web app without camera)
  const shouldHidePreview = state.searchOpen || !state.cameraRequested;
  scannerView.classList.toggle('preview-hidden', shouldHidePreview);
  previewPane.hidden = shouldHidePreview;

  // Resume playback defensively after display:none on iOS Safari/WebKit
  const isPreviewVisible = !scannerView.hidden && !previewPane.hidden;
  if (!wasPreviewVisible && isPreviewVisible && state.cameraReady) {
    videoEl.play().catch(() => {});
  }

  // Permission gate copy
  if (state.permissionDenied) {
    permissionTitle.textContent = 'Enable camera';
    permissionBody.textContent = 'Allow camera access in your browser settings, then tap Allow camera.';
  } else {
    permissionTitle.innerHTML = 'Point. Scan.<br />Perfect Bird Time';
    permissionBody.textContent = 'Find answers with your camera. Everything stays on your device.';
  }
  permissionError.hidden = !state.cameraError;
  permissionError.textContent = state.cameraError ?? '';

  // Startup status
  const statusLines: string[] = [];
  if (!state.dataReady && !state.dataError) statusLines.push('Loading questions…');
  if (state.mode === 'scanner' && state.cameraRequested && !state.cameraReady && !state.cameraError) {
    statusLines.push('Starting camera…');
  }
  startupStatus.hidden = statusLines.length === 0;
  startupStatus.textContent = statusLines.join(' ');

  // Scan button
  scanBtn.hidden = shouldHidePreview;
  scanBtn.disabled = !(
    state.cameraReady &&
    state.dataReady &&
    !state.scanning &&
    !state.searchOpen &&
    state.cameraError === null
  );
  if (state.scanning) {
    scanBtn.textContent = 'Scanning…';
  } else if (state.attempted) {
    scanBtn.textContent = 'Scan again';
  } else {
    scanBtn.textContent = 'Scan question';
  }
  scanProgress.hidden = !state.scanning;

  // Camera error box
  cameraErrorBox.hidden = !state.cameraError;
  cameraErrorText.textContent = state.cameraError ?? '';

  // Search panel
  searchPanel.hidden = !state.searchOpen;
  toggleSearchBtn.setAttribute('aria-expanded', String(state.searchOpen));

  // Result card
  renderResultCard();
}

function renderResultCard(): void {
  resultContent.replaceChildren();

  if (state.dataError) {
    appendEl('h2', 'result-title', 'Ready to try again');
    appendEl(
      'p',
      'result-body',
      'Question data could not be loaded. Refresh the page and try again.'
    );
    return;
  }

  if (state.scanning) {
    appendEl('h2', 'result-title', 'Reading question…');
    appendEl('p', 'result-body', 'Reading question…');
    return;
  }

  if (state.match) {
    const { question, score, strong } = state.match;
    const tone = strong ? 'strong' : 'weak';

    const header = document.createElement('div');
    header.className = 'result-header';

    const label = document.createElement('p');
    label.className = `result-label ${tone}`;
    label.textContent = strong ? 'Answer' : 'Possible answer';

    const badge = document.createElement('span');
    badge.className = `similarity-badge ${tone}`;
    badge.textContent = `${Math.round(score * 100)}% text similarity`;

    header.append(label, badge);
    resultContent.append(header);

    appendEl('p', 'result-answer', question.answer);

    if (!strong) {
      appendEl(
        'p',
        'result-warning',
        'Compare the question below with your screen before using this answer.'
      );
    }

    const divider = document.createElement('hr');
    divider.className = 'result-divider';
    resultContent.append(divider);

    appendEl('p', 'result-ref-label', 'Question reference');
    appendEl('p', 'result-ref-text', question.remark);
    return;
  }

  if (state.attempted) {
    appendEl('h2', 'result-title', 'Ready to try again');
    if (!state.cameraError && state.message) {
      appendEl('p', 'result-body', state.message);
    }
    return;
  }

  appendEl('h2', 'result-title', 'Find your answer');
  appendEl(
    'p',
    'result-body',
    'Fit the game screen in the white guide and the full question in the green box.'
  );
}

function appendEl(tag: string, className: string, text: string): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  resultContent.append(el);
  return el;
}

async function loadQuestions(): Promise<void> {
  try {
    const res = await fetch('./questions.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Question[];
    validateQuestions(data);
    matcher = new QuestionMatcher(data);
    state.dataReady = true;
    state.dataError = null;
  } catch (err) {
    state.dataError = err instanceof Error ? err.message : 'Failed to load questions';
  }
  render();
  if (state.searchOpen) {
    updateManualSearch();
  }
}

async function startCamera(): Promise<void> {
  state.cameraRequested = true;
  state.cameraReady = false;
  state.cameraError = null;
  render();

  try {
    const zoom = await camera.start(videoEl);
    state.mode = 'scanner';
    state.cameraReady = true;
    state.permissionDenied = false;
    state.cameraError = null;

    if (zoom) {
      zoomSlider.min = String(zoom.min);
      zoomSlider.max = String(zoom.max);
      zoomSlider.step = String(zoom.step);
      zoomSlider.value = String(zoom.current);
      zoomControl.hidden = false;
    } else {
      zoomControl.hidden = true;
    }

    // Pre-warm OCR worker in background once camera is live
    ocr.ensureReady().catch(() => {});
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      state.permissionDenied = true;
    }
    state.cameraReady = false;
    state.cameraError =
      err instanceof Error && err.message.includes('HTTPS')
        ? err.message
        : 'Camera unavailable. Check camera access, close other camera apps, and retry.';
  }
  render();
}

function clearScanTimeout(): void {
  if (timeoutHandle !== null) {
    window.clearTimeout(timeoutHandle);
    timeoutHandle = null;
  }
}

function finishScan(activeId: number, match: Match | null, message: string): void {
  if (activeId !== requestId) return;
  clearScanTimeout();
  requestId++;
  state.scanning = false;
  state.match = match;
  state.message = message;
  render();
}

async function runOcrWithFallback(
  recognizeFn: (invert: boolean) => Promise<string>
): Promise<Match | null> {
  if (!matcher) return null;
  const textNormal = await recognizeFn(false);
  const matchNormal = matcher.match(textNormal);
  if (matchNormal?.strong) {
    return matchNormal;
  }

  // Try inverted pass for light text on dark game dialogue boxes
  const textInverted = await recognizeFn(true);
  const matchInverted = matcher.match(textInverted);

  if (matchInverted && (!matchNormal || matchInverted.score > matchNormal.score)) {
    return matchInverted;
  }
  return matchNormal;
}

async function startCameraScan(): Promise<void> {
  if (!matcher || !state.cameraReady || state.scanning || state.searchOpen) return;

  const activeId = ++requestId;
  state.scanning = true;
  state.attempted = true;
  state.match = null;
  state.message = 'Reading question…';
  render();

  clearScanTimeout();
  timeoutHandle = window.setTimeout(() => {
    finishScan(activeId, null, 'The scan timed out. Keep the question steady and try again.');
  }, SCAN_TIMEOUT_MS);

  try {
    const match = await runOcrWithFallback((invert) =>
      ocr.recognizeVideoZone(videoEl, QUESTION_ZONE, invert)
    );
    finishScan(
      activeId,
      match,
      match
        ? ''
        : 'No matching question. Keep the full question in the green box and try again.'
    );
  } catch {
    finishScan(activeId, null, 'Could not read the question. Try scanning again.');
  }
}

async function scanUploadedFile(file: Blob): Promise<void> {
  if (!matcher || state.scanning) return;

  state.mode = 'scanner';
  state.searchOpen = false;
  const activeId = ++requestId;
  state.scanning = true;
  state.attempted = true;
  state.match = null;
  state.message = 'Reading question…';
  render();

  clearScanTimeout();
  timeoutHandle = window.setTimeout(() => {
    finishScan(activeId, null, 'The scan timed out. Try again with a clearer image.');
  }, SCAN_TIMEOUT_MS);

  try {
    const match = await runOcrWithFallback((invert) => ocr.recognizeImageFile(file, invert));
    finishScan(
      activeId,
      match,
      match
        ? ''
        : 'No matching question found in that image. Try cropping closer to the question.'
    );
  } catch {
    finishScan(activeId, null, 'Could not read the image. Try another screenshot.');
  }
}

function setSearchOpen(open: boolean, restoreFocus = false): void {
  state.searchOpen = open;
  render();
  if (open) {
    updateManualSearch();
    searchInput.focus();
  } else if (restoreFocus) {
    toggleSearchBtn.focus();
  }
}

function updateManualSearch(): void {
  searchResults.replaceChildren();
  if (!matcher) return;
  const results = matcher.search(searchInput.value);
  for (const q of results) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-result-item';
    btn.textContent = q.remark;
    btn.addEventListener('click', () => {
      state.attempted = true;
      state.match = { question: q, score: 1.0, strong: true };
      state.message = '';
      setSearchOpen(false, true);
    });
    li.append(btn);
    searchResults.append(li);
  }
}

// Event Listeners
allowCameraBtn.addEventListener('click', () => {
  void startCamera();
});

retryCameraBtn.addEventListener('click', () => {
  void startCamera();
});

scanBtn.addEventListener('click', () => {
  void startCameraScan();
});

zoomSlider.addEventListener('input', () => {
  void camera.setZoom(Number(zoomSlider.value));
});

const triggerUpload = () => fileInput.click();
uploadBtn.addEventListener('click', triggerUpload);
gateUploadBtn.addEventListener('click', triggerUpload);

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (file) {
    void scanUploadedFile(file);
  }
});

// Support pasting screenshots from clipboard (Ctrl+V)
window.addEventListener('paste', (event) => {
  const items = event.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        event.preventDefault();
        void scanUploadedFile(file);
      }
      break;
    }
  }
});

gateSearchBtn.addEventListener('click', () => {
  state.mode = 'scanner';
  setSearchOpen(true);
});

toggleSearchBtn.addEventListener('click', () => {
  setSearchOpen(!state.searchOpen);
});

closeSearchBtn.addEventListener('click', () => {
  setSearchOpen(false, true);
});

searchPanel.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.isComposing && state.searchOpen) {
    event.preventDefault();
    setSearchOpen(false, true);
  }
});

searchInput.addEventListener('input', updateManualSearch);

// Lifecycle cleanup matching Android onStop()
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.scanning) {
    finishScan(requestId, null, 'Scan paused. Tap Scan again when ready.');
  }
});

window.addEventListener('pagehide', () => {
  camera.stop();
  void ocr.terminate();
});

// Register Service Worker for offline PWA support
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Initial boot
render();
void loadQuestions();
