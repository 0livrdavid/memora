import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RecordingStore } = require('../src/recordings.cjs');
const { Library } = require('../src/library.cjs');
const { meetingAudio } = require('../src/meeting-audio.cjs');
const { ReaderRetranscribe } = require('../src/reader-retranscribe.cjs');

function fixture(t, options) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'memora-reader-window-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new RecordingStore(path.join(directory, 'recordings'), options);
  const library = new Library(store, path.join(directory, 'engine'));
  return { store, library };
}

async function bytes(stream) {
  const parts = [];
  for await (const part of stream) parts.push(part);
  return Buffer.concat(parts);
}

test('reader opens saved audio and streams the same mixed WAV through arbitrary byte ranges', async t => {
  const { store, library } = fixture(t);
  const { id } = store.begin([{ key: 'microphone', label: 'Microfone' }, { key: 'computer', label: 'Sistema' }]);
  const microphone = Buffer.alloc(8), computer = Buffer.alloc(8);
  [1, 32760, -32760, 4].forEach((sample, i) => microphone.writeInt16LE(sample, i * 2));
  [0, 10, -10, 6].forEach((sample, i) => computer.writeInt16LE(sample, i * 2));
  store.append(id, 0, { microphone, computer }); store.finish(id);
  const data = library.reader(id);
  assert.equal(data.hasTranscript, false);
  assert.deepEqual(data.audioSources, ['microphone', 'computer']);
  const session = library.session(id);
  const full = await bytes(meetingAudio(session).stream);
  assert.equal(full.toString('ascii', 0, 4), 'RIFF');
  assert.deepEqual([44, 46, 48, 50].map(i => full.readInt16LE(i)), [1, 32767, -32768, 10]);
  const odd = meetingAudio(session, { range: 'bytes=45-50' });
  assert.equal(odd.status, 206);
  assert.equal(odd.headers['Content-Range'], 'bytes 45-50/52');
  assert.deepEqual(await bytes(odd.stream), full.subarray(45, 51));
  assert.equal(meetingAudio(session, { range: 'bytes=99-' }).status, 416);
  assert.equal(meetingAudio(session, { range: 'bytes=-4', head: true }).headers['Content-Length'], '4');
});

test('first transcription and retranscription process only the selected audio and publish original times', async t => {
  let stagedInput, cloudCalls = 0, fail = false;
  const { store, library } = fixture(t, { runLocal: async (_store, session, _job, attempt, { inputDir }) => {
    stagedInput = inputDir;
    assert.notEqual(inputDir, session.directory);
    assert.equal(fs.statSync(path.join(inputDir, 'computer.wav')).size, 32044);
    if (fail) throw Error('Falha sintética.');
    return {
      sessionId: session.metadata.id, resultId: attempt, notices: [],
      segments: [{ source: 'computer', startMs: 100, endMs: 800, text: 'Trecho de teste.',
        words: [{ text: 'Trecho', startMs: 100, endMs: 400 }] }]
    };
  } });
  store.checkConfig = () => ({ ready: true });
  store.useStandardBackend();
  store.optionalTranscriber = { ready: () => true, transcribe: async () => { cloudCalls++; } };
  const { id, directory } = store.begin([{ key: 'computer', label: 'Sistema' }]);
  for (let n = 0; n < 3; n++) store.append(id, n, { computer: Buffer.alloc(32000, 3) });
  store.finish(id);
  const retry = new ReaderRetranscribe(store, library, { confirm: async () => true });
  const original = fs.readFileSync(path.join(directory, 'computer.wav'));
  await assert.rejects(retry.request(id, null, undefined, { startMs: 2000, endMs: 4000 }), /válidos/);
  const interval = { startMs: 1000, endMs: 2000 };
  const receipt = await retry.request(id, null, undefined, interval);
  assert.equal(receipt.started, true);
  await store.job.done;
  const data = library.reader(id);
  assert.deepEqual(data.transcriptionRange, interval);
  assert.deepEqual([data.segments[0].startMs, data.segments[0].endMs], [1100, 1800]);
  assert.equal(data.segments[0].words[0].endMs, 1400);
  assert.equal(fs.existsSync(stagedInput), false);
  fail = true;
  await retry.request(id, data.revision, undefined, interval);
  await store.job.done;
  assert.equal(library.reader(id).revision, data.revision);
  assert.deepEqual(fs.readFileSync(path.join(directory, 'computer.wav')), original);
  assert.equal(cloudCalls, 0);
  assert.equal(fs.existsSync(stagedInput), false);
});
