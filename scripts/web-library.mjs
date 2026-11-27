import fs from 'node:fs';
import path from 'node:path';
import recordings from '../src/recordings.cjs';
import libraryModule from '../src/library.cjs';
import audioModule from '../src/meeting-audio.cjs';

const { readRecordingSession, listRecordings } = recordings;
const { Library } = libraryModule;
const { meetingAudio } = audioModule;
const readOnly = 'Prévia local em modo somente leitura.';

export function createWebLibrary(profile) {
  const root = path.join(profile, 'recordings');
  function snapshot() {
    const sessions = new Map();
    // RecordingStore's constructor recovers interrupted sessions and writes to disk.
    // Read the same session format without running recovery, capture or the queue.
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      try {
        const session = readRecordingSession(root, entry);
        if (session) sessions.set(session.metadata.id, session);
      } catch { /* A missing or damaged session can be skipped. */ }
    }
    const store = { root, sessions, list: () => listRecordings(sessions) };
    const preferences = path.join(profile, 'preferences.json');
    let userName = '';
    try {
      if (fs.lstatSync(preferences).isFile()) {
        const value = JSON.parse(fs.readFileSync(preferences, 'utf8')).userName;
        if (typeof value === 'string' && value.length <= 100) userName = value;
      }
    } catch { /* Speaker names saved in meetings are still available. */ }
    return new Library(store, path.join(profile, 'whisper'), { getUserName: () => userName });
  }

  const retry = id => ({ id, enabled: false, reason: readOnly });
  const operations = new Map(Object.entries({
    'workspace.info': (library, { lastId, view }) => ({
      sessions: view === 'history' ? library.list() : [],
      currentView: view,
      readerAvailable: library.store.sessions.has(lastId),
      preferences: {},
      active: null,
      processing: null,
      panelState: { ready: false }
    }),
    'reader.get': (library, { sessionId }) => {
      const data = library.reader(sessionId, { management: true });
      return {
        ...data,
        images: library.images.list(sessionId),
        comments: data.hasTranscript ? library.annotations.comments(sessionId).items : [],
        audioUrl: data.audioSources.length ? '/web/audio?id=' + encodeURIComponent(sessionId) : null,
        ai: data.hasTranscript ? { enabled: false, summaryEnabled: false, reason: readOnly } : null,
        defaultUserName: library.getUserName(),
        retry: retry(sessionId)
      };
    },
    'reader.retryState': (_library, { sessionId }) => retry(sessionId),
    'reader.image': (library, { sessionId }, imageId) => library.images.read(sessionId, imageId),
    'reader.phrase': (library, { sessionId }, ...args) => library.phrase(sessionId, ...args),
    'reader.block': (library, { sessionId }, ...args) => library.block(sessionId, ...args),
    'reader.clips': (library, { sessionId }, ...args) => library.speakerClips(sessionId, ...args),
    'reader.clip': (library, { sessionId }, ...args) => library.speakerClip(sessionId, ...args),
    'reader.sample': (library, { sessionId }, ...args) => library.sample(sessionId, ...args),
    'reader.exportText': (library, { sessionId }, id, revision) => {
      if (id !== sessionId || library.transcript(id).revision !== revision) throw Error('A transcrição mudou.');
      return { text: library.exportText(id) };
    },
    'images.list': (library, { sessionId }) => ({
      title: library.session(sessionId).metadata.title || 'Imagens da reunião',
      images: library.images.list(sessionId)
    }),
    'images.read': (library, { sessionId }, imageId) => library.images.read(sessionId, imageId)
  }));

  return {
    audio: (id, options) => meetingAudio(snapshot().session(id), options),
    async dispatch({ action, args, ...context } = {}) {
      const operation = operations.get(action);
      if (!operation || !Array.isArray(args)) throw Error(readOnly);
      const result = await operation(snapshot(), context, ...args);
      if (result?.audio instanceof Uint8Array) return { ...result, audio: Buffer.from(result.audio).toString('base64') };
      if (result?.png instanceof Uint8Array) return { ...result, png: Buffer.from(result.png).toString('base64') };
      return result;
    }
  };
}
