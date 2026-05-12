const path = require('path');
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const log = require('./logger');
const { setupAutoUpdater, installUpdate } = require('./updater');
const { listArchive, extractArchive, extractSingleToTemp, isSupportedArchive } = require('./extract');
const { createZipArchive } = require('./compress');

let mainWindow = null;
let currentArchivePath = '';

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    minWidth: 760,
    minHeight: 520,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // electron-vite dev 모드: Vite 서버 URL 사용 / 프로덕션: 빌드 파일 사용
  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  log.info('[main] 윈도우 생성 완료');
}

function sendProgress(progress) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('archive:progress', progress);
  }
}

function sendResult(result) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('archive:result', result);
  }
}

app.whenReady().then(() => {
  log.info('[main] 앱 시작');
  createWindow();
  setupAutoUpdater(mainWindow);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  log.info('[main] 앱 종료');
  if (process.platform !== 'darwin') app.quit();
});

// ── IPC 핸들러 ────────────────────────────────────────────────────────────────

ipcMain.handle('archive:open-dialog', async () => {
  try {
    const result = await dialog.showOpenDialog({
      title: '압축 파일 열기',
      properties: ['openFile'],
      filters: [
        { name: '압축 파일', extensions: ['zip', '7z', 'rar'] },
        { name: '모든 파일', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };

    const filePath = result.filePaths[0];
    if (!isSupportedArchive(filePath)) return { success: false, message: '지원하지 않는 압축 파일 형식입니다.' };

    log.info('[main] 파일 열기:', filePath);
    const listed = await listArchive(filePath);
    currentArchivePath = filePath;
    return { success: true, data: listed };
  } catch (error) {
    log.error('[main] 파일 열기 실패:', error.message);
    return { success: false, message: error.message || '파일을 여는 중 오류가 발생했습니다.' };
  }
});

ipcMain.handle('archive:handle-drop', async (_event, droppedPaths = []) => {
  try {
    if (!Array.isArray(droppedPaths) || droppedPaths.length === 0) {
      return { success: false, message: '드롭된 파일이 없습니다.' };
    }
    const firstPath = droppedPaths[0];
    if (isSupportedArchive(firstPath)) {
      log.info('[main] 드롭 열기:', firstPath);
      const listed = await listArchive(firstPath);
      currentArchivePath = firstPath;
      return { success: true, mode: 'open', data: listed };
    }
    return { success: true, mode: 'compress', data: { inputPaths: droppedPaths } };
  } catch (error) {
    log.error('[main] 드롭 처리 실패:', error.message);
    return { success: false, message: error.message || '드롭 처리 중 오류가 발생했습니다.' };
  }
});

ipcMain.handle('archive:refresh-list', async () => {
  try {
    if (!currentArchivePath) return { success: false, message: '열린 압축 파일이 없습니다.' };
    const listed = await listArchive(currentArchivePath);
    return { success: true, data: listed };
  } catch (error) {
    log.error('[main] 목록 갱신 실패:', error.message);
    return { success: false, message: error.message || '목록 갱신 중 오류가 발생했습니다.' };
  }
});

ipcMain.handle('archive:select-output-dir', async () => {
  try {
    const result = await dialog.showOpenDialog({
      title: '출력 폴더 선택',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };
    return { success: true, outputDir: result.filePaths[0] };
  } catch (error) {
    log.error('[main] 폴더 선택 실패:', error.message);
    return { success: false, message: error.message || '폴더 선택 중 오류가 발생했습니다.' };
  }
});

ipcMain.handle('archive:extract', async (_event, payload = {}) => {
  try {
    const { archivePath, outputDir, selectedEntries = [] } = payload;
    if (!archivePath) return { success: false, message: '압축 파일 경로가 없습니다.' };

    log.info('[main] 압축 해제 시작:', archivePath);
    const result = await extractArchive(archivePath, outputDir, selectedEntries, (p) => sendProgress(p));
    log.info('[main] 압축 해제 완료:', result.outputDir);
    sendResult(result);
    return result;
  } catch (error) {
    log.error('[main] 압축 해제 실패:', error.message);
    const failed = { success: false, status: '실패', message: error.message || '압축 해제 중 오류가 발생했습니다.' };
    sendResult(failed);
    return failed;
  }
});

ipcMain.handle('archive:open-entry', async (_event, payload = {}) => {
  try {
    const { archivePath, entryPath } = payload;
    if (!archivePath || !entryPath) return { success: false, message: '열기 대상 정보가 올바르지 않습니다.' };

    const extracted = await extractSingleToTemp(archivePath, entryPath);
    await shell.openPath(extracted.extractedPath);
    return { success: true, extractedPath: extracted.extractedPath };
  } catch (error) {
    log.error('[main] 파일 미리보기 실패:', error.message);
    return { success: false, message: error.message || '파일 열기 중 오류가 발생했습니다.' };
  }
});

ipcMain.handle('archive:select-inputs', async () => {
  try {
    const result = await dialog.showOpenDialog({
      title: '압축할 파일/폴더 선택',
      properties: ['openFile', 'openDirectory', 'multiSelections'],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };
    return { success: true, inputPaths: result.filePaths };
  } catch (error) {
    log.error('[main] 파일 선택 실패:', error.message);
    return { success: false, message: error.message || '파일 선택 중 오류가 발생했습니다.' };
  }
});

ipcMain.handle('archive:create-zip', async (_event, payload = {}) => {
  try {
    log.info('[main] ZIP 생성 시작');
    const result = await createZipArchive(payload);
    log.info('[main] ZIP 생성 완료:', result.outputPath);
    sendResult(result);
    return result;
  } catch (error) {
    log.error('[main] ZIP 생성 실패:', error.message);
    const failed = { success: false, status: '실패', message: error.message || 'ZIP 생성 중 오류가 발생했습니다.' };
    sendResult(failed);
    return failed;
  }
});

ipcMain.handle('update:install', () => {
  log.info('[main] 업데이트 설치 및 재시작');
  installUpdate();
});
