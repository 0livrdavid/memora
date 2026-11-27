const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { mediaImportDetails } = require('./media-import.cjs');

const maxUpload = 8 * 1024 ** 3;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const socketName = 'memora-web.sock';

function json(res, status, value) {
  if (res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value ?? null));
}

async function readJSON(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 128 * 1024) throw Error('Pedido grande demais.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks));
}

async function startWebRuntime(profile, { dispatch, audio, importMedia, disconnected }) {
  const clients = new Map();
  const retiring = new Map();
  const file = path.join(profile, socketName);
  const stat = await fsp.lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (stat) {
    if (!stat.isSocket() || stat.uid !== process.getuid()) throw Error('Socket Web inválido.');
    // The app's single-instance lock is held before the runtime starts.
    await fsp.unlink(file);
  }
  let uploading = false;
  const uploadParent = path.join(profile, 'recordings');

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/ready') return json(res, 200, { version: 1 });
    if (req.method === 'GET' && url.pathname === '/events') {
      const client = url.searchParams.get('client');
      if (!uuid.test(client || '')) return json(res, 400, { error: 'Aba inválida.' });
      clearTimeout(retiring.get(client));
      retiring.delete(client);
      const previous = clients.get(client);
      clients.set(client, res);
      previous?.end();
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
      res.write(': Memora\n\n');
      res.once('close', () => {
        if (clients.get(client) !== res) return;
        clients.delete(client);
        const timer = setTimeout(() => {
          retiring.delete(client);
          disconnected(client);
        }, 3000);
        timer.unref();
        retiring.set(client, timer);
      });
      return;
    }
    if (['GET', 'HEAD'].includes(req.method) && url.pathname === '/audio') {
      let result;
      try { result = audio(url.searchParams.get('id'), { range: req.headers.range, head: req.method === 'HEAD' }); }
      catch { return json(res, 404, { error: 'Áudio indisponível.' }); }
      res.writeHead(result.status, result.headers);
      if (result.stream) await pipeline(result.stream, res);
      else res.end();
      return;
    }
    if (req.method === 'POST' && url.pathname === '/action') {
      const message = await readJSON(req);
      if (!uuid.test(message?.client || '') || !Array.isArray(message.args)) throw Error('Pedido inválido.');
      const result = await dispatch(message, () => clients.has(message.client));
      for (const key of ['audio', 'png']) {
        if (result?.[key] instanceof Uint8Array) return json(res, 200, { ...result, [key]: Buffer.from(result[key]).toString('base64') });
      }
      return json(res, 200, result);
    }
    if (req.method === 'POST' && url.pathname === '/import') {
      if (uploading) throw Error('Aguarde a importação atual terminar.');
      const name = path.basename(url.searchParams.get('name') || '');
      const day = url.searchParams.get('day') || '';
      const details = { title: url.searchParams.get('title') ?? '', time: url.searchParams.get('time') ?? '' };
      const length = Number(req.headers['content-length']);
      if (!name || name === '.' || name === '..' || name.length > 240 || /[\x00-\x1f]/.test(name) ||
          !Number.isSafeInteger(length) || length < 1 || length > maxUpload) {
        throw Error('Arquivo inválido. O limite por arquivo é de 8 GB.');
      }
      mediaImportDetails(day, details);
      uploading = true;
      let staging;
      try {
        staging = await fsp.mkdtemp(path.join(uploadParent, '.media-import-'));
        const input = path.join(staging, name);
        let received = 0;
        const limit = new Transform({ transform(chunk, _encoding, callback) {
          received += chunk.length;
          if (received > length) callback(Error('Tamanho de arquivo inválido.'));
          else callback(null, chunk);
        } });
        await pipeline(req, limit, fs.createWriteStream(input, { flags: 'wx', mode: 0o600 }));
        if (received !== length) throw Error('Envio incompleto.');
        const result = await importMedia(input, day, details);
        await fsp.rm(staging, { recursive: true, force: true });
        staging = null;
        return json(res, 200, result);
      } finally {
        try { if (staging) await fsp.rm(staging, { recursive: true, force: true }); }
        finally { uploading = false; }
      }
    }
    return json(res, 404, { error: 'Operação indisponível.' });
  }

  const server = http.createServer((req, res) => {
    void handle(req, res).catch(error => {
      if (res.headersSent) res.destroy();
      else json(res, 400, { error: error.code ? 'Operação indisponível no Memora.' : error.message });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(file, () => { server.removeListener('error', reject); resolve(); });
  });
  try { await fsp.chmod(file, 0o600); }
  catch (error) { server.close(); throw error; }
  return {
    publish(type, data) {
      if (!clients.size) return;
      const message = 'data: ' + JSON.stringify({ type, data }) + '\n\n';
      for (const response of clients.values()) {
        if (response.writableLength > 512 * 1024) response.destroy();
        else response.write(message);
      }
    },
    close() {
      for (const client of new Set([...clients.keys(), ...retiring.keys()])) disconnected(client);
      for (const response of clients.values()) response.end();
      for (const timer of retiring.values()) clearTimeout(timer);
      clients.clear();
      retiring.clear();
      server.close();
      server.closeAllConnections();
    }
  };
}

module.exports = { startWebRuntime, socketName, maxUpload };
