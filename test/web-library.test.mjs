import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createWebLibrary } from '../scripts/web-library.mjs';
import recordings from '../src/recordings.cjs';
import libraryModule from '../src/library.cjs';

const { RecordingStore, privateJSON } = recordings;
const { Library } = libraryModule;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=', 'base64');

test('web reads the current profile and leaves active recordings and analyses intact', async t => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'memora-web-library-test-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const store = new RecordingStore(path.join(profile, 'recordings'));
  const library = new Library(store, path.join(profile, 'whisper'));
  const sources = [{ key: 'microphone', label: 'Microfone' }];
  const meeting = store.begin(sources);
  store.append(meeting.id, 0, { microphone: new Uint8Array(32000) });
  const image = library.images.add(meeting.id, {
    png, width: 1, height: 1, timeMs: 500, requestedAt: new Date().toISOString(), capturedAt: new Date().toISOString()
  });
  store.finish(meeting.id);
  library.rename(meeting.id, 'Reunião de teste');
  library.annotations.tags(meeting.id, ['Teste']);
  const saved = library.session(meeting.id);
  privateJSON(path.join(saved.directory, 'transcript.json'), {
    resultId: 'web-test', speakers: [], segments: [{ source: 'microphone', startMs: 0, endMs: 800, text: 'Texto sintético' }]
  });
  // Their on-disk states must survive a web read, even though native startup would recover both.
  saved.metadata.status = 'transcribing';
  store.persist(saved);
  const active = store.begin(sources);
  store.append(active.id, 0, { microphone: new Uint8Array(32000) });
  const activeDirectory = store.sessions.get(active.id).directory;
  const staging = fs.mkdtempSync(path.join(store.root, '.media-import-'));
  const files = [path.join(saved.directory, 'session.json'), path.join(activeDirectory, 'session.json'),
    path.join(activeDirectory, 'microphone.wav')];
  const before = files.map(file => fs.readFileSync(file));

  const web = createWebLibrary(profile);
  const call = (action, args = [], sessionId = meeting.id) => web.dispatch({ action, args, sessionId, view: 'history' });
  const history = await call('workspace.info');
  assert.equal(history.sessions.find(session => session.id === active.id).status, 'recording');
  const row = history.sessions.find(session => session.id === meeting.id);
  assert.deepEqual([row.title, row.tags, row.hasTranscript, row.imageCount], ['Reunião de teste', ['Teste'], true, 1]);
  const reader = await call('reader.get');
  assert.equal(reader.segments[0].text, 'Texto sintético');
  assert.equal(reader.retry.enabled, false);
  assert.equal(reader.ai.enabled, false);
  assert.equal((await call('reader.get', [], active.id)).audioUrl, null);
  assert.equal((await call('images.list')).images[0].id, image.id);
  assert.deepEqual(Buffer.from((await call('images.read', [image.id])).png, 'base64'), png);
  assert.equal(Buffer.from((await call('reader.phrase', [reader.revision, 0, 0, 500])).audio, 'base64').toString('ascii', 0, 4), 'RIFF');
  assert.match((await call('reader.exportText', [meeting.id, reader.revision])).text, /Texto sintético/);
  const audio = web.audio(meeting.id, { range: 'bytes=0-43' });
  assert.equal(audio.status, 206);
  const chunks = [];
  for await (const chunk of audio.stream) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString('ascii', 0, 4), 'RIFF');
  for (const action of ['workspace.rename', 'workspace.deleteMeeting', 'reader.retranscribe', 'reader.question']) {
    await assert.rejects(call(action, [meeting.id, 'Alterar']), /somente leitura/i);
  }
  assert.deepEqual(files.map(file => fs.readFileSync(file)), before);
  assert.equal(fs.existsSync(staging), true);
  assert.equal(fs.existsSync(path.join(profile, 'preferences.json')), false);

  store.finish(active.id);
  const updated = await call('reader.get', [], active.id);
  assert.equal(updated.hasTranscript, false);
  assert.ok(updated.audioUrl);
});
