const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const source = path.dirname(require.resolve('@mediapipe/tasks-vision'));
const destination = path.join(__dirname, '../public/vision');
const model = fs.readFileSync(path.join(destination, 'face_landmarker.task'));
if (createHash('sha256').update(model).digest('hex') !== '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff') {
  throw new Error('Файл модели Face Landmarker повреждён. Проверьте public/vision/face_landmarker.task.');
}
fs.cpSync(path.join(source, 'wasm'), path.join(destination, 'wasm'), { recursive: true });
fs.mkdirSync(path.join(destination, 'licenses'), { recursive: true });
for (const file of ['LICENSE', 'NOTICE']) {
  fs.copyFileSync(path.join(source, file), path.join(destination, 'licenses', file));
}
