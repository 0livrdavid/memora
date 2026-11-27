const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const {RunHistory}=require('./run-history.cjs');
const {recoverMeetingSplits}=require('./meeting-split.cjs');

const { qualityOf } = require('./transcript-quality.cjs');
const experimental=require('./experimental.cjs');
const {trackProcess,stopProcess}=require('./transcription-process.cjs');
const { RATE, wavHeader } = require('./meeting-audio.cjs');
const { mediaImportDetails } = require('./media-import.cjs');
const { normalizeWindow, stageWindow, restoreWindow } = require('./transcription-window.cjs');
const importPrefix = '.media-import-';
function privateJSON(file, value) {
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.chmodSync(temporary, 0o600); fs.renameSync(temporary, file);
}
function segmentsFromJSON(data, source) {
  if (!Array.isArray(data.transcription)) throw new Error('JSON incompatível com whisper-cli.');
  return data.transcription.map(item => {
    const start = item.offsets?.from, end = item.offsets?.to;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || typeof item.text !== 'string') throw new Error('Timestamps inválidos do Whisper.');
    return { source, startMs: start, endMs: end, text: item.text.trim() };
  }).filter(item => item.text);
}
function readRecordingSession(root, entry) {
  if (!entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}T[\d-]+Z-[a-f0-9-]+$/.test(entry.name)) return null;
  const directory = path.join(root, entry.name);
  const file = path.join(directory, 'session.json');
  if (!fs.lstatSync(file).isFile()) return null;
  const metadata = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof metadata.id !== 'string' || !Array.isArray(metadata.sources) ||
      !metadata.sources.every(source => ['microphone', 'computer'].includes(source?.key))) return null;
  return { metadata, directory };
}
function listRecordings(sessions, queue = []) {
  return [...sessions.values()].map(({ metadata }) => {
    const position = queue.indexOf(metadata.id) + 1;
    return position ? { ...metadata, queuePosition: position } : metadata;
  }).sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
}
class RecordingStore {
  constructor(root, options = {}) {
    this.closed = false; this.recordingReservation = null;
    this.transcriptionQueue = []; this.queuedWindows = new Map(); this.queueDrainScheduled = false; this.queueStarting = false;
    this.runLocal = options.runLocal;
    this.root = root; this.active = null; this.job = null; this.sessions = new Map();this.splitting=new Set();
    this.cancelGraceMs = options.cancelGraceMs ?? 5000;
    this.history=new RunHistory(path.join(path.dirname(this.root),'transcription-timings.json'));this.spawn = options.spawn || spawn; this.notify = options.notify || (() => {});
    fs.mkdirSync(root, { recursive: true, mode: 0o700 }); fs.chmodSync(root, 0o700);
    this.configFile = path.join(root, 'whisper-config.json');
    try { this.config = JSON.parse(fs.readFileSync(this.configFile, 'utf8')); } catch { this.config = { binary: '', model: '', language: 'auto', threads: 4 }; }
    recoverMeetingSplits(root);
    // Only this private recordings directory is scanned, never arbitrary user paths.
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && /^\.media-import-[a-zA-Z0-9]{6}$/.test(entry.name)) {
        try { fs.rmSync(path.join(root, entry.name), { recursive: true, force: true }); } catch {}
        continue;
      }
      try {
        const session = readRecordingSession(root, entry);
        if (!session) continue;
        const { directory, metadata } = session;
        if (metadata.status === 'transcribing') { metadata.status='interrupted'; metadata.error='Transcrição interrompida; resultado anterior preservado.';metadata.progress=null;privateJSON(path.join(directory,'session.json'),metadata); }
        if (metadata.status === 'recording' || metadata.finalizationPending) {
          metadata.status = 'interrupted'; metadata.error = 'Execução anterior interrompida; áudio local preservado.';
          const recoveredSamples = [];
          for (const source of metadata.sources) {
            const file = path.join(directory, source.key + '.wav');
            if (fs.existsSync(file)) {
              const bytes = Math.max(0, fs.statSync(file).size - 44);
              recoveredSamples.push(Math.floor(bytes / 2));
              const fd = fs.openSync(file, 'r+'); try { const header=wavHeader(bytes); let offset=0; while(offset<header.length){const written=fs.writeSync(fd,header,offset,header.length-offset,offset);if(!Number.isInteger(written)||written<=0)throw Error('Cabeçalho WAV não pôde ser recuperado.');offset+=written;}fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
            }
          }
          delete metadata.finalizationPending;
          metadata.samples = recoveredSamples.length ? Math.min(...recoveredSamples) : 0;
          metadata.durationMs = metadata.samples / RATE * 1000;
          privateJSON(path.join(directory, 'session.json'), metadata);
        }
        this.sessions.set(metadata.id, session);
      } catch { /* A damaged session is kept on disk for manual recovery. */ }
    }
  }
  async importMedia(file, day, decode, signal, details) {
    if (this.closed) throw Error('O aplicativo está encerrando.');
    const { start, title, hasStartTime } = mediaImportDetails(day, details);
    if (typeof file !== 'string' || file.includes('\0') || !path.isAbsolute(file)) throw Error('Selecione um arquivo de áudio ou vídeo.');
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat?.isFile() || !stat.size) throw Error('O arquivo selecionado está vazio ou indisponível.');
    signal.throwIfAborted();

    const id = randomUUID();
    const startedAt = start.toISOString();
    const directory = path.join(this.root, startedAt.replace(/[:.]/g, '-') + '-' + id);
    const staging = fs.mkdtempSync(path.join(this.root, importPrefix));
    try {
      const audio = fs.openSync(path.join(staging, 'computer.wav'), 'wx', 0o600);
      let samples;
      try {
        if (fs.writeSync(audio, wavHeader(0)) !== 44) throw Error('Não foi possível preparar o arquivo de áudio.');
        await decode(file, audio, signal);
        signal.throwIfAborted();
        if (this.closed) throw Error('O aplicativo está encerrando.');
        const bytes = fs.fstatSync(audio).size - 44;
        if (bytes <= 0 || bytes % 2 || bytes > 0xffffffff - 36) throw Error('O arquivo não contém áudio válido.');
        if (fs.writeSync(audio, wavHeader(bytes), 0, 44, 0) !== 44) throw Error('Não foi possível finalizar o arquivo de áudio.');
        fs.fsyncSync(audio);
        samples = bytes / 2;
      } finally {
        fs.closeSync(audio);
      }
      const durationMs = samples / RATE * 1000;
      const filename = path.parse(file).name.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 160).toWellFormed();
      const metadata = {
        schemaVersion: 1, id, title: title || filename || 'Áudio importado', startedAt, endedAt: new Date(start.getTime() + durationMs).toISOString(),
        imported: true, hasStartTime, localOnly: false, status: 'saved', sampleRate: RATE,
        sources: [{ key: 'computer', label: 'Áudio importado' }], samples, durationMs, error: null
      };
      this.persist({ directory: staging, metadata });
      fs.renameSync(staging, directory);
      this.sessions.set(id, { metadata, directory });
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
    return this.requestTranscription(id);
  }
  list() { return listRecordings(this.sessions, this.transcriptionQueue); }
  info() { const sessions = this.list(); return { root: this.root, config: this.config, processing:this.processing(), queue:this.queueInfo(), experimental:experimental.readiness(path.dirname(this.root)), ready: this.checkConfig().ready, problem: this.checkConfig().problem, sessions, latest: sessions[0] || null }; }
  queueInfo() {
    return this.transcriptionQueue.map((id,index)=>({id,title:this.sessions.get(id)?.metadata.title||'',position:index+1}));
  }
  queued(id) { return this.transcriptionQueue.includes(id); }
  notifyQueue(id) {
    const session=this.sessions.get(id);
    if(session)this.notify({...session.metadata,queuePosition:this.transcriptionQueue.indexOf(id)+1,queue:this.queueInfo(),processing:this.processing()});
  }
  validateTranscriptionRequest(id) {
    if(this.closed)throw Error('O aplicativo está encerrando.');
    if(typeof id!=='string'||!this.sessions.has(id))throw Error('Sessão desconhecida.');
    if(this.splitting.has(id))throw Error('Aguarde a divisão desta reunião.');
    if(this.editingSession===id)throw Error('Salve ou cancele a edição do trecho antes de transcrever esta reunião.');
    const session=this.sessions.get(id);
    if(this.active?.metadata.id===id)throw Error('Aguarde esta gravação ser salva.');
    if(session.metadata.audioDeletedAt||!session.metadata.sources.length||!session.metadata.sources.every(source=>{
      try{return fs.lstatSync(path.join(session.directory,source.key+'.wav')).isFile();}catch{return false;}
    }))throw Error('O áudio desta sessão não está disponível.');
    if(!session.metadata.samples)throw Error('A gravação não contém amostras.');
    return session;
  }
  requestTranscription(id, range) {
    const session = this.validateTranscriptionRequest(id);
    const window = normalizeWindow(range, session.metadata.samples);
    if(this.job?.id===id)return {id,queued:false,position:0,started:true,attempt:this.job.attempt,duplicate:true};
    const prior=this.transcriptionQueue.indexOf(id);
    if(prior>=0)return {id,queued:true,position:prior+1,started:false,duplicate:true};
    this.transcriptionQueue.push(id);
    if(window)this.queuedWindows.set(id,window);
    // Start synchronously when idle, reserving the sole engine before another request.
    this.drainTranscriptionQueue();
    const position=this.transcriptionQueue.indexOf(id)+1;
    this.notifyQueue(id);
    return {id,queued:position>0,position,started:this.job?.id===id,attempt:this.job?.id===id?this.job.attempt:null,duplicate:false,status:this.sessions.get(id)?.metadata.status};
  }
  cancelQueued(id) {
    const index=this.transcriptionQueue.indexOf(id);
    if(index<0)return {id,cancelled:false,removed:false};
    this.transcriptionQueue.splice(index,1);
    this.queuedWindows.delete(id);
    this.notifyQueue(id);
    for(const pending of this.transcriptionQueue)this.notifyQueue(pending);
    return {id,cancelled:true,removed:true};
  }
  scheduleQueueDrain() {
    if(this.closed||this.queueDrainScheduled||!this.transcriptionQueue.length)return;
    this.queueDrainScheduled=true;
    queueMicrotask(()=>{this.queueDrainScheduled=false;this.drainTranscriptionQueue();});
  }
  drainTranscriptionQueue() {
    if(this.closed||this.active||this.recordingReservation||this.job||this.queueStarting||!this.transcriptionQueue.length)return;
    const id=this.transcriptionQueue.shift();
    const window=this.queuedWindows.get(id);
    this.queuedWindows.delete(id);
    this.queueStarting=true;
    let completion;
    try {
      this.validateTranscriptionRequest(id);
      completion=this.transcribe(id,window);
    } catch(error) {
      const session=this.sessions.get(id);
      // No audio/result is altered when a queued request becomes unavailable.
      if(session)this.notify({...session.metadata,queuePosition:0,queueError:error.message,queue:this.queueInfo(),processing:this.processing()});
    } finally { this.queueStarting=false; }
    // The raw engine releases its lock only after terminal metadata is durable.
    if(completion)void Promise.resolve(completion).catch(error=>{
      const session=this.sessions.get(id);
      if(session)this.notify({...session.metadata,queueError:error.message,queue:this.queueInfo(),processing:this.processing()});
    }).finally(()=>this.scheduleQueueDrain());
    else this.scheduleQueueDrain();
  }
  useStandardBackend() {
    // Apply once on application startup, never through a renderer selector.
    if(this.closed||this.recordingReservation||this.active||this.job)throw Error('Aguarde a operação atual terminar.');
    this.configure({backend:'experimental'});
  }
  processing() {
    const job=this.job;if(!job)return null;
    const metadata=this.sessions.get(job.id).metadata;
    return {id:job.id,attempt:job.attempt,cancelling:job.cancelled,title:metadata.title||'',durationMs:metadata.durationMs,startedAt:metadata.startedAt,progress:metadata.progress,preview:job.preview,estimate:job.estimate,analysisStartedAt:job.startedMs,elapsedMs:Date.now()-job.startedMs};
  }
  finishAndTranscribe(id,error=null,{automatic=true}={}) {
    const result=this.finish(id,error);
    if(automatic&&!error&&!result.error&&result.samples>0)try { this.requestTranscription(id); } catch(failure) {
      // No automatic retry. Saved audio remains available for manual transcription.
      if(!this.job){const session=this.sessions.get(id);session.metadata.error=failure.message;this.persist(session);this.notify(session.metadata);}
    }
    this.scheduleQueueDrain();
    return {...result};
  }
  checkConfig() {
    if(this.config.backend==='experimental')return experimental.readiness(path.dirname(this.root));
    try {
      for (const [key, mode] of [['binary', fs.constants.X_OK], ['model', fs.constants.R_OK]]) {
        const file = this.config[key];
        if (typeof file !== 'string' || !path.isAbsolute(file) || !fs.statSync(file).isFile()) throw new Error();
        fs.accessSync(file, mode);
      }
      return { ready: true, problem: '' };
    } catch { return { ready: false, problem: 'Whisper não configurado. Use a instalação guiada ou selecione arquivos locais.' }; }
  }
  configure(update) {
    if (this.closed || this.recordingReservation || this.active || this.job) throw new Error('Aguarde a sessão terminar antes de configurar.');
    const config = { ...this.config, ...update };
    if(!['legacy','experimental'].includes(config.backend||'legacy'))throw Error('Backend inválido.');
    if (!['auto', 'pt', 'en', 'es'].includes(config.language) || !Number.isInteger(config.threads) || config.threads < 1 || config.threads > 16) throw new Error('Configuração inválida.');
    for (const key of ['binary', 'model']) if (typeof config[key] !== 'string' || config[key].length > 4096) throw new Error('Caminho inválido.');
    this.config = config; privateJSON(this.configFile, config); return this.info();
  }
  async prepareRecording(confirm) {
    if (this.closed || this.recordingReservation || this.active) return null;
    const reservation = this.recordingReservation = { token: randomUUID(), ready: false };
    const job = this.job;
    try {
      if (job) {
        const snapshot = structuredClone(this.processing());
        if (typeof confirm !== 'function' || !(await confirm(snapshot))) {
          this.releaseRecording(reservation.token); return null;
        }
        if (this.closed || this.recordingReservation !== reservation) return null;
        // A completed job must not be relabelled as cancelled after the dialog.
        if (this.job === job) this.cancel();
        await job.done;
        if(job.termination)await job.termination;
        if(job.completionError)throw job.completionError;
      }
      if (this.closed || this.recordingReservation !== reservation) return null;
      reservation.ready = true;
      return { token: reservation.token };
    } catch (error) { this.releaseRecording(reservation.token); throw error; }
  }
  releaseRecording(token) {
    if (this.recordingReservation?.token !== token) return false;
    this.recordingReservation = null; this.scheduleQueueDrain(); return true;
  }
  begin(sources, token, history, policy) {
    const reservation = this.recordingReservation;
    if (this.closed || (reservation ? token !== reservation.token || !reservation.ready : token !== undefined) || this.active || this.job) throw new Error('Já existe uma sessão em andamento.');
    if (!Array.isArray(sources) || sources.length < 1 || sources.length > 2 || new Set(sources.map(s => s.key)).size !== sources.length || !sources.every(s => ['microphone','computer'].includes(s.key) && typeof s.label === 'string' && s.label.length <= 512)) throw new Error('Fontes inválidas.');
    if(policy!==undefined&&(!policy||Object.keys(policy).some(k=>k!=='localOnly')||typeof policy.localOnly!=='boolean'))throw Error('Política de reunião inválida.');
    let historyInfo={};if(history!==undefined){if(!history||Object.keys(history).some(k=>!['retroactiveMs','triggeredAt'].includes(k))||!Number.isFinite(history.retroactiveMs)||history.retroactiveMs<0||history.retroactiveMs>300000||!Number.isFinite(Date.parse(history.triggeredAt))||Math.abs(Date.now()-Date.parse(history.triggeredAt))>60000)throw Error('Trecho retroativo inválido.');historyInfo={retroactiveMs:history.retroactiveMs,triggeredAt:history.triggeredAt};}
    const id = randomUUID(), startedAt = new Date((historyInfo.triggeredAt?Date.parse(historyInfo.triggeredAt):Date.now())-(historyInfo.retroactiveMs||0)).toISOString();
    const directory = path.join(this.root, startedAt.replace(/[:.]/g, '-') + '-' + id);
    fs.mkdirSync(directory, { mode: 0o700 });
    const metadata = { schemaVersion: 1, id, startedAt, ...historyInfo, localOnly:policy?.localOnly===true, status: 'recording', sampleRate: RATE, sources, samples: 0, durationMs: 0, error: null };
    const files = {};
    try {
      for (const source of sources) {
        const fd = fs.openSync(path.join(directory, source.key + '.wav'), 'wx', 0o600);
        files[source.key] = fd; fs.writeSync(fd, wavHeader(0));
      }
      const active = { metadata, directory, files, sequence: 0 };
      this.persist(active);
      this.active = active; this.sessions.set(id, { metadata, directory });
      if (reservation) this.releaseRecording(reservation.token);
      return { id, directory };
    } catch (error) { for (const fd of Object.values(files)) fs.closeSync(fd); throw error; }
  }
  append(id, sequence, chunks) {
    const session = this.active;
    if (!session || session.finalizing || session.metadata.id !== id || sequence !== session.sequence) throw new Error('Sequência de áudio inválida; sessão interrompida.');
    const keys = session.metadata.sources.map(s => s.key);
    if (!chunks || Object.keys(chunks).length !== keys.length) throw new Error('Canais inválidos.');
    const buffers = keys.map(key => {
      const data = chunks[key];
      if (!(data instanceof Uint8Array) || data.byteLength === 0 || data.byteLength > 32768 || data.byteLength % 2) throw new Error('Bloco PCM inválido.');
      return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    });
    if (!buffers.every(b => b.length === buffers[0].length)) throw new Error('Fontes fora de sincronia.');
    if (session.metadata.samples * 2 + buffers[0].length > 0xffffffff - 36) throw new Error('Limite do arquivo WAV atingido. Pare e inicie outra sessão.');
    keys.forEach((key, i) => fs.writeSync(session.files[key], buffers[i]));
    session.metadata.samples += buffers[0].length / 2; session.sequence++;
    return { samples: session.metadata.samples };
  }
  persist(session) { privateJSON(path.join(session.directory, 'session.json'), session.metadata); }
  finish(id, error = null) {
    const session = this.active;
    if (!session || session.metadata.id !== id) throw new Error('Sessão não encontrada.');
    // Keep ownership until every channel and terminal metadata are finalized.
    // A failed stop can be retried, but must never resume PCM or auto-transcribe.
    session.finalizing = true;
    session.finishError ||= error;
    const failures = [];
    for (const source of session.metadata.sources) {
      const key = source.key;
      let fd = session.files[key];
      try {
        if (fd === undefined) fd = session.files[key] = fs.openSync(path.join(session.directory, key + '.wav'), 'r+');
        const bytes = Math.max(0, fs.fstatSync(fd).size - 44);
        const header = wavHeader(bytes);
        let offset = 0;
        while (offset < header.length) {
          const written = fs.writeSync(fd, header, offset, header.length - offset, offset);
          if (!Number.isInteger(written) || written <= 0) throw Error('Cabeçalho WAV não pôde ser finalizado.');
          offset += written;
        }
        fs.fsyncSync(fd);
      } catch (failure) { failures.push(key + ': ' + failure.message); }
      finally {
        if (fd !== undefined) try { fs.closeSync(fd); delete session.files[key]; }
        catch (failure) {
          failures.push(key + ' (fechar): ' + failure.message);
          // close may report an error after actually closing. Do not retain an invalid fd.
          try { fs.fstatSync(fd); } catch (probe) { if (probe.code === 'EBADF') delete session.files[key]; }
        }
      }
    }
    if (failures.length) session.finishError ||= 'Falha ao finalizar áudio: ' + failures.join('; ');
    Object.assign(session.metadata, { endedAt: session.metadata.endedAt || new Date().toISOString(), durationMs: session.metadata.samples / RATE * 1000, status: session.finishError ? 'interrupted' : 'saved', error: session.finishError || null });
    if (failures.length) session.metadata.finalizationPending = true;
    else delete session.metadata.finalizationPending;
    try { this.persist(session); }
    catch (failure) {
      session.finishError ||= 'Falha ao salvar metadados: ' + failure.message;
      session.metadata.status = 'interrupted'; session.metadata.error = session.finishError;
      session.metadata.finalizationPending = true;
      throw failure;
    }
    if (failures.length) throw Error('Falha ao finalizar áudio: ' + failures.join('; '));
    this.active = null;
    this.scheduleQueueDrain(); return session.metadata;
  }

  async transcribe(id, range) {
    if(this.splitting.has(id))throw Error('Aguarde a divisão desta reunião.');
    if(this.editingSession===id)throw Error('Salve ou cancele a edição do trecho antes de transcrever esta reunião.');
    if (this.closed || this.recordingReservation || this.active || this.job || (!this.queueStarting&&this.transcriptionQueue.length)) throw new Error('Já existe uma operação em andamento.');
    const session = this.sessions.get(id); if (!session) throw new Error('Sessão desconhecida.');
    if (session.metadata.audioDeletedAt) throw new Error('O áudio desta sessão foi removido pela limpeza.');
    const window = normalizeWindow(range, session.metadata.samples);
    const checked = this.checkConfig();
    if (!checked.ready) { session.metadata.status = 'needs-setup'; session.metadata.error = checked.problem; this.persist(session); return session.metadata; }
    if (!session.metadata.samples) { session.metadata.status = 'failed'; session.metadata.error = 'A gravação não contém amostras.'; this.persist(session); return session.metadata; }
    // Preserve prior results and metadata before any attempt, including cancellation/failure.
    const attempt = randomUUID(), backup = path.join(session.directory, 'transcript-backups', attempt);
    fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
    for (const name of ['session.json','transcript.json','transcript.txt','speaker-names.json','speaker-review.json','text-edits.json','meeting-decisions.json']) {
      const file=path.join(session.directory,name);
      if(fs.existsSync(file)){fs.copyFileSync(file,path.join(backup,name),fs.constants.COPYFILE_EXCL);fs.chmodSync(path.join(backup,name),0o600);}
    }
    const timingMetadata=window?{...session.metadata,durationMs:window.endMs-window.startMs}:session.metadata;
    const job = this.job = { id, attempt, window, cancelled: false, child: null, preview:[],startedMs:Date.now(),estimate:this.history.estimate(timingMetadata,this.config),timingConfig:{...this.config} };
    job.done=new Promise(resolve=>{job.resolveDone=resolve;});
    let input;
    try {
      delete session.metadata.cloudFallback;
      session.metadata.progress={stage:'preparation',phase:'Preparando transcrição',attempt,updatedAt:new Date().toISOString()};
      session.metadata.status = 'transcribing'; session.metadata.error = null; this.persist(session); this.notify({...session.metadata,processing:this.processing()});
      if(job.cancelled)throw Error('Transcrição cancelada.');
      if(window)input=await stageWindow(session,window,job);
      if(job.cancelled)throw Error('Transcrição cancelada.');
      if(this.config.backend==='experimental'){
        let transcript=null;if(!window&&this.optionalTranscriber?.ready(session.metadata))try{transcript=await this.optionalTranscriber.transcribe(this,session,job,attempt);}catch(error){if(job.cancelled)throw error;session.metadata.cloudFallback={reason:error.message,at:new Date().toISOString()};}
        if(!transcript)transcript=await (this.runLocal||experimental.run)(this,session,job,attempt,{inputDir:input?.directory});
        if(window){
          transcript.segments=restoreWindow(transcript.segments,window);transcript.transcriptionRange=window;
          if(!transcript.segments.length)throw Error('Nenhuma fala foi detectada no intervalo selecionado.');
        }
        if(session.metadata.cloudFallback)transcript.notices.unshift('Fallback local: '+session.metadata.cloudFallback.reason);
        if(job.cancelled)throw Error('Transcrição cancelada.');
        const quality=qualityOf(transcript.segments,session.metadata.durationMs,Object.fromEntries(session.metadata.sources.map(s=>[s.key,path.join(session.directory,s.key+'.wav')])));transcript.quality=quality;
        const previous=fs.existsSync(path.join(session.directory,'transcript.json')),name=quality.needsReview&&previous?'transcript-candidate-'+attempt:'transcript';
        // Commit one authoritative JSON atomically; ancillary TXT never drives reads.
        privateJSON(path.join(session.directory,name+'.json'),transcript);
        const tmp=path.join(session.directory,name+'.txt.tmp');fs.writeFileSync(tmp,transcript.segments.map(s=>`[${s.startMs}–${s.endMs}] ${s.speakerId}: ${s.text}`).join('\n'),{mode:0o600});fs.renameSync(tmp,path.join(session.directory,name+'.txt'));
        Object.assign(session.metadata,{status:quality.needsReview?'review-needed':'completed',engine:transcript.engine,quality,transcriptCandidate:name==='transcript'?null:name+'.json',warning:transcript.notices.join(' ')+(quality.needsReview?' '+quality.reasons.join(' ')+(previous?' Resultado anterior preservado; candidata na pasta.':''):''),progress:null});delete session.metadata.transcriptDeletedAt;return session.metadata;
      }
      let segments = [];
      // A new output name per attempt prevents stale results being mistaken for success.
      for (const source of session.metadata.sources) {
        if (job.cancelled) throw new Error('Transcrição cancelada.');
        const prefix = path.join(session.directory, `${source.key}-${attempt}`);
        const args = ['-m', this.config.model, '-f', path.join(input?.directory||session.directory, source.key + '.wav'), '-mc', '0', '-oj', '-of', prefix, '-l', this.config.language, '-t', String(this.config.threads)];
        await new Promise((resolve, reject) => {
          let stderr = '';
          const child = job.child = this.spawn(this.config.binary, args, { cwd: session.directory, shell: false, detached: process.platform !== 'win32', stdio: ['ignore','ignore','pipe'] });
          trackProcess(job,child,process.platform !== 'win32');
          child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-3000); });
          child.on('error', reject);
          child.on('close', code => {
            job.child = null;
            if (job.cancelled) reject(new Error('Transcrição cancelada.'));
            else if (code !== 0) reject(new Error(`Whisper encerrou com código ${code}. ${stderr}`));
            else resolve();
          });
        });
        fs.chmodSync(prefix + '.json', 0o600);
        segments.push(...segmentsFromJSON(JSON.parse(fs.readFileSync(prefix + '.json', 'utf8')), source.key));
      }
      if (job.cancelled) throw new Error('Transcrição cancelada.');
      if(window){
        segments=restoreWindow(segments,window);
        if(!segments.length)throw Error('Nenhuma fala foi detectada no intervalo selecionado.');
      }
      segments.sort((a,b) => a.startMs - b.startMs);
      const quality=qualityOf(segments,session.metadata.durationMs,Object.fromEntries(session.metadata.sources.map(s=>[s.key,path.join(session.directory,s.key+'.wav')])));
      const transcript={sessionId:id,startedAt:session.metadata.startedAt,sources:session.metadata.sources,quality,segments,...(window?{transcriptionRange:window}:{})};
      const timestamp=ms=>new Date(ms).toISOString().slice(11,23);
      const labels=Object.fromEntries(session.metadata.sources.map(s=>[s.key,s.label]));
      const text=segments.map(s=>`[${timestamp(s.startMs)} → ${timestamp(s.endMs)}] ${labels[s.source]}: ${s.text}`).join('\n')+'\n';
      const previous=fs.existsSync(path.join(session.directory,'transcript.json'));
      const name=quality.needsReview&&previous?`transcript-candidate-${attempt}`:'transcript';
      privateJSON(path.join(session.directory,name+'.json'),transcript);
      const temporary=path.join(session.directory,name+'.txt.tmp');fs.writeFileSync(temporary,text,{mode:0o600});fs.renameSync(temporary,path.join(session.directory,name+'.txt'));
      session.metadata.quality=quality;
      session.metadata.transcriptCandidate=name==='transcript'?null:name+'.json';
      session.metadata.warning=quality.needsReview?'Transcrição exige revisão. '+quality.reasons.join(' ')+(previous?' A versão anterior foi preservada; consulte a nova candidata na pasta da gravação.':' Nenhum trecho foi descartado.'):null;
      session.metadata.status=quality.needsReview?'review-needed':'completed';
      delete session.metadata.transcriptDeletedAt;
      session.metadata.engine={name:'whisper.cpp',model:path.basename(this.config.model),language:this.config.language,maxTextContext:0};
    } catch (error) { session.metadata.status = job.cancelled ? 'cancelled' : 'failed'; session.metadata.error = error.message; }
    finally {
      try {
        if(job.termination)await job.termination;
        input?.dispose();
        session.metadata.progress=null;
        if(!job.cancelled&&['completed','review-needed'].includes(session.metadata.status)){const elapsedMs=Date.now()-job.startedMs;session.metadata.lastAnalysis={elapsedMs,finishedAt:new Date().toISOString()};try{this.history.record(timingMetadata,job.timingConfig,elapsedMs);}catch{session.metadata.timingWarning='Histórico de duração indisponível; resultado preservado.';}}
        // Keep the operation locked until its terminal metadata is durable.
        this.persist(session);
        job.outcome={status:session.metadata.status};
        this.job = null;
        this.notify(session.metadata);
      } catch(error) { job.completionError=error; throw error; }
      finally { job.resolveDone(); if(!job.completionError)this.scheduleQueueDrain(); }
    }
    return session.metadata;
  }
  async cancelAnalysis(id,attempt){
    if(typeof id!=='string'||!id||id.length>100||typeof attempt!=='string'||!attempt||attempt.length>100)throw Error('Tentativa de análise inválida.');
    const session=this.sessions.get(id);if(!session)throw Error('Gravação não encontrada.');
    const job=this.job;
    if(!job||job.id!==id||job.attempt!==attempt)return {id,attempt,cancelled:false,stale:true,status:session.metadata.status};
    // A completed result waiting for its final flush must never be cancelled.
    if(session.metadata.status==='transcribing')this.cancel();
    await job.done;if(job.completionError)throw job.completionError;
    const status=job.outcome?.status||session.metadata.status;
    return {id,attempt,cancelled:status==='cancelled',stale:false,status};
  }
  cancel() {
    const job = this.job;
    if (!job || job.cancelled) return;
    job.cancelled = true;job.cloudAbort?.abort();
    // Start the barrier before notifications or persistence can fail.
    stopProcess(job,this.cancelGraceMs).catch(()=>{});
    const session=this.sessions.get(job.id);session.metadata.progress={...session.metadata.progress,phase:'Encerrando transcrição…'};this.persist(session);this.notify({...session.metadata,processing:this.processing()});
  }
  async shutdown() {
    const job=this.job;this.close();
    if(job?.done)await job.done;
    if(job?.termination)await job.termination;
    if(job?.completionError)throw job.completionError;
  }
  close() {
    this.closed=true;this.recordingReservation=null;
    const pending=this.transcriptionQueue.splice(0);for(const id of pending)this.notifyQueue(id);
    this.queuedWindows.clear();
    this.cancel();
    if (this.active) this.finish(this.active.metadata.id, 'Aplicativo encerrado antes de finalizar a sessão.');
  }
}
module.exports = { RecordingStore, readRecordingSession, listRecordings, wavHeader, segmentsFromJSON, RATE, privateJSON };
