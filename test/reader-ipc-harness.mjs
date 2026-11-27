import fs from 'node:fs';
import vm from 'node:vm';

const main = fs.readFileSync(new URL('../src/main.cjs', import.meta.url), 'utf8');
const registration = main.slice(main.indexOf('  const readerHandler='), main.indexOf("  ipcMain.on('reader:close'"));

export function captureReaderIPC(overrides = {}) {
  const handlers = new Map();
  const scope = {
    reader: { webContents: {} }, readerId: 'one', readerAudioToken: 'fixture', webEditOwner: null,
    readerActions: new Map(), ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    windowAlive: reader => Boolean(reader && !reader.isDestroyed?.() && !reader.webContents.isDestroyed?.()),
    require: () => ({ ReaderAI: class { constructor(service) { return service; } } }),
    optionalOpenAI: {}, ...overrides
  };
  vm.runInNewContext(registration, scope);
  return { scope, handlers };
}
