const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const RATE = 16000;
const HEADER = 44;
const keys = ['microphone', 'computer'];

function wavHeader(bytes) {
  const header = Buffer.alloc(HEADER);
  header.write('RIFF'); header.writeUInt32LE(bytes + 36, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36);
  header.writeUInt32LE(bytes, 40);
  return header;
}

function inspectWav(fd) {
  const header = Buffer.alloc(HEADER);
  const stat = fs.fstatSync(fd);
  if (!stat.isFile() || fs.readSync(fd, header, 0, HEADER, 0) !== HEADER) throw Error('Formato de áudio incompatível.');
  const bytes = header.readUInt32LE(40);
  if (bytes > 0xffffffff - 36 || !header.equals(wavHeader(bytes))) throw Error('Formato de áudio incompatível.');
  return Math.max(0, Math.floor(Math.min(stat.size - HEADER, bytes) / 2));
}

function openSource(directory, key) {
  if (!keys.includes(key)) throw Error('Fonte de áudio inválida.');
  const fd = fs.openSync(path.join(directory, key + '.wav'), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try { return { fd, samples: inspectWav(fd) }; }
  catch (error) { fs.closeSync(fd); throw error; }
}

function* readPcm(sources, start, end) {
  for (let offset = start; offset < end; offset += 16384) {
    const length = Math.min(16384, end - offset) * 2;
    const parts = sources.map(({ fd, samples }) => {
      const part = Buffer.alloc(length);
      const bytes = Math.min(length, Math.max(0, (samples - offset) * 2));
      if (bytes && fs.readSync(fd, part, 0, bytes, HEADER + offset * 2) !== bytes) {
        throw Error('O áudio mudou durante a leitura.');
      }
      return part;
    });
    if (parts.length === 1) { yield parts[0]; continue; }
    const mixed = parts[0];
    for (let index = 0; index < length; index += 2) {
      const value = mixed.readInt16LE(index) + parts[1].readInt16LE(index);
      mixed.writeInt16LE(Math.max(-32768, Math.min(32767, value)), index);
    }
    yield mixed;
  }
}

function audioRange(value, size) {
  if (!value) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start < size && start <= end ? { start, end } : null;
}

function meetingAudio(session, { range, head = false } = {}) {
  const sources = [];
  const close = () => { for (const source of sources.splice(0)) fs.closeSync(source.fd); };
  try {
    if (session.metadata.audioDeletedAt || session.metadata.status === 'recording') throw Error('Áudio integral indisponível.');
    for (const { key } of session.metadata.sources) {
      try { sources.push(openSource(session.directory, key)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const samples = Math.max(0, ...sources.map(source => source.samples));
    if (!samples) throw Error('Áudio integral indisponível.');
    const size = HEADER + samples * 2;
    const bounds = audioRange(range, size);
    const headers = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Content-Type': 'audio/wav' };
    if (!bounds) { close(); return { status: 416, headers: { ...headers, 'Content-Range': 'bytes */' + size } }; }
    const { start, end } = bounds;
    headers['Content-Length'] = String(end - start + 1);
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    const status = range ? 206 : 200;
    if (head) { close(); return { status, headers }; }
    function* chunks() {
      if (start < HEADER) yield wavHeader(samples * 2).subarray(start, Math.min(HEADER, end + 1));
      if (end < HEADER) return;
      const firstByte = Math.max(0, start - HEADER);
      let offset = firstByte - firstByte % 2;
      for (const part of readPcm(sources, offset / 2, Math.ceil((end + 1 - HEADER) / 2))) {
        yield part.subarray(Math.max(0, firstByte - offset), end + 1 - HEADER - offset);
        offset += part.length;
      }
    }
    const stream = Readable.from(chunks(), { objectMode: false });
    stream.once('close', close);
    return { status, headers, stream };
  } catch (error) { close(); throw error; }
}

module.exports = { RATE, wavHeader, openSource, readPcm, meetingAudio };
