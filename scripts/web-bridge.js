(() => {
  const readOnly = document.currentScript.hasAttribute('data-read-only');
  const connected = document.currentScript.hasAttribute('data-connected');
  const client = connected ? crypto.randomUUID() : null;
  const proof = connected ? localStorage.getItem('memora-web-proof') : null;
  const params = new URLSearchParams(location.search);
  const pages = { history: 'workspace', settings: 'workspace', reader: 'reader', storage: 'storage', images: 'images' };
  const page = location.pathname.split('/').at(-1);
  const view = page === 'workspace.html' ? (params.get('view') === 'settings' ? 'settings' : 'history') : page.replace('.html', '');
  const sessionId = params.get('id');
  let lastId = sessionId || sessionStorage.getItem('memora-preview-reader');
  let edit;
  const listeners = new Map();
  const emit = (event, value) => listeners.get(event)?.forEach(listener => listener(value));
  const listen = (event, listener) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(listener);
  };
  function connectEvents() {
    const endpoint = connected ? '/web/events?' + new URLSearchParams({ client, proof }) : '/web/events';
    const source = new EventSource(endpoint);
    let opened = false;
    source.onopen = () => {
      if (opened) {
        if (view === 'reader' && !edit) emit('reader', lastId);
        else if (view !== 'reader') emit('workspace');
      }
      opened = true;
    };
    source.onmessage = ({ data: message }) => {
      const { type, data } = JSON.parse(message);
      if ((type === 'reader' && (edit || data && data !== lastId)) || (type === 'renamed' && data.id !== lastId)) return;
      if (type === 'operationRefresh') {
        if (view === 'reader' && lastId) void refreshOperation();
        return;
      }
      emit(type, data);
    };
    return source;
  }
  let events = readOnly ? null : connectEvents();
  let operationRevision = 0;
  async function withReaderProgress(state) {
    if (!connected || !state?.working || Object.hasOwn(state, 'progress')) return state;
    // A running version of the desktop app may still report progress only through workspace.info.
    try {
      const { processing } = await request('workspace.info');
      if (processing?.id === state.id) {
        return { ...state, progress: processing.cancelling ? { stage: 'cancelling' } : processing.progress };
      }
    } catch { /* Keep the operation state if the progress request fails. */ }
    return state;
  }
  const retryState = async id => withReaderProgress(await request('reader.retryState', id));
  async function refreshOperation() {
    const revision = ++operationRevision;
    try {
      const state = await retryState(lastId);
      if (revision === operationRevision) emit('operation', state);
    } catch { /* The reader's next refresh reports an unavailable meeting. */ }
  }

  async function request(action, ...args) {
    const response = await fetch('/web/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(connected && { 'X-Memora-Web': proof }) },
      body: JSON.stringify({ action, args, view, sessionId: sessionId || lastId, lastId, client }),
      keepalive: action === 'reader.endTextEdit'
    });
    return resultOf(response);
  }

  async function resultOf(response) {
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    for (const key of ['audio', 'png']) {
      if (typeof result?.[key] === 'string') result[key] = Uint8Array.from(atob(result[key]), byte => byte.charCodeAt(0));
    }
    return result;
  }

  const bind = (group, names) => Object.fromEntries(names.map(name => [
    name, (...args) => request(group + '.' + name, ...args)
  ]));
  const go = (target, id) => {
    if (!Object.hasOwn(pages, target)) return false;
    if (readOnly && (target === 'settings' || target === 'storage')) return false;
    if (edit) { emit('editBlocked', 'Salve ou cancele a edição antes de sair.'); return false; }
    const query = new URLSearchParams({ view: target });
    if (id) query.set('id', id);
    location.assign('/src/' + pages[target] + '.html?' + query);
    return true;
  };
  const remember = id => {
    lastId = id;
    sessionStorage.setItem('memora-preview-reader', id);
  };
  const close = () => { if (view !== 'history') go('history'); };
  const unsupported = async () => { throw Error('Disponível no Memora para macOS.'); };
  const confirmRequest = (message, action) => window.confirm(message) ? action() : { cancelled: true };
  const nativeOnly = (...names) => connected ? bind('workspace', names) : Object.fromEntries(names.map(name => [name, unsupported]));
  const importMedia = async (file, day, { title = '', time = '' } = {}) => {
    if (!connected) return request('workspace.importMedia', file.name, day, { title, time });
    const response = await fetch('/web/import?' + new URLSearchParams({ name: file.name, day, title, time }), {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Memora-Web': proof }, body: file
    });
    return resultOf(response);
  };

  window.memoraNavigation = { readOnly, open: target => go(target, target === 'reader' ? lastId : null) };
  window.memora = {
    readOnly,
    ...bind('workspace', ['info', 'preferences', 'openaiSettings', 'refreshSources', 'audioApps',
      'chooseImageWindow', 'rename', 'tags', 'transcribe', 'cancelQueued', 'cancelAnalysis',
      'storage', 'memory', 'cleanupPreview']),
    ...nativeOnly('reveal', 'saveOpenAIKey', 'removeOpenAIKey', 'testOpenAIKey', 'testOpenAIDiagnostic'),
    ...(connected && bind('workspace', ['showControls'])),
    changed: callback => listen('workspace', callback),
    state: callback => listen('state', callback),
    close,
    reader: async id => { if (go('reader', id)) remember(id); return true; },
    images: async id => go('images', id),
    importMedia,
    cleanupApply: async token => connected ? request('workspace.cleanupApply', token) : confirmRequest('Aplicar a limpeza aos arquivos de demonstração?', () => request('workspace.cleanupApply', token)),
    deleteMeeting: async (id, mode) => connected ? request('workspace.deleteMeeting', id, mode) : confirmRequest('Confirmar a exclusão nesta demonstração?', () => request('workspace.deleteMeeting', id, mode))
  };

  async function beginEdit(action, ...args) {
    edit = await request(action, ...args);
    return edit;
  }
  window.reader = {
    readOnly,
    ...bind('reader', ['phrase', 'block', 'clips', 'clip', 'sample', 'name', 'review', 'rename',
      'addMarker', 'removeMarker', 'saveTextEdit', 'summary', 'question', 'clearChat', 'comment', 'image', 'split']),
    retryState,
    get: async () => {
      const data = await request('reader.get');
      if (connected && data.audioUrl) {
        const url = new URL(data.audioUrl, location.origin);
        url.searchParams.set('proof', proof);
        data.audioUrl = url.pathname + url.search;
      }
      remember(data.id);
      data.retry = await withReaderProgress(data.retry);
      return data;
    },
    changed: callback => listen('reader', callback),
    operation: callback => listen('operation', callback),
    renamed: callback => listen('renamed', callback),
    editBlocked: callback => listen('editBlocked', callback),
    profile: callback => listen('profile', callback),
    close,
    images: async () => go('images', lastId),
    beginWordEdit: (...args) => beginEdit('reader.beginWordEdit', ...args),
    beginBlockEdit: (...args) => beginEdit('reader.beginBlockEdit', ...args),
    endTextEdit: async (id, token) => {
      const result = await request('reader.endTextEdit', id, token);
      edit = null;
      return result;
    },
    retranscribe: async (id, revision, range) => {
      const run = () => request('reader.retranscribe', id, revision, range);
      return revision && !connected ? confirmRequest('Refazer a transcrição de demonstração?', run) : run();
    },
    decide: async (...args) => connected ? request('reader.decide', ...args) : confirmRequest('Aplicar a decisão de revisão nesta demonstração?', () => request('reader.decide', ...args)),
    exportText: async (...args) => {
      const { text } = await request('reader.exportText', ...args);
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'Memora-revisado.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { cancelled: false };
    }
  };
  window.meetingImages = bind('images', ['list', 'read']);
  window.addEventListener('pagehide', () => {
    events?.close();
    if (edit) void request('reader.endTextEdit', edit.id, edit.token).catch(() => {});
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    if (!readOnly) events = connectEvents();
    if (view === 'reader') emit('reader', lastId);
    else emit('workspace');
  });
})();
