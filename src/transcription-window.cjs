const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { RATE, wavHeader, openSource, readPcm } = require('./meeting-audio.cjs');

function normalizeWindow(value, samples) {
  if (value == null) return null;
  const { startMs, endMs } = value;
  if (![startMs, endMs].every(Number.isFinite) || startMs < 0 || endMs > samples * 1000 / RATE) {
    throw Error('Informe início e fim válidos dentro da gravação.');
  }
  const start = Math.round(startMs * RATE / 1000);
  const end = Math.round(endMs * RATE / 1000);
  if (start >= end) throw Error('O início precisa vir antes do fim.');
  return start === 0 && end === samples ? null : { startMs: start * 1000 / RATE, endMs: end * 1000 / RATE };
}

async function stageWindow(session, range, job) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(job.id)) throw Error('Sessão inválida.');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memora-range-'));
  const directory = path.join(root, job.id);
  const start = Math.round(range.startMs * RATE / 1000);
  const end = Math.round(range.endMs * RATE / 1000);
  const dispose = () => fs.rmSync(root, { recursive: true, force: true });
  try {
    fs.mkdirSync(directory, { mode: 0o700 });
    for (const { key } of session.metadata.sources) {
      const source = openSource(session.directory, key);
      try {
        function* chunks() {
          yield wavHeader((end - start) * 2);
          for (const chunk of readPcm([source], start, end)) {
            if (job.cancelled) throw Error('Transcrição cancelada.');
            yield chunk;
          }
        }
        await pipeline(Readable.from(chunks(), { objectMode: false }),
          fs.createWriteStream(path.join(directory, key + '.wav'), { flags: 'wx', mode: 0o600 }));
      } finally { fs.closeSync(source.fd); }
    }
    const metadata = { ...session.metadata, samples: end - start, durationMs: range.endMs - range.startMs, transcriptionRange: range };
    fs.writeFileSync(path.join(directory, 'session.json'), JSON.stringify(metadata), { mode: 0o600 });
    return { directory, dispose };
  } catch (error) { dispose(); throw error; }
}

function restoreWindow(segments, range) {
  if (!range) return segments;
  const shift = item => ({
    ...item,
    startMs: Math.min(range.endMs, Math.max(range.startMs, range.startMs + item.startMs)),
    endMs: Math.min(range.endMs, Math.max(range.startMs, range.startMs + item.endMs))
  });
  return segments.map(segment => ({
    ...shift(segment),
    ...(Array.isArray(segment.words) ? { words: segment.words.map(shift) } : {})
  })).filter(segment => segment.endMs > segment.startMs);
}

module.exports = { normalizeWindow, stageWindow, restoreWindow };
