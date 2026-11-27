import {mountStatusPopover} from './status-popover.mjs';
import {captureActions} from './capture-actions.mjs';
import {RetroBuffer} from './retro-buffer.mjs';
import {RecordingRecovery,boundedStream,fallbackMicrophone} from './recording-recovery.mjs';
import {RecentRecordings} from './recent-recordings.mjs';
import {estimateLabel,processingTimeLabel} from './estimate-label.mjs';
import {recordingLabel} from './history-format.mjs';
import {waitForCapture,assertCaptureTrack,sourceFingerprint} from './capture-device.mjs';
import {openLevelGraph} from './level-graph.mjs';
import {LevelMonitor} from './level-monitor.mjs';
import {resolveComputer,computerOptions} from './sources.mjs';
const $=id=>document.getElementById(id);
const recentRecordings=new RecentRecordings();let latestRenamePending=false;const shownRecording=()=>recentRecordings.view().record;
let diagnosticRetroSources=null;let latestOpenAIState=null,questionMeetingId=null,questionPending=false;let diagnosticRecoveryOpen=null;let retroSession=null,retroOpening=null,retroRevision=0,retroSuspended=false,retroMessage='',retroTimer=null,retroRetryAt=0,sourcePreferencesChanging=false;
const ownsCapture=session=>current===session||retroSession===session;
const newCapture=()=>({streams:[],nodes:[],native:false,context:null,queue:Promise.resolve(),sequence:0,pending:0,stopping:false,peak:[0,0],sources:[],failure:null,ring:new RetroBuffer({seconds:preferences?.retroactiveSeconds||120})});
let processingIdentity=null,latestRenameId=null,lastDeviceSignature='',diagnosticStream=null,current=null,selectedSession=null,busy=false,startPending=false,microphoneSwitching=false,processing=null,manualPending=false,eventRevision=0,config,preferences,cleanupToken=null,shortcutDraft='';
const time=ms=>{const seconds=Math.floor((ms||0)/1000);return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');};
const date=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('pt-BR',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}):'Data não registrada';
const bytes=value=>value<1024*1024?`${(value/1024).toFixed(1)} KB`:`${(value/(value>=1024**3?1024**3:1024**2)).toFixed(1)} ${value>=1024**3?'GB':'MB'}`;
const status={saved:'Salva',completed:'Transcrita','review-needed':'Revisão necessária','needs-setup':'Aguardando transcrição',interrupted:'Interrompida',failed:'Falha na transcrição',cancelled:'Transcrição cancelada',transcribing:'Transcrevendo',recording:'Gravando',cleaned:'Arquivos removidos'};
const message=(text,error=false)=>{$('record-message').textContent=text;$('record-message').classList.toggle('error',error);$('record-message').hidden=!error;};
function shortcutText(value){return value.replace(/CommandOrControl|Command/g,'⌘').replace(/Control/g,'⌃').replace(/Alt/g,'⌥').replace(/Shift/g,'⇧').replace(/\+/g,' ')||'Sem atalho';}
let statusPopoverMode='idle',lastStatusQuestion='';const statusPopover=mountStatusPopover(document);
const currentLocalOnly=()=>Boolean(current&&(current.localOnly||config?.sessions?.find(s=>s.id===current.id)?.localOnly));
let imageWindowChoosing=false,localOnlyPendingId=null;
function renderStatusPopover(){
 try{
  const live=latestOpenAIState||config?.openai;
  const same=Boolean(current?.id&&live?.realtime?.id===current.id);
  const turns=same?(live.realtime.turns||[]).filter(t=>!t.partial&&Number.isFinite(t.endMs)):[];
  const selection=config?.windowImages?.selection;
  statusPopover.render({
   mode:current?(statusPopoverMode==='ask'?'ask':'recording'):'idle',
   preparing:current&&!current.samples,stopping:current?.stopping,elapsedMs:(current?.samples||0)/16,
   readinessImportant:!current&&(!config||startPending||!$('record-mic').value&&!$('record-source').value),
   readinessText:current?(current.stopping?'Salvando gravação…':current.samples?'Gravação local ativa':'Aguardando áudio das fontes…'):!config?'Verificando fontes…':startPending?'Preparando fontes…':!$('record-mic').value&&!$('record-source').value?'Fontes desativadas · escolha em Configurações':'Fontes selecionadas · prontas para iniciar',
   windowLabel:selection?[selection.app,selection.title].filter(Boolean).join(' · '):'',
   imageSelectionPending:imageWindowChoosing||config?.windowImages?.pending,
   localOnly:currentLocalOnly(),localOnlyPending:Boolean(localOnlyPendingId&&current?.id===localOnlyPendingId),
   liveEnabled:Boolean(same&&live.realtime.active&&live.settings?.textModel&&!currentLocalOnly()),
   finalizedSegments:turns,lastQuestion:lastStatusQuestion
  });
 }catch(error){console.warn("Status presentation unavailable",error?.message);}
}
function controls(){
 renderRetro();renderLive();const actions=captureActions(current,config?.windowImages);$('record-image').disabled=!actions.image||imageWindowChoosing;$('record-image').title=actions.image?shortcutText(preferences?.imageShortcut||''):actions.imageReason;$('record-image').textContent=config?.windowImages?.selection?'Capturar imagem da janela':'Escolher janela e capturar…';
 const armed=actions.marker;$('record-marker').hidden=!current;$('record-mark').disabled=!armed;$('record-mark').title=shortcutText(preferences?.markerShortcut||'');$('menu-panel').classList.toggle('analyzing',Boolean(processing));
 $('record-toggle').disabled=Boolean(current)?!armed:microphoneSwitching||startPending||Boolean(processing?.cancelling)||(busy&&!processing);
 $('record-toggle').classList.toggle('live',Boolean(current));$('record-toggle-label').textContent=current?(current.stopping?'Salvando…':current.samples?'Parar e salvar':'Preparando…'):startPending?(processing?.cancelling?'Encerrando análise…':'Preparando…'):'Iniciar gravação';
 for(const id of ['record-mic','record-source','record-refresh','record-history','shortcut-input','shortcut-save','shortcut-disable'])$(id).disabled=busy||Boolean(current);
 const shown=shownRecording(),previewAvailable=Boolean(shown&&processing?.id===shown.id);$('latest-view').disabled=!shown?.hasTranscript&&!previewAvailable;$('latest-view').textContent=!shown?.hasTranscript&&previewAvailable?'Ver prévia':'Ver transcrição';
 $('latest-rename').disabled=latestRenamePending||Boolean(current)||!shown||shown.status==='recording'||shown.editing;
 $('latest-rename-cancel').disabled=latestRenamePending;$('latest-rename-title').disabled=latestRenamePending||Boolean(current);$('latest-rename-save').disabled=latestRenamePending||Boolean(current);
 $('latest-actions').hidden=!shown;const nav=recentRecordings.view();$('latest-older').disabled=latestRenamePending||!nav.canOlder;$('latest-newer').disabled=latestRenamePending||!nav.canNewer;
 $('latest-recording').hidden=Boolean(current);document.querySelector('.status-line').hidden=false;$('footer-status').classList.toggle('sr-only',!current);
 $('record-retry').disabled=manualPending||startPending||Boolean(current)||!selectedSession?.hasAudio||Boolean(selectedSession?.queuePosition)||processing?.id===selectedSession?.id;
 $('record-rename').disabled=busy||Boolean(current)||!selectedSession;
 $('record-view').disabled=busy||Boolean(current)||!selectedSession?.hasTranscript;
 $('record-cancel').disabled=Boolean(processing?.cancelling);$('record-cancel').textContent=processing?.cancelling?'Encerrando…':'Encerrar análise';
 if(typeof publishWorkspaceState==='function')publishWorkspaceState();
 renderStatusPopover();
}
function historySelection(session){selectedSession=session;$('rename-form').hidden=true;$('history-meta').textContent=session?`${recordingLabel(session)} · ${status[session.status]||session.status}${session.hasAudio?'':' · áudio removido'}${session.warning?' · '+session.warning:''}`:'';controls();}
function renderRecentRecording(){
 const latest=shownRecording(),duration=latest?.durationMs||0;
 $('last-audio-date').textContent=latest?date(latest.startedAt)+' · '+(duration<60000?Math.round(duration/1000)+' s':time(duration).replace(/^00:/,'')):'Nenhuma gravação';
 $('latest-status').textContent=latest?(latest.status==='completed'?'✓ Transcrita':latest.status==='review-needed'?'Revisar':status[latest.status]||latest.status):'';
 $('latest-status').className=latest?.status==='completed'?'ready':latest?.status==='review-needed'?'review':'';
 $('latest-title').textContent=latest?.title||'Nenhuma gravação';$('latest-title').hidden=!latest||!latest.title||latest.title===`Gravação de ${new Date(latest.startedAt).toLocaleString('pt-BR')}`;
 if(latestRenameId&&latestRenameId!==latest?.id){latestRenameId=null;$('latest-rename-form').hidden=true;}
 $('latest-heading').textContent=recentRecordings.view().isLatest?'Última gravação':'Gravação';controls();
}
async function setup(preferred=$('record-history').value){
 const revision=eventRevision;config=await window.sonora.recordInfo();preferences=config.preferences;$('meeting-cloud-state').textContent=currentLocalOnly()?'Esta reunião não enviará áudio nem texto à OpenAI.':config.openai?.settings.enabled?'OpenAI opcional habilitada · início retroativo permanece local.':'OpenAI desligada · processamento local.';$('image-capture-state').textContent=config.windowImages?.feedback||'';$('record-image').disabled=!captureActions(current,config.windowImages).image;
 if(revision===eventRevision)processing=config.processing; if(!current)busy=Boolean(processing)||manualPending||startPending;renderProcessing();
 const history=$('record-history');history.replaceChildren(new Option(config.sessions.length?'Selecione uma gravação':'Nenhuma gravação salva',''));
 for(const item of config.sessions)history.add(new Option(recordingLabel(item),item.id));
 const selected=config.sessions.find(s=>s.id===preferred)||config.latest;history.value=selected?.id||'';historySelection(selected);
 $('history-count').textContent=String(config.sessions.length);$('history-count').setAttribute('aria-label',`${config.sessions.length} gravações`);
 recentRecordings.update(config.sessions);renderRecentRecording();
 $('transcription-profile').textContent=config.ready?'Transcrição automática · large-v3 + falantes':config.problem;
 $('transcription-profile').dataset.backend=config.config.backend;
 $('app-build').textContent='Build '+(config.build?.id||'não identificado');$('mcp-state').textContent=config.mcp?.running?'MCP de leitura ativo · conexão local.':config.mcp?.error||'MCP indisponível neste perfil.';
 shortcutDraft=preferences.shortcut;$('shortcut-input').value=shortcutText(shortcutDraft);$('shortcut-label').textContent=shortcutText(preferences.registered);$('shortcut-state').textContent=preferences.error||'O mesmo atalho inicia e para, mesmo fora do Memora.';$('feedback-enabled').checked=preferences.popover;
 controls();
}
function renderResult(result){if(current&&!current.stopping)return;$('record-state').textContent=`${status[result.status]||result.status} · ${time(result.durationMs)}`;const failed=Boolean(result.error)||['failed','interrupted','needs-setup'].includes(result.status),review=result.status==='review-needed';message(failed?(result.error||'Transcrição indisponível. Confira as configurações.'):review?(result.warning||'Transcrição concluída; há trechos para revisar.'):'',failed);$('record-message').hidden=!failed&&!review;$('record-message').classList.toggle('review-warning',review&&!failed);}
function renderProcessing(){
 const box=$('processing');box.hidden=!processing;if(!processing){processingIdentity=null;return;}
 const identity=processing.id+':'+(processing.attempt||'');if(processingIdentity!==identity){$('processing-details').open=false;$('preview-details').open=false;processingIdentity=identity;}
 const p=processing.progress||{},stages=['preparation','transcription','speakers','finalization'],index=stages.indexOf(p.stage);
 $('processing-session').textContent=processing.title||('Gravação · '+(processing.startedAt?date(processing.startedAt):time(processing.durationMs)));
 for(const li of $('processing-stages').children){const i=stages.indexOf(li.dataset.stage);li.classList.toggle('active',i===index);li.classList.toggle('done',i<index);if(i===index)li.setAttribute('aria-current','step');else li.removeAttribute('aria-current');}
 $('processing-phase').textContent=p.phase||'Preparando transcrição';$('processing-step').textContent=`Etapa ${Math.max(0,index)+1} de 4`;
 const known=p.stage==='transcription'&&Number.isFinite(p.percent);$('processing-progress').setAttribute('aria-label',known?'Áudio percorrido na transcrição':p.phase||'Preparando transcrição');$('processing-percent').textContent=known?p.percent+'% do áudio':'Em andamento';
 $('processing-progress').removeAttribute('value');$('processing-eta').textContent=processingTimeLabel(processing);
 $('processing-detail').textContent=known?(p.percent===100?'Áudio transcrito. Alinhamento, diarização e finalização ainda podem estar em andamento.':`${time(p.processedMs)} de ${time(p.totalMs)} nas fontes de áudio.`):p.stage==='speakers'?'Diarização em andamento. Sem percentual geral medido.':p.stage==='finalization'?'Organizando e validando o resultado antes de publicar.':'';
 const preview=$('transcript-preview'),nearBottom=preview.scrollHeight-preview.scrollTop-preview.clientHeight<40;preview.replaceChildren();
 for(const item of processing.preview||[]){const line=document.createElement('p'),stamp=document.createElement('span');stamp.className='preview-time';stamp.textContent=time(item.startMs)+' · '+(item.source==='microphone'?'Microfone':'Computador');const text=document.createElement('span');text.textContent=item.text;line.append(stamp,text);preview.append(line);}
 if(!preview.children.length){const empty=document.createElement('p');empty.className='muted';empty.textContent='Os primeiros trechos aparecerão aqui após serem reconhecidos.';preview.append(empty);}
 if(nearBottom)preview.scrollTop=preview.scrollHeight;
}
let refreshFlight=null,forceRefresh=false;
function refresh(options={}){if(!options.onlyIfChanged)forceRefresh=true;if(refreshFlight)return refreshFlight;refreshFlight=refreshSources(options).finally(()=>{refreshFlight=null;});return refreshFlight;}
async function refreshSources({onlyIfChanged=false}={}){
 if(current)return;
 const native=await window.sonora.devices();const inputs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput'&&!/blackhole|sonora|memora|virtual|perssua|loopback/i.test(d.label));
 if(current||microphoneSwitching)return;
 const signature=sourceFingerprint(native,inputs)+'|'+(preferences?.systemAudioMode==='apps'?native.audioProcessSignature||'':'');
 if(onlyIfChanged&&!forceRefresh&&signature===lastDeviceSignature)return;forceRefresh=false;lastDeviceSignature=signature;
 const fill=(id,list,placeholder,value)=>{const select=$(id);select.replaceChildren(new Option(placeholder,''));list.forEach(d=>select.add(new Option(d.label||'Microfone (autorizar ao iniciar)',d.deviceId||d.uid)));if([...select.options].some(o=>o.value===value))select.value=value;select.dataset.loaded='true';};
 const microphones=[{label:'Microfone do sistema',deviceId:'default'},...inputs.filter(d=>!['default','communications'].includes(d.deviceId))];
 if(retroSession?.enabledSources?.has('microphone')&&preferences.microphone&&!microphones.some(d=>d.deviceId===preferences.microphone)){
  microphones.push({label:'Microfone selecionado desconectado · escolha outro',deviceId:preferences.microphone});
 }
 fill('record-mic',microphones,'Sem microfone',preferences.microphone);
 fill('record-source',computerOptions(native,preferences.source),'Sem áudio do computador (somente microfone)',preferences.source);sourceSummary();
 if(!native.supported)message('Áudio do computador requer macOS 26+. Microfone pode ser usado sozinho.',true);
 monitorSources();publishWorkspaceState();
}
function sourceSummary(){const mic=Boolean($('record-mic').value),system=Boolean($('record-source').value);$('source-summary').textContent=mic&&system?'Microfone + sistema':mic?'Microfone':system?'Áudio do sistema':'Fontes desativadas';$('source-settings').title=[$('record-mic').selectedOptions[0]?.textContent,$('record-source').selectedOptions[0]?.textContent].filter(Boolean).join(' · ');}
const constraints = deviceId => ({ audio: { deviceId: deviceId === 'default' ? undefined : { exact: deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
const verifyCapture=async(stream,capture,device)=>{assertCaptureTrack(stream,capture,device);await window.sonora.recordCaptureValidate({uid:capture.uid,generation:capture.generation,sourceUID:capture.sourceUID});};
const captureDevice=capture=>waitForCapture(capture,()=>navigator.mediaDevices.enumerateDevices(),delay=>new Promise(resolve=>setTimeout(resolve,delay)));
function cancelCaptureWaits(session){for(const cancel of session.captureWaits||[])cancel();}
async function captureAwait(session,promise,timeoutMs,errorMessage){
 if(session.stopping)throw Error('Início de captura cancelado.');
 let timer,cancel;session.captureWaits ||= new Set();
 const timeout=new Promise((_,reject)=>{cancel=()=>reject(Error('Início de captura cancelado.'));session.captureWaits.add(cancel);timer=setTimeout(()=>reject(Error(errorMessage)),timeoutMs);});
 try{const value=await Promise.race([promise,timeout]);if(session.stopping)throw Error('Início de captura cancelado.');return value;}
 finally{clearTimeout(timer);session.captureWaits.delete(cancel);}
}
async function awaitFirstSavedPCM(session){
 if(session.samples>0)return;
 let confirm;const first=new Promise(resolve=>{confirm=resolve;session.firstPCM=resolve;});
 try{await captureAwait(session,first,8000,'Não chegaram amostras de áudio.');if(session.failure)throw Error(session.failure);if(!session.samples)throw Error('Não chegaram amostras de áudio.');}
 finally{if(session.firstPCM===confirm)session.firstPCM=null;}
}
async function release(session) {
  cancelCaptureWaits(session);
  if(session.released)return;session.released=true;
  session.ring?.clear();
  await session.recovery?.close();
  session.streams.forEach(stream => stream.getTracks().forEach(track => track.stop()));
  session.nodes.forEach(node => node.disconnect());
  if (session.context && session.context.state !== 'closed') await session.context.close().catch(() => {});
  if (session.native) await window.sonora.recordCaptureStop().catch(() => {});
}
// Metering uses AnalyserNodes only; recording owns a separate, explicitly started graph.
const meterServices={createContext:()=>new AudioContext({sampleRate:16000,sinkId:{type:'none'}}),devices:()=>window.sonora.devices(),startTap:uid=>window.sonora.recordCaptureStart(uid),stopTap:()=>window.sonora.recordCaptureStop(),captureDevice,verifyCapture,getStream:device=>navigator.mediaDevices.getUserMedia(constraints(device)),onEnded:()=>{if(!current){void levelMonitor.stop();$('monitor-state').textContent='Fonte desconectada. Atualize as fontes para retomar a medição.';}}};
let lastMonitorReport=0,monitorMessage='';
function reportMonitor(levels,force=false){if(!force&&Date.now()-lastMonitorReport<1000)return;lastMonitorReport=Date.now();publishWorkspaceState();const graph=retroSession?{active:retroSession.ready===true,pending:!retroSession.ready,phase:'retroactive',revision:retroRevision,metrics:{contextState:retroSession.context?.state,contextTime:retroSession.context?.currentTime,sources:retroSession.sources.map(source=>{const entry=retroSession.recovery?.entries.get(source.key),track=entry?.stream.getAudioTracks()[0],settings=track?.getSettings()||{};return {key:source.key,label:track?.label,sampleRate:settings.sampleRate,channelCount:settings.channelCount,readyState:track?.readyState,muted:track?.muted};})}}:levelMonitor.snapshot();window.sonora.monitorStatus({mode:current?'recording':graph.pending?'preparing':graph.active?'monitoring':monitorMessage.includes('indisponível')||monitorMessage.includes('interrompida')?'error':'idle',message:retroSession?retroState().message:monitorMessage,levels,graph,ui:{shortcutCollapsed:!$('shortcuts-settings').open,separateWindows:false,unifiedWindow:true,modelControlsRemoved:!$('transcription-backend')&&!$('whisper-settings'),progressVisible:!$('processing').hidden,previewCount:processing?.preview?.length||0,processingSessionId:processing?.id||'',overflow:document.documentElement.scrollWidth>innerWidth},transcription:{selectedOption:$('transcription-profile').dataset.backend,profileMatches:$('transcription-profile').dataset.backend===config?.config.backend},dom:{microphone:$('level-microphone').value,computer:$('level-computer').value},selection:{microphone:$('record-mic').selectedOptions[0]?.textContent,computer:$('record-source').selectedOptions[0]?.textContent}});}
const levelMonitor=new LevelMonitor((selection,options)=>openLevelGraph(selection,meterServices,options),{levels:levels=>{for(const key of ['microphone','computer'])$(`level-${key}`).value=levels[key]||0;reportMonitor(levels);},state:text=>{monitorMessage=text;reportMonitor({microphone:$('level-microphone').value,computer:$('level-computer').value},true);if(!current){$('monitor-state').textContent=text;$('footer-status').textContent=text.startsWith('Fontes desativadas')?'Sem gravação · fontes desativadas':text.includes('indisponível')?'Sem gravação · verifique as fontes':'Sem gravação · medição de sinal';}}});
function monitorSources(){if(current||sourcePreferencesChanging)return;if(preferences?.retroactive===true){void startRetro();return;}if(retroSession||retroOpening){void stopRetro().then(()=>monitorSources());return;}if(config?.diagnostic){$('monitor-state').textContent='Medição simulada no diagnóstico · sem acesso a dispositivos';return;}$('monitor-state').textContent='Preparando medição · sem salvar áudio';void levelMonitor.start({microphone:$('record-mic').value,computer:$('record-source').value});}
async function start() {
  if(microphoneSwitching||sourcePreferencesChanging)return;
  if(retroSession?.ready&&!current&&!startPending)return startBuffered(false);
  if(retroOpening||retroSession)await stopRetro();
  if (current || startPending || processing?.cancelling || (busy && !processing)) return;
  if (!$('record-mic').value && !$('record-source').value) { message('Selecione pelo menos uma fonte.', true); return; }
  startPending = true; busy = true; controls();
  let reservation;
  try {
    // The main process confirms and waits for the exact previous job before any capture opens.
    reservation = await window.sonora.recordPrepare();
    if (reservation) await startCapture(reservation.token);
  } catch (error) { message(error.message, true); }
  finally {
    if (reservation) await window.sonora.recordRelease(reservation.token).catch(error => message(error.message, true));
    startPending = false; busy = current ? !current.samples || current.stopping : Boolean(processing) || manualPending; controls();
  }
}
function disposeCaptureEntry(entry){
 entry.node?.disconnect();
 entry.stream?.getTracks().forEach(track=>track.stop());
}
function watchCaptureEntry(session,entry){
 const {key,stream}=entry;
 stream.getAudioTracks().forEach(track=>track.addEventListener('ended',()=>{
  if(session.recovery?.entries.get(key)===entry)void recoverSource(session,key);
 }));
}
function initializeRecovery(session){
 const enabled=new Set(session.sources.map(s=>s.key));session.sourceWarnings=new Map();
 const show=()=>{renderRetro();if(session.stopping||!ownsCapture(session))return;const notices=[...session.sourceWarnings.values()];const text=notices.join(' · ');$('monitor-state').textContent=text||(session.id?'Medidores acompanhando a gravação.':'Captura temporária ativa · buffer em memória.');message(text,notices.length>0);};
 session.recovery=new RecordingRecovery({
  dispose:disposeCaptureEntry,
  changed:(key,state,entry)=>{if(session.stopping||!ownsCapture(session))return;if(state==='reconnecting')session.sourceWarnings.set(key,`${key==='computer'?'Áudio do computador':'Microfone'} desconectado: trocando fonte. ${session.id?'A reunião':'A captura temporária'} continua; esta fonte fica em silêncio durante a troca.`);else{session.sourceWarnings.delete(key);session.captureEntries.set(key,entry);}show();},
  failed:(key)=>{session.sourceWarnings.set(key,`${key==='computer'?'Áudio do computador':'Microfone'} indisponível. ${session.id?'A reunião':'A captura temporária'} continua; tentando reconectar automaticamente.`);show();},
  open:async key=>{
   let stream,node,capture,device,sourceUID;
   try{
    if(session.stopping)throw Error('Gravação finalizada.');
    if(config?.diagnostic&&(session.diagnosticRecoveryOpen||diagnosticRetroSources)){
     stream=session.diagnosticRecoveryOpen?await session.diagnosticRecoveryOpen(key):diagnosticRetroSources[key].clone();
     if(session.stopping)throw Error('Gravação finalizada.');
     node=session.context.createMediaStreamSource(stream);node.connect(session.worklet,0,key==='microphone'?0:1);
     const entry={key,stream,node,device:'synthetic-recovery'};
     watchCaptureEntry(session,entry);
     return entry;
    }
    if(key==='computer'){
     await window.sonora.recordCaptureStop();
     if(session.stopping)throw Error('Gravação finalizada.');
     const native=await window.sonora.devices();const outputs=native.devices.filter(d=>d.outputChannels>0&&!/^local\.sonora\.capture/.test(d.uid));
     const selected=outputs.find(d=>d.isDefault)||outputs.find(d=>!d.virtual)||outputs[0];
     if(!native.supported||!selected)throw Error('Sem saída de áudio disponível.');
     capture=await window.sonora.recordCaptureStart(selected.uid);session.native=true;sourceUID=selected.uid;
     if(session.stopping)throw Error('Gravação finalizada.');
     device=await captureDevice(capture);
    }else{const selected=fallbackMicrophone(await navigator.mediaDevices.enumerateDevices());if(!selected)throw Error('Sem microfone disponível.');device=selected.deviceId;}
    if(session.stopping)throw Error('Gravação finalizada.');
    stream=await boundedStream(()=>navigator.mediaDevices.getUserMedia(constraints(device)));
    if(session.stopping)throw Error('Gravação finalizada.');
    if(capture)await verifyCapture(stream,capture,device);
    if(session.stopping)throw Error('Gravação finalizada.');
    node=session.context.createMediaStreamSource(stream);node.connect(session.worklet,0,key==='microphone'?0:1);
    const entry={key,stream,node,device,sourceUID,followDefault:key==='computer'};
    watchCaptureEntry(session,entry);
    return entry;
   }catch(error){node?.disconnect();stream?.getTracks().forEach(t=>t.stop());if(capture)await window.sonora.recordCaptureStop().catch(()=>{});throw error;}
  }
 });
 for(const [key,entry]of session.captureEntries||[])session.recovery.set(key,entry);
 session.enabledSources=enabled;
}
function recoverSource(session,key){
 if(!ownsCapture(session)||session.stopping||!session.recovery||!session.enabledSources.has(key))return Promise.resolve(false);
 if(key==='microphone'&&microphoneSwitching&&session===retroSession)return Promise.resolve(false);
 // A source swap keeps the worklet timeline alive. Its disconnected input is silent during the swap.
 return session.recovery.reconnect(key);
}
window.switchRetroMicrophone=async value=>{
 const session=retroSession,key='microphone';
 if(!session?.ready||!session.enabledSources.has(key)||!value)return null;
 if(current||startPending||busy||microphoneSwitching)throw Error('Aguarde a operação de áudio terminar.');
 const select=$('record-mic'),option=[...select.options].find(option=>option.value===value);
 if(!option)throw Error('Escolha um microfone disponível.');
 if(value===preferences.microphone)return preferences;
 microphoneSwitching=true;controls();
 let candidate;
 const ensureActive=()=>{if(session!==retroSession||session.stopping)throw Error('A captura temporária foi interrompida durante a troca.');};
 try{
  // Let any automatic recovery finish before replacing the microphone it owns.
  await session.recovery.flights.get(key);
  ensureActive();
  const stream=await boundedStream(()=>config.diagnostic
   ? session.diagnosticRecoveryOpen(key,value)
   : navigator.mediaDevices.getUserMedia(constraints(value))).catch(()=>{throw Error('Não foi possível abrir o microfone selecionado.');});
  candidate={key,stream,device:value};
  ensureActive();
  if(!stream.getAudioTracks().some(track=>track.readyState==='live'))throw Error('O microfone selecionado está indisponível.');
  candidate.node=session.context.createMediaStreamSource(stream);
  const result=await window.sonora.preferences({microphone:value});
  preferences={...preferences,microphone:result.microphone};
  select.value=value;sourceSummary();
  if(session===retroSession&&!session.stopping){
   const previous=session.recovery.entries.get(key);
   candidate.node.connect(session.worklet,0,0);
   session.recovery.set(key,candidate);session.captureEntries.set(key,candidate);
   watchCaptureEntry(session,candidate);candidate=null;
   if(previous)disposeCaptureEntry(previous);
   session.sources.find(source=>source.key===key).label='Microfone · '+option.textContent;
   session.sourceWarnings.delete(key);
   const warning=[...session.sourceWarnings.values()].join(' · ');
   $('monitor-state').textContent=warning||'Captura temporária ativa · buffer em memória.';
   message(warning,Boolean(warning));
  }else monitorSources();
  return result;
 }finally{
  if(candidate)disposeCaptureEntry(candidate);
  microphoneSwitching=false;controls();
 }
};
async function checkRecordingSources(session){
 if(session.stopping||!ownsCapture(session)||!session.recovery||session.checkingSources)return;
 session.checkingSources=true;
 try{
  const [native,inputs]=await Promise.all([window.sonora.devices(),navigator.mediaDevices.enumerateDevices()]);
  if(session.stopping||!ownsCapture(session))return;
  for(const key of session.enabledSources){
   const entry=session.recovery.entries.get(key),track=entry?.stream.getAudioTracks()[0];
   let missing=!entry||!track||track.readyState==='ended';
   if(entry&&key==='computer'){const output=native.devices.find(d=>d.uid===entry.sourceUID&&d.outputChannels>0);const def=native.devices.find(d=>d.isDefault&&d.outputChannels>0);missing ||= Boolean(native.filterState?.changed)||!output||Boolean(entry.followDefault&&def&&def.uid!==entry.sourceUID);}
   if(entry&&key==='microphone'){const id=track?.getSettings?.().deviceId;missing ||= Boolean(id&&id!=='default'&&!inputs.some(d=>d.kind==='audioinput'&&d.deviceId===id));}
   if(missing)void recoverSource(session,key);
  }
  if(session.context?.state==='suspended')await session.context.resume().catch(()=>{});
 }catch{/* Enumeration may race a hardware change; retry without ending the recording. */}
 finally{session.checkingSources=false;}
}
async function openCaptureGraph(session,checkStarting){
 const microphone=$('record-mic').value,computer=$('record-source').value;
 session.diagnosticRecoveryOpen=config?.diagnostic?diagnosticRecoveryOpen:null;
    let computerDevice=null;try{computerDevice=computer?(config?.diagnostic&&diagnosticRetroSources?{uid:'synthetic',label:'Sistema sintético'}:resolveComputer(await window.sonora.devices(),computer)):null;}catch(error){if(preferences?.systemAudioMode!=='apps')throw error;session.filterUnavailable=error.message;}checkStarting();
    const context = session.context = new AudioContext({ sampleRate: 16000, sinkId: { type: 'none' } });
    if (context.sampleRate !== 16000) throw new Error('O dispositivo não aceitou captura a 16 kHz.');
    await context.audioWorklet.addModule('pcm-worklet.js'); checkStarting();
    const worklet = session.worklet = new AudioWorkletNode(context, 'sonora-pcm', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1] });
    session.nodes.push(worklet);
    for (const [index, key, value, select] of [[0,'microphone',microphone,'record-mic'],[1,'computer',computer,'record-source']]) {
      if (!value) continue;
      let stream;try{
      let device = value,captureIdentity=null;if(key==='computer'&&!computerDevice)throw Error(session.filterUnavailable||'Apps indisponíveis.');
      if (key === 'computer'&&!diagnosticRetroSources) { const capture = await window.sonora.recordCaptureStart(computerDevice.uid); session.native = true;captureIdentity=capture; checkStarting(); device = await captureDevice(capture); checkStarting(); }
      stream = (config?.diagnostic&&diagnosticRetroSources?.[key]?.clone()) || diagnosticStream || await boundedStream(()=>navigator.mediaDevices.getUserMedia(constraints(device)));
      session.streams.push(stream);checkStarting();if(captureIdentity)await verifyCapture(stream,captureIdentity,device);
      const source = context.createMediaStreamSource(stream); session.nodes.push(source); source.connect(worklet, 0, index);
      const entry={stream,node:source,key,device,sourceUID:computerDevice?.uid,followDefault:key==='computer'&&computer==='system-default'};
      session.captureEntries ||= new Map();session.captureEntries.set(key,entry);
      session.sources.push({ key, label: `${key === 'microphone' ? 'Microfone' : 'Computador'} · ${key==='computer'?computerDevice.label:$(select).selectedOptions[0].textContent}` });
      watchCaptureEntry(session,entry);
      }catch(error){if(key!=='computer'||preferences?.systemAudioMode!=='apps')throw error;stream?.getTracks().forEach(track=>track.stop());if(session.native){await window.sonora.recordCaptureStop().catch(()=>{});session.native=false;}session.filterUnavailable='Apps indisponíveis · somente microfone, se habilitado. '+error.message;session.sources.push({key:'computer',label:'Apps selecionados · sem sinal disponível'});}
    }
    if(!session.streams.some(stream=>stream.getAudioTracks().some(track=>track.readyState==='live')))throw Error(session.filterUnavailable||'Nenhuma fonte disponível.');
    initializeRecovery(session);if(session.filterUnavailable){session.sourceWarnings.set('computer',session.filterUnavailable);$('monitor-state').textContent=session.filterUnavailable;message(session.filterUnavailable,true);}
}

async function startCapture(token) {
  const microphone = $('record-mic').value, computer = $('record-source').value;
  if (!microphone && !computer) { message('Selecione pelo menos uma fonte.', true); return; }
  window.sonora.feedback('starting'); busy = true; controls(); $('record-state').textContent = 'Preparando captura…'; message('Aguardando confirmação das fontes.');
  const session = newCapture();
  session.diagnosticRecoveryOpen=config?.diagnostic?diagnosticRecoveryOpen:null;
  current = session;$('record-marker-state').textContent=''; controls();
  const checkStarting = () => { if (session.stopping || current !== session) throw new Error('Início de captura cancelado.'); };
  try {
    await levelMonitor.stop();checkStarting();$('monitor-state').textContent='Medidores acompanhando a gravação.';
    await openCaptureGraph(session,checkStarting);
    const context=session.context,worklet=session.worklet;
    const created = await window.sonora.recordBegin(session.sources,token); session.id = created.id; checkStarting();
    installPCMHandler(session);
    worklet.onprocessorerror = () => { if (!session.stopping) void stop('Processador de áudio interrompido.'); };
    context.onstatechange = () => { if (!session.stopping && context.state === 'suspended') void context.resume().catch(()=>{message('Captura temporariamente suspensa pelo sistema; a reunião permanece aberta.',true);}); };
    worklet.connect(context.destination); await captureAwait(session,context.resume(),5000,'Contexto de captura sem resposta.'); checkStarting();
    await awaitFirstSavedPCM(session);checkStarting();
    if (session.failure || session.stopping) return;
    busy = false; window.sonora.recordStatus(true); $('footer-status').textContent = '● Gravando localmente'; controls();
    message('Gravação local ativa. Parar salva no histórico e inicia a transcrição automaticamente.');

  } catch (error) {
    if (!session.stopping) await stop(error.message);
    else { await release(session); } // An in-flight stop owns finalization; never finish twice.
  }
}
async function stop(error = null,{autoTranscribe=true}={}) {
  const session = current;
  if (!session || session.stopping) return;
  window.sonora.feedback('saving'); session.stopping = true; cancelCaptureWaits(session);busy = true; controls(); clearTimeout(session.silenceTimer);
  $('record-state').textContent = 'Finalizando gravação…';
  try {
    if (session.worklet && session.context?.state === 'running') {
      let timer;
      const flushed = new Promise(resolve => { session.flushed = resolve; });
      session.worklet.port.postMessage('stop');
      try { await Promise.race([flushed, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Não foi possível finalizar o último bloco de áudio.')), 2000); })]); }
      catch (failure) { error ||= failure.message; } finally { clearTimeout(timer); }
    }
    await release(session); await session.queue;
    window.sonora.recordStatus(false);
    if (session.id) {
      const result = await window.sonora.recordFinish(session.id, error || session.failure,autoTranscribe); renderResult(result);
      // Keep the old capture owned until refresh finishes; a shortcut must not race its cleanup.
      await setup(result.id);
    } else { current = null; $('record-state').textContent = 'Captura não iniciada'; message(error || 'Não foi possível iniciar.', true); window.sonora.feedback('error'); }
  } catch (failure) { message(failure.message, true); }
  finally { current = null; busy = Boolean(processing); window.sonora.recordStatus(false); $('footer-status').textContent = 'Sem captura ativa'; $('level-microphone').value = 0; $('level-computer').value = 0; controls();monitorSources(); }
}
async function toggle(){if(current){if(current.samples&&!current.stopping)await stop();}else await start();}
window.sonoraStopRecording=()=>current?stop():Promise.resolve();
window.sonora.onRecordCaptureEnded(()=>{if(retroSession&&!retroSession.stopping)void recoverSource(retroSession,'computer');else if(current&&!current.stopping)void recoverSource(current,'computer');else if(!current){void levelMonitor.stop();$('monitor-state').textContent='Medição interrompida. Atualize as fontes para tentar novamente.';}});
window.sonora.onRecordToggle(()=>void toggle());
window.sonora.onRecordUpdate(result=>{eventRevision++;if(result.status==='transcribing'){processing=result.processing||processing;if(!current)busy=true;renderProcessing();}else if(!processing||processing.id===result.id){processing=null;if(!current)busy=manualPending||startPending;renderProcessing();}renderResult(result);controls();if(result.status!=='transcribing'&&!current)void setup(result.id);});
window.sonora.onStopRequest?.(id=>{if(current?.id===id&&!current.stopping)void stop();});
window.sonora.onMarkerAdded?.(marker=>{if(current?.id===marker.sessionId)$('record-marker-state').textContent=marker.count+' marcado(s) · '+time(marker.timeMs);});
$('record-mark').onclick=async()=>{if(!current?.id||current.stopping)return;try{await window.sonora.recordMark();}catch(e){message(e.message,true);}};
$('record-toggle').onclick=toggle;$('record-history').onchange=()=>historySelection(config.sessions.find(s=>s.id===$('record-history').value));
$('record-refresh').onclick=()=>refresh().catch(e=>message(e.message,true));
$('record-folder-open').onclick=()=>window.sonora.recordReveal(selectedSession?.id).catch(e=>message(e.message,true));
async function transcribe(id){if(!id||manualPending||startPending||current)return;manualPending=true;controls();try{const result=await window.sonora.recordTranscribe(id);await setup(id);message(result.queued?`Na fila, posição ${result.position}. Começa após a anterior.`:'Análise iniciada.');$('record-message').hidden=false;}catch(e){message(e.message,true);}finally{manualPending=false;busy=Boolean(processing)||startPending;controls();}}
$('record-retry').onclick=()=>transcribe(selectedSession?.id);$('record-cancel').onclick=async()=>{$('record-cancel').disabled=true;try{await window.sonora.recordCancel();}catch(e){message(e.message,true);controls();}};
$('latest-view').onclick=async()=>{const shown=shownRecording();if(shown?.hasTranscript)await window.sonora.recordReader(shown.id).catch(e=>message(e.message,true));else if(shown&&processing?.id===shown.id){$('preview-details').open=true;$('preview-details').scrollIntoView?.({block:'nearest'});}};
$('latest-rename').onclick=()=>{const shown=shownRecording();if(!shown||latestRenamePending||current||shown.status==='recording'||shown.editing)return;latestRenameId=shown.id;$('latest-rename-title').value=shown.title;$('latest-rename-form').hidden=false;$('latest-rename-title').focus();};
for(const [id,older]of [['latest-older',true],['latest-newer',false]])$(id).onclick=()=>{if(latestRenamePending)return;recentRecordings.move(older);latestRenameId=null;$('latest-rename-form').hidden=true;renderRecentRecording();};
$('latest-rename-cancel').onclick=()=>{latestRenameId=null;$('latest-rename-form').hidden=true;};
$('latest-rename-form').onsubmit=async event=>{event.preventDefault();if(!latestRenameId||latestRenamePending||current)return;const id=latestRenameId;latestRenamePending=true;controls();try{$('latest-rename-save').disabled=true;await window.sonora.recordRename(id,$('latest-rename-title').value);latestRenameId=null;$('latest-rename-form').hidden=true;await setup($('record-history').value);message('Nome atualizado.');}catch(e){message(e.message,true);}finally{latestRenamePending=false;controls();}};
$('record-view').onclick=()=>window.sonora.recordReader(selectedSession.id).catch(e=>message(e.message,true));
$('record-rename').onclick=()=>{$('rename-title').value=selectedSession.title;$('rename-form').hidden=false;$('rename-title').focus();};
$('rename-form').onsubmit=async event=>{event.preventDefault();try{const id=selectedSession.id;await window.sonora.recordRename(id,$('rename-title').value);await setup(id);}catch(e){message(e.message,true);}};
for(const [id,key]of [['record-mic','microphone'],['record-source','source']])$(id).onchange=async()=>{sourceSummary();try{preferences=await window.sonora.preferences({[key]:$(id).value});}catch(e){message(e.message,true);}monitorSources();};
for(const [id,view]of [['source-settings','settings'],['settings-open','settings'],['history-open','history']])$(id).onclick=()=>window.sonora.openWindow(view).catch(e=>message(e.message,true));
window.dismissMemoraPopover=()=>{if($('latest-rename-form').hidden)return false;latestRenameId=null;$('latest-rename-form').hidden=true;$('latest-rename').focus();return true;};
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&window.dismissMemoraPopover())event.preventDefault();});
$('shortcut-input').onkeydown=event=>{if(event.key==='Tab')return;event.preventDefault();if(['Shift','Meta','Alt','Control'].includes(event.key))return;const key=event.code.startsWith('Key')?event.code.slice(3):event.code.startsWith('Digit')?event.code.slice(5):event.code==='Space'?'Space':event.key;shortcutDraft=[event.metaKey?'Command':'',event.ctrlKey?'Control':'',event.altKey?'Alt':'',event.shiftKey?'Shift':'',key].filter(Boolean).join('+');$('shortcut-input').value=shortcutText(shortcutDraft);};
async function setShortcut(value){try{preferences=await window.sonora.preferences({shortcut:value});$('shortcut-label').textContent=shortcutText(preferences.registered);$('shortcut-input').value=shortcutText(preferences.shortcut);$('shortcut-state').textContent=preferences.registered?'Atalho global registrado.':'Atalho desativado.';}catch(e){$('shortcut-state').textContent=e.message;}}
$('shortcut-save').onclick=()=>setShortcut(shortcutDraft);$('shortcut-disable').onclick=()=>setShortcut('');$('feedback-enabled').onchange=()=>window.sonora.preferences({popover:$('feedback-enabled').checked}).catch(e=>message(e.message,true));
async function storage(){const data=await window.sonora.storage();$('storage-total').textContent=bytes(data.total);for(const key of ['audio','transcripts','other','engine'])$('storage-'+key).textContent=bytes(data[key]);$('storage-ram').textContent=`RAM dos processos Electron (não inclui toda a transcrição): ${bytes(data.ram)}. A limpeza libera espaço em disco.`;}
$('cleanup-settings').ontoggle=()=>{if($('cleanup-settings').open)storage().catch(e=>$('cleanup-state').textContent=e.message);};
$('cleanup-preview').onclick=async()=>{try{const plan=await window.sonora.cleanupPreview({date:$('cleanup-date').value,audio:$('cleanup-audio').checked,transcripts:$('cleanup-transcripts').checked});cleanupToken=plan.token;$('cleanup-summary').textContent=`${plan.sessionCount} gravação(ões) · ${plan.fileCount} arquivo(s) · ${bytes(plan.bytes)}`;$('cleanup-detail').textContent=`Até ${plan.date}, inclusive. ${plan.protectedCount} sessão(ões) em uso preservada(s). ${plan.transcripts?'Os tipos selecionados serão removidos.':'Transcrições serão preservadas.'}`;$('cleanup-apply').disabled=!plan.fileCount;$('cleanup-review').hidden=false;$('cleanup-state').textContent='A exclusão exige confirmação na próxima etapa.';}catch(e){$('cleanup-state').textContent=e.message;}};
$('cleanup-cancel').onclick=()=>{cleanupToken=null;$('cleanup-review').hidden=true;};
$('cleanup-apply').onclick=async()=>{if(!cleanupToken)return;$('cleanup-apply').disabled=true;try{const result=await window.sonora.cleanupApply(cleanupToken);$('cleanup-state').textContent=result.cancelled?'Limpeza cancelada.':`${result.files} arquivo(s) removido(s) · ${bytes(result.bytes)}.`;await setup();await storage();}catch(e){$('cleanup-state').textContent=e.message;}finally{cleanupToken=null;$('cleanup-review').hidden=true;}};
for(const id of ['cleanup-date','cleanup-audio','cleanup-transcripts'])$(id).onchange=()=>{cleanupToken=null;$('cleanup-review').hidden=true;};
$('quit').onclick=async()=>{if(current)await stop(null,{autoTranscribe:false});await stopRetro();await levelMonitor.stop();window.sonora.quit();};
// Measure natural content, not the main region stretched to the current viewport.
let resizeFrame,lastPanelHeight;const resizePanel=()=>{cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(()=>{const height=document.querySelector('header').offsetHeight+Math.min(Math.ceil(document.querySelector('.record-zone').getBoundingClientRect().height),640)+document.querySelector('footer').offsetHeight+2;if(height!==lastPanelHeight){lastPanelHeight=height;window.sonora.resize(height);}});};
new ResizeObserver(resizePanel).observe($('menu-panel'));new MutationObserver(resizePanel).observe($('menu-panel'),{childList:true,subtree:true,attributes:true});resizePanel();
const now=new Date();$('cleanup-date').value=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
function retroState(){
 const enabled=preferences?.retroactive===true,session=retroSession,availableMs=session?.ring.availableMs||0;
 const warnings=[...(session?.sourceWarnings?.values()||[])];
 const text=!enabled?'Desligada · nenhum áudio retido antes de Gravar.':current?(current.historyMs?`Gravação em andamento · inclui ${time(current.historyMs).slice(3)} anteriores.`:'Gravação em andamento · sem trecho anterior.'):retroSuspended?'Captura temporária suspensa · buffer descartado.':session?.ready?`Captura temporária ativa · ${time(availableMs).slice(3)} de ${time((preferences?.retroactiveSeconds||120)*1000).slice(3)} disponíveis${warnings.length?' · fonte indisponível, tentando reconectar':''}. Mudo do Meet/Discord pode não silenciar o Memora.`:retroMessage||'Preparando captura temporária…';
 return {enabled,availableMs,message:text};
}
function renderRetro(){
 const state=retroState(),button=$('record-retroactive');if(!button)return;
 button.hidden=!state.enabled||Boolean(current);button.disabled=microphoneSwitching||startPending||Boolean(current)||Boolean(processing)||!retroSession?.ready||state.availableMs<=0;
 const seconds=preferences?.retroactiveSeconds||120,label=seconds<60?seconds+' s':(seconds/60)+' min';button.textContent=state.availableMs>=seconds*1000?`Gravar + ${label} anteriores`:`Gravar + ${time(state.availableMs).slice(3)} anteriores`;
 const status=$('retroactive-status');status.hidden=!state.enabled||Boolean(current);status.textContent=retroSession?.ready&&!retroSession.sourceWarnings?.size&&!retroSuspended?'Mudo do Meet/Discord pode não silenciar o Memora.':state.message;
}
function appendPCM(session,channels,confirmed=()=>{}){
 if(session.failure)return;
 if(++session.pending>(session.prefilling?Math.ceil(session.ring.limit/4096)+Math.ceil(session.ring.tailLimit/4096)+2:32)){session.failure='Armazenamento não acompanhou a captura.';void stop(session.failure);return;}
 const sequence=session.sequence++;
 session.queue=session.queue.then(async()=>{
  if(session.failure)return;
  const saved=await window.sonora.recordAppend(session.id,sequence,channels);
  for(const value of Object.values(channels))value.fill(0);
  const firstSaved=!session.samples&&saved.samples>0;session.samples=saved.samples;session.pending--;confirmed();session.firstPCM?.();
  if(firstSaved&&current===session){if(!session.stopping&&!session.prefilling&&!startPending)busy=false;controls();}
  if(!session.stopping)$('record-state').textContent=`Gravando · ${time(saved.samples/16)}`;if(current===session)renderStatusPopover();
 }).catch(error=>{session.failure=error.message;confirmed();session.firstPCM?.();if(!session.stopping)void stop(error.message);});
}
function installPCMHandler(session,confirmed=()=>{}){
 session.worklet.port.onmessage=({data})=>{
  if(data.stopped){session.flushed?.();return;}
  if(data.fence){const fence=session.fence;if(fence?.id===data.fence){session.fence=null;try{fence.resolve(session.ring.freeze(fence.include));}catch(error){fence.reject(error);}}return;}
  if(session.stopping&&!session.id)return;
  const channels={};for(const source of session.sources){const index=source.key==='microphone'?0:1;channels[source.key]=new Uint8Array(data.channels[index]);session.peak[index]=Math.max(session.peak[index],data.peaks[index]);$(`level-${source.key}`).value=data.peaks[index];}
  if(session.id)appendPCM(session,channels,confirmed);
  else{
   if(session.lastPCM&&Date.now()-session.lastPCM>1500){session.ring.clear();session.lastPCM=Date.now();void restartRetro('Fluxo interrompido · buffer anterior descartado.');return;}
   session.lastPCM=Date.now();
   try{session.ring.push(channels);}catch(error){session.ring.clear();session.failure=error.message;if(current===session)void stop(error.message);else void stopRetro().then(()=>{retroMessage=error.message;renderRetro();});}
  }
  renderRetro();
 };
}
async function stopRetro(){
 ++retroRevision;retroRetryAt=0;const session=retroSession,pending=retroOpening;retroSession=null;
 if(session){session.stopping=true;session.ring.clear();session.streams.forEach(stream=>stream.getTracks().forEach(track=>track.stop()));for(const entry of session.recovery?.entries.values()||[])entry.stream.getTracks().forEach(track=>track.stop());if(session.context&&session.context.state!=='closed')void session.context.close().catch(()=>{});session.fence?.reject(Error('Captura temporária desativada.'));session.fence=null;}
 if(!current){$('level-microphone').value=0;$('level-computer').value=0;$('monitor-state').textContent='Sem retenção temporária · medição de sinal.';}renderRetro();if(pending)await pending;if(session)await release(session);
}
async function startRetro(){
 if(!preferences?.retroactive||!$('record-mic').dataset.loaded||sourcePreferencesChanging||current||startPending||retroSuspended||retroSession||retroOpening||Date.now()<retroRetryAt)return;
 if(config?.diagnostic&&!diagnosticStream&&!diagnosticRetroSources){retroMessage='Diagnóstico isolado · fontes reais bloqueadas.';renderRetro();return;}
 if(!$('record-mic').value&&!$('record-source').value){retroMessage='Sem fontes selecionadas · nenhum trecho disponível.';renderRetro();return;}
 const revision=++retroRevision,session=newCapture();retroSession=session;retroMessage='Preparando captura temporária…';renderRetro();
 const check=()=>{if(revision!==retroRevision||session.stopping||!preferences?.retroactive)throw Error('Preparação cancelada.');};
 const flight=(async()=>{try{
  await levelMonitor.stop();check();await openCaptureGraph(session,check);check();installPCMHandler(session);
  session.worklet.onprocessorerror=()=>{if(!session.stopping)void restartRetro('Processador interrompido · buffer descartado.');};
  session.context.onstatechange=()=>{if(session.stopping)return;if(!session.id&&session.ready&&session.context.state!=='running')void restartRetro('Captura suspensa · buffer descartado.');else if(session.id&&session.context.state==='suspended')void session.context.resume().catch(()=>message('Captura temporariamente suspensa pelo sistema.',true));};
  session.worklet.connect(session.context.destination);let resumeTimer;try{await Promise.race([session.context.resume(),new Promise((_,reject)=>{resumeTimer=setTimeout(()=>reject(Error('Contexto de captura sem resposta.')),5000);})]);}finally{clearTimeout(resumeTimer);}check();session.ready=true;retroMessage='';$('monitor-state').textContent=session.filterUnavailable||'Captura temporária ativa · buffer em memória.';renderRetro();publishWorkspaceState();
  // Opening a microphone can make its name and other inputs visible to Electron.
  if(!config?.diagnostic)void refresh({onlyIfChanged:true}).catch(()=>{});
 }catch(error){session.stopping=true;session.ring.clear();await release(session);if(retroSession===session)retroSession=null;if(revision===retroRevision){retroRetryAt=Date.now()+10000;retroMessage='Captura temporária indisponível · '+error.message;}renderRetro();}
 })();retroOpening=flight;await flight;if(retroOpening===flight)retroOpening=null;
}
async function restartRetro(reason){
 if(current)return;if(retroRestarting)return;retroRestarting=true;
 try{await stopRetro();retroMessage=reason;renderRetro();if(!retroSuspended)await startRetro();}finally{retroRestarting=false;}
}
let retroRestarting=false;
async function startBuffered(includeHistory,diagnosticLocalOnly=false){
 const session=retroSession;if(current||startPending||microphoneSwitching||sourcePreferencesChanging||!session?.ready)return;
 if(includeHistory&&(!preferences?.retroactive||session.ring.frames===0)){message('Nenhum trecho anterior disponível.',true);return;}
 if(includeHistory&&processing){message('Aguarde a análise terminar. O buffer não interrompe transcrições.',true);return;}
 startPending=true;busy=true;controls();let reservation;
 try{
  reservation=await(includeHistory?window.sonora.recordPrepareRetro():window.sonora.recordPrepare());if(!reservation)return;
  if(retroSession!==session||session.stopping)throw Error('O buffer foi descartado. Tente novamente.');
  const id=crypto.randomUUID();let timer;
  const frames=await new Promise((resolve,reject)=>{session.fence={id,include:includeHistory,resolve,reject};timer=setTimeout(()=>{session.fence=null;reject(Error('Captura sem resposta. Nenhum trecho antigo foi salvo.'));},3000);session.worklet.port.postMessage({type:'fence',id});}).finally(()=>clearTimeout(timer));
  if(retroSession!==session||session.stopping)throw Error('Captura temporária interrompida.');
  if(includeHistory&&!frames)throw Error('Nenhum trecho anterior disponível.');
  current=session;retroSession=null;session.prefilling=true;session.historyMs=frames/16;window.sonora.feedback('starting');
  const created=await window.sonora.recordBegin(session.sources,reservation.token,{retroactiveMs:frames/16,triggeredAt:new Date().toISOString()},{localOnly:config?.diagnostic===true&&diagnosticLocalOnly===true});session.id=created.id;session.localOnly=config?.diagnostic===true&&diagnosticLocalOnly===true;
  for(const entry of session.ring.take())appendPCM(session,entry.channels);
  await session.queue;session.prefilling=false;if(session.failure||session.stopping||current!==session)throw Error(session.failure||'Gravação interrompida.');
  await awaitFirstSavedPCM(session);if(current!==session||session.stopping)throw Error('Gravação interrompida.');
  window.sonora.recordStatus(true);$('footer-status').textContent='● Gravando localmente';
  session.worklet.onprocessorerror=()=>void stop('Processador de áudio interrompido.');
 }catch(error){message(error.message,true);if(current===session)await stop(error.message);else if(retroSession===session)await stopRetro();}
 finally{if(reservation)await window.sonora.recordRelease(reservation.token).catch(()=>{});startPending=false;busy=current?!current.samples||current.stopping:Boolean(processing)||manualPending;controls();}
}
$('record-retroactive').onclick=()=>void startBuffered(true);
window.sonora.onCapturePower?.(state=>{retroSuspended=state==='suspend';if(!current){void restartRetro('Suspensão do Mac · buffer anterior descartado.');}else renderRetro();});
retroTimer=setInterval(()=>{if(preferences?.retroactive&&!retroSession&&!retroOpening&&!current&&!startPending&&!retroSuspended)void startRetro();renderRetro();if(retroSession)reportMonitor({microphone:Number($('level-microphone').value),computer:Number($('level-computer').value)});else publishWorkspaceState();},1000);

const initialSetup=setup();
window.refreshMemora=()=>setup();
window.refreshMemoraSources=()=>initialSetup.then(()=>refresh());
window.applyMemoraPreferences=async()=>{
 await initialSetup;
 const previous=preferences;await setup();
 const routeChanged=['microphone','source','systemAudioMode','systemAudioApps'].some(key=>JSON.stringify(previous?.[key])!==JSON.stringify(preferences[key])),retroChanged=previous?.retroactive!==preferences.retroactive,durationChanged=previous?.retroactiveSeconds!==preferences.retroactiveSeconds;
 if(!current&&(routeChanged||retroChanged)){
  if(routeChanged)sourcePreferencesChanging=true;
  try{await stopRetro();if(routeChanged)await refresh();}
  finally{if(routeChanged)sourcePreferencesChanging=false;}
  monitorSources();
 }else if(durationChanged&&!current&&!startPending){if(retroOpening)await restartRetro('Duração alterada · preparando buffer.');else if(retroSession)retroSession.ring.resize(preferences.retroactiveSeconds||120);renderRetro();}
 publishWorkspaceState();
};
await initialSetup;await refresh().catch(e=>message(e.message,true));
window.sonora.onRefresh(()=>void setup().catch(e=>message(e.message,true)));
publishWorkspaceState();
navigator.mediaDevices.addEventListener('devicechange',()=>{
 if(current||retroSession)void checkRecordingSources(current||retroSession);
 if(!current)void refresh({onlyIfChanged:true}).catch(e=>{$('monitor-state').textContent='Não foi possível atualizar medição: '+e.message;});
});
const analysisClock=setInterval(()=>{if(processing)$('processing-eta').textContent=processingTimeLabel(processing);},1000);window.addEventListener('beforeunload',()=>clearInterval(analysisClock));
const sourcePoll=setInterval(()=>{if((current||retroSession)&&!config?.diagnostic)void checkRecordingSources(current||retroSession);else if(!current&&!config?.diagnostic)void refresh({onlyIfChanged:true}).catch(e=>{$('monitor-state').textContent='Não foi possível verificar a saída atual: '+e.message;});},2000);
window.addEventListener('beforeunload',()=>{clearInterval(sourcePoll);clearInterval(retroTimer);void stopRetro();void levelMonitor.stop();});
window.runInterfaceDiagnostics=async id=>{const collapsed=!$('history').open&&!$('settings').open;const quickAvailable=!$('latest-view').disabled&&!$('latest-rename').disabled;const directActions=$('latest-actions').children.length===2&&$('latest-view').parentElement===$('latest-actions')&&$('latest-rename').parentElement===$('latest-actions');$('latest-rename').click();$('latest-rename-title').value='Planejamento renomeado · exemplo';await $('latest-rename-form').onsubmit({preventDefault(){}});const renamed=config.latest.title==='Planejamento renomeado · exemplo'&&$('latest-title').textContent===config.latest.title;const quickRename=renamed&&!$('history').open&&$('latest-rename-form').hidden;const preview=await window.sonora.cleanupPreview({date:'2020-01-01',audio:true,transcripts:false});await storage();return {passed:collapsed&&renamed&&quickAvailable&&quickRename&&directActions&&preview.fileCount===0&&document.documentElement.scrollWidth<=innerWidth,collapsed,renamed,quickAvailable,quickRename,directActions,cleanupPreview:preview.fileCount,hasLastDate:Boolean($('last-audio-date').textContent),width:innerWidth};};
window.runRecordingDiagnostics=async()=>{if(current||busy)throw Error('Sessão em andamento.');const context=new AudioContext({sinkId:{type:'none'}}),oscillator=context.createOscillator(),destination=context.createMediaStreamDestination();oscillator.connect(destination);oscillator.start();await context.resume();diagnosticStream=destination.stream;$('record-source').value='';$('record-mic').add(new Option('Sinal sintético (sem microfone)','synthetic'));$('record-mic').value='synthetic';try{await start();const confirmed=Boolean(current?.samples);await new Promise(r=>setTimeout(r,350));const marker=await window.sonora.recordMark();const marked=marker.sessionId===current.id&&marker.timeMs>0;await stop();const data=await window.sonora.recordInfo();return {passed:confirmed&&marked&&data.latest.status==='saved'&&!$('record-toggle').disabled,confirmed,status:data.latest.status,samples:data.latest.samples,realCapture:false};}finally{diagnosticStream=null;oscillator.stop();await context.close();$('record-mic').querySelector('option[value="synthetic"]')?.remove();$('record-mic').value='default';sourceSummary();}};

window.runMeterDiagnostics=async()=>{
 if(!config.diagnostic||current)throw Error('Diagnóstico exige perfil isolado e sem gravação.');
 const before=(await window.sonora.recordInfo()).sessions.map(s=>s.id),generator=new AudioContext({sampleRate:16000,sinkId:{type:'none'}}),streams=[];
 for(const amplitude of [.2,.5]){const osc=generator.createOscillator(),gain=generator.createGain(),destination=generator.createMediaStreamDestination();gain.gain.value=amplitude;osc.connect(gain);gain.connect(destination);osc.start();streams.push(destination.stream);}
 let index=0,started=0,stopped=0,levels={},meterState='';const m=new LevelMonitor(selection=>openLevelGraph(selection,{createContext:()=>new AudioContext({sampleRate:16000,sinkId:{type:'none'}}),devices:async()=>({supported:true,devices:[{uid:'synthetic',label:'Som sintético',outputChannels:2,isDefault:true,virtual:false}]}),startTap:async()=>{started++;return {label:'Sintético'};},stopTap:async()=>{stopped++;},captureDevice:async()=> 'synthetic',verifyCapture:()=>{},getStream:async()=>streams[index++]}),{levels:value=>{levels=value;},state:value=>{meterState=value;}});
 try{await generator.resume();await m.start({microphone:'default',computer:'system-default'});const begin=Date.now();while((!levels.microphone||!levels.computer)&&Date.now()-begin<3000)await new Promise(r=>setTimeout(r,50));const peaks={...levels};await m.stop();const after=(await window.sonora.recordInfo()).sessions.map(s=>s.id);return {passed:peaks.microphone>.1&&peaks.computer>.3&&JSON.stringify(before)===JSON.stringify(after)&&started===1&&stopped===1,peaks,meterState,generatorState:generator.state,generatorTime:generator.currentTime,noSessionsCreated:JSON.stringify(before)===JSON.stringify(after),tapStarts:started,tapStops:stopped,streamsEnded:streams.every(s=>s.getTracks().every(t=>t.readyState==='ended')),realCapture:false};}finally{await m.stop();streams.forEach(s=>s.getTracks().forEach(t=>t.stop()));await generator.close();}
};

window.runProcessingDiagnostics=async()=>{
 if(!config.diagnostic||current||processing)throw Error('Diagnóstico exige perfil isolado ocioso.');
 const prior=processing;processing={id:config.latest.id,attempt:'fixture',title:'Reunião de exemplo',startedAt:config.latest.startedAt,durationMs:12000,progress:{stage:'transcription',phase:'Alinhando palavras e tempos',percent:100,processedMs:12000,totalMs:12000},preview:[{source:'computer',startMs:2500,endMs:6000,text:'A equipe vai revisar a proposta amanhã. <script>exemplo</script>'}]};busy=true;renderProcessing();controls();
 const report={visible:!$('processing').hidden,detailsCollapsed:!$('processing-details').open,previewCollapsed:!$('preview-details').open,latestVisible:!$('latest-recording').hidden,stepVisible:$('processing-step').textContent==='Etapa 2 de 4',progressOutsideDetails:!$('processing-progress').closest('details'),transcription100StillWorking:$('processing-percent').textContent==='100% do áudio'&&!$('record-cancel').disabled&&!$('record-toggle').disabled,safeText:$('transcript-preview').querySelector('script')===null&&$('transcript-preview').textContent.includes('<script>exemplo</script>'),pendingSpeakers:$('preview-details').textContent.includes('Diarização pendente'),shortcutCollapsed:!$('shortcuts-settings').open,separateWindows:false,unifiedWindow:true,modelControlsRemoved:!$('transcription-backend')&&!$('whisper-settings'),noHorizontalOverflow:document.documentElement.scrollWidth<=innerWidth};
 $('processing-details').open=true;$('preview-details').open=true;renderProcessing();report.expansionPersists=$('processing-details').open&&$('preview-details').open;
 processing.progress={stage:'speakers',phase:'Identificando falantes'};renderProcessing();report.unknownProgressHonest=!$('processing-progress').hasAttribute('value')&&$('processing-step').textContent==='Etapa 3 de 4'&&$('processing-percent').textContent==='Em andamento';
 processing.attempt='fixture-new';processing.progress={stage:'transcription',phase:'Alinhando palavras e tempos',percent:65,processedMs:7800,totalMs:12000};renderProcessing();report.newAttemptCollapses=!$('processing-details').open&&!$('preview-details').open;
 processing.cancelling=true;controls();report.cancelProtected=$('record-cancel').disabled&&$('record-cancel').textContent==='Encerrando…';processing.cancelling=false;controls();
 processing.estimate={available:true,count:3,lowMs:60000,highMs:180000};renderProcessing();report.estimateCentral=$('processing-eta').textContent==='Estimativa: 2 min';processing.estimate={available:true,mode:'preliminary',count:1,lowMs:480000,highMs:720000};renderProcessing();report.estimatePreliminary=$('processing-eta').textContent==='Estimativa: 10 min';delete processing.estimate;renderProcessing();report.estimateInsufficient=$('processing-eta').textContent==='Estimativa indisponível';report.passed=Object.entries(report).every(([key,value])=>key==='separateWindows'||Boolean(value));window.endProcessingDiagnostics=()=>{processing=prior;busy=false;renderProcessing();controls();};return report;
};

// Isolated Electron diagnostic: generated audio only, never getUserMedia or a native tap.
window.runNextRecordingDiagnostics=async()=>{
 if(!config.diagnostic||current||!processing)throw Error('Diagnóstico exige transcrição sintética ativa.');
 const originalId=processing.id,context=new AudioContext({sinkId:{type:'none'}}),oscillator=context.createOscillator(),destination=context.createMediaStreamDestination();
 oscillator.connect(destination);oscillator.start();await context.resume();diagnosticStream=destination.stream;
 const oldMic=$('record-mic').value,oldComputer=$('record-source').value;
 $('record-source').value='';$('record-mic').add(new Option('Sinal sintético (sem microfone)','synthetic-next'));$('record-mic').value='synthetic-next';
 try{
  const enabledDuringAnalysis=!$('record-toggle').disabled;
  await toggle();const afterCancel=await window.sonora.recordInfo();
  const cancelledKeepsAnalysis=!current&&afterCancel.processing?.id===originalId;
  const first=toggle();await toggle();await first;
  const confirmed=Boolean(current?.samples),newId=current?.id,afterStart=await window.sonora.recordInfo();
  const previous=afterStart.sessions.find(s=>s.id===originalId);
  const previousPreserved=previous?.status==='cancelled'&&previous.hasAudio&&previous.hasTranscript;
  const noOverlap=confirmed&&!afterStart.processing&&newId!==originalId;
  await stop();const saved=await window.sonora.recordInfo();
  const savedNewRecording=saved.latest.id===newId&&saved.latest.status==='saved';
  const report={enabledDuringAnalysis,cancelledKeepsAnalysis,confirmed,previousPreserved,noOverlap,savedNewRecording};
  return {...report,passed:Object.values(report).every(Boolean),realCapture:false};
 }finally{
  if(current)await stop(null,{autoTranscribe:false});diagnosticStream=null;oscillator.stop();await context.close();$('record-mic').querySelector('option[value="synthetic-next"]')?.remove();$('record-mic').value=oldMic;$('record-source').value=oldComputer;sourceSummary();
 }
};

function publishWorkspaceState(){
 if(!window.sonora.workspaceState)return;
 const sources={};for(const [id,key]of [['record-mic','microphone'],['record-source','computer']]){const select=$(id);sources[key]={value:select.value,options:[...select.options].map(option=>({value:option.value,label:option.textContent}))};}
 window.sonora.workspaceState({ready:Boolean(config),sourcesReady:Boolean($('record-mic').dataset.loaded),busy:busy||startPending||microphoneSwitching,recording:Boolean(current),sources,levels:{microphone:$('level-microphone').value,computer:$('level-computer').value},message:$('monitor-state').textContent,retroactive:retroState()});
}

// Synthetic layout fixtures only in the explicitly isolated Electron smoke profile.
if(config.diagnostic){
 let hudOriginal;
 window.setHudLayoutFixture=state=>{
  hudOriginal??={config,current,processing,busy,startPending,processingIdentity};
  config={...hudOriginal.config};current=null;processing=null;busy=false;startPending=false;processingIdentity=null;
  $('latest-rename-form').hidden=true;$('record-marker-state').textContent='';message('');
  if(state==='empty')config.latest=null;
  if(['preparing','recording','recording-selected','marked','saving'].includes(state)){
   current={id:'hud-layout-synthetic',samples:state==='preparing'?0:16000,stopping:state==='saving'};
   $('record-state').textContent=state==='preparing'?'Preparando fontes de áudio…':'Gravando · 00:12:34';busy=true;
   if(state==='recording-selected')config.windowImages={selection:{app:'Google Chrome',title:'Reunião'},pending:false};
   if(state==='marked')$('record-marker-state').textContent='3 marcado(s) · 00:12:34';
  }
  if(state.startsWith('analysis')||state==='cancelling')processing={id:config.latest.id,attempt:'layout-fixture',title:'Revisão de planejamento · exemplo',durationMs:12000,cancelling:state==='cancelling',progress:{stage:'speakers',phase:'Identificando falantes nas fontes de áudio'},preview:[{source:'microphone',startMs:1200,text:'Vamos revisar as prioridades e confirmar as próximas ações.'}]};
  if(processing)busy=true;
  if(state==='starting')startPending=true;
  if(state==='error')message('Não foi possível preparar a fonte de áudio selecionada. Confira as configurações.',true);
  if(state==='long-error')message('Não foi possível acessar a fonte selecionada. '+('Confira as configurações e a conexão do dispositivo antes de tentar novamente. '.repeat(18)),true);
  if(state==='review')renderResult({status:'review-needed',warning:'Transcrição concluída; há trechos que precisam de revisão.'});
  if(state==='empty')recentRecordings.update([]);else recentRecordings.update(config.sessions);renderRecentRecording();renderProcessing();controls();
  if(state==='rename'){$('latest-rename-form').hidden=false;$('latest-rename-title').value=config.latest.title;}
  if(state==='analysis-expanded')$('processing-details').open=true;
  if(state==='analysis-preview'){$('processing-details').open=true;$('preview-details').open=true;}
  if(state==='restored'){Object.assign(config,hudOriginal.config);current=hudOriginal.current;processing=hudOriginal.processing;busy=hudOriginal.busy;startPending=hudOriginal.startPending;processingIdentity=hudOriginal.processingIdentity;renderProcessing();controls();}
 };
}

// Exercises the actual renderer capture/reconnect path using generated streams only.
window.runRecoveryRecordingDiagnostics=async()=>{
 if(!config?.diagnostic||current||busy)throw Error('Diagnóstico exige perfil isolado ocioso.');
 const generator=new AudioContext({sampleRate:16000,sinkId:{type:'none'}}),osc=generator.createOscillator(),first=generator.createMediaStreamDestination(),next=generator.createMediaStreamDestination();
 osc.connect(first);osc.connect(next);osc.start();await generator.resume();
 const oldMic=$('record-mic').value,oldComputer=$('record-source').value;let opens=0;
 diagnosticStream=first.stream;diagnosticRecoveryOpen=async key=>{if(key!=='microphone')throw Error('Unexpected source');opens++;await new Promise(r=>setTimeout(r,350));return next.stream;};
 $('record-source').value='';$('record-mic').add(new Option('Sinal sintético recuperação','synthetic-recovery'));$('record-mic').value='synthetic-recovery';
 try{
  await start();const session=current,id=session?.id,samplesBefore=session?.samples;
  if(!id)throw Error('Captura sintética não iniciou.');
  const original=first.stream.getAudioTracks()[0];original.stop();original.dispatchEvent(new Event('ended'));original.dispatchEvent(new Event('ended'));
  await session.recovery.flights.get('microphone');await new Promise(r=>setTimeout(r,350));
  const sameSession=current===session&&current.id===id,timelineAdvanced=current.samples>samplesBefore,replaced=session.recovery.entries.get('microphone')?.stream===next.stream,stillRunning=!session.stopping&&session.context.state==='running';
  await stop(null,{autoTranscribe:false});const info=await window.sonora.recordInfo(),saved=info.sessions.find(s=>s.id===id);
  return {passed:sameSession&&timelineAdvanced&&replaced&&stillRunning&&opens===1&&saved?.status==='saved',sameSession,timelineAdvanced,replaced,stillRunning,opens,status:saved?.status,realCapture:false};
 }finally{if(current)await stop(null,{autoTranscribe:false});diagnosticRecoveryOpen=null;diagnosticStream=null;first.stream.getTracks().forEach(t=>t.stop());next.stream.getTracks().forEach(t=>t.stop());osc.stop();await generator.close();$('record-mic').querySelector('option[value="synthetic-recovery"]')?.remove();$('record-mic').value=oldMic;$('record-source').value=oldComputer;sourceSummary();}
};

// Explicit smoke profile only: generated independent streams, no native tap or microphone.
if(config.diagnostic)window.runRetroactiveDiagnostics=async()=>{
 if(current||processing)throw Error('Diagnóstico exige perfil isolado ocioso.');
 const original={microphone:$('record-mic').value,computer:$('record-source').value},generator=new AudioContext({sampleRate:16000,sinkId:{type:'none'}}),oscillators=[],destinations=[];
 const wait=async(fn,timeout=6000)=>{const start=Date.now();while(!fn()){if(Date.now()-start>timeout)throw Error('Diagnóstico retroativo excedeu o tempo.');await new Promise(r=>setTimeout(r,20));}};
 const before=(await window.sonora.recordInfo()).sessions.map(s=>s.id),report={realCapture:false};
 try{
  report.defaultOff=preferences.retroactive===false&&!retroSession&&$('record-retroactive').hidden;
  for(const [key,frequency,gainValue] of [['microphone',233,.15],['computer',487,.6]]){const osc=generator.createOscillator(),gain=generator.createGain(),dest=generator.createMediaStreamDestination();osc.frequency.value=frequency;gain.gain.value=gainValue;osc.connect(gain);gain.connect(dest);osc.start();oscillators.push(osc);destinations.push(dest);(diagnosticRetroSources??={})[key]=dest.stream;}
  await generator.resume();$('record-mic').add(new Option('Microfone sintético retroativo','retro-synthetic'));$('record-mic').value='retro-synthetic';$('record-source').add(new Option('Sistema sintético retroativo','retro-system'));$('record-source').value='retro-system';
  await window.sonora.preferences({retroactive:true});await window.applyMemoraPreferences();await wait(()=>retroSession?.ring.frames>4096);
  report.optInImmediatelyCaptures=retroSession.ready&&!$('record-retroactive').hidden&&!$('record-retroactive').disabled;
  report.noDiskSessionInStandby=JSON.stringify(before)===JSON.stringify((await window.sonora.recordInfo()).sessions.map(s=>s.id));
  const owned=retroSession,graph=owned.context;await startBuffered(true);await wait(()=>current?.samples>16000);report.sameGraph= current===owned&&current.context===graph&&graph.state==='running';
  report.includesAvailableHistory=current.historyMs>0&&current.historyMs<120000;report.retroId=current.id;
  const samples=current.samples;preferences=await window.sonora.preferences({retroactive:false});await stopRetro();await wait(()=>current?.samples>samples);report.disablePreservesRecording=current===owned&&!owned.stopping&&owned.ring.frames===0;
  await stop(null,{autoTranscribe:false});report.finishedRetro=(await window.sonora.recordInfo()).sessions.find(s=>s.id===report.retroId)?.status==='saved';
  await window.sonora.preferences({retroactive:true});await window.applyMemoraPreferences();await wait(()=>retroSession?.ring.frames>4096);const oldGraph=retroSession.context;await startBuffered(false);await wait(()=>current?.samples>4096);report.normalExcludesHistory=current.historyMs===0&&current.context===oldGraph;report.normalId=current.id;await stop(null,{autoTranscribe:false});
  await wait(()=>retroSession?.ready&&retroSession.ring.frames>4096);const first=retroSession;retroSuspended=true;await restartRetro('Suspensão sintética');report.suspendClears=retroSession===null&&first.ring.frames===0&&first.context.state==='closed';retroSuspended=false;await startRetro();await wait(()=>retroSession?.ready&&retroSession.ring.frames>4096);report.resumeFresh=retroSession!==first&&retroSession.ring.frames>0;
  const ref=retroSession,ring=ref.ring,retained=ring.entries[0],beforeSwap=ring.frames;
  for(const key of ['microphone','computer']){
   const oldTrack=ref.recovery.entries.get(key).stream.getAudioTracks()[0];
   if(!await recoverSource(ref,key))throw Error('A troca sintética não recuperou '+key);
   if(ref.recovery.entries.get(key).stream.getAudioTracks()[0]===oldTrack)throw Error('A fonte sintética não foi trocada.');
  }
  report.sourceSwapsPreserveHistory=ring.entries.includes(retained)&&ring.frames>=beforeSwap;
  report.recoveryWithoutSession=retroSession===ref&&!current;
  const memory=retroSession;preferences=await window.sonora.preferences({retroactive:false});await stopRetro();report.offClears=retroSession===null&&memory.ring.frames===0&&memory.context.state==='closed';
  report.passed=Object.entries(report).filter(([k])=>!['realCapture','retroId','normalId'].includes(k)).every(([,v])=>v===true);return report;
 }finally{
  preferences=await window.sonora.preferences({retroactive:false});if(current)await stop(null,{autoTranscribe:false});await stopRetro();diagnosticRetroSources=null;diagnosticRecoveryOpen=null;for(const osc of oscillators)osc.stop();for(const dest of destinations)dest.stream.getTracks().forEach(t=>t.stop());await generator.close();$('record-mic').querySelector('option[value="retro-synthetic"]')?.remove();$('record-source').querySelector('option[value="retro-system"]')?.remove();$('record-mic').value=original.microphone;$('record-source').value=original.computer;publishWorkspaceState();
 }
};

if(config.diagnostic)window.prepareRetroMicrophoneFixture=async()=>{
 const microphone=$('record-mic'),computer=$('record-source'),original={microphone:preferences.microphone,source:preferences.source};
 const generator=new AudioContext({sampleRate:16000,sinkId:{type:'none'}}),tones=[0.1,0.6].map((volume,index)=>{
  const oscillator=generator.createOscillator(),gain=generator.createGain(),destination=generator.createMediaStreamDestination();
  oscillator.frequency.value=240+index*120;gain.gain.value=volume;oscillator.connect(gain).connect(destination);oscillator.start();
  return {oscillator,destination};
 });
 const alternate='fixture-microphone-next',unavailable='fixture-microphone-unavailable';
 const before=(await window.sonora.recordInfo()).sessions.length;
 window.closeRetroMicrophoneFixture=async()=>{
  await window.sonora.preferences({...original,retroactive:false});
  await window.applyMemoraPreferences();
  diagnosticRetroSources=null;diagnosticRecoveryOpen=null;
  for(const {oscillator,destination} of tones){oscillator.stop();destination.stream.getTracks().forEach(track=>track.stop());}
  await generator.close();
  for(const option of [...microphone.options])if([alternate,unavailable].includes(option.value))option.remove();
  microphone.value=original.microphone;computer.value=original.source;publishWorkspaceState();
 };
 await generator.resume();
 diagnosticRetroSources={microphone:tones[0].destination.stream,computer:tones[0].destination.stream};
 let oldMic,previousLiveWhileOpening=false;
 diagnosticRecoveryOpen=(_key,value)=>{
  if(value===unavailable)throw Error('Microfone sintético indisponível.');
  if(value===alternate)previousLiveWhileOpening=oldMic?.readyState==='live';
  return tones[value===alternate?1:0].destination.stream.clone();
 };
 delete microphone.dataset.loaded;
 await window.sonora.preferences({retroactive:true});await window.applyMemoraPreferences();
 const waitsForSources=!retroSession;
 await refresh();
 const deadline=Date.now()+5000;
 while(!(retroSession?.ring.frames>0)){
  if(Date.now()>deadline)throw Error('O buffer de teste não recebeu áudio.');
  await new Promise(resolve=>setTimeout(resolve,25));
 }
 const initial=retroSession,firstBlock=initial.ring.entries[0];
 delete microphone.dataset.loaded;
 await refresh();
 const refreshWhileBuffering=microphone.dataset.loaded==='true'&&retroSession===initial&&initial.ring.entries.includes(firstBlock);
 oldMic=initial.recovery.entries.get('microphone').stream.getAudioTracks()[0];
 const system=initial.recovery.entries.get('computer').stream.getAudioTracks()[0];
 microphone.add(new Option('Microfone sintético alternativo',alternate));microphone.add(new Option('Microfone sintético indisponível',unavailable));publishWorkspaceState();
 window.retroMicrophoneFixtureState=async()=>{
  const currentMic=initial.recovery.entries.get('microphone')?.stream.getAudioTracks()[0],block=initial.ring.entries.at(-1)?.channels.microphone;
  const peak=block?new Int16Array(block.buffer,block.byteOffset,block.byteLength/2).reduce((max,sample)=>Math.max(max,Math.abs(sample)),0)/32768:0;
  return {sameBuffer:retroSession===initial&&initial.ring.entries.includes(firstBlock),oldMicLive:oldMic.readyState==='live',
   currentMicLive:currentMic?.readyState==='live',sameComputer:initial.recovery.entries.get('computer')?.stream.getAudioTracks()[0]===system,
   selection:microphone.value,newTrack:currentMic!==oldMic,previousLiveWhileOpening,peak,frames:initial.ring.frames,
   noRecording:!current&&(await window.sonora.recordInfo()).sessions.length===before};
 };
 return {alternate,unavailable,waitsForSources,refreshWhileBuffering};
};

if(config.diagnostic){let fixture;window.setRetroactiveHudFixture=enabled=>{if(enabled){if(current||retroSession)throw Error('Capture owned');fixture={preferences,retroSession};preferences={...preferences,retroactive:true};retroSession={ready:true,ring:{frames:1920000,availableMs:120000},sourceWarnings:new Map(),sources:[]};}else if(fixture){preferences=fixture.preferences;retroSession=fixture.retroSession;fixture=null;}renderRetro();publishWorkspaceState();};}

$('record-image').onclick=async()=>{if(imageWindowChoosing||!captureActions(current,config?.windowImages).image)return;try{await window.sonora.captureImage();}catch(error){message(error.message,true);}await setup();};
$('status-choose-window').onclick=async()=>{
 if(imageWindowChoosing||!captureActions(current,config?.windowImages).image)return;
 imageWindowChoosing=true;
 $('record-image').disabled=true;
 renderStatusPopover();
 try{
  await window.sonora.chooseImageWindow();
  await setup();
 }catch(error){$('image-capture-state').textContent=error.message;}
 finally{imageWindowChoosing=false;controls();}
};
// Diagnostic-only filtered-source failure coverage. Generated microphone, no device access.
if(config.diagnostic)window.runFilteredSourceDiagnostics=async()=>{
 if(current||processing)throw Error('Use an idle diagnostic profile.');const generator=new AudioContext({sampleRate:16000,sinkId:{type:'none'}}),osc=generator.createOscillator(),dest=generator.createMediaStreamDestination(),old={mic:$('record-mic').value,computer:$('record-source').value};osc.connect(dest);osc.start();await generator.resume();diagnosticStream=dest.stream.clone();
 const wait=async fn=>{for(let n=0;n<300;n++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Synthetic filter timeout');},report={realCapture:false};
 try{
  preferences=await window.sonora.preferences({systemAudioMode:'apps',systemAudioApps:['com.google.Chrome'],retroactive:false});$('record-mic').value='default';$('record-source').add(new Option('Saída indisponível sintética','filtered-missing'));$('record-source').value='filtered-missing';await start();await wait(()=>current?.samples>4096);report.manualId=current.id;report.manualMicOnly=Boolean(current.filterUnavailable)&&current.sources.length===2&&current.peak[0]>0&&current.peak[1]===0;await stop(null,{autoTranscribe:false});
  $('record-source').value='filtered-missing';diagnosticStream=dest.stream.clone();preferences=await window.sonora.preferences({retroactive:true});await startRetro();await wait(()=>retroSession?.ring.frames>4096);const previous=retroSession;const before=(await window.sonora.recordInfo()).sessions.length;
  diagnosticStream=dest.stream.clone();await window.sonora.preferences({systemAudioApps:['com.hnc.Discord']});await window.applyMemoraPreferences();await wait(()=>retroSession?.ready&&retroSession.ring.frames>4096);report.filterChangeDiscards=previous!==retroSession&&previous.ring.frames===0;report.switchDoesNotSave=(await window.sonora.recordInfo()).sessions.length===before;
  await startBuffered(true);await wait(()=>current?.samples>4096);report.retroId=current.id;report.retroMicOnly=Boolean(current.filterUnavailable)&&current.historyMs>0&&current.peak[0]>0&&current.peak[1]===0;preferences=await window.sonora.preferences({retroactive:false});await stop(null,{autoTranscribe:false});report.passed=Object.entries(report).filter(([k])=>!['realCapture','manualId','retroId'].includes(k)).every(([,v])=>v===true);return report;
 }finally{preferences=await window.sonora.preferences({retroactive:false});if(current)await stop(null,{autoTranscribe:false});await stopRetro();diagnosticStream=null;osc.stop();await generator.close();$('record-source').querySelector('option[value="filtered-missing"]')?.remove();$('record-mic').value=old.mic;$('record-source').value=old.computer;}
};


function renderLive(){const state=latestOpenAIState||config?.openai,live=state?.realtime,id=current?.id,same=Boolean(id&&live?.id===id),active=same&&live.active&&!currentLocalOnly();
 if(questionMeetingId!==id){questionMeetingId=id;questionPending=false;$('meeting-question-form').hidden=true;$('meeting-answer').textContent='';$('meeting-question').value='';}
 $('meeting-cloud-state').textContent=currentLocalOnly()?'Esta reunião não enviará novo áudio nem texto à OpenAI.':state?.settings?.enabled?'OpenAI opcional habilitada · início retroativo permanece local.':'OpenAI desligada · processamento local.';
 $('meeting-question-open').hidden=!same||!active;$('meeting-question-open').disabled=questionPending||!state?.settings?.textModel;$('meeting-question-send').disabled=questionPending||!active;
 $('live-cloud-state').hidden=!current||!state?.settings?.liveEnabled||!state?.settings?.enabled;$('live-cloud-state').textContent=currentLocalOnly()?'Somente local · nenhum novo áudio será enviado.':state?.realtimeError|| (same?(live.error|| (active?'● Enviando áudio ao vivo à OpenAI · custo na sua conta.':live.state==='finishing'?'Finalizando envio ao vivo…':'Preparando envio ao vivo · gravação local preservada.')):'Ao vivo indisponível; a gravação local continua.');
 const lines=$('live-preview-lines');if(!same)lines.replaceChildren();$('live-preview').hidden=!same||!live.turns?.length;if(same){lines.replaceChildren();for(const turn of live.turns||[]){const p=document.createElement('p');p.textContent='~'+time(turn.startMs)+' · '+(turn.source==='microphone'?'Microfone':'Computador')+' · '+(turn.partial?'Prévia: ':'')+turn.text;lines.append(p);}}
 if(!active&&questionPending)$('meeting-answer').textContent='O envio ao vivo foi encerrado; a pergunta não será reenviada.';
}
window.sonora.onCloudState?.(state=>{latestOpenAIState=state;renderLive();renderStatusPopover();});
$('meeting-question-open').onclick=()=>{window.sonora.showPopover('ask');statusPopoverMode='ask';$('meeting-question-form').hidden=false;renderStatusPopover();$('meeting-question').focus();};
$('meeting-question-form').onsubmit=async event=>{event.preventDefault();if(questionPending||!current?.id)return;const id=current.id;lastStatusQuestion=$('meeting-question').value;questionPending=true;renderLive();$('meeting-answer').textContent='Consultando trechos desta reunião…';try{const result=await window.sonora.question($('meeting-question').value);if(current?.id!==id)return;$('meeting-answer').textContent=result.answer+' '+result.citations.map(c=>'[~'+time(c.startMs)+']').join(' ');}catch(error){if(current?.id===id)$('meeting-answer').textContent=error.message;}finally{questionPending=false;renderLive();}};

if(config.diagnostic){let liveFixture;
 window.armLiveSynthetic=async()=>{if(current||liveFixture)throw Error('Fixture already active');const context=new AudioContext({sampleRate:16000,sinkId:{type:'none'}}),osc=context.createOscillator(),destination=context.createMediaStreamDestination();osc.frequency.value=281;osc.connect(destination);osc.start();await context.resume();liveFixture={context,osc,destination,mic:$('record-mic').value,computer:$('record-source').value};diagnosticStream=destination.stream.clone();$('record-mic').value='default';$('record-source').value='';preferences=await window.sonora.preferences({retroactive:true});await startRetro();for(let n=0;n<200;n++){if(retroSession?.ring.availableMs>=600)return {availableMs:retroSession.ring.availableMs};await new Promise(r=>setTimeout(r,20));}throw Error('Synthetic standby timeout');};
 window.commitLiveSynthetic=async(localOnly=false)=>{await startBuffered(true,localOnly);return {id:current?.id,samples:current?.samples,historyMs:current?.historyMs};};
 window.liveSyntheticInfo=()=>({id:current?.id,samples:current?.samples,historyMs:current?.historyMs});
 window.stopLiveSynthetic=async()=>{preferences=await window.sonora.preferences({retroactive:false});const id=current?.id;if(current)await stop(null,{autoTranscribe:false});await stopRetro();if(liveFixture){liveFixture.osc.stop();liveFixture.destination.stream.getTracks().forEach(t=>t.stop());await liveFixture.context.close();$('record-mic').value=liveFixture.mic;$('record-source').value=liveFixture.computer;liveFixture=null;}diagnosticStream=null;return id;};
}

$('status-stop').onclick=()=>current&&!current.stopping?stop():undefined;
$('status-ask-close').onclick=()=>{statusPopoverMode=current?'recording':'idle';window.sonora.showPopover('home');renderStatusPopover();};
window.sonora.onPopover?.(mode=>{statusPopoverMode=mode;renderStatusPopover();if(mode==='ask'){$('meeting-question-form').hidden=false;$('meeting-question').focus();}});
window.sonora.onActionError?.(error=>message(error,true));
function applyLocalOnly(id){
 if(current?.id===id){current.localOnly=true;renderLive();renderStatusPopover();}
}
$('status-local-only').onclick=async()=>{
 const id=current?.id;
 if(!captureActions(current,config?.windowImages).marker||currentLocalOnly()||localOnlyPendingId===id)return;
 localOnlyPendingId=id;
 renderStatusPopover();
 try{await window.sonora.localOnly(id);applyLocalOnly(id);}
 catch(error){if(current?.id===id)message(error.message,true);}
 finally{if(localOnlyPendingId===id)localOnlyPendingId=null;renderStatusPopover();}
};
window.sonora.onLocalOnly?.(applyLocalOnly);
