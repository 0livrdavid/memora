import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import runtimeModule from '../src/web-runtime.cjs';
import actionsModule from '../src/web-actions.cjs';
import recordingsModule from '../src/recordings.cjs';
import libraryModule from '../src/library.cjs';
import audioModule from '../src/meeting-audio.cjs';

const { startWebRuntime } = runtimeModule;
const { createWebDispatch } = actionsModule;
const { RecordingStore } = recordingsModule;
const { Library } = libraryModule;
const { meetingAudio } = audioModule;

test('the paired browser uses the app store, streams media, and respects confirmation', { timeout: 12000 }, async t => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'memora-web-it-'));
  const store = new RecordingStore(path.join(profile, 'recordings'));
  const library = new Library(store, path.join(profile, 'models'));
  let confirmed = false;
  const workspaceActions = new Map([
    ['info', () => ({ sessions: library.list() })],
    ['rename', (_context, id, title) => library.rename(id, title)],
    ['tags', (_context, id, tags) => library.annotations.tags(id, tags)],
    ['delete-meeting', (_context, id, mode) => library.confirm(library.previewMeeting(id, mode).token, async () => confirmed)]
  ]);
  const readerActions = new Map([['get', ({ id }) => library.reader(id)]]);
  t.after(async () => rm(profile, { recursive: true, force: true }));
  const runtime = await startWebRuntime(profile, {
    dispatch: createWebDispatch({ workspaceActions, readerActions, library, parent: () => null }),
    audio: (id, options) => meetingAudio(library.session(id), options),
    importMedia: (file, day, details) => store.importMedia(file, day, async (input, fd) => {
      assert.equal((await readFile(input)).toString(), 'synthetic-media');
      const { writeSync } = await import('node:fs');
      writeSync(fd, Buffer.alloc(32000));
    }, new AbortController().signal, details),
    disconnected() {}
  });
  t.after(() => runtime.close());
  const gateway = spawn(process.execPath, ['scripts/web.mjs', '--port', '0'], {
    cwd: new URL('..', import.meta.url), env: { ...process.env, SONORA_DATA: profile }, stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(async () => {
    if (gateway.exitCode === null && gateway.signalCode === null) {
      gateway.kill();
      await once(gateway, 'exit');
    }
  });
  const link = await new Promise((resolve, reject) => {
    let out = '';
    gateway.stdout.on('data', chunk => {
      out += chunk;
      const url = out.match(/http:\/\/127\.0\.0\.1:\d+\/web\/connect#[0-9a-f]+\b/);
      if (url) resolve(new URL(url[0]));
    });
    gateway.once('error', reject);
    gateway.once('exit', code => reject(Error('Servidor web encerrou com código ' + code)));
  });
  const origin = link.origin;
  const json = { 'content-type': 'application/json', origin };
  const client = randomUUID();
  const call = (headers, action, args = [], view = 'history', sessionId) => fetch(origin + '/web/action', {
    method: 'POST', headers, body: JSON.stringify({ action, args, view, sessionId, client })
  });
  assert.equal((await call(json, 'workspace.info')).status, 401);
  const pair = () => fetch(origin + '/web/connect', { method: 'POST', headers: json, body: JSON.stringify({ code: link.hash.slice(1) }) });
  const paired = await pair();
  const cookie = paired.headers.get('set-cookie').split(';')[0];
  const { proof } = await paired.json();
  assert.equal((await pair()).status, 403);
  assert.equal((await call({ ...json, cookie }, 'workspace.info')).status, 403);
  const headers = { ...json, cookie, 'x-memora-web': proof };
  assert.equal((await call({ ...headers, origin: 'http://127.0.0.1:1234' }, 'workspace.info')).status, 403);
  assert.equal((await call(headers, 'workspace.import-media')).status, 400);
  const events = await fetch(origin + '/web/events?' + new URLSearchParams({ client, proof }), { headers: { cookie } });
  assert.equal(events.status, 200);
  const stream = events.body.getReader();
  t.after(() => stream.cancel());
  assert.match(Buffer.from((await stream.read()).value).toString(), /Memora/);
  runtime.publish('workspace');
  assert.match(Buffer.from((await stream.read()).value).toString(), /workspace/);

  const importAudio = (time, title) => fetch(origin + '/web/import?' + new URLSearchParams({ name: 'synthetic.mov', day: '2026-11-25', time, title }), {
    method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: 'synthetic-media'
  });
  const rejected = await importAudio('14:80', 'Reunião');
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /horário de início válido/);
  assert.deepEqual(await readdir(store.root), []);
  const imported = await importAudio('23:59', ' Revisão & próximos passos ');
  assert.equal(imported.status, 200);
  await imported.json();
  const [meeting] = library.list();
  assert.equal(meeting.title, 'Revisão & próximos passos');
  assert.equal(meeting.startedAt, new Date(2026, 10, 25, 23, 59).toISOString());
  assert.equal(Date.parse(meeting.endedAt) - Date.parse(meeting.startedAt), 1000);
  assert.equal(meeting.hasStartTime, true);
  assert.ok(meeting.hasAudio);
  assert.equal((await readdir(store.root)).length, 1);
  assert.deepEqual((await readdir(library.session(meeting.id).directory)).sort(), ['computer.wav', 'session.json']);
  await (await call(headers, 'workspace.rename', [meeting.id, 'Renomeada'])).json();
  await (await call(headers, 'workspace.tags', [meeting.id, ['Etiqueta']])).json();
  assert.deepEqual([library.list()[0].title, library.list()[0].tags], ['Renomeada', ['Etiqueta']]);
  const audio = await fetch(origin + '/web/audio?' + new URLSearchParams({ id: meeting.id, proof }), {
    headers: { cookie, 'sec-fetch-site': 'same-origin', range: 'bytes=0-43' }
  });
  assert.equal(audio.status, 206);
  assert.equal(Buffer.from(await audio.arrayBuffer()).toString('ascii', 0, 4), 'RIFF');
  const reader = await (await call(headers, 'reader.get', [], 'reader', meeting.id)).json();
  assert.equal(reader.title, 'Renomeada');
  assert.equal((await (await call(headers, 'workspace.deleteMeeting', [meeting.id, 'both'])).json()).cancelled, true);
  assert.equal(library.list().length, 1);
  confirmed = true;
  assert.equal((await (await call(headers, 'workspace.deleteMeeting', [meeting.id, 'both'])).json()).removeMeeting, true);
  assert.deepEqual(library.list(), []);
});
