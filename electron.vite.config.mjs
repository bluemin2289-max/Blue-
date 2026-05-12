import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index:    'src/main/index.js',
          logger:   'src/main/logger.js',
          updater:  'src/main/updater.js',
          extract:  'src/main/extract.js',
          compress: 'src/main/compress.js',
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {},
});
