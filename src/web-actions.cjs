const workspace = new Map(Object.entries({
  info: 'info', preferences: 'preferences', openaiSettings: 'openai-settings', refreshSources: 'refresh-sources',
  audioApps: 'audio-apps', chooseImageWindow: 'choose-image-window', rename: 'rename', tags: 'tags',
  transcribe: 'transcribe', cancelQueued: 'cancel-queued', cancelAnalysis: 'cancel-analysis',
  storage: 'storage', memory: 'memory', cleanupPreview: 'cleanup-preview', cleanupApply: 'cleanup-apply',
  deleteMeeting: 'delete-meeting', reveal: 'reveal', saveOpenAIKey: 'openai-key-save',
  removeOpenAIKey: 'openai-key-remove', testOpenAIKey: 'openai-key-test', testOpenAIDiagnostic: 'openai-diagnostic',
  showControls: 'show-controls'
}));
const reader = new Map(Object.entries({
  get: 'get', phrase: 'phrase', block: 'block', clips: 'clips', clip: 'clip', sample: 'sample',
  name: 'name', review: 'review', rename: 'rename', addMarker: 'marker-add', removeMarker: 'marker-remove',
  retryState: 'retry-state', beginWordEdit: 'edit-word', beginBlockEdit: 'edit-block', saveTextEdit: 'edit-save',
  endTextEdit: 'edit-end', summary: 'summary', question: 'question', clearChat: 'chat-clear', retranscribe: 'retranscribe',
  decide: 'decide', exportText: 'export', comment: 'comment', image: 'image', split: 'split'
}));
const views = new Set(['history', 'reader', 'settings', 'storage', 'images']);

function createWebDispatch({ workspaceActions, readerActions, library, parent }) {
  return ({ action, args, client, view, sessionId, lastId }, stillViewing) => {
    if (typeof action !== 'string' || !views.has(view)) throw Error('Tela ou ação inválida.');
    const [group, name, extra] = action.split('.');
    if (extra !== undefined) throw Error('Ação indisponível.');
    const context = { web: true, view, client, id: sessionId, lastId, win: parent(), stillViewing };
    if (group === 'workspace' && workspace.has(name)) return workspaceActions.get(workspace.get(name))(context, ...args);
    if (group === 'reader' && view === 'reader' && reader.has(name)) {
      library.session(sessionId);
      return readerActions.get(reader.get(name))(context, ...args);
    }
    if (group === 'images' && view === 'images') {
      if (name === 'list') return { title: library.session(sessionId).metadata.title || 'Imagens da reunião', images: library.images.list(sessionId) };
      if (name === 'read') return library.images.read(sessionId, args[0]);
    }
    throw Error('Ação indisponível.');
  };
}

module.exports = { createWebDispatch };
