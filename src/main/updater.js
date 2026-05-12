const { autoUpdater } = require('electron-updater');
const log = require('./logger');

autoUpdater.logger = log;
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.allowPrerelease = false;

function setupAutoUpdater(mainWindow) {
  if (process.env.NODE_ENV === 'development') {
    log.info('[updater] 개발 환경: 자동 업데이트 건너뜀');
    return;
  }

  if (process.mas) {
    log.info('[updater] Mac App Store 환경: 자동 업데이트 건너뜀');
    return;
  }

  autoUpdater.on('checking-for-update', () => {
    log.info('[updater] 업데이트 확인 중...');
  });

  autoUpdater.on('update-available', (info) => {
    log.info('[updater] 새 버전 발견:', info.version);
    mainWindow.webContents.send('update:available', info.version);
  });

  autoUpdater.on('update-not-available', () => {
    log.info('[updater] 최신 버전입니다.');
  });

  autoUpdater.on('update-downloaded', (info) => {
    log.info('[updater] 다운로드 완료:', info.version);
    mainWindow.webContents.send('update:downloaded', info.version);
  });

  // 오류는 로그에만 기록하고 사용자에게 다이얼로그를 표시하지 않음
  autoUpdater.on('error', (err) => {
    log.warn('[updater] 업데이트 확인 실패 (무시됨):', err.message);
  });

  // 5초 후에 확인 (앱 시작 직후 네트워크 오류 방지)
  setTimeout(() => {
    autoUpdater.checkForUpdatesAndNotify().catch((err) => {
      log.warn('[updater] checkForUpdates 실패 (무시됨):', err.message);
    });
  }, 5000);
}

function installUpdate() {
  autoUpdater.quitAndInstall();
}

module.exports = { setupAutoUpdater, installUpdate };
