import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import recordings from '../src/recordings.cjs';
import mediaImport from '../src/media-import.cjs';
import libraryModule from '../src/library.cjs';
import preferencesModule from '../src/preferences.cjs';
import openaiModule from '../src/openai-settings.cjs';
import textEditModule from '../src/reader-text-edit.cjs';
import retryModule from '../src/reader-retranscribe.cjs';
import audioModule from '../src/meeting-audio.cjs';
import splitModule from '../src/meeting-split.cjs';
import chatModule from '../src/reader-ai.cjs';
import chatContext from '../src/reader-chat-context.cjs';

const { RecordingStore, RATE, privateJSON } = recordings;
const { mediaImportDetails } = mediaImport;
const { Library, meetingDeletionModes } = libraryModule;
const { Preferences } = preferencesModule;
const { OpenAISettings } = openaiModule;
const { ReaderTextEdit } = textEditModule;
const { ReaderRetranscribe } = retryModule;
const { meetingAudio } = audioModule;

const speakers = [
  { id: 'remote-1', label: 'Marina', source: 'computer' },
  { id: 'remote-2', label: 'Rafael', source: 'computer' },
  { id: 'remote-3', label: 'Clara', source: 'computer' }
];
const lines = [
  [0, 0, 4600, 'Vamos revisar o cronograma de dezembro.'],
  [0, 4800, 8800, 'Hoje precisamos fechar a data da primeira entrega.'],
  [1, 9900, 14900, 'A primeira entrega pode ficar para terça-feira.'],
  [2, 15600, 20200, 'Posso preparar uma versão para a equipe revisar.'],
  [1, 21400, 27000, 'Na quinta-feira a gente confere o que ficou pendente.'],
  [2, 27800, 32000, 'Combinado. Eu atualizo a pauta.'],
  [0, 33300, 37800, 'Vamos registrar também quem fica responsável por cada etapa.'],
  [1, 38900, 43700, 'Eu mando a lista de entregas depois da reunião.'],
  [2, 44800, 48000, 'Perfeito. Podemos seguir com esse plano.']
];
const duration = 49000;
const sources = [{ key: 'computer', label: 'Áudio de demonstração' }];

function syntheticAudio() {
  const pcm = Buffer.alloc(duration * RATE / 500);
  for (const [speaker, start, end] of lines) {
    const first = start * RATE / 1000;
    const last = end * RATE / 1000;
    for (let frame = first; frame < last; frame++) {
      const time = (frame - first) / RATE;
      const envelope = Math.min(1, (frame - first) / 400, (last - frame) / 400);
      const pulse = 0.4 + 0.6 * Math.sin(time * 2 * Math.PI * 2.5) ** 2;
      const tone = Math.sin(time * 2 * Math.PI * [196, 247, 330][speaker]);
      pcm.writeInt16LE(Math.round(900 * tone * envelope * pulse), frame * 2);
    }
  }
  return pcm;
}

function transcript(session, resultId) {
  return {
    schemaVersion: 2, resultId, sessionId: session.metadata.id, startedAt: session.metadata.startedAt,
    engine: { name: 'Demonstração local' }, notices: [], speakers,
    segments: lines.map(([speaker, startMs, endMs, text]) => ({
      source: 'computer', speakerId: speakers[speaker].id, startMs, endMs, text
    }))
  };
}

export function createDemo(root) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'memora-web-'));
  const subscriptions = new Set();
  const publish = (type, data) => subscriptions.forEach(listener => listener({ type, data }));
  let retry, preferences;
  const store = new RecordingStore(path.join(profile, 'recordings'), { runLocal: async (_store, session, job, attempt) => {
    await delay(1200);
    if (job.cancelled) throw Error('Transcrição cancelada.');
    const data = transcript(session, attempt);
    if (job.window) {
      const { startMs, endMs } = job.window;
      data.segments = data.segments.filter(part => part.startMs < endMs && part.endMs > startMs).map(part => ({
        ...part, startMs: Math.max(0, part.startMs - startMs), endMs: Math.min(endMs, part.endMs) - startMs
      }));
    }
    return data;
  }, notify: metadata => {
    publish('workspace');
    publish('operation', retry.status(metadata.id));
    if (['completed', 'review-needed'].includes(metadata.status)) publish('reader', metadata.id);
  } });
  store.checkConfig = () => ({ ready: true, problem: '' });
  store.useStandardBackend();
  const library = new Library(store, path.join(profile, 'whisper'), { getUserName: () => preferences.value.userName });
  const textEdit = new ReaderTextEdit(store, library);
  retry = new ReaderRetranscribe(store, library, { confirm: async () => true });
  preferences = new Preferences(path.join(profile, 'preferences.json'), { register: () => true, unregister() {} });
  const openAI = new OpenAISettings(path.join(profile, 'openai.json'));
  const pcm = syntheticAudio();

  function meeting(title, date, { id = randomUUID(), complete = false, imported = false, hasStartTime } = {}) {
    // Imported demo sessions can be created even while another demo transcription is in progress.
    const startedAt = date.toISOString();
    const directory = path.join(store.root, startedAt.replace(/[:.]/g, '-') + '-' + id);
    fs.mkdirSync(directory, { mode: 0o700 });
    fs.writeFileSync(path.join(directory, 'computer.wav'), Buffer.concat([recordings.wavHeader(pcm.length), pcm]), { mode: 0o600 });
    const metadata = {
      schemaVersion: 1, id, title, startedAt, endedAt: new Date(date.getTime() + duration).toISOString(),
      status: complete ? 'completed' : 'saved', sampleRate: RATE, sources, samples: pcm.length / 2,
      durationMs: duration, error: null, imported, hasStartTime, localOnly: true
    };
    const session = { directory, metadata };
    store.persist(session);
    store.sessions.set(id, session);
    if (complete) privateJSON(path.join(directory, 'transcript.json'), transcript(session, randomUUID()));
    return id;
  }

  const demoDay = new Date();
  demoDay.setHours(10, 15, 0, 0);
  const first = meeting('Planejamento de dezembro', demoDay, { id: '00000000-0000-4000-8000-000000000001', complete: true });
  meeting('Alinhamento de produto', new Date(demoDay.getTime() + 3600000), { id: '00000000-0000-4000-8000-000000000002' });
  meeting('Revisão da entrega', new Date(demoDay.getTime() - 86400000), { id: '00000000-0000-4000-8000-000000000003', complete: true });
  library.annotations.tags(first, ['Planejamento']);
  library.annotations.addMarker(first, 9900, 'Data da entrega');
  const reader = library.transcript(first);
  for (const speaker of reader.speakers) library.nameSpeaker(first, reader.resultId, speaker.id, speaker.name);

  // A built-in image, attached through the same storage contract used by the reader.
  const png = fs.readFileSync(path.join(root, 'assets/memora-icon.png'));
  const fixture = store.sessions.get(first);
  store.active = fixture;
  try {
    library.images.add(first, {
      png, width: png.readUInt32BE(16), height: png.readUInt32BE(20), timeMs: 9900,
      requestedAt: fixture.metadata.startedAt, capturedAt: fixture.metadata.startedAt,
      windowApp: 'Memora', windowTitle: 'Captura de demonstração'
    });
  } finally { store.active = null; }

  const panelState = {
    ready: true, message: 'Dispositivos de demonstração',
    levels: { microphone: 0, computer: 0 },
    sources: {
      microphone: { value: 'default', options: [{ value: 'default', label: 'Microfone de demonstração' }] },
      computer: { value: 'system-default', options: [{ value: 'system-default', label: 'Áudio de demonstração' }] }
    }
  };
  const available = id => Boolean(id && library.list().some(session => session.id === id && (session.hasTranscript || session.hasAudio)));
  const onChange = result => { publish('workspace'); return result; };
  const markers = id => library.annotations.notes(id).markers;
  const ram = { ram: 184000000, modelRam: null, partial: true };
  function summary(id) {
    const transcript=library.transcript(id);
    if(transcript.summary)return transcript.summary;
    const cite = transcript.segments.find(segment => segment.speakerId === 'remote-2');
    return {
      coverage: 'Resumo de demonstração', decisions: cite ? [{ text: 'Preparar a primeira entrega para terça-feira.', citations: [cite] }] : [],
      actions: [], pending: []
    };
  }
  const chat=new chatModule.ReaderAI({
    settings:{value:{enabled:true,consent:true,summaryEnabled:true,textModel:'gpt-6.2-sol',summaryTemplate:'Resuma a reunião de demonstração.'}},
    vault:{status:()=>({configured:true})},summaries:new Set(),
    library:{
      annotations:library.annotations,session:id=>{
        const session=library.session(id);
        return {...session,metadata:{...session.metadata,localOnly:false}};
      },
      transcript:id=>({...library.transcript(id),summary:summary(id)}),
      protected:id=>library.protected(id)||chat.service.summaries.has(id)
    },
    client:{structured:async(_model,input,schema)=>{
      if(schema.required.includes('decisions')){
        const source=input.at(-1).content;
        const segments=JSON.parse(source.slice(source.indexOf('\n')+1));
        const cite=segments.find(segment=>segment.text.includes('A primeira entrega pode ficar'))||segments[0];
        return {decisions:[{text:cite.text,citations:[cite.segmentId]}],actions:[],pending:[],missing:[]};
      }
      const rows=input[1].content.split('\n').filter(line=>/^\d+\|\d+\|\d+\|\d+\|"/.test(line));
      const row=rows.find(line=>line.includes('A primeira entrega pode ficar'))||rows[0];
      const words=row?.split('|').slice(4).join('|');
      return {
        value:{parts:row?[{text:JSON.parse(words),references:[Number(row.split('|')[0])]}]:[],limitation:row?'':'Sem evidência na demonstração.'},
        inputTokens:input.reduce((total,item)=>total+chatContext.estimateTokens(item.content),0)
      };
    }}
  });
  const saveRename = (id, title) => {
    const value = library.rename(id, title);
    publish('renamed', { id, title: value.title });
    return onChange(value);
  };

  const calls = new Map(Object.entries({
    'workspace.info': ({ lastId, view }) => ({
      sessions: library.list(), processing: store.processing(), active: null, panelState, meetingDeletionModes,
      preferences: preferences.info(), readerAvailable: available(lastId), currentView: view,
      openai: { settings: openAI.info(), key: { configured: false } },
      windowImages: { message: 'Janela de demonstração' }
    }),
    'workspace.preferences': (_c, value) => onChange(preferences.update(value)),
    'workspace.openaiSettings': (_c, value) => onChange(openAI.update(value)),
    'workspace.refreshSources': () => true,
    'workspace.audioApps': () => [{ id: 'local.memora.demo', name: 'Memora · demonstração', running: true }],
    'workspace.chooseImageWindow': () => true,
    'workspace.rename': (_c, id, title) => saveRename(id, title),
    'workspace.tags': (_c, id, tags) => onChange(library.annotations.tags(id, tags)),
    'workspace.transcribe': (_c, id) => store.requestTranscription(id),
    'workspace.cancelQueued': (_c, id) => store.cancelQueued(id),
    'workspace.cancelAnalysis': (_c, id, attempt) => store.cancelAnalysis(id, attempt),
    'workspace.importMedia': (_c, name, day, details) => {
      if (typeof name !== 'string') throw Error('Arquivo inválido.');
      const { start, title, hasStartTime } = mediaImportDetails(day, details);
      const filename = path.parse(path.basename(name)).name.replace(/[\x00-\x1f]/g, '').slice(0, 160);
      return store.requestTranscription(meeting(title || filename || 'Mídia de demonstração', start, { imported: true, hasStartTime }));
    },
    'workspace.storage': () => library.storage(),
    'workspace.memory': () => ram,
    'workspace.cleanupPreview': (_c, options) => {
      const { date, audio, transcripts, images } = options;
      return library.preview({ date, audio, transcripts, images });
    },
    'workspace.cleanupApply': ({ lastId }, token) => {
      const result = onChange(library.apply(token));
      return { ...result, readerAvailable: available(lastId) };
    },
    'workspace.deleteMeeting': (_c, id, mode) => onChange(library.apply(library.previewMeeting(id, mode).token)),
    'reader.get': ({ id }) => {
      const data = library.reader(id, { management: true });
      if(data.hasTranscript)data.summary=summary(id);
      return {
      ...data,
      images: library.images.list(id), comments: library.annotations.comments(id).items, canSplit: data.audioSources.length > 0,
      audioUrl: data.audioSources.length ? '/web/audio?id=' + encodeURIComponent(id) : null,
      ai: data.hasTranscript ? {...chat.state(id,data),notice:'Respostas de demonstração.'} : null,
      defaultUserName: preferences.info().userName, retry: retry.status(id), textEdit: textEdit.status(id)
    }; },
    'reader.image': ({ id }, imageId) => library.images.read(id, imageId),
    'reader.comment': (_c, id, revision, change) => library.annotations.changeComment(id, revision, change,()=>({...library.transcript(id),summary:summary(id)})),
    'reader.split': (_c, id, revision, atMs) => {
      if(library.reader(id).revision!==revision)throw Error('A gravação mudou.');
      return splitModule.splitMeeting(library,id,atMs).then(onChange);
    },
    'reader.rename': (_c, id, title) => saveRename(id, title),
    'reader.retryState': (_c, id) => retry.status(id),
    'reader.retranscribe': (_c, id, revision, range) => retry.request(id, revision, undefined, range),
    'reader.phrase': ({ id }, ...args) => library.phrase(id, ...args),
    'reader.block': ({ id }, ...args) => library.block(id, ...args),
    'reader.clips': ({ id }, ...args) => library.speakerClips(id, ...args),
    'reader.clip': ({ id }, ...args) => library.speakerClip(id, ...args),
    'reader.sample': ({ id }, ...args) => library.sample(id, ...args),
    'reader.name': ({ id }, ...args) => library.nameSpeaker(id, ...args),
    'reader.review': (_c, id, revision, segment, selection) => onChange(library.annotations.review(id, revision, segment, selection, preferences.info().userName)),
    'reader.decide': (_c, ...args) => onChange(library.decisions.apply(...args)),
    'reader.addMarker': (_c, id, revision, time, label) => {
      if (library.transcript(id).revision !== revision) throw Error('A transcrição mudou.');
      library.annotations.addMarker(id, time, label);
      return onChange(markers(id));
    },
    'reader.removeMarker': (_c, id, marker) => onChange(library.annotations.removeMarker(id, marker)),
    'reader.beginWordEdit': (_c, ...args) => textEdit.beginWord(...args),
    'reader.beginBlockEdit': (_c, ...args) => textEdit.beginBlock(...args),
    'reader.saveTextEdit': (_c, id, token, value) => {
      const data = textEdit.save(id, token, value);
      return { revision: data.revision };
    },
    'reader.endTextEdit': (_c, ...args) => textEdit.end(...args),
    'reader.exportText': (_c, id, revision) => {
      if (library.transcript(id).revision !== revision) throw Error('A transcrição mudou.');
      return { text: library.exportText(id) };
    },
    'reader.summary': (_c, id, revision, regenerate) => chat.summarize(id,revision,regenerate),
    'reader.question': ({client},id,revision,question,commentIds,options) => chat.ask(id,revision,question,commentIds,options,client),
    'reader.clearChat': ({client},id,chatId) => chat.clear(id,chatId,client),
    'images.list': ({ id }) => ({ title: library.session(id).metadata.title, images: library.images.list(id) }),
    'images.read': ({ id }, image) => library.images.read(id, image)
  }));
  return {
    subscribe: listener => subscriptions.add(listener),
    audio: (id, options) => meetingAudio(library.session(id), options),
    async dispatch({ action, args, sessionId, lastId, view } = {}) {
      const operation = calls.get(action);
      if (!operation || !Array.isArray(args)) throw Error('Ação indisponível na prévia.');
      const result = await operation({ id: sessionId || first, lastId, view }, ...args);
      if (result?.audio instanceof Uint8Array) return { ...result, audio: Buffer.from(result.audio).toString('base64') };
      if (result?.png instanceof Uint8Array) return { ...result, png: Buffer.from(result.png).toString('base64') };
      return result ?? null;
    },
    dispose: () => fs.rmSync(profile, { recursive: true, force: true })
  };
}
