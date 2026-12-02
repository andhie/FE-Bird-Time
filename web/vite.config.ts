import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

function syncAssetsPlugin(): Plugin {
  const sync = () => {
    const publicDir = resolve(__dirname, 'public');
    mkdirSync(publicDir, { recursive: true });

    // Sync single source of truth questions.json from Android assets
    const questionsSrc = resolve(__dirname, '../app/src/main/assets/questions.json');
    if (existsSync(questionsSrc)) {
      copyFileSync(questionsSrc, resolve(publicDir, 'questions.json'));
    }

    // Sync app icons for PWA manifest
    const icon192Src = resolve(__dirname, '../app/src/main/res/mipmap-xxxhdpi/ic_launcher.png');
    if (existsSync(icon192Src)) {
      copyFileSync(icon192Src, resolve(publicDir, 'icon-192.png'));
    }

    const iconSrc = resolve(__dirname, '../app/src/main/ic_launcher-playstore.png');
    if (existsSync(iconSrc)) {
      copyFileSync(iconSrc, resolve(publicDir, 'icon-512.png'));
    }

    // Sync self-hosted Tesseract.js worker and core WASM builds
    const ocrDir = resolve(publicDir, 'ocr');
    const coreDir = resolve(ocrDir, 'core');
    mkdirSync(coreDir, { recursive: true });

    const workerSrc = resolve(__dirname, 'node_modules/tesseract.js/dist/worker.min.js');
    if (existsSync(workerSrc)) {
      copyFileSync(workerSrc, resolve(ocrDir, 'worker.min.js'));
    }

    const corePkgDir = resolve(__dirname, 'node_modules/tesseract.js-core');
    if (existsSync(corePkgDir)) {
      for (const file of readdirSync(corePkgDir)) {
        if (file.startsWith('tesseract-core') && (file.endsWith('.wasm') || file.endsWith('.wasm.js'))) {
          copyFileSync(resolve(corePkgDir, file), resolve(coreDir, file));
        }
      }
    }
  };

  return {
    name: 'sync-bird-time-assets',
    buildStart: sync,
    configureServer: sync,
  };
}

export default defineConfig({
  base: './',
  plugins: [syncAssetsPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
