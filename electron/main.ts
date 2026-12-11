import { app, BrowserWindow, dialog, ipcMain, powerSaveBlocker, protocol, session } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SettingsStore } from './settings';
import { TelegramNotifier } from './telegram';
import { validateSettingsPatch } from './validation';
import { phrases } from './phraseCatalog';
import { formatAnalyticsCsv } from './analyticsData';

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const devServerUrl = !app.isPackaged && process.env.VITE_DEV_SERVER_URL === 'http://127.0.0.1:5173'
  ? process.env.VITE_DEV_SERVER_URL
  : undefined;
const rendererRoot = path.resolve(__dirname, '../dist-renderer');
const hasInstanceLock = app.requestSingleInstanceLock();
let mainWindow: BrowserWindow | null = null;
let blockerId: number | null = null;
let crashTimes: number[] = [];

function isTrustedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return devServerUrl
      ? parsed.origin === devServerUrl
      : parsed.protocol === 'app:' && parsed.hostname === 'local';
  } catch {
    return false;
  }
}

function validSender(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  return Boolean(event.senderFrame && event.senderFrame === event.sender.mainFrame && isTrustedUrl(event.senderFrame.url));
}

function guard<T extends unknown[], R>(handler: (...args: T) => Promise<R> | R): (event: Electron.IpcMainInvokeEvent, ...args: T) => Promise<R> {
  return async (event, ...args) => {
    if (!validSender(event)) throw new Error('Недопустимый источник запроса.');
    return handler(...args);
  };
}

function mime(file: string): string {
  const extension = path.extname(file).toLowerCase();
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.task': 'application/octet-stream',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
  };
  return types[extension] ?? 'application/octet-stream';
}

async function serveApp(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname !== 'local' || (request.method !== 'GET' && request.method !== 'HEAD')) {
    return new Response('Forbidden', { status: 403 });
  }
  let requestedPath: string;
  try {
    requestedPath = decodeURIComponent(url.pathname);
  } catch {
    return new Response('Bad path', { status: 400 });
  }
  const file = path.resolve(rendererRoot, `.${requestedPath === '/' ? '/index.html' : requestedPath}`);
  if (!file.startsWith(`${rendererRoot}${path.sep}`)) return new Response('Forbidden', { status: 403 });
  try {
    const contents = await readFile(file);
    const headers = new Headers({
      'Content-Type': mime(file),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    });
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(contents), { status: 200, headers });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

function createWindow(store: SettingsStore): void {
  mainWindow = new BrowserWindow({
    title: 'Gaze Assistant',
    fullscreen: store.getSettings().fullscreen,
    show: false,
    backgroundColor: '#08111f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  const window = mainWindow;
  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, destination) => {
    if (!isTrustedUrl(destination)) event.preventDefault();
  });
  window.webContents.on('render-process-gone', () => {
    const now = Date.now();
    crashTimes = crashTimes.filter((time) => now - time < 5 * 60_000);
    if (crashTimes.length < 2) {
      crashTimes.push(now);
      setTimeout(() => { if (!window.isDestroyed()) void window.reload(); }, 1000);
    } else if (!window.isDestroyed()) {
      void window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<html lang="ru"><body style="background:#08111f;color:white;font:32px Arial;padding:4rem"><h1>Ошибка приложения</h1><p>Автоматическое восстановление остановлено после повторного сбоя. Перезапустите Gaze Assistant.</p></body></html>'));
    }
  });
  window.on('closed', () => { if (mainWindow === window) mainWindow = null; });
  if (devServerUrl) void window.loadURL(devServerUrl);
  else void window.loadURL('app://local/index.html');
}

function setAutostart(enabled: boolean): void {
  if (process.platform !== 'win32' || !app.isPackaged) {
    if (enabled) throw new Error('Автозапуск доступен после установки Windows-версии.');
    return;
  }
  const launcher = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  app.setLoginItemSettings({ openAtLogin: enabled, path: launcher });
  if (app.getLoginItemSettings({ path: launcher }).openAtLogin !== enabled) {
    throw new Error('Windows не применила настройку автозапуска.');
  }
}

function registerIpc(store: SettingsStore): void {
  const notifier = new TelegramNotifier(store);
  ipcMain.handle('health', guard(() => ({ ok: true as const, version: app.getVersion() })));
  ipcMain.handle('settings:get', guard(() => store.getSettings()));
  ipcMain.handle('settings:save', guard(async (patch: unknown) => {
    const valid = validateSettingsPatch(patch);
    const previousAutostart = store.getSettings().autostart;
    if (valid.autostart !== undefined && valid.autostart !== previousAutostart) {
      setAutostart(valid.autostart);
    }
    try {
      const saved = await store.saveSettings(valid);
      if (valid.fullscreen !== undefined) mainWindow?.setFullScreen(valid.fullscreen);
      return saved;
    } catch (error) {
      if (valid.autostart !== undefined && valid.autostart !== previousAutostart) setAutostart(previousAutostart);
      throw error;
    }
  }));
  ipcMain.handle('calibration:save', guard((calibration: unknown) => store.saveCalibration(calibration)));
  ipcMain.handle('phrases:record', guard((id: unknown) => store.recordPhrase(id)));
  ipcMain.handle('phrases:clear-history', guard(() => store.clearPhraseHistory()));
  ipcMain.handle('words:remember', guard((words: unknown) => store.rememberWords(words)));
  ipcMain.handle('profiles:get', guard(() => store.getProfiles()));
  ipcMain.handle('profiles:create', guard((name: unknown) => store.createProfile(name)));
  ipcMain.handle('profiles:switch', guard((id: unknown) => store.switchProfile(id)));
  ipcMain.handle('profiles:delete', guard((id: unknown) => store.deleteProfile(id)));
  ipcMain.handle('analytics:save', guard((run: unknown) => store.saveAnalytics(run)));
  ipcMain.handle('analytics:export', guard(async () => {
    const { analytics } = store.getSettings();
    if (!mainWindow || !analytics.length) return false;
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: 'gaze-assistant-analytics.csv', filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (canceled || !filePath) return false;
    await writeFile(filePath, formatAnalyticsCsv(analytics), 'utf8');
    return true;
  }));
  ipcMain.handle('phrases:save', guard((phrases: unknown) => store.saveCustomPhrases(phrases)));
  ipcMain.handle('phrases:get', guard(() => [
    ...phrases.map((phrase) => phrase.text),
    ...store.getSettings().customPhrases,
  ]));
  ipcMain.handle('telegram:save', guard((input: unknown) => store.saveTelegram(input)));
  ipcMain.handle('telegram:test', guard(() => notifier.send('test')));
  ipcMain.handle('telegram:help', guard(() => notifier.send('help')));
  ipcMain.handle('window:fullscreen', guard(async (enabled: unknown) => {
    if (typeof enabled !== 'boolean') throw new Error('Неверное значение полноэкранного режима.');
    const saved = await store.saveSettings({ fullscreen: enabled });
    mainWindow?.setFullScreen(enabled);
    return saved;
  }));
  ipcMain.handle('window:autostart', guard(async (enabled: unknown) => {
    if (typeof enabled !== 'boolean') throw new Error('Неверное значение автозапуска.');
    const previousAutostart = store.getSettings().autostart;
    setAutostart(enabled);
    try {
      return await store.saveSettings({ autostart: enabled });
    } catch (error) {
      setAutostart(previousAutostart);
      throw error;
    }
  }));
  ipcMain.on('app:quit', (event) => { if (validSender(event)) app.quit(); });
}

if (!hasInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  void app.whenReady().then(async () => {
    protocol.handle('app', serveApp);
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const target = details.url;
      if (/^(https?|wss?):/iu.test(target)) {
        const allowed = devServerUrl !== undefined && (() => {
          try {
            const parsed = new URL(target);
            return parsed.hostname === '127.0.0.1' && parsed.port === '5173' &&
              (parsed.protocol === 'http:' || parsed.protocol === 'ws:');
          } catch {
            return false;
          }
        })();
        callback({ cancel: !allowed });
        return;
      }
      callback({ cancel: false });
    });
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(permission === 'media' && isTrustedUrl(contents.getURL()) && 'mediaTypes' in details &&
        details.mediaTypes?.includes('video') === true && details.mediaTypes?.includes('audio') !== true);
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) =>
      permission === 'media' && Boolean(contents) && isTrustedUrl(origin) &&
        (!details || !('mediaType' in details) || details.mediaType === 'video'));
    const store = new SettingsStore(app.getPath('userData'));
    await store.load();
    if (process.argv.includes('--show-gaze-cursor') && !store.getSettings().showGazeCursor) {
      await store.saveSettings({ showGazeCursor: true });
    }
    registerIpc(store);
    blockerId = powerSaveBlocker.start('prevent-display-sleep');
    createWindow(store);
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(store); });
  });
}

app.on('before-quit', () => {
  if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId);
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
