import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { OpenAIUsage } = require('../src/openai-usage.cjs');
const { OptionalOpenAI } = require('../src/openai-service.cjs');
const { RecordingStore } = require('../src/recordings.cjs');
const { fileText } = require('../src/openai-files.cjs');

function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memora-usage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);

test('daily aggregates persist Standard costs with audio duration, cache reads and cache writes', t => {
  const file = path.join(scratch(t), 'usage.json');
  let now = new Date(2026, 10, 25, 23, 59);
  const meter = new OpenAIUsage(file, { now: () => now });
  meter.add({ model: 'gpt-transcribe', audioMs: 61000, usage: { type: 'duration', seconds: 62 } });
  meter.add({
    model: 'gpt-6.2-sol',
    usage: {
      input_tokens: 12000, output_tokens: 1000,
      input_tokens_details: {
        cached_tokens: 4000, cache_write_tokens: 7000,
        cache_write_tokens_details: { ttl_30m_tokens: 3000, ttl_12h_tokens: 4000 },
      },
    },
    text: 'This must never be persisted',
  });
  now = new Date(2026, 10, 26, 0, 1);
  meter.add({ model: 'gpt-live-transcribe', audioMs: 60000 });
  meter.add({ model: 'gpt-6-luna' });
  const { days, unavailable, unsaved } = new OpenAIUsage(file, { now: () => now }).snapshot();
  assert.equal(days.length, 30);
  assert.equal(unavailable, false);
  assert.equal(unsaved, false);
  const [first, second] = days.slice(-2);
  assert.deepEqual([first.day, second.day], ['2026-11-25', '2026-11-26']);
  assert.equal(first.audioMs, 61000);
  assert.equal(first.inputTokens, 12000);
  assert.equal(first.outputTokens, 1000);
  assert.equal(first.tokenReports, 1);
  closeTo(first.costUsd, 62 / 60 * 0.0045 + (2000 + 7500 + 20000 + 400 + 10000) / 1000000);
  assert.equal(second.audioMs, 60000);
  assert.equal(second.tokenReports, 0);
  assert.equal(second.unpriced, 1);
  closeTo(second.costUsd, 0.017);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('This must never be persisted'));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('corrupt history is kept intact and a temporary write failure does not drop usage', t => {
  const root = scratch(t), corrupt = path.join(root, 'corrupt.json');
  fs.writeFileSync(corrupt, 'invalid');
  const invalid = new OpenAIUsage(corrupt);
  invalid.add({ model: 'gpt-transcribe', audioMs: 5000 });
  assert.equal(invalid.snapshot().unavailable, true);
  assert.equal(fs.readFileSync(corrupt, 'utf8'), 'invalid');

  const missing = path.join(root, 'pending', 'usage.json');
  const meter = new OpenAIUsage(missing);
  const entry = { model: 'gpt-live-transcribe', audioMs: 2500 };
  meter.add(entry);
  assert.equal(meter.snapshot().unsaved, true);
  assert.equal(meter.snapshot().days.at(-1).audioMs, 2500);
  fs.mkdirSync(path.dirname(missing));
  meter.add(entry);
  assert.equal(meter.snapshot().unsaved, false);
  assert.equal(new OpenAIUsage(missing).snapshot().days.at(-1).audioMs, 5000);
});

test('the service meters API replies once, including refused text, and skips cached audio and key checks', async t => {
  const root = scratch(t);
  const store = new RecordingStore(path.join(root, 'recordings'));
  const session = store.begin([{ key: 'microphone', label: 'Sintético' }]);
  store.append(session.id, 0, { microphone: Buffer.alloc(32000, 1) });
  store.finish(session.id);
  const routes = [];
  const service = new OptionalOpenAI(root, {
    store,
    vault: { epoch: 0, status: () => ({ configured: false }), read: () => 'synthetic-key-only' },
    fetchImpl: async (url) => {
      const route = new URL(url).pathname;
      routes.push(route);
      const body = {
        '/v1/audio/transcriptions': { text: 'Áudio sintético.', usage: { type: 'duration', seconds: 1 } },
        '/v1/responses': {
          status: 'completed', usage: { input_tokens: 400000, output_tokens: 100 },
          output: [{ content: [{ type: 'refusal' }] }],
        },
        '/v1/models': { data: [] },
      }[route];
      return { ok: true, text: async () => JSON.stringify(body) };
    },
  });
  const options = {
    client: service.client, session: store.sessions.get(session.id),
    job: { attempt: 'synthetic-attempt', cloudAbort: new AbortController() }, model: 'gpt-transcribe', language: 'auto',
  };
  assert.deepEqual(await fileText(options), await fileText(options));
  await assert.rejects(service.client.structured('gpt-6.2-sol', 'Pergunta sintética', {}), /recusou/);
  await service.client.test();
  assert.deepEqual(routes, ['/v1/audio/transcriptions', '/v1/responses', '/v1/models']);
  assert.equal(service.info().usage, undefined);
  const day = service.info({ includeUsage: true }).usage.days.at(-1);
  assert.equal(day.requests, 2);
  assert.equal(day.audioMs, 1000);
  assert.equal(day.inputTokens, 400000);
  assert.equal(day.outputTokens, 100);
  closeTo(day.costUsd, 0.0045 / 60 + 1.6015);
});
