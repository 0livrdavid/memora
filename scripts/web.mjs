import { createServer, request as httpRequest } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { createDemo } from './web-demo.mjs';
import { createWebLibrary } from './web-library.mjs';
import runtime from '../src/web-runtime.cjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const pages = new Set(['/src/workspace.html', '/src/reader.html', '/src/storage.html', '/src/images.html']);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

const { values: options } = parseArgs({ options: {
  port: { type: 'string', default: '4173' }, demo: { type: 'boolean' }, 'read-only': { type: 'boolean' }
} });
const port = Number(options.port);
if (!/^\d+$/.test(options.port) || port > 65535 || options.demo && options['read-only']) {
  throw Error('Use npm run web -- [--port <porta>] [--demo | --read-only].');
}

const demo = options.demo === true;
const readOnly = options['read-only'] === true;
const connected = !demo && !readOnly;
const profile = process.env.SONORA_DATA || join(root, '.local');
const socketPath = join(profile, runtime.socketName);
const backend = demo ? createDemo(root) : readOnly ? createWebLibrary(profile) : null;
const browserCookie = connected ? randomBytes(32).toString('hex') : '';
const browserProof = connected ? randomBytes(32).toString('hex') : '';
let ticket = connected ? randomBytes(24).toString('hex') : '';
const clients = new Set();
backend?.subscribe?.(event => {
  for (const client of clients) client.write('data: ' + JSON.stringify(event) + '\n\n');
});

const cookie = 'memora_web';
function authorized(request) {
  const value = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookie + '='));
  return Boolean(value && matches(value.slice(cookie.length + 1), browserCookie));
}

function matches(value, secret) {
  return Boolean(secret && typeof value === 'string' && /^[0-9a-f]+$/.test(value) &&
    value.length === secret.length && timingSafeEqual(Buffer.from(value), Buffer.from(secret)));
}

function forward(request, response, target) {
  const headers = {};
  for (const name of ['content-type', 'content-length', 'range']) {
    if (request.headers[name] !== undefined) headers[name] = request.headers[name];
  }
  const upstream = httpRequest({ socketPath, path: target, method: request.method, headers }, reply => {
    if (response.destroyed) return reply.destroy();
    response.writeHead(reply.statusCode, reply.headers);
    reply.on('error', error => response.destroy(error));
    response.once('close', () => reply.destroy());
    reply.pipe(response);
  });
  upstream.on('error', () => {
    if (!response.headersSent) json(response, 503, { error: 'Conexão com o Memora interrompida. Abra o aplicativo no Mac.' });
    else response.destroy();
  });
  response.once('close', () => upstream.destroy());
  request.pipe(upstream);
}

async function runtimeReady() {
  const stat = await lstat(socketPath).catch(() => null);
  if (!stat?.isSocket() || stat.uid !== process.getuid() || (stat.mode & 0o077)) return false;
  return new Promise(resolve => {
    const request = httpRequest({ socketPath, path: '/ready', timeout: 1500 }, reply => {
      let data = '';
      reply.setEncoding('utf8');
      reply.on('data', chunk => { data += chunk; });
      reply.on('end', () => {
        try { resolve(reply.statusCode === 200 && JSON.parse(data).version === 1); }
        catch { resolve(false); }
      });
      reply.on('error', () => resolve(false));
    });
    request.on('error', () => resolve(false));
    request.on('timeout', () => request.destroy());
    request.end();
  });
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readRequest(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 128 * 1024) throw Error('Pedido grande demais.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks));
}

async function handle(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  response.setHeader('Referrer-Policy', 'no-referrer');
  const allowed = ['127.0.0.1', 'localhost'].map(host => host + ':' + server.address().port);
  if (!allowed.includes(request.headers.host)) return json(response, 403, { error: 'Endereço local inválido.' });
  const origin = 'http://' + request.headers.host;
  const url = new URL(request.url, origin);
  if (url.origin !== origin) return json(response, 403, { error: 'Origem inválida.' });
  const { pathname, searchParams } = url;

  if (connected && pathname === '/web/connect') {
    if (request.method === 'POST' && request.headers.origin === origin && request.headers['content-type'] === 'application/json') {
      const { code } = await readRequest(request);
      if (!matches(code, ticket)) return json(response, 403, { error: 'Use o link de conexão exibido por npm run web.' });
      ticket = '';
      response.setHeader('Set-Cookie', `${cookie}=${browserCookie}; HttpOnly; SameSite=Strict; Path=/`);
      return json(response, 200, { proof: browserProof });
    }
    if (request.method === 'GET') {
      if (authorized(request)) { response.writeHead(303, { Location: '/' }); return response.end(); }
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"
      });
      return response.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Conectar ao Memora</title><main><h1>Conectar ao Memora</h1><p id="status" role="status">Abra o link de conexão exibido por npm run web.</p></main><script src="/web/connect.js"></script></html>');
    }
    return json(response, 403, { error: 'Origem inválida.' });
  }
  if (connected && pathname === '/web/connect.js' && request.method === 'GET') {
    const script = await readFile(join(root, 'scripts/web-connect.js'));
    response.writeHead(200, { 'Content-Type': mime['.js'] });
    return response.end(script);
  }
  if (connected && !authorized(request)) {
    if (request.method === 'GET' && (pages.has(pathname) || pathname === '/')) {
      response.writeHead(303, { Location: '/web/connect' });
      return response.end();
    }
    return json(response, 401, { error: 'Conecte esta aba ao Memora.' });
  }
  if (connected && ['/web/action', '/web/import', '/web/events', '/web/audio'].includes(pathname)) {
    const proof = request.method === 'POST' ? request.headers['x-memora-web'] : searchParams.get('proof');
    if (!matches(proof, browserProof)) return json(response, 403, { error: 'Sessão do Memora Web inválida.' });
    searchParams.delete('proof');
  }

  if (request.method === 'POST' && pathname === '/web/action') {
    if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/json') {
      return json(response, 403, { error: 'Origem inválida.' });
    }
    if (connected) return forward(request, response, '/action');
    try { return json(response, 200, await backend.dispatch(await readRequest(request))); }
    catch (error) { return json(response, 400, { error: error.code ? 'Dados indisponíveis no perfil do Memora.' : error.message }); }
  }
  if (connected && request.method === 'POST' && pathname === '/web/import') {
    if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/octet-stream') {
      return json(response, 403, { error: 'Origem inválida.' });
    }
    const size = Number(request.headers['content-length']);
    if (!Number.isSafeInteger(size) || size < 1 || size > runtime.maxUpload) return json(response, 413, { error: 'O limite por arquivo é de 8 GB.' });
    return forward(request, response, '/import?' + searchParams);
  }
  if (!['GET', 'HEAD'].includes(request.method)) return json(response, 405, { error: 'Método inválido.' });
  if (pathname === '/web/audio') {
    if (!demo && request.headers['sec-fetch-site'] !== 'same-origin') return json(response, 403, { error: 'Origem inválida.' });
    if (connected) return forward(request, response, '/audio?' + searchParams);
    let audio;
    try { audio = backend.audio(searchParams.get('id'), { range: request.headers.range, head: request.method === 'HEAD' }); }
    catch { return json(response, 404, { error: 'Áudio indisponível.' }); }
    response.writeHead(audio.status, audio.headers);
    if (!audio.stream) return response.end();
    response.once('close', () => audio.stream.destroy());
    audio.stream.on('error', error => response.destroy(error));
    audio.stream.pipe(response);
    return;
  }
  if (pathname === '/' || readOnly && (pathname === '/src/storage.html' ||
    pathname === '/src/workspace.html' && searchParams.get('view') === 'settings')) {
    response.writeHead(302, { Location: '/src/workspace.html?view=history' });
    return response.end();
  }
  if ((demo || connected) && pathname === '/web/events' && request.method === 'GET') {
    if (request.headers['sec-fetch-site'] === 'cross-site') return json(response, 403, { error: 'Origem inválida.' });
    if (connected) return forward(request, response, '/events?' + searchParams);
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    response.write(': Memora\n\n');
    clients.add(response);
    response.on('close', () => clients.delete(response));
    return;
  }

  const page = pages.has(pathname);
  const bridge = pathname === '/web/bridge.js';
  const ui = /^\/src\/[\w.-]+\.(?:m?js|css)$/.test(pathname);
  const asset = /^\/assets\/memora-[\w@.-]+\.(?:png|svg)$/.test(pathname);
  if (!page && !bridge && !ui && !asset) return json(response, 404, { error: 'Arquivo indisponível.' });
  const file = join(root, bridge ? 'scripts/web-bridge.js' : pathname.slice(1));
  if (!(await lstat(file).catch(() => null))?.isFile()) return json(response, 404, { error: 'Arquivo indisponível.' });
  let content = await readFile(file);
  if (page) {
    // The native HTML stays intact. Only this response installs the web bridge and its local transport.
    content = content.toString('utf8')
      .replace("connect-src 'none'", "connect-src 'self'")
      .replace("media-src blob:", "media-src 'self' blob:")
      .replace('</head>', `<script src="/web/bridge.js"${readOnly ? ' data-read-only' : connected ? ' data-connected' : ''}></script></head>`);
  }
  response.writeHead(200, { 'Content-Type': mime[extname(file)] });
  response.end(request.method === 'HEAD' ? undefined : content);
}

const server = createServer((request, response) => {
  void handle(request, response).catch(error => {
    if (!response.headersSent) json(response, 500, { error: 'Falha na prévia local.' });
    else response.end();
    console.error('Falha no servidor local do Memora.');
  });
});
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'Porta em uso. Use npm run web -- --port 4174.' : error.message);
  process.exitCode = 1;
});
if (connected && !await runtimeReady()) {
  console.error('Abra uma versão atualizada do Memora no Mac usando este perfil. Para consultar sem conexão, use npm run web -- --read-only.');
  process.exitCode = 1;
} else {
  server.listen(port, '127.0.0.1', () => {
    const base = 'http://127.0.0.1:' + server.address().port;
    if (connected) {
      console.log('Memora Web · abra uma vez neste navegador: ' + base + '/web/connect#' + ticket);
      setTimeout(() => { ticket = ''; }, 10 * 60_000).unref();
    } else {
      console.log('Memora Web · ' + base);
      console.log(demo ? 'Perfil temporário de demonstração.' : 'Biblioteca do Memora · somente leitura.');
    }
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  for (const client of clients) client.end();
  server.close();
  server.closeAllConnections();
});
process.on('exit', () => backend?.dispose?.());
