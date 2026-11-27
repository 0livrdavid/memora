import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountReaderOutput } from '../src/reader-output.mjs';
import { createPlayback } from '../src/reader-playback.mjs';

const device = (deviceId, groupId, label) => ({ kind: 'audiooutput', deviceId, groupId, label });
const speaker = device('speaker', 'internal', 'Alto-falantes');
const defaultSpeaker = device('default', 'internal', 'Padrão');
const headphones = device('headphones', 'usb', 'Fone');

function fixture(saved = '') {
  let devices = [defaultSpeaker, speaker, headphones], listener, blocked = 0;
  const field = { hidden: true }, status = { textContent: '' };
  const select = {
    value: '', options: [], ownerDocument: { createElement: () => ({}) },
    replaceChildren(...options) { this.options = options; },
    append(option) { this.options.push(option); }
  };
  const elements = [false, true].map(muted => ({
    muted, controls: true, paused: false, sinkId: '',
    pause() { this.paused = true; },
    async setSinkId(id) {
      assert.equal(this.muted, true);
      this.sinkId = id;
    }
  }));
  const output = mountReaderOutput({
    field, select, status, elements,
    media: { enumerateDevices: async () => devices, addEventListener: (event, fn) => { listener = fn; } },
    onBlocked: () => { blocked++; },
    getStorage: () => ({ getItem: () => saved, setItem: (key, value) => { saved = value; } })
  });
  return {
    field, status, select, elements, output,
    get saved() { return saved; },
    get blocked() { return blocked; },
    selectOutput: id => { select.value = id; return select.onchange(); },
    changeDevices: next => { devices = next; return listener(); }
  };
}

test('for both players, a saved separate output must be ready before playback', async () => {
  const f = fixture('headphones');
  assert.equal(f.field.hidden, false);
  assert.equal(f.output.canPlay(), false);
  assert.ok(f.elements.every(audio => audio.paused && audio.muted && !audio.controls));
  await f.changeDevices([defaultSpeaker, speaker, headphones]);
  assert.equal(f.output.canPlay(), true);
  assert.deepEqual(f.elements.map(audio => [audio.sinkId, audio.muted, audio.controls]), [
    ['headphones', false, true], ['headphones', true, true]
  ]);
  assert.equal(f.select.value, 'headphones');
});

test('unplugging or promoting the fone to default blocks both players until a safe route is available', async () => {
  const f = fixture();
  await f.selectOutput('headphones');
  assert.equal(f.saved, 'headphones');
  await f.changeDevices([defaultSpeaker, speaker]);
  assert.equal(f.output.canPlay(), false);
  assert.match(f.status.textContent, /indisponível/);
  assert.equal(f.select.value, 'headphones');
  assert.ok(f.elements.every(audio => audio.sinkId === 'headphones' && audio.muted && audio.paused));
  await f.changeDevices([device('default', 'usb', 'Padrão'), speaker, headphones]);
  assert.equal(f.output.canPlay(), false);
  assert.match(f.status.textContent, /padrão do Mac/);
  await f.changeDevices([defaultSpeaker, speaker, headphones]);
  assert.equal(f.output.canPlay(), true);
  assert.ok(f.elements.every(audio => audio.paused));

  await f.selectOutput('');
  assert.equal(f.output.canPlay(), true);
  assert.equal(f.saved, '');
  assert.ok(f.elements.every(audio => audio.sinkId === ''));
});

test('a partial routing failure or a superseded request cannot unmute either player', async () => {
  const f = fixture();
  const [full, clip] = f.elements;
  let release;
  const started = new Promise(resolve => {
    clip.setSinkId = id => {
      if (!id) { clip.sinkId = ''; return Promise.resolve(); }
      return new Promise((_, reject) => { release = reject; resolve(); });
    };
  });
  const first = f.selectOutput('headphones');
  await started;
  assert.equal(full.sinkId, 'headphones');
  const unavailable = f.changeDevices([defaultSpeaker, speaker]);
  release(new Error('Synthetic routing failure'));
  await Promise.all([first, unavailable]);
  assert.ok(f.elements.every(audio => audio.muted));
  assert.equal(f.output.canPlay(), false);
  // This time exercise a failed route that is still current.
  clip.setSinkId = async id => {
    if (id) throw Error('Synthetic routing failure');
    clip.sinkId = '';
  };
  await f.changeDevices([defaultSpeaker, speaker, headphones]);
  assert.match(f.status.textContent, /Não foi possível/);
  assert.equal(f.output.canPlay(), false);
  await f.selectOutput('');
  assert.equal(f.output.canPlay(), true);
  assert.equal(full.muted, false);
  assert.equal(clip.muted, true);
});

test('changing the output cancels a pending clip and rejects playback while blocked', async () => {
  let calls = 0, reply, allowed = true;
  const audio = {
    paused: true, pause() {}, load() {}, removeAttribute() {}, addEventListener() {},
    async play() { calls++; }
  };
  const playback = createPlayback({ audio, status: {}, canPlay: () => allowed });
  const button = { setAttribute() {} };
  const pending = playback.play('fixture', 'Fixture', () => new Promise(resolve => { reply = resolve; }), button);
  allowed = false;
  playback.stop();
  await playback.play('blocked', 'Fixture', () => { throw Error('Unexpected request'); }, button);
  reply({ audio: new Uint8Array(44) });
  await pending;
  assert.equal(calls, 0);
});
