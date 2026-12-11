// Isolated end-to-end smoke check. Add --aac-check to --production or --dev for the AAC suite.
// The Chromium fake camera keeps this check away from the user's real webcam.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { checkAac, probeLocalSpeech } = require('./check-aac.cjs');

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
const aacCheck = process.argv.includes('--aac-check');
const universityCheck = process.argv.includes('--university-check');
const universityOnly = process.argv.includes('--university-only');
const stabilizationCheck = process.argv.includes('--stability-check');
const trackingOnly = gazeCheck || universityOnly || process.argv.includes('--tracking-only');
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
    this.blockedTelemetry = 0;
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
        const { text, url } = message.params.entry;
        const telemetry = 'https://odml.pa.googleapis.com/v1/log';
        if ((url === telemetry || text.includes(telemetry)) && /Content Security Policy|ERR_BLOCKED_BY_CLIENT/u.test(text)) {
          this.blockedTelemetry += 1;
        } else if (!text.startsWith('INFO: Created TensorFlow Lite XNNPACK delegate for CPU.')) this.errors.push(text);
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

async function click(client, id, mouse = false) {
  if (mouse) {
    const center = await client.evaluate(`(() => {
      const button = document.querySelector('[data-gaze-id=${JSON.stringify(id)}]');
      if (!button || button.disabled || !button.getClientRects().length) return null;
      const bounds = button.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    })()`);
    assert.ok(center, `button ${id} was unavailable`);
    await client.call('Input.dispatchMouseEvent', { ...center, type: 'mousePressed', button: 'left', clickCount: 1 });
    await client.call('Input.dispatchMouseEvent', { ...center, type: 'mouseReleased', button: 'left', clickCount: 1 });
    await delay(80);
    return;
  }
  const clicked = await client.evaluate(`(() => { const button = document.querySelector('[data-gaze-id=${JSON.stringify(id)}]'); if (!button || button.disabled) return false; button.click(); return true; })()`);
  assert.equal(clicked, true, `button ${id} was unavailable`);
  await delay(80);
}

async function visibleText(client) {
  return client.evaluate('document.body.innerText');
}

const visibleButton = (id) => `Boolean(document.querySelector('[data-gaze-id=${JSON.stringify(id)}]')?.getClientRects().length)`;

async function finishTutorial(client) {
  await waitFor(() => client.evaluate(`${visibleButton('tutorial-done')} || ${visibleButton('home-help')}`), 'tutorial or communication board');
  if (await client.evaluate(visibleButton('tutorial-done'))) {
    await click(client, 'tutorial-practice', true);
    assert.match(await visibleText(client), /Выбор сработал/u);
    await client.screenshot('tutorial');
    await click(client, 'tutorial-done', true);
    await waitFor(() => client.evaluate('window.gaze.getSettings().then((settings) => settings.tutorialSeen)'), 'tutorial completion is persisted');
  }
}

async function checkUniversity(client) {
  await client.evaluate('window.testFixation.missFirstCheck = false');
  const ipc = (method, ...args) => client.evaluate(`window.gaze.${method}(...${JSON.stringify(args)})`);
  const fixtureTarget = (id) => client.evaluate(`window.testFixation.target = ${JSON.stringify(id)}`);
  const show = (id, timeoutMs) => waitFor(() => client.evaluate(visibleButton(id)), `visible ${id}`, timeoutMs);
  const layout = async (name) => {
    const inaccessible = await client.evaluate(`Array.from(document.querySelectorAll('button[data-gaze-id]:enabled')).filter((b) => {
      if (!b.getClientRects().length || getComputedStyle(b).visibility !== 'visible') return false;
      const r = b.getBoundingClientRect();
      return r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 ||
        !b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }).map((b) => b.dataset.gazeId)`);
    assert.deepEqual(inaccessible, [], `${name} inaccessible buttons`);
    await client.screenshot(name);
  };
  await client.evaluate('window.testFixation.condition = "no-face"');
  await client.call('Emulation.setDeviceMetricsOverride', { width: 820, height: 520, deviceScaleFactor: 1, mobile: false });
  await click(client, 'nav-tools', true);
  await click(client, 'tool-keyboard', true);
  await layout('keyboard-direct-compact');
  await click(client, 'keyboard-char-1055', true);
  await click(client, 'keyboard-char-1056', true);
  await click(client, 'keyboard-prediction-0', true);
  const keyboardText = await client.evaluate('document.querySelector(".gaze-keyboard textarea").value');
  assert.match(keyboardText, /^пр.+ $/u);
  await click(client, 'keyboard-speak', true);
  await waitFor(async () => (await ipc('getSettings')).wordHistory.includes(keyboardText.trim()), 'keyboard word history saved');
  await click(client, 'tool-pause', true);
  await click(client, 'resume-gaze', true);
  assert.equal(await client.evaluate('document.querySelector(".gaze-keyboard textarea").value'), keyboardText);
  await click(client, 'keyboard-clear', true);
  assert.equal(await client.evaluate('document.querySelector(".gaze-keyboard textarea").value'), keyboardText);
  await click(client, 'keyboard-clear', true);
  assert.equal(await client.evaluate('document.querySelector(".gaze-keyboard textarea").value'), '');
  await click(client, 'keyboard-back', true);
  await click(client, 'tool-medical', true);
  await click(client, 'medical-location-head', true);
  await click(client, 'medical-severity-severe', true);
  await click(client, 'medical-request-doctor', true);
  const message = await client.evaluate('document.querySelector(".medical-review strong").textContent');
  assert.match(message, /голов/iu);
  assert.match(message, /врач/iu);
  await click(client, 'medical-speak', true);
  await layout('medical-compact');
  await click(client, 'medical-back', true);
  await click(client, 'tool-home', true);
  await click(client, 'nav-settings', true);
  await click(client, 'theme-toggle', true);
  await waitFor(() => client.evaluate('document.documentElement.dataset.theme === "dark"'), 'dark theme applied');
  await click(client, 'change-mode', true);
  await click(client, 'mode-low', true);
  await click(client, 'nav-tools', true);
  await click(client, 'tool-keyboard', true);
  await click(client, 'keyboard-group-0', true);
  assert.equal(await client.evaluate('document.querySelectorAll(".keyboard-grid--low button").length'), 4);
  await layout('keyboard-large-dark-compact');
  await click(client, 'keyboard-back', true);
  await click(client, 'keyboard-back', true);
  await click(client, 'tool-profiles', true);
  await click(client, 'profile-create', true);
  await show('tutorial-done');
  assert.deepEqual((await ipc('getSettings')).wordHistory, []);
  assert.equal((await ipc('getSettings')).calibration, null);
  const newProfile = (await ipc('getProfiles')).activeId;
  await finishTutorial(client);
  await click(client, 'nav-tools', true);
  await click(client, 'tool-profiles', true);
  await click(client, 'profile-switch-default', true);
  await show('home-help');
  assert.equal((await ipc('getSettings')).gazeMode, 'low');
  assert.equal((await ipc('getSettings')).theme, 'dark');
  assert.ok((await ipc('getSettings')).wordHistory.includes(keyboardText.trim()));
  await click(client, 'nav-tools', true);
  await click(client, 'tool-profiles', true);
  await click(client, `profile-delete-${newProfile}`, true);
  await click(client, `profile-confirm-${newProfile}`, true);
  await waitFor(async () => (await ipc('getProfiles')).profiles.length === 1, 'profile deletion');
  await click(client, 'tool-back', true);
  await click(client, 'tool-home', true);
  await click(client, 'nav-settings', true);
  await click(client, 'change-mode', true);
  await click(client, 'mode-high', true);
  await client.call('Emulation.clearDeviceMetricsOverride');
  await fixtureTarget('calibration');
  await client.evaluate('window.testFixation.condition = "normal"');
  await click(client, 'nav-settings', true);
  await click(client, 'settings-tab-tracking', true);
  await click(client, 'recalibrate', true);
  await client.evaluate('window.testFixation.points = []');
  await click(client, 'calibration-nine', true);
  await show('mode-high', 120_000);
  assert.equal((await client.evaluate('window.testFixation.points')).length, 11, 'nine measurement targets and two checks');
  await click(client, 'mode-high', true);
  await click(client, 'nav-settings', true);
  await click(client, 'settings-tab-tracking', true);
  await click(client, 'recalibrate', true);
  await client.evaluate('window.testFixation.points = []');
  await click(client, 'calibration-quick', true);
  await show('mode-high', 60_000);
  assert.equal((await client.evaluate('window.testFixation.points')).length, 3, 'quick correction target and two checks');
  await click(client, 'mode-high', true);
  await click(client, 'nav-tools', true);
  await click(client, 'tool-keyboard', true);
  await fixtureTarget('keyboard-char-1055');
  await waitFor(() => client.evaluate('document.querySelector(".gaze-keyboard textarea")?.value === "п"'), 'keyboard letter chosen by dwell');
  await delay(1500);
  assert.equal(await client.evaluate('document.querySelector(".gaze-keyboard textarea").value'), 'п', 'held gaze repeated a keyboard letter');
  await fixtureTarget('keyboard-char-1056');
  await waitFor(() => client.evaluate('document.querySelector(".gaze-keyboard textarea")?.value === "пр"'), 'next letter chosen by dwell');
  await fixtureTarget('calibration');
  await click(client, 'keyboard-back', true);
  await click(client, 'tool-analytics', true);
  await show('analytics-start');
  for (const startId of ['analytics-start', 'analytics-next']) {
    await waitFor(() => client.evaluate(`document.querySelector('[data-gaze-id=${JSON.stringify(startId)}]')?.disabled === false`), `ready ${startId}`);
    await click(client, startId, true);
    let previousTarget = '';
    for (let index = 0; index < 8; index++) {
      const target = await waitFor(async () => {
        const id = await client.evaluate('document.querySelector(".analytics-target--active")?.dataset.gazeId');
        return id && id !== previousTarget && id;
      }, `highlight ${index + 1}`);
      if (index === 0) {
        await click(client, target, true);
        assert.equal(await client.evaluate('document.querySelector(".analytics-target--active")?.dataset.gazeId'), target,
          'mouse selection must not contribute to gaze results');
        await layout(`analytics-${startId}-trial`);
      }
      await fixtureTarget(target);
      previousTarget = target;
    }
    await waitFor(() => client.evaluate('!document.querySelector(".analytics-target--active")'), 'recorded run ends');
    await fixtureTarget('calibration');
  }
  const analytics = await waitFor(async () => {
    const values = (await ipc('getSettings')).analytics;
    return values.length === 2 && values;
  }, 'paired results persisted');
  assert.notEqual(analytics[0].algorithm, analytics[1].algorithm);
  assert.deepEqual(analytics[0].targetSequence, analytics[1].targetSequence);
  assert.deepEqual(analytics[0].configuration, analytics[1].configuration);
  for (const run of analytics) {
    assert.ok(run.readings.some(({ valid, fps }) => valid && fps > 0));
    assert.ok(run.attempts.every(({ missed, elapsedMs }) => !missed && elapsedMs >= run.configuration.dwellMs - 80));
    assert.ok(run.attempts.some(({ measurements }) => measurements?.jitterPx != null &&
      measurements.meanErrorPx != null && measurements.fixationMs != null), 'measured unsnapped fixation statistics');
  }
  await layout('analytics-comparison');
  await client.call('Page.reload');
  await show('home-help');
  assert.deepEqual((await ipc('getSettings')).analytics, analytics);
  process.stdout.write('PASS: keyboard input and learning, compact targets, medical message, tutorial, theme and profiles, 9-point and quick calibration, paired gaze results with live frame readings and restart persistence\n');
}

// Run only in the test renderer. Keep the live MediaPipe worker and its frame timings.
// Steer its iris landmarks after inference to exercise the app with repeatable fixations.
function instrumentFixations() {
  const input = window.testFixation = {
    target: 'calibration', condition: 'normal', missFirstCheck: true, points: [], clicks: [],
  };
  let lastTarget = { x: 0.5, y: 0.5 };
  let jitterSign = 1;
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
        if (input.condition === 'jitter') jitterSign *= -1;
        const jitter = input.condition === 'jitter' ? 0.075 + jitterSign * 0.036 : 0;
        const aimX = lastTarget.x + jitter + (validating && input.missFirstCheck && lastTarget.x < 0.5 ? 0.18 : 0);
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
  await waitFor(() => client.evaluate('document.querySelector("[data-gaze-id=mode-high]")?.getClientRects().length'),
    'calibration presents a gaze mode recommendation', 45_000);
  const currentMode = await client.evaluate('window.gaze.getSettings().then((settings) => settings.gazeMode)');
  assert.match(await client.evaluate(`document.querySelector("[data-gaze-id=mode-${currentMode}]").innerText`), /Рекомендуется/u);
  await click(client, 'mode-high');
  await finishTutorial(client);
  await client.evaluate('window.testFixation.clicks = []');
  await waitFor(() => client.evaluate('document.querySelector("[data-gaze-id=home-phrase-0]")?.getClientRects().length'),
    'calibration completed and communication board opened', 45_000);
  const fitted = await client.evaluate('window.gaze.getSettings().then((settings) => settings.calibration)');
  assert.ok(fitted, 'calibration was not saved via IPC');
  assert.equal(fitted.version, 3);
  assert.ok(fitted.validationError <= 0.085, `holdout error: ${fitted.validationError}`);
  assert.equal((await client.evaluate('window.testFixation.points')).length, 7, 'expected five measurements and two holdouts');
  const localVoices = aacCheck ? await probeLocalSpeech(client) : 0;
  await delay(1800);
  assert.deepEqual(await client.evaluate('window.testFixation.clicks'), [], 'calibration fixation activated a button on the board');

  await client.evaluate('window.testFixation.target = "home-phrase-0"');
  const dwell = 'Number(document.querySelector("[data-gaze-id=home-phrase-0]")?.style.getPropertyValue("--dwell"))';
  await waitFor(() => client.evaluate(`${dwell} >= 0.3`), 'visible dwell progress');
  assert.ok(await client.evaluate('Boolean(document.querySelector(".gaze-cursor"))'), 'the cursor remains visible during dwell');
  await client.screenshot('dwell');
  await client.evaluate('window.testFixation.condition = "blink"');
  await waitFor(() => client.evaluate('document.querySelector(".station-status")?.textContent.trim() === "Моргание"'), 'blink detected');
  const frozen = await client.evaluate(`${dwell}`);
  assert.ok(frozen >= 0.3 && frozen < 1);
  assert.ok(await client.evaluate('Boolean(document.querySelector(".gaze-cursor"))'), 'cursor remains visible during a blink');
  await delay(90);
  assert.equal(await client.evaluate(dwell), frozen, 'blink does not advance or erase progress');
  assert.deepEqual(await client.evaluate('window.testFixation.clicks'), []);
  await client.evaluate('window.testFixation.condition = "jitter"');
  await waitFor(() => client.evaluate(`${dwell} >= 0.55`), 'noisy gaze still progresses within the same button');
  assert.ok(await client.evaluate(`(() => {
    const r = document.querySelector('[data-gaze-id=home-phrase-0]').getBoundingClientRect();
    const cursor = document.querySelector('.gaze-cursor').getBoundingClientRect();
    return Math.abs(r.left + r.width / 2 - cursor.left - cursor.width / 2) > 12;
  })()`), 'cursor shows the gaze position away from the button center');
  await waitFor(() => client.evaluate('window.testFixation.clicks.includes("home-phrase-0")'), 'noisy gaze activates the phrase button');
  assert.equal(await client.evaluate('document.querySelector(".aac-last strong").textContent'), 'Да');
  if (localVoices) {
    assert.equal(await waitFor(() => client.evaluate('window.aacPlatformSpeech'), 'gaze triggers local platform speech'), 'end');
    process.stdout.write('PASS: gaze selection triggers local Russian speech\n');
  }
  await delay(1800);
  assert.deepEqual(await client.evaluate('window.testFixation.clicks'), ['home-phrase-0'], 'held gaze repeated the activation');

  await client.evaluate('window.testFixation.condition = "normal"');
  await client.evaluate('window.testFixation.target = "home-phrase-1"');
  await waitFor(() => client.evaluate('window.testFixation.clicks.includes("home-phrase-1")'), 'gaze selects a different button');
  assert.equal(await client.evaluate('document.querySelector(".aac-last strong").textContent'), 'Нет');
  if (aacCheck) {
    await client.evaluate('window.testFixation.target = "nav-categories"');
    await waitFor(() => client.evaluate('Boolean(document.querySelector(".aac-grid--categories"))'), 'gaze opens categories');
    await client.evaluate('window.testFixation.target = "nav-pause"');
    await waitFor(() => client.evaluate('Boolean(document.querySelector(".aac-shell--paused"))'), 'gaze pauses control');
    await client.evaluate('window.testFixation.target = "resume-gaze"');
    await waitFor(() => client.evaluate('Boolean(document.querySelector(".aac-grid--categories")?.getClientRects().length)'), 'gaze resumes at the same screen');
    process.stdout.write('PASS: gaze navigation and pause/resume\n');
  }
  await client.call('Page.reload');
  await waitFor(() => client.evaluate('document.querySelector("[data-gaze-id=home-phrase-0]")?.getClientRects().length'),
    'saved calibration opens the board on reload');
  assert.deepEqual(await client.evaluate('window.gaze.getSettings().then((settings) => settings.calibration)'), fitted);
  process.stdout.write(`Gaze integration: 5 + 2 targets, targeted retry, automatic restart after failure, holdout error ${fitted.validationError.toFixed(4)}, face loss, blink, two dwell selections, no repeat, profile restored\n`);
}

async function prepareUniversityTracking(client) {
  await client.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${instrumentFixations})(); window.testFixation.missFirstCheck = false;`,
  });
  await client.call('Page.reload');
  await client.call('Page.bringToFront');
  await client.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitFor(() => client.evaluate(visibleButton('mode-high')), 'initial calibration for feature checks', 100_000);
  await click(client, 'mode-high', true);
  await finishTutorial(client);
  await waitFor(() => client.evaluate(visibleButton('home-help')), 'board ready for feature checks');
}

async function checkGazeLayout(client) {
  const setMode = async (profile) => {
    await click(client, 'nav-settings');
    await click(client, 'settings-tab-access');
    await click(client, 'change-mode');
    await click(client, `mode-${profile}`);
    await waitFor(() => client.evaluate(`window.gaze.getSettings().then((settings) => settings.gazeMode === '${profile}')`), `${profile} layout saved`);
  };
  const layouts = { low: [2, 2], medium: [3, 2], high: [3, 3] };
  const footprints = [[1366, 768, 1], [1920, 1080, 1], [1536, 864, 1.25], [1280, 720, 1.5]];
  for (const [width, height, scale] of footprints) {
    await client.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    for (const [profile, [columns, rows]] of Object.entries(layouts)) {
      await setMode(profile);
      const layout = await client.evaluate(`(() => {
        const homeButtons = Array.from(document.querySelectorAll('.aac-grid--home button'));
        const buttons = Array.from(document.querySelectorAll('.aac-shell--home button[data-gaze-id]:enabled'))
          .filter(b => b.dataset.gazeId !== 'toast-close' && b.getClientRects().length);
        const targets = buttons.map(button => ({ button, rect: button.getBoundingClientRect() }));
        const overlap = targets.some(({ rect: a }, index) => targets.slice(index+1).some(({ rect: b }) =>
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
        const inaccessible = targets.filter(({button, rect}) =>
          rect.left < 0 || rect.top < 0 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1 ||
          !button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
        ).map(({button}) => button.dataset.gazeId);
        const homeRects = homeButtons.map(b => b.getBoundingClientRect());
        return { width: innerWidth, height: innerHeight, scale: devicePixelRatio,
          columns: new Set(homeRects.map(r => Math.round(r.left))).size,
          rows: new Set(homeRects.map(r => Math.round(r.top))).size,
          coverage: targets.reduce((total, {rect}) => total + rect.width * rect.height, 0) / (innerWidth * innerHeight),
          minHomeHeight: Math.min(...homeRects.map(r => r.height)), overlap, inaccessible,
          scroll: document.documentElement.scrollHeight > innerHeight + 1 };
      })()`);
      process.stdout.write(`Gaze layout ${profile}: ${JSON.stringify(layout)}\n`);
      assert.deepEqual([layout.width, layout.height], [width, height]);
      assert.ok(Math.abs(layout.scale - scale) < 0.001);
      assert.deepEqual([layout.columns, layout.rows], [columns, rows]);
      assert.equal(layout.overlap, false);
      assert.deepEqual(layout.inaccessible, []);
      assert.equal(layout.scroll, false);
      assert.ok(layout.coverage >= 0.8, `only ${(layout.coverage * 100).toFixed(1)}% of the screen is clickable`);
      if (profile === 'low') {
        assert.ok(layout.minHomeHeight >= height * 0.33);
        await client.screenshot(`large-board-${width}x${height}-${scale}`);
        await click(client, 'nav-tools');
        await click(client, 'tool-keyboard');
        const gridRects = 'Array.from(document.querySelectorAll(".keyboard-grid--low button"), b => b.getBoundingClientRect().toJSON())';
        const groups = await client.evaluate(gridRects);
        await click(client, 'keyboard-group-0');
        const keys = await client.evaluate(gridRects);
        for (const rectangles of [groups, keys]) {
          assert.equal(rectangles.length, 4);
          assert.ok(rectangles.every(rect => rect.height >= height * 0.16 && rect.width >= width * 0.4 && rect.bottom <= height));
        }
        await client.screenshot(`large-keys-${width}x${height}-${scale}`);
        await click(client, 'keyboard-back');
        await click(client, 'keyboard-back');
        await click(client, 'tool-home');
      }
    }
  }
  await client.call('Emulation.clearDeviceMetricsOverride');
  await setMode('low');
  await click(client, 'nav-settings');
  await click(client, 'settings-tab-tracking');
  for (const preset of ['fast', 'balanced', 'stable']) {
    await click(client, `preset-${preset}`);
    await waitFor(() => client.evaluate(`window.gaze.getSettings().then(s => s.trackingPreset === '${preset}')`), `${preset} filter saved`);
  }
  for (const show of [false, true]) {
    await click(client, 'cursor-toggle');
    await waitFor(() => client.evaluate(`window.gaze.getSettings().then(s => s.showGazeCursor === ${show})`), 'cursor preference saved');
  }
  await click(client, 'nav-home');
  process.stdout.write('PASS: four viewport and scaling configurations, at least 80% clickable area, two-step keyboard, presets and cursor preference\n');
}

async function inspectLayout(client, aacOnly = false) {
  const sizes = aacOnly ? [[820, 520], [1024, 600], [1366, 768]] : [[1024, 600], [1366, 768]];
  for (const [width, height] of sizes) {
    await client.call('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    });
    const screens = [['home', 'nav-home'], ['categories', 'nav-categories'],
      ['phrases', aacOnly ? 'category-5' : 'category-0'],
      ['settings-access', 'nav-settings'], ['settings-speech', 'settings-tab-speech'],
      ['settings-phrases', 'settings-tab-phrases']];
    if (!aacOnly) screens.push(['settings-telegram', 'settings-tab-telegram']);
    const checkScreen = async (screen) => {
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
        const clippedLabels = buttons.filter((button) => {
          const label = button.querySelector('.aac-tile__copy');
          if (!label) return false;
          const bounds = button.getBoundingClientRect();
          const text = label.getBoundingClientRect();
          const brokenWord = button.matches('.aac-nav button') && !label.textContent.trim().includes(' ') &&
            text.height > parseFloat(getComputedStyle(label).lineHeight) + 1;
          return text.left < bounds.left - 1 || text.top < bounds.top - 1 ||
            text.right > bounds.right + 1 || text.bottom > bounds.bottom + 1 || brokenWord;
        }).map((button) => button.dataset.gazeId);
        const body = document.querySelector('.aac-settings-body');
        return { viewport: [innerWidth, innerHeight], buttons: buttons.length, offscreen, clipped, clippedLabels,
          documentScroll: document.documentElement.scrollHeight > innerHeight + 1,
          settingsScroll: Boolean(body && body.scrollHeight > body.clientHeight + 1) };
      })()`);
      process.stdout.write(`Layout ${screen} ${width}x${height}: ${JSON.stringify(layout)}\n`);
      if (aacOnly || screen === 'home' || screen === 'categories' || screen === 'phrases') {
        assert.deepEqual(layout.offscreen, [], `${screen} gaze controls clipped at ${width}x${height}`);
        assert.deepEqual(layout.clipped, [], `${screen} gaze controls covered at ${width}x${height}`);
        assert.deepEqual(layout.clippedLabels, [], `${screen} labels cropped at ${width}x${height}`);
        assert.equal(layout.documentScroll, false, `${screen} document scroll at ${width}x${height}`);
        assert.equal(layout.settingsScroll, false, `${screen} settings scroll at ${width}x${height}`);
      }
    };
    for (const [screen, buttonId] of screens) {
      if (screen === 'settings-access') await click(client, 'nav-home');
      await click(client, buttonId);
      if (screen === 'settings-access') await click(client, 'settings-tab-access');
      await checkScreen(screen);
      if (aacOnly && screen === 'phrases') {
        let page = 1;
        while (await client.evaluate('document.querySelector("[data-gaze-id=phrases-next]")?.disabled === false')) {
          await click(client, 'phrases-next');
          page += 1;
          assert.ok(page <= 16, 'unexpected AAC page count');
          await checkScreen(`phrases-${page}`);
        }
        assert.ok(page >= 3, 'expected multiple pages including the long custom phrases');
        if (width === 1024) await client.screenshot('aac-compact');
      }
    }
    await click(client, 'nav-home');
  }
  await client.call('Emulation.clearDeviceMetricsOverride');
}

async function main() {
  assert.ok(mode === 'dev' || mode === 'production');
  assert.ok(expectedFaces === null || (Number.isInteger(expectedFaces) && expectedFaces >= 0 && expectedFaces <= 2));
  if (universityCheck) assert.ok(gazeCheck && aacCheck, '--university-check requires both UI and gaze checks');
  if (universityOnly) assert.ok(cameraFile && expectedFaces === 1, '--university-only requires --camera-file and --expected-faces 1');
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
      return readings?.[0] && !readings[0].startsWith('—') && readings.at(-1) === 'Готова';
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
    if (aacCheck || stabilizationCheck) {
      await click(client, 'station-board', true);
      await finishTutorial(client);
      await waitFor(() => client.evaluate('Boolean(document.querySelector("[data-gaze-id=home-phrase-0]")?.getClientRects().length)'), 'AAC board');
      await client.screenshot('aac-home');
      if (stabilizationCheck) await checkGazeLayout(client);
      if (aacCheck) await checkAac(client, { click, waitFor, inspectLayout, userData });
      if (!trackingOnly) {
        assert.deepEqual(client.errors, [], `renderer errors: ${client.errors.join(' | ')}`);
        process.stdout.write(`Screenshots: ${snapshots}\n`);
        return;
      }
    }
    if (trackingOnly) {
      if (gazeCheck) await checkGazeIntegration(client);
      if (universityOnly) {
        await prepareUniversityTracking(client);
        await checkUniversity(client);
      } else if (universityCheck) await checkUniversity(client);
      if (client.blockedTelemetry) process.stdout.write(`Renderer blocked ${client.blockedTelemetry} MediaPipe telemetry log entries\n`);
      assert.deepEqual(client.errors, [], `renderer errors: ${client.errors.join(' | ')}`);
      process.stdout.write(`PASS: tracking checks\nScreenshots: ${snapshots}\n`);
      return;
    }
    await click(client, 'station-board');
    await finishTutorial(client);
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
    await click(client, 'settings-tab-tracking');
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
    if (client?.errors.length) process.stderr.write(`Renderer errors: ${client.errors.join(' | ')}\n`);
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
