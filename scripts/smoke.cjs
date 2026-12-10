// Isolated end-to-end smoke check. Run `node scripts/smoke.cjs --production` or `--dev`.
// The Chromium fake camera keeps this check away from the user's real webcam.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const outputRoot = path.join(root, '.smoke');
const mode = process.argv.includes('--dev') ? 'dev' : 'production';
const exeFlagIndex = process.argv.indexOf('--exe');
const executableArgument = process.argv.find((argument) => argument.startsWith('--exe='))?.slice('--exe='.length)
  || (exeFlagIndex >= 0 ? process.argv[exeFlagIndex + 1] : undefined);
const packagedExecutable = executableArgument ? path.resolve(executableArgument) : null;
const cameraFileIndex = process.argv.indexOf('--camera-file');
const cameraFileArgument = process.argv.find((argument) => argument.startsWith('--camera-file='))?.slice('--camera-file='.length)
  || (cameraFileIndex >= 0 ? process.argv[cameraFileIndex + 1] : undefined);
const cameraFile = cameraFileArgument ? path.resolve(cameraFileArgument) : null;
const expectedFacesIndex = process.argv.indexOf('--expected-faces');
const expectedFacesArgument = process.argv.find((argument) => argument.startsWith('--expected-faces='))?.slice('--expected-faces='.length)
  || (expectedFacesIndex >= 0 ? process.argv[expectedFacesIndex + 1] : undefined);
const expectedFaces = expectedFacesArgument === undefined ? null : Number(expectedFacesArgument);
const gazeCheck = process.argv.includes('--gaze-check');
const trackingOnly = gazeCheck || process.argv.includes('--tracking-only');
const runPath = path.join(outputRoot, `run-${new Date().toISOString().replace(/[:.]/g, '-')}`);
const userData = path.join(runPath, 'userData');
const snapshots = path.join(runPath, 'screenshots');
const electronExecutable = require('electron');

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitFor(check, description, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ''}`);
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response.json();
}

class DevTools {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') {
        this.errors.push(message.params.exceptionDetails.text);
      } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
        const entry = message.params.entry.text;
        if (!entry.startsWith('INFO: Created TensorFlow Lite XNNPACK delegate for CPU.')) this.errors.push(entry);
      }
    });
  }

  call(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, 15_000);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    }
    return response.result.value;
  }

  async screenshot(name) {
    const result = await this.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const destination = path.join(snapshots, `${name}.png`);
    fs.writeFileSync(destination, Buffer.from(result.data, 'base64'));
    return destination;
  }

  close() {
    this.socket.close();
  }
}

async function connectDevTools(webSocketDebuggerUrl) {
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const client = new DevTools(socket);
  await client.call('Runtime.enable');
  await client.call('Page.enable');
  await client.call('Log.enable');
  return client;
}

async function click(client, id) {
  const clicked = await client.evaluate(`(() => { const button = document.querySelector('[data-gaze-id=${JSON.stringify(id)}]'); if (!button || button.disabled) return false; button.click(); return true; })()`);
  assert.equal(clicked, true, `button ${id} was unavailable`);
  await delay(80);
}

async function visibleText(client) {
  return client.evaluate('document.body.innerText');
}

// Run only in the test renderer. Keep the live MediaPipe worker and its frame timings.
// Steer its iris landmarks after inference to exercise the app with repeatable fixations.
function instrumentFixations() {
  const input = window.testFixation = {
    target: 'calibration', condition: 'normal', missFirstCheck: true, points: [], clicks: [],
  };
  let lastTarget = { x: 0.5, y: 0.5 };
  document.addEventListener('click', (event) => {
    const id = event.target.closest('button[data-gaze-id]')?.dataset.gazeId;
    if (id) input.clicks.push(id);
  }, true);
  window.Worker = class extends Worker {
    constructor(url, options) {
      super(url, options);
      if (!String(url).includes('faceWorker')) return;
      this.addEventListener('message', ({ data }) => {
        if (data.type !== 'frame' || data.frame.faceCount !== 1) return;
        if (input.condition === 'no-face') {
          data.frame.faceCount = 0;
          data.frame.landmarks = [];
          return;
        }
        if (input.target === 'calibration') {
          const dot = document.querySelector('.calibration-dot');
          if (dot) {
            lastTarget = { x: parseFloat(dot.style.left) / 100, y: parseFloat(dot.style.top) / 100 };
            const key = `${lastTarget.x},${lastTarget.y}`;
            if (key !== input.points.at(-1)) input.points.push(key);
          }
        } else {
          const button = document.querySelector(`button[data-gaze-id="${input.target}"]`);
          if (!button?.getClientRects().length) return;
          const bounds = button.getBoundingClientRect();
          lastTarget = { x: (bounds.left + bounds.width / 2) / innerWidth, y: (bounds.top + bounds.height / 2) / innerHeight };
        }
        const face = data.frame.landmarks[0];
        const validating = document.querySelector('.calibration-info h1')?.textContent === 'Проверка точности';
        const aimX = lastTarget.x + (validating && input.missFirstCheck && lastTarget.x < 0.5 ? 0.18 : 0);
        const aspect = data.frame.imageAspectRatio;
        for (const [outer, inner, upper, lower, iris] of [
          [33, 133, 159, 145, 468], [263, 362, 386, 374, 473],
        ]) {
          const [left, right] = [face[outer], face[inner]].sort((a, b) => a.x - b.x);
          const dx = right.x - left.x;
          const dy = (right.y - left.y) / aspect;
          if (input.condition === 'blink') {
            face[lower] = { ...face[upper] };
          } else if (validating) {
            const lidShift = dx * aspect * 0.04;
            face[upper].y += lidShift;
            face[lower].y += lidShift;
          }
          const along = 0.5 - 0.24 * (aimX - 0.5);
          const across = 0.10 * (lastTarget.y - 0.5);
          const x = left.x + dx * along - dy * across;
          const y = left.y + (dy * along + dx * across) * aspect;
          for (let index = iris; index < iris + 5; index += 1) {
            face[index].x = x;
            face[index].y = y;
          }
        }
      });
    }
  };
}

async function checkGazeIntegration(client) {
  await client.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${instrumentFixations})()` });
  await client.call('Page.reload');
  await client.call('Page.bringToFront');
  await client.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  const progress = 'Number(document.querySelector(".calibration-dot")?.style.getPropertyValue("--progress"))';
  await waitFor(() => client.evaluate(`${progress} >= 0.3`), 'calibration acquisition');
  await client.screenshot('calibration');
  await client.evaluate('window.testFixation.condition = "no-face"');
  await waitFor(() => client.evaluate('document.querySelector(".calibration-info p")?.textContent === "Лицо не найдено"'),
    'calibration stops when the face is lost');
  assert.equal(await client.evaluate(progress), 0);
  await client.evaluate('window.testFixation.condition = "normal"');
  const missed = 'document.querySelector(".calibration-info p")?.textContent.startsWith("Повторяем эту точку.")';
  await waitFor(() => client.evaluate(missed), 'the missed check repeats in place', 45_000);
  await waitFor(() => client.evaluate('document.querySelector(".calibration-info small")?.textContent.startsWith("Автоповтор")'),
    'two misses explain the error and offer an automatic retry');
  assert.match(await client.evaluate('document.querySelector(".calibration-info p").textContent'), /пкс по горизонтали/u);
  await client.screenshot('calibration-retry');
  await client.evaluate('window.testFixation.points = []');
  await waitFor(() => client.evaluate('document.querySelector(".calibration-dot")?.style.left === "50%"'),
    'automatic retry returns to the center point without a click');
  await waitFor(() => client.evaluate('document.querySelector(".calibration-info p")?.textContent.startsWith("Повторяем эту точку.")'),
    'the missed check repeats in place', 45_000);
  assert.equal(await client.evaluate('document.querySelector(".calibration-dot").style.left'), '25%');
  await client.evaluate('window.testFixation.missFirstCheck = false');
  await waitFor(() => client.evaluate('document.querySelector("[data-gaze-id=home-phrase-0]")?.getClientRects().length'),
    'calibration completed and communication board opened', 45_000);
  const fitted = await client.evaluate('window.gaze.getSettings().then((settings) => settings.calibration)');
  assert.ok(fitted, 'calibration was not saved via IPC');
  assert.equal(fitted.version, 2);
  assert.ok(fitted.validationError <= 0.085, `holdout error: ${fitted.validationError}`);
  assert.equal((await client.evaluate('window.testFixation.points')).length, 7, 'expected five measurements and two holdouts');
  await delay(1800);
  assert.deepEqual(await client.evaluate('window.testFixation.clicks'), [], 'calibration fixation activated a button on the board');

  await client.evaluate('window.testFixation.target = "home-phrase-0"');
  const dwell = 'Number(document.querySelector("[data-gaze-id=home-phrase-0]")?.style.getPropertyValue("--dwell"))';
  await waitFor(() => client.evaluate(`${dwell} >= 0.3`), 'visible dwell progress');
  await client.screenshot('dwell');
  await client.evaluate('window.testFixation.condition = "blink"');
  await waitFor(() => client.evaluate(`${dwell} === 0 && !document.querySelector(".gaze-cursor")`), 'blink clears dwell progress');
  assert.deepEqual(await client.evaluate('window.testFixation.clicks'), []);
  await client.evaluate('window.testFixation.condition = "normal"');
  await waitFor(() => client.evaluate('window.testFixation.clicks.includes("home-phrase-0")'), 'gaze activates the phrase button');
  assert.equal(await client.evaluate('document.querySelector(".aac-last strong").textContent'), 'Да');
  await delay(1800);
  assert.deepEqual(await client.evaluate('window.testFixation.clicks'), ['home-phrase-0'], 'held gaze repeated the activation');

  await client.evaluate('window.testFixation.target = "home-phrase-1"');
  await waitFor(() => client.evaluate('window.testFixation.clicks.includes("home-phrase-1")'), 'gaze selects a different button');
  assert.equal(await client.evaluate('document.querySelector(".aac-last strong").textContent'), 'Нет');
  await client.call('Page.reload');
  await waitFor(() => client.evaluate('document.querySelector("[data-gaze-id=home-phrase-0]")?.getClientRects().length'),
    'saved calibration opens the board on reload');
  assert.deepEqual(await client.evaluate('window.gaze.getSettings().then((settings) => settings.calibration)'), fitted);
  process.stdout.write(`Gaze integration: 5 + 2 targets, targeted retry, automatic restart after failure, holdout error ${fitted.validationError.toFixed(4)}, face loss, blink, two dwell selections, no repeat, profile restored\n`);
}

async function inspectLayout(client) {
  for (const [width, height] of [[1024, 600], [1366, 768]]) {
    await client.call('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    });
    for (const [screen, buttonId] of [['home', 'nav-home'], ['categories', 'nav-categories'],
      ['phrases', 'category-0'],
      ['settings-access', 'nav-settings'], ['settings-speech', 'settings-tab-speech'],
      ['settings-telegram', 'settings-tab-telegram'], ['settings-phrases', 'settings-tab-phrases']]) {
      if (screen === 'settings-access') await click(client, 'nav-home');
      await click(client, buttonId);
      const layout = await client.evaluate(`(() => {
        const shell = document.querySelector('.aac-shell');
        const buttons = Array.from(shell.querySelectorAll('button[data-gaze-id]')).filter((button) =>
          button.getClientRects().length && getComputedStyle(button).visibility === 'visible');
        const offscreen = buttons.filter((button) => {
          const rect = button.getBoundingClientRect();
          return rect.left < -1 || rect.top < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1;
        }).map((button) => button.dataset.gazeId);
        const clipped = buttons.filter((button) => {
          const rect = button.getBoundingClientRect();
          const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          return !button.contains(top);
        }).map((button) => button.dataset.gazeId);
        const body = document.querySelector('.aac-settings-body');
        return { viewport: [innerWidth, innerHeight], buttons: buttons.length, offscreen, clipped,
          documentScroll: document.documentElement.scrollHeight > innerHeight + 1,
          settingsScroll: Boolean(body && body.scrollHeight > body.clientHeight + 1) };
      })()`);
      process.stdout.write(`Layout ${screen} ${width}x${height}: ${JSON.stringify(layout)}\n`);
      if (screen === 'home' || screen === 'categories' || screen === 'phrases') {
        assert.deepEqual(layout.offscreen, [], `${screen} gaze controls clipped at ${width}x${height}`);
        assert.deepEqual(layout.clipped, [], `${screen} gaze controls covered at ${width}x${height}`);
        assert.equal(layout.documentScroll, false, `${screen} document scroll at ${width}x${height}`);
      }
    }
    await click(client, 'nav-home');
  }
  await client.call('Emulation.clearDeviceMetricsOverride');
}

async function main() {
  assert.ok(mode === 'dev' || mode === 'production');
  assert.ok(expectedFaces === null || (Number.isInteger(expectedFaces) && expectedFaces >= 0 && expectedFaces <= 2));
  if (gazeCheck) assert.ok(cameraFile && expectedFaces === 1, '--gaze-check requires --camera-file and --expected-faces 1');
  if (cameraFile) {
    assert.ok(fs.existsSync(cameraFile), `virtual camera file missing: ${cameraFile}`);
    assert.match(fs.readFileSync(cameraFile).subarray(0, 80).toString('ascii'), /^YUV4MPEG2 W\d+ H\d+ F\d+:\d+/);
  }
  if (mode === 'production') {
    if (packagedExecutable) assert.ok(fs.existsSync(packagedExecutable), `packaged EXE missing: ${packagedExecutable}`);
    else {
      assert.ok(fs.existsSync(path.join(root, 'dist-renderer', 'index.html')), 'build renderer first');
      assert.ok(fs.existsSync(path.join(root, 'dist-electron', 'main.js')), 'build Electron first');
    }
  }
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(snapshots, { recursive: true });
  const cdpPort = await freePort();
  let vite;
  let electron;
  let client;
  let electronLog = '';
  try {
    if (mode === 'dev') {
      vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', '5173', '--strictPort'], {
        cwd: root,
        stdio: 'pipe',
        windowsHide: true,
      });
      vite.stdout.on('data', (chunk) => process.stdout.write(chunk));
      vite.stderr.on('data', (chunk) => process.stderr.write(chunk));
      await waitFor(async () => (await fetch('http://127.0.0.1:5173/', { signal: AbortSignal.timeout(1_000) })).ok, 'Vite server');
    }
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    if (mode === 'dev') env.VITE_DEV_SERVER_URL = 'http://127.0.0.1:5173';
    else delete env.VITE_DEV_SERVER_URL;
    electron = spawn(packagedExecutable || electronExecutable, [
      ...(packagedExecutable ? [] : ['.']),
      `--user-data-dir=${userData}`,
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${cdpPort}`,
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      ...(cameraFile ? [`--use-file-for-fake-video-capture=${cameraFile}`] : []),
      '--disable-background-timer-throttling',
    ], { cwd: root, env, stdio: 'pipe', windowsHide: true });
    electron.stdout.on('data', (chunk) => { electronLog += chunk; });
    electron.stderr.on('data', (chunk) => { electronLog += chunk; });
    const page = await waitFor(async () => {
      const targets = await getJson(`http://127.0.0.1:${cdpPort}/json/list`);
      return targets.find((target) => target.type === 'page' && target.url.startsWith(mode === 'dev' ? 'http://127.0.0.1:5173' : 'app://local/'));
    }, 'Electron renderer');
    client = await connectDevTools(page.webSocketDebuggerUrl);
    const health = await waitFor(() => client.evaluate('window.gaze?.getHealth()'), 'preload health IPC');
    assert.equal(health.ok, true);
    const settings = await client.evaluate('window.gaze.getSettings()');
    assert.equal(settings.telegram.configured, false, 'smoke data directory unexpectedly contains Telegram credentials');
    const origin = await client.evaluate('location.origin');
    assert.equal(origin, mode === 'dev' ? 'http://127.0.0.1:5173' : 'app://local');
    process.stdout.write(`Electron ${mode} renderer loaded at ${origin}\n`);

    await waitFor(() => client.evaluate('document.body.innerText.length > 0'), 'application UI');
    await client.screenshot('initial');
    await waitFor(() => client.evaluate('Boolean(document.querySelector(\'[data-gaze-id="station-board"]\'))'), 'camera check');
    await click(client, 'station-diagnostics');
    await waitFor(async () => {
      const readings = await client.evaluate('Array.from(document.querySelectorAll(".readings dd")).map((node) => node.textContent)');
      return readings?.[0] && !readings[0].startsWith('—') && readings[5] === 'Готова';
    }, 'local MediaPipe inference', 60_000);
    if (expectedFaces !== null) {
      const observed = await waitFor(async () => {
        const state = await client.evaluate(`(() => {
          const values = Array.from(document.querySelectorAll('.readings dd')).map((node) => node.textContent.trim());
          const canvas = document.querySelector('.tracking-overlay');
          const context = canvas?.getContext('2d');
          const pixels = context?.getImageData(0, 0, canvas.width, canvas.height).data;
          let visibleLandmarkPixels = 0;
          if (pixels) for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) visibleLandmarkPixels += 1;
          return { faceCount: Number(values[1]), brightness: Number(values[2].replace('%', '')),
            confidence: Number(values[3].replace('%', '')), visibleLandmarkPixels,
            status: document.querySelector('.station-status')?.textContent.trim(),
            cursor: Boolean(document.querySelector('.gaze-cursor')) };
        })()`);
        return state.faceCount === expectedFaces && state.brightness >= 10 &&
          (expectedFaces === 1 ? state.confidence >= 58 && state.visibleLandmarkPixels > 0 :
            state.visibleLandmarkPixels === 0 && !state.cursor) && state;
      }, `${expectedFaces} real face(s) and tracking quality`, 60_000);
      process.stdout.write(`Face fixture: ${JSON.stringify(observed)}\n`);
    }
    await client.screenshot('diagnostics');
    if (trackingOnly) {
      if (gazeCheck) await checkGazeIntegration(client);
      assert.deepEqual(client.errors, [], `renderer errors: ${client.errors.join(' | ')}`);
      process.stdout.write(`PASS: tracking checks\nScreenshots: ${snapshots}\n`);
      return;
    }
    await click(client, 'station-board');
    await waitFor(() => client.evaluate('Boolean(document.querySelector(\'[data-gaze-id="home-help"]\'))'), 'communication board', 30_000);
    await client.screenshot('board');
    if (process.argv.includes('--layout-check')) await inspectLayout(client);
    await click(client, 'home-phrase-0');
    assert.match(await visibleText(client), /Да/);
    await click(client, 'home-help');
    assert.match(await visibleText(client), /Позвать помощь\?/);
    await click(client, 'help-cancel');
    assert.ok(await client.evaluate('Boolean(document.querySelector(\'[data-gaze-id="home-help"]\'))'));
    await click(client, 'home-help');
    await click(client, 'help-confirm');
    await waitFor(async () => (await visibleText(client)).includes('Telegram не настроен'), 'unconfigured Telegram result');
    await click(client, 'nav-settings');
    await click(client, 'settings-tab-access');
    await click(client, 'diagnostics');
    await waitFor(async () => /FPS|кадр|лиц/i.test(await visibleText(client)), 'diagnostics');
    assert.deepEqual(client.errors, [], `renderer errors: ${client.errors.join(' | ')}`);
    process.stdout.write('PASS: preload, offline renderer, board, phrase, help cancellation, unconfigured Telegram, diagnostics\n');
    process.stdout.write(`Screenshots: ${snapshots}\n`);
  } catch (error) {
    if (client) {
      try { await client.screenshot('failure'); } catch { /* Browser may have exited. */ }
    }
    process.stderr.write(`${error.stack || error}\n`);
    process.stderr.write(`Electron log: ${electronLog.slice(-4_000)}\n`);
    process.exitCode = 1;
  } finally {
    if (client) {
      // Ask the app to shut down so the camera, worker and background process can close.
      try { await client.evaluate('window.gaze.quit()'); } catch { /* Window may close before CDP responds. */ }
      client.close();
    }
    if (electron && electron.exitCode === null) {
      await Promise.race([new Promise((resolve) => electron.once('exit', resolve)), delay(2_000)]);
      if (electron.exitCode === null) electron.kill();
    }
    vite?.kill();
  }
}

void main();
