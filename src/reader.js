import {mountReaderAI} from './reader-ai.mjs';
import {readerPages,pageForSegment} from './reader-pages.mjs';
import {renderSpeakerPanel,speakerDisplay} from './speaker-panel.mjs';
import {wordTokens,wordAt} from './edit-text.mjs';
import {timestamp} from './phrases.mjs';
import {transcriptBlocks,BLOCK_LIMITS} from './transcript-blocks.mjs';
import {createPlayback} from './reader-playback.mjs';
import {mountReaderOutput} from './reader-output.mjs';
import {mountReaderComments} from './reader-comments.mjs';
import {mountReaderImages} from './reader-images.mjs';
import {renderMarkdown,summarySource} from './reader-markdown.mjs';
const $=id=>document.getElementById(id);let pages=[[]],lastPage=0,renderPage=()=>{},allBlocks=[];let currentData,loadGeneration=0,renameId=null,renamePending=false,retryPending=false,retryState=null,retryFeedback='',textEditing=null,textOpening=false;
const readOnly=window.reader.readOnly===true;
const comments=mountReaderComments(document,window.reader,()=>currentData,updateComments,goToTime);
const readerAI=mountReaderAI(document,window.reader,()=>currentData,renderSummary,{seek:goToTime,receivedComments:updateComments});
const drawImages=mountReaderImages(document,window.reader);
function updateComments(items){
 if(!currentData)return;
 currentData.comments=items;
 renderSummary(currentData.summary);comments.render(currentData);readerAI.render(currentData);renderPage();
}
const fullAudio=$('reader-full-audio'),clipAudio=$('phrase-audio'),fullButton=$('reader-audio-full');
const limitsPopover=$('reader-limits-popover'),limitsButton=$('reader-limits');
const startField=$('reader-limit-start'),endField=$('reader-limit-end');
let selectedRange=null,clipStart=0,clipMode=false;

function formatLimit(milliseconds) {
 const ms=Math.max(0,Math.round(milliseconds));
 const seconds=Math.floor(ms/1000),pad=value=>String(value).padStart(2,'0');
 const base=(seconds>=3600?pad(Math.floor(seconds/3600))+':':'')+pad(Math.floor(seconds/60)%60)+':'+pad(seconds%60);
 return ms%1000?base+','+String(ms%1000).padStart(3,'0'):base;
}
function parseLimit(value) {
 const match=/^(?:(\d+):)?([0-5]?\d):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(value.trim());
 if(!match)return NaN;
 return (Number(match[1]||0)*3600+Number(match[2])*60+Number(match[3]))*1000+Number((match[4]||'').padEnd(3,'0'));
}
function refreshLimitLabel(){
 const range=selectedRange;
 limitsButton.title=range?'Intervalo: '+formatLimit(range.startMs)+' a '+formatLimit(range.endMs):'Definir os limites da transcrição';
 limitsButton.setAttribute('aria-label',range?'Limites: '+formatLimit(range.startMs)+' a '+formatLimit(range.endMs):'Limites');
 limitsButton.classList.toggle('has-range',Boolean(range));
}
function limitError(message=''){
 const error=$('reader-limits-error');error.textContent=message;error.hidden=!message;
}
function fillLimits(range=selectedRange) {
 startField.value=formatLimit(range?.startMs||0);
 endField.value=formatLimit(range?.endMs??currentData?.durationMs??0);
 limitError();
}
limitsPopover.addEventListener('beforetoggle',event=>{if(event.newState==='open')fillLimits();});
function usePosition(field) {
 const position=playhead();
 field.value=formatLimit(Math.min(currentData.durationMs,position));limitError();
}
const playhead=()=>clipMode?clipStart+clipAudio.currentTime*1000:fullAudio.currentTime*1000;
$('reader-limit-use-start').onclick=()=>usePosition(startField);
$('reader-limit-use-end').onclick=()=>usePosition(endField);
$('reader-limit-reset').onclick=()=>fillLimits(null);
$('reader-limits-form').oninput=()=>limitError();
$('reader-limits-form').onsubmit=event=>{
 event.preventDefault();
 const duration=currentData?.durationMs;
 const start=parseLimit(startField.value),end=parseLimit(endField.value);
 const endMs=end===Math.round(duration)?duration:end;
 if(!Number.isFinite(start)||!Number.isFinite(end)||!(start<endMs)||endMs>duration){
  limitError('Use mm:ss ou hh:mm:ss. O início precisa vir antes do fim, dentro da gravação.');return;
 }
 selectedRange=start===0&&endMs===duration?null:{startMs:start,endMs};
 refreshLimitLabel();
 limitsPopover.hidePopover();
};
const splitDialog=$('reader-split-dialog'),splitTime=$('reader-split-time'),splitState=$('reader-split-state');
const splitOpen=$('reader-split-open'),splitSubmit=$('reader-split-submit'),splitClose=$('reader-split-close');
splitOpen.onclick=()=>{
 if(!currentData?.canSplit)return;
 const point=playhead(),duration=currentData.durationMs;
 splitTime.value=point>0&&point<duration?formatLimit(point):'';
 splitState.hidden=true;limitsPopover.hidePopover();splitDialog.showModal();splitTime.focus();
};
splitClose.onclick=()=>splitDialog.close();
splitDialog.addEventListener('cancel',event=>{if(splitSubmit.disabled)event.preventDefault();});
$('reader-split-form').onsubmit=async event=>{
 event.preventDefault();const data=currentData,point=parseLimit(splitTime.value);
 if(!data?.canSplit||splitSubmit.disabled)return;
 if(!Number.isFinite(point)||point<=0||point>=data.durationMs){splitState.hidden=false;splitState.textContent='Escolha um ponto entre o início e o fim da gravação.';return;}
 splitSubmit.disabled=splitClose.disabled=splitTime.disabled=true;
 splitState.hidden=false;splitState.textContent='Aguardando confirmação…';
 try{
  const result=await window.reader.split(data.id,data.revision,point);
  if(result.cancelled){splitState.hidden=true;return;}
  splitDialog.close();window.reader.close();
 }catch(error){splitState.textContent=error.message;}
 finally{splitSubmit.disabled=splitClose.disabled=splitTime.disabled=false;}
};
const progressStages={preparation:'Preparando…',transcription:'Transcrevendo…',speakers:'Separando falantes',finalization:'Finalizando…',cancelling:'Encerrando…'};
function drawRetryProgress(working){
 const container=$('reader-progress'),bar=$('reader-progress-bar');
 container.hidden=!working;
 if(!working)return;
 const progress=retryState.progress;
 const percent=progress?.percent;
 const aligning=progress?.stage==='transcription'&&/^Alinhando\b/i.test(progress.phase||'');
 const measured=!aligning&&progress?.stage==='transcription'&&Number.isFinite(percent)&&percent>=0&&percent<=100;
 const label=measured?percent+'%':aligning?'Alinhando tempos':(progressStages[progress?.stage]||progress?.phase||'Preparando…');
 $('reader-progress-label').textContent=label;
 container.title=measured?label+' do áudio transcrito':progress?.phase||label;
 if(measured)bar.value=percent;
 else bar.removeAttribute('value');
 bar.setAttribute('aria-valuetext',measured?label+' do áudio transcrito':label);
}
function retryControls(){
 const button=$('reader-retranscribe'),state=$('reader-retranscribe-state');
 const hasText=currentData&&currentData.hasTranscript!==false;
 const verb=hasText?'Refazer transcrição':'Transcrever';
 const isWorking=Boolean(currentData&&retryState?.working);
 const busy=Boolean(textEditing)||textOpening||retryPending||retryState?.pending||isWorking;
 button.disabled=busy||!currentData||!retryState?.enabled;
 limitsButton.disabled=busy||!currentData?.audioUrl;
 splitOpen.hidden=!currentData?.canSplit||readOnly;
 splitOpen.disabled=busy;
 const working=hasText?'Refazendo transcrição…':'Transcrevendo…';
 const label=isWorking?working:retryPending||retryState?.pending?'Aguardando confirmação…':verb;
 button.setAttribute('aria-label',label);
 button.setAttribute('aria-describedby',isWorking?'reader-progress-label':'reader-retranscribe-state');
 button.setAttribute('data-action',hasText?'repeat':'transcribe');
 button.title=isWorking?label:retryState?.reason||label;
 drawRetryProgress(isWorking);
 let message='';
 if(!isWorking&&!retryPending&&retryState?.reason)message=retryState.reason;
 else if(!isWorking&&!retryPending&&retryFeedback)message=retryFeedback;
 else if(!isWorking&&!retryPending&&['failed','cancelled'].includes(retryState?.lastOutcome)){
  const previous=hasText?' A transcrição anterior está disponível.':'';
  message=(retryState.lastOutcome==='cancelled'?'Transcrição cancelada.':'A transcrição falhou. '+(retryState.lastError||''))+previous;
 }
 state.textContent=message;state.hidden=!message;
}
$('reader-retranscribe').onclick=async()=>{
 if(retryPending||!currentData||!retryState?.enabled)return;
 const {id,revision}=currentData;
 retryFeedback='';retryPending=true;retryControls();
 try{
  const result=await window.reader.retranscribe(id,revision,selectedRange);
  if(currentData?.id===id&&result.cancelled)retryFeedback='Transcrição cancelada antes de iniciar.';
 }catch(error){if(currentData?.id===id)retryFeedback=error.message;}
 finally{
  retryPending=false;
  if(currentData?.id===id){
   try{retryState=await window.reader.retryState?.(id)||retryState;}catch{}
  }
  retryControls();
 }
};
window.reader.operation?.(state=>{if(state.id!==currentData?.id)return;if(state.working)retryFeedback='';retryState=state;retryControls();});

function audioMode(useClip){
 clipMode=useClip;
 if(useClip)fullAudio.pause();
 fullAudio.hidden=useClip||!currentData?.audioUrl;
 clipAudio.hidden=!useClip;
 fullButton.disabled=!currentData?.audioUrl;
 fullButton.setAttribute('aria-pressed',String(!useClip&&Boolean(currentData?.audioUrl)));
 $('player-context').textContent=useClip?'Áudio da reunião: trecho':currentData?.audioUrl?'Áudio da reunião: na íntegra':'Áudio indisponível';
 $('playback-stop').hidden=!useClip;
}
const playbackStatus={set textContent(value){
 $('playback-state').textContent=value;
 if(clipMode&&!clipAudio.getAttribute('src'))audioMode(false);
}};
let output;
const playback=createPlayback({audio:clipAudio,status:playbackStatus,canPlay:()=>output?.canPlay()??true,onClip:clip=>{clipStart=clip.startMs;audioMode(true);}});
if(window.location?.protocol==='file:'){
 output=mountReaderOutput({
  field:$('playback-output'),select:$('playback-output-select'),status:$('playback-output-state'),
  media:window.navigator.mediaDevices,elements:[fullAudio,clipAudio],onBlocked:playback.stop,getStorage:()=>window.localStorage
 });
}
function showFullAudio(){playback.stop();audioMode(false);}
fullButton.onclick=showFullAudio;
$('playback-stop').onclick=showFullAudio;
fullAudio.addEventListener('error',()=>{if(!fullAudio.hidden)$('playback-state').textContent='Não foi possível abrir o áudio integral.';});
function setMeetingAudio(data){
 const current=fullAudio.getAttribute('src');
 if(current!==(data.audioUrl||null)){
  fullAudio.pause();
  if(data.audioUrl)fullAudio.src=data.audioUrl;
  else{fullAudio.removeAttribute('src');fullAudio.load();}
 }
 if(!clipMode)audioMode(false);
}
function meetingTitle(title){currentData.title=title;$('reader-title').textContent=title;document.title=title+' · Memora';}
function renameControls(){
 $('reader-rename').disabled=readOnly||Boolean(textEditing)||textOpening||!currentData||renamePending;
 if(readOnly)$('reader-rename').title='Prévia local em modo somente leitura';
 for(const id of ['reader-rename-title','reader-rename-save','reader-rename-cancel'])$(id).disabled=renamePending;
 $('reader-rename-form').setAttribute('aria-busy',String(renamePending));
}
function renameMessage(message='',error=false){const state=$('reader-rename-state');state.textContent=message;state.hidden=!message;state.setAttribute('data-error',String(error));}
function closeRename(focus=true){renameId=null;$('reader-rename-form').hidden=true;$('reader-rename').setAttribute('aria-expanded','false');if(focus)$('reader-rename').focus();}
$('reader-rename').onclick=()=>{
 if(!currentData||renamePending)return;
 renameId=currentData.id;$('reader-rename-title').value=currentData.title;renameMessage();$('reader-rename-form').hidden=false;$('reader-rename').setAttribute('aria-expanded','true');$('reader-rename-title').focus();$('reader-rename-title').select();
};
$('reader-rename-cancel').onclick=()=>{if(!renamePending){closeRename();renameMessage();}};
window.addEventListener('keydown',event=>{if(event.key==='Escape'&&renameId){event.preventDefault();if(!renamePending){closeRename();renameMessage();}}});
$('reader-rename-form').onsubmit=async event=>{
 event.preventDefault();if(!renameId||renamePending)return;
 const id=renameId;renamePending=true;renameControls();renameMessage('Salvando…');
 try{
  const result=await window.reader.rename(id,$('reader-rename-title').value);
  if(currentData?.id!==id||renameId!==id)return;
  meetingTitle(result.title);closeRename(false);renameMessage('Nome da reunião atualizado.');
 }catch(error){if(currentData?.id===id&&renameId===id)renameMessage(error.message,true);}
 finally{renamePending=false;renameControls();if(currentData?.id===id){if(renameId===id)$('reader-rename-title').focus();else $('reader-rename').focus();}}
};
async function speakers(data){
 $('decision-notice').textContent=data.decisionNotice||'';$('decision-notice').hidden=!data.decisionNotice;
 const hasSpeakers=Boolean(data.speakers?.length);$('speaker-settings').hidden=false;
 $('speaker-count').textContent=String(data.speakers?.length||0);$('speaker-summary').setAttribute('aria-label','Falantes, '+(data.speakers?.length||0));
 $('speaker-empty').hidden=hasSpeakers;
 $('speaker-empty').textContent=data.decisionsSummary?.excludedSegments?'Nenhum falante no texto de trabalho.':'Nenhum falante identificado nesta transcrição.';
 void renderSpeakerPanel({document,data,select:$('speaker-select'),list:$('speaker-list'),history:$('speaker-decisions'),state:$('speaker-state'),api:window.reader,playback,reload:load,isCurrent:()=>currentData===data});
}
function drawMarkers(data){
 $('marker-count').textContent=String(data.markers?.length||0);const list=$('marker-list');list.replaceChildren();
 for(const marker of data.markers||[]){
  const row=document.createElement('div'),go=document.createElement('button'),remove=document.createElement('button');
  row.className='marker-row';go.type='button';go.className='reader-time-link';
  go.textContent=timestamp(marker.timeMs)+' · '+marker.label;
  go.onclick=()=>goToTime(marker.timeMs);
  remove.type='button';remove.className='reader-icon';remove.textContent='×';remove.disabled=readOnly;
  remove.title='Remover momento';remove.setAttribute('aria-label','Remover momento em '+timestamp(marker.timeMs));
  remove.onclick=async()=>{
   remove.disabled=true;
   try{const markers=await window.reader.removeMarker(data.id,marker.id);if(currentData?.id!==data.id)return;data.markers=markers;drawMarkers(data);}
   catch(e){$('marker-state').textContent=e.message;remove.disabled=false;}
  };
  row.append(go,remove);list.append(row);
 }
 if(!list.children.length){const empty=document.createElement('p');empty.className='timing-note';empty.textContent='Nenhum momento marcado nesta gravação.';list.append(empty);}
}
function markerButton(data,block){const button=document.createElement('button');button.type='button';button.className='timeline-marker';button.textContent='☆';button.title='Marcar este momento';button.disabled=readOnly;button.setAttribute('aria-label','Marcar momento em '+timestamp(block.startMs));button.onclick=async()=>{button.disabled=true;try{const markers=await window.reader.addMarker(data.id,data.revision,block.startMs,'Momento importante');if(currentData?.id===data.id){data.markers=markers;drawMarkers(data);$('marker-state').textContent='Momento marcado.';}}catch(e){$('marker-state').textContent=e.message;}finally{button.disabled=false;}};return button;}
function reviewControl(data,phrase){
 if(readOnly||!phrase.segmentId||!phrase.speakerId)return null;
 const detail=document.createElement('details');detail.className='segment-review';const summary=document.createElement('summary');summary.textContent=phrase.reviewed?'Falante confirmado · alterar':'Corrigir falante deste trecho';detail.append(summary);
 const form=document.createElement('form');const note=document.createElement('p');note.className='timing-note';note.textContent='Ouça o trecho e confirme a pessoa. Esta correção vale somente para este trecho.';
 const label=document.createElement('label');label.textContent='Falante';const select=document.createElement('select');select.setAttribute('aria-label','Falante deste trecho');const empty=document.createElement('option');empty.value='';empty.textContent='Selecione…';select.append(empty);
 for(const s of data.speakers.filter(s=>!/(unknown|uncertain)/i.test(s.id))){const option=document.createElement('option');option.value=s.id;option.textContent=speakerDisplay(s);select.append(option);}
 const self=document.createElement('option');self.value='__self';self.textContent=data.defaultUserName?'Sou eu · '+data.defaultUserName:'Sou eu · configure seu nome primeiro';self.disabled=!data.defaultUserName;self.setAttribute('data-self-option','true');select.append(self);
 const other=document.createElement('option');other.value='__new';other.textContent='Outra pessoa…';select.append(other);label.append(select);
 const nameLabel=document.createElement('label');nameLabel.textContent='Nome da pessoa';nameLabel.hidden=true;const name=document.createElement('input');name.maxLength=100;name.setAttribute('aria-label','Nome da pessoa neste trecho');nameLabel.append(name);
 const save=document.createElement('button');save.type='submit';save.textContent='Confirmar este trecho';save.disabled=true;const state=document.createElement('p');state.className='review-state';state.setAttribute('role','status');
 let pending=false;select.onchange=()=>{nameLabel.hidden=select.value!=='__new';save.disabled=!select.value;};
 const apply=async selection=>{if(pending)return;pending=true;save.disabled=true;select.disabled=true;try{await window.reader.review(data.id,data.revision,phrase.segmentId,selection);if(currentData?.id!==data.id)return;await load();$('speaker-state').textContent='Falante atualizado somente neste trecho.';}catch(e){state.textContent=e.message;}finally{pending=false;save.disabled=!select.value;select.disabled=false;}};
 form.onsubmit=event=>{event.preventDefault();if(!select.value)return;void apply(select.value==='__self'?{self:true}:select.value==='__new'?{name:name.value}:{speakerId:select.value});};
 form.append(note,label,nameLabel,save,state);if(phrase.reviewed){const undo=document.createElement('button');undo.type='button';undo.textContent='Restaurar identificação original';undo.onclick=()=>void apply({reset:true});form.append(undo);}detail.append(form);const remove=document.createElement('button');remove.type='button';remove.className='segment-remove';remove.textContent='Remover este trecho da reunião';remove.onclick=async()=>{remove.disabled=true;try{const result=await window.reader.decide(data.id,data.revision,{type:'hide-segment',segmentId:phrase.segmentId});if(currentData?.id===data.id&&!result.cancelled)await load();}catch(e){state.textContent=e.message;}finally{remove.disabled=false;}};detail.append(remove);return detail;
}
function sourceName(source){return source==='microphone'?'Microfone':source==='computer'?'Computador':'Áudio';}
function rangeLabel(part){return timestamp(part.startMs)+' a '+timestamp(part.endMs)+(part.approximate?' · limites aproximados':'');}
function compactDuration(ms){
 const seconds=Math.max(0,Math.round((Number(ms)||0)/1000)),minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60);
 if(hours)return hours+' h'+(minutes%60?' '+minutes%60+' min':'');
 return minutes?minutes+' min'+(seconds%60?' '+seconds%60+' s':''):seconds+' s';
}
function timeRange(part,compact=false){
 const time=document.createElement('time');time.textContent=(part.approximate?'~':'')+(compact?timestamp(part.startMs).replace(/^00:/,''):timestamp(part.startMs));
 time.title=rangeLabel(part);
 if(!compact){const end=document.createElement('span');end.className='end';end.textContent=(part.approximate?'~':'')+timestamp(part.endMs);time.append(end);}
 return time;
}
// Keep compact clip controls in sync with pause and cancellation.
function compactControl(button,description){
 let label='▶';
 return {get textContent(){return label;},set textContent(value){label=value;button.textContent=value==='Pausar'?'Ⅱ':value==='Cancelar'?'×':'▶';button.setAttribute('aria-label',(value==='▶'?description:value+' · '+description));button.title=value==='▶'?description:value+' · '+description;},setAttribute(name,value){button.setAttribute(name,value);}};
}
function phraseButton(data,phrase,key){
 key=data.id+':'+phrase.segmentId+':'+phrase.startMs+':'+phrase.endMs;
 const play=document.createElement('button');play.type='button';play.className='phrase-play';play.textContent='▶ Ouvir trecho';
 play.setAttribute('aria-label','Ouvir trecho de '+rangeLabel(phrase));play.setAttribute('aria-pressed','false');
 play.disabled=!data.audioSources.includes(phrase.source)||phrase.endMs<=phrase.startMs;
 play.title=play.disabled?'Áudio deste trecho indisponível':phrase.approximate?'Os limites deste trecho são aproximados.':'Ouvir apenas este trecho';
 play.onclick=()=>playback.play('phrase:'+key,sourceName(phrase.source)+' · '+rangeLabel(phrase),()=>window.reader.phrase(data.revision,phrase.segmentIndex,phrase.startMs,phrase.endMs),play,'▶ Ouvir trecho');playback.attach?.('phrase:'+key,play,'▶ Ouvir trecho');return play;
}
function rowButton(data,block,index,name){
 const grouped=block.phrases.length>1,phrase=block.phrases[0],playKey=data.id+':'+block.source+':'+block.startMs+':'+block.endMs+':'+block.phrases.map(p=>p.segmentId).join(',');
 const play=document.createElement('button');play.type='button';play.className=(grouped?'block-play':'single-play')+' compact-play';play.textContent='▶';
 const description='Ouvir '+(grouped?'bloco':'trecho')+' de '+name+' · '+rangeLabel(block),control=compactControl(play,description);
 play.setAttribute('aria-label',description);play.setAttribute('aria-pressed','false');
 play.disabled=!data.audioSources.includes(block.source)||block.endMs<=block.startMs||(grouped&&block.endMs-block.startMs>BLOCK_LIMITS.audioDurationMs);
 play.title=!data.audioSources.includes(block.source)?'Áudio deste trecho indisponível':play.disabled?'Bloco acima de 10 minutos. Abra Trechos para ouvir os intervalos disponíveis.':description;
 play.onclick=()=>playback.play((grouped?'block:':'row:')+playKey,name+' · '+rangeLabel(block),()=>grouped?window.reader.block(data.revision,index):window.reader.phrase(data.revision,phrase.segmentIndex,phrase.startMs,phrase.endMs),control,'▶');
 playback.attach?.((grouped?'block:':'row:')+playKey,control,'▶');return play;
}
function reviewReasons(block){
 const reasons=[];
 if(block.uncertain||/(?:unknown|uncertain)/i.test(block.speakerId||''))reasons.push('Identificação do falante incerta');
 if(block.origin?.overlap&&block.origin?.evidenceVersion!==2)reasons.push('Sobreposição de fala nas fontes · não comprova identidade nem eco');
 if(block.origin?.echoRisk&&(block.source==='microphone'||block.origin?.evidenceVersion!==2))reasons.push('Evidência de referência/possível eco no microfone');
 return reasons;
}

function editError(error){const message=String(error?.message||'Não foi possível concluir a edição.').replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');return /^(?:EACCES|EPERM|ENOSPC|EROFS|EIO)\b/.test(message)?'Não foi possível salvar no disco. Seu rascunho foi mantido. Confira o espaço e as permissões e tente novamente.':message;}
function editNotice(message=''){const node=$('text-edit-notice');node.textContent=message;node.hidden=!message;}
function focusEditor(){textEditing?.inputs?.[0]?.input.focus();}
function editorPending(pending){const edit=textEditing;if(!edit)return;edit.pending=pending;for(const field of edit.inputs)field.input.disabled=pending;edit.saveButton.disabled=pending;edit.cancelButton.disabled=pending;edit.container.setAttribute('aria-busy',String(pending));edit.saveButton.textContent=pending?'Salvando…':edit.kind==='word'?'Salvar':'Salvar bloco';}
async function acquireEdit(data,request,show){
 if(textOpening||textEditing){focusEditor();return;}
 textOpening=true;retryControls();renameControls();editNotice();
 try{const result=await request();if(currentData?.id!==data.id){await window.reader.endTextEdit(data.id,result.token);return;}textEditing={...result,pending:false};playback.stop();show(textEditing);editorPending(false);focusEditor();}
 catch(error){if(textEditing){try{await window.reader.endTextEdit(textEditing.id,textEditing.token);textEditing=null;}catch{}}editNotice(editError(error));}
 finally{textOpening=false;retryControls();renameControls();}
}
function beginWordEdit(data,phrase,node,offset){
 const segment=data.segments[phrase.segmentIndex],token=segment&&wordAt(segment.text,offset);if(!segment?.segmentId||!token||!window.reader.beginWordEdit)return;
 return acquireEdit(data,()=>window.reader.beginWordEdit(data.id,data.revision,segment.segmentId,offset),edit=>{
  const local=edit.word.start-phrase.textStart,after=edit.word.end-phrase.textStart;
  if(local<0||after>phrase.text.length)throw Error('A palavra não está neste trecho.');
  const wrap=document.createElement('span');wrap.className='inline-word-editor';wrap.setAttribute('role','group');wrap.setAttribute('aria-label','Editar palavra');
  const input=document.createElement('input');input.className='inline-word-input';input.type='text';input.value=edit.word.text;input.maxLength=200;input.size=Math.min(22,Math.max(4,edit.word.text.length+1));input.setAttribute('aria-label','Palavra: '+edit.word.text);
  const actions=document.createElement('span');actions.className='inline-word-actions';const save=document.createElement('button');save.type='button';save.textContent='Salvar';const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancelar';actions.append(save,cancel);
  const state=document.createElement('span');state.className='inline-word-state';state.setAttribute('role','status');state.setAttribute('aria-live','polite');wrap.append(input,actions,state);
  edit.inputs=[{input,initial:input.value}];edit.state=state;edit.container=wrap;edit.saveButton=save;edit.cancelButton=cancel;edit.focusSegment=segment.segmentId;edit.focusStart=phrase.textStart;
  save.onclick=()=>endTextEdit(true);cancel.onclick=()=>endTextEdit(false);
  input.addEventListener('input',()=>{input.size=Math.min(24,Math.max(4,Array.from(input.value).length+1));});
  input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();event.stopPropagation();void endTextEdit(true);}else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();void endTextEdit(false);}});
  wrap.addEventListener('dblclick',event=>event.stopPropagation());wrap.addEventListener('keydown',event=>event.stopPropagation());
  node.setAttribute('role','group');node.setAttribute('aria-label','Edição de palavra');node.tabIndex=-1;node.replaceChildren(document.createTextNode(phrase.text.slice(0,local)),wrap,document.createTextNode(phrase.text.slice(after)));
 });
}
function beginBlockEdit(data,index,trigger){
 if(!window.reader.beginBlockEdit)return;
 return acquireEdit(data,()=>window.reader.beginBlockEdit(data.id,data.revision,index),edit=>{
  const name=data.speakers.find(s=>s.id===edit.speakerId)?.name||sourceName(edit.source);$('text-editor-context').textContent=name+' · '+timestamp(edit.startMs)+' a '+timestamp(edit.endMs);$('text-editor-title').textContent='Editar bloco';
  const first=$('text-editor-input'),fields=[];edit.inputs=edit.parts.map((part,i)=>{const field=document.createElement('div');field.className='block-text-field';const label=document.createElement('label'),input=i===0?first:document.createElement('textarea');input.id=i===0?'text-editor-input':'text-editor-input-'+i;input.className='block-text-input';input.rows=3;input.maxLength=20000;input.required=true;input.setAttribute('aria-describedby','text-editor-state');input.value=part.text;label.htmlFor=input.id;label.textContent='Trecho '+(i+1)+' · '+(part.approximate?'~':'')+timestamp(part.startMs)+' a '+(part.approximate?'~':'')+timestamp(part.endMs);field.append(label,input);fields.push(field);return {partId:part.partId,input,initial:input.value};});
  $('text-editor-fields').replaceChildren(...fields);$('text-editor-state').textContent='';edit.state=$('text-editor-state');edit.container=$('text-editor-form');edit.saveButton=$('text-editor-save');edit.cancelButton=$('text-editor-cancel');edit.focusSegment=edit.parts[0]?.segmentId;edit.focusBlock=index;edit.trigger=trigger;$('text-editor').showModal();
 });
}
async function endTextEdit(save){
 const edit=textEditing;if(!edit||edit.pending)return;editorPending(true);edit.state.textContent='';
 try{
  const payload=edit.kind==='word'?edit.inputs[0].input.value:edit.inputs.filter(field=>field.input.value!==field.initial).map(field=>({partId:field.partId,text:field.input.value}));
  if(save)await window.reader.saveTextEdit(edit.id,edit.token,payload);
  await window.reader.endTextEdit(edit.id,edit.token);textEditing=null;if(edit.kind==='block')$('text-editor').close();await load();editNotice(save?(edit.kind==='word'?'Palavra salva.':'Bloco salvo.'):'Edição cancelada.');
  const nodes=[...document.querySelectorAll(edit.kind==='block'?'.block-options':'.transcript-text')],target=nodes.find(node=>edit.kind==='block'?node.dataset.blockIndex===String(edit.focusBlock):node.dataset.segmentId===edit.focusSegment&&Number(node.dataset.textStart)===edit.focusStart)||[...document.querySelectorAll('.transcript-text')].find(node=>node.dataset.segmentId===edit.focusSegment);(target||$('reader-title')).focus();
 }catch(error){edit.state.textContent=editError(error);}
 finally{editorPending(false);retryControls();renameControls();focusEditor();}
}
$('text-editor-form').onsubmit=event=>{event.preventDefault();return endTextEdit(true);};$('text-editor-cancel').onclick=()=>endTextEdit(false);
$('text-editor').addEventListener('cancel',event=>{event.preventDefault();void endTextEdit(false);});
$('text-editor-fields').addEventListener('keydown',event=>{if((event.metaKey||event.ctrlKey)&&event.key==='Enter'){event.preventDefault();void endTextEdit(true);}});
window.reader.editBlocked?.(message=>{if(textEditing){textEditing.state.textContent=message;focusEditor();}else editNotice(message);});
window.addEventListener('beforeunload',event=>{if(textEditing||textOpening){event.preventDefault();event.returnValue=false;}});
function selectedOffset(node,event){
 const offset=(target,at)=>{if(!node.contains(target))return null;const r=document.createRange();r.selectNodeContents(node);r.setEnd(target,at);return r.toString().length;},selection=window.getSelection?.();
 if(selection?.rangeCount&&!selection.isCollapsed){const r=selection.getRangeAt(0);if(node.contains(r.startContainer)&&node.contains(r.endContainer))return offset(r.startContainer,r.startOffset);}
 if(Number.isFinite(event?.clientX)&&Number.isFinite(event?.clientY)){const caret=document.caretPositionFromPoint?.(event.clientX,event.clientY);if(caret)return offset(caret.offsetNode,caret.offset);const range=document.caretRangeFromPoint?.(event.clientX,event.clientY);if(range)return offset(range.startContainer,range.startOffset);}
 return null;
}
function editableText(data,phrase){
 const node=document.createElement('span'),segment=data.segments[phrase.segmentIndex];node.textContent=phrase.text;if(!segment?.segmentId)return node;
 node.className='transcript-text';node.dataset.segmentId=segment.segmentId;node.dataset.textStart=String(phrase.textStart);node.dataset.edited=String(Boolean(segment.edited));node.tabIndex=readOnly?-1:0;
 comments.decorate(node,{...phrase,segmentId:segment.segmentId});
 if(readOnly)return node;
 node.setAttribute('role','button');node.setAttribute('aria-label',phrase.text);node.setAttribute('aria-description',(segment.edited?'Texto editado. ':'')+'Use as setas para escolher uma palavra e Enter ou F2 para editar.');node.setAttribute('aria-keyshortcuts','Enter F2 ArrowLeft ArrowRight');node.title=(segment.edited?'Texto editado. ':'')+'Clique duas vezes em uma palavra para editar';
 const tokens=wordTokens(phrase.text);let chosen=0;const begin=()=>{const token=tokens[chosen];return token&&beginWordEdit(data,phrase,node,phrase.textStart+token.start);};
 node.ondblclick=event=>{if(event.target?.closest?.('.reader-annotation'))return;if(textEditing||textOpening){focusEditor();return;}const offset=selectedOffset(node,event);if(offset!==null)return beginWordEdit(data,phrase,node,phrase.textStart+offset);};
 node.onclick=event=>event.detail===0?begin():undefined;
 node.onkeydown=event=>{if(textEditing||textOpening)return;if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)&&tokens.length){event.preventDefault();chosen=event.key==='Home'?0:event.key==='End'?tokens.length-1:Math.max(0,Math.min(tokens.length-1,chosen+(event.key==='ArrowLeft'?-1:1)));const word=tokens[chosen];$('word-navigation-state').textContent='Palavra '+(chosen+1)+' de '+tokens.length+': '+word.text;if(document.createRange&&document.createTreeWalker){const range=document.createRange(),walker=document.createTreeWalker(node,4);let part,offset=0,started=false;while((part=walker.nextNode())){const end=offset+part.length;if(!started&&word.start<end){range.setStart(part,word.start-offset);started=true;}if(started&&word.end<=end){range.setEnd(part,word.end-offset);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);break;}offset=end;}}}else if(['Enter','F2',' '].includes(event.key)){event.preventDefault();void begin();}};
 return node;
}
window.addEventListener('pagehide',()=>playback.stop());
function loading(busy,message=''){const node=$('reader-loading');node.hidden=!busy;node.textContent=message;$('reader-content').setAttribute('aria-busy',String(busy));}
const more=$('reader-more');
let pendingMore=false;
if(typeof IntersectionObserver!=='undefined'){
 const observer=new IntersectionObserver(entries=>{
  if(!pendingMore&&lastPage<pages.length-1&&entries.some(entry=>entry.isIntersecting)){
   pendingMore=true;requestAnimationFrame(()=>{pendingMore=false;if(lastPage<pages.length-1&&!textEditing&&!textOpening)renderPage(lastPage+1,true);});
  }
 },{root:document.querySelector('main'),rootMargin:'280px'});
 observer.observe(more);
}
function goToTime(ms,segmentId){
 if(!currentData||!Number.isFinite(ms)||ms<0||textEditing||textOpening)return;
 if(currentData.audioUrl){
  const data=currentData,source=fullAudio.getAttribute('src');
  showFullAudio();fullAudio.pause();
  const apply=()=>{if(currentData?.id===data.id&&fullAudio.getAttribute('src')===source)fullAudio.currentTime=Math.min(ms/1000,fullAudio.duration||Infinity);};
  if(fullAudio.readyState>=1)apply();else fullAudio.addEventListener('loadedmetadata',apply,{once:true});
 }
 if(!allBlocks.length)return;
 let blockIndex=-1,distance=Infinity;
 for(const [i,block] of allBlocks.entries()){
  const gap=ms<block.startMs?block.startMs-ms:ms>block.endMs?ms-block.endMs:0;
  if(gap<distance){distance=gap;blockIndex=i;}
 }
 let page=segmentId?pageForSegment(pages,segmentId):-1;
 if(page<0)page=pages.findIndex(entries=>entries.some(entry=>entry.index===blockIndex&&entry.block.startMs<=ms&&ms<=entry.block.endMs));
 if(page<0)page=pages.findIndex(entries=>entries.some(entry=>entry.index===blockIndex));
 if(page<0)return;
 if(page>lastPage)renderPage(page,true);
 const entry=pages[page].find(item=>segmentId?item.block.phrases.some(phrase=>phrase.segmentId===segmentId):item.index===blockIndex);
 const target=entry&&document.getElementById('timeline-'+entry.index+'-'+entry.offset);
 if(target){target.scrollIntoView({block:'center'});target.classList.add('marker-target');setTimeout(()=>target.classList.remove('marker-target'),1500);}
}
function markBoundary(side,value){
 const duration=currentData?.durationMs;
 if(!currentData?.audioUrl||!Number.isFinite(duration))return;
 const range={startMs:selectedRange?.startMs??0,endMs:selectedRange?.endMs??duration,[side]:Math.max(0,Math.min(duration,value))};
 if(range.startMs>=range.endMs){
  limitsPopover.showPopover();fillLimits(range);limitError('O início precisa vir antes do fim.');
  return;
 }
 selectedRange=range.startMs===0&&range.endMs===duration?null:range;
 refreshLimitLabel();
}
async function load(){
 if(textEditing||textOpening)return;
 const ticket=++loadGeneration;window.readerReady=false;const previous=currentData,oldScroll=document.querySelector('main').scrollTop;loading(true,'Abrindo transcrição…');await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));if(ticket!==loadGeneration)return;
 try{
  const data=await window.reader.get();if(ticket!==loadGeneration)return;
  if(currentData&&(currentData.id!==data.id||currentData.resultId!==data.resultId)){$('speaker-settings').open=false;}
  if(!currentData||currentData.id!==data.id){closeRename(false);renameMessage();}
  if(!previous||previous.id!==data.id||previous.resultId!==data.resultId){playback.stop();lastPage=0;}
  const hasText=data.hasTranscript!==false;
  if(!previous||previous.id!==data.id){retryFeedback='';selectedRange=data.transcriptionRange||null;limitsPopover.hidePopover();refreshLimitLabel();}
  currentData=data;setMeetingAudio(data);
  $('reader-skeleton').hidden=hasText;document.body.classList.toggle('reader-empty',!hasText);
  $('reader-chat-toggle').disabled=!hasText;
  $('reader-export').hidden=!hasText;
  if(!hasText&&previous?.id!==data.id)document.dispatchEvent(new Event('reader:skeleton'));
  renderSummary(data.summary);comments.render(data);readerAI.render(data);drawImages(data);retryState=data.retry||{id:data.id,enabled:false,reason:''};retryControls();renameControls();
  $('reader-title').textContent=data.title;document.title=data.title+' · Memora';
  const date=new Date(data.startedAt),count=data.speakers?.length||0;
  const meta=date.toLocaleDateString('pt-BR',{day:'numeric',month:'short'}).replace(' de ',' ')+' · '+compactDuration(data.durationMs)+(hasText?' · '+count+' '+(count===1?'falante':'falantes'):'');
  $('reader-meta').textContent=meta;
  $('reader-warning-indicator').hidden=!data.warning;
  $('reader-warning-indicator').title=data.warning||'';
  const content=$('reader-content');
  if(!hasText){
   content.replaceChildren();allBlocks=[];pages=[[]];lastPage=0;more.hidden=true;renderPage=()=>{};drawMarkers(data);void speakers(data);
   $('reader-error').hidden=true;window.readerReady=true;return;
  }
  allBlocks=transcriptBlocks(data.segments);pages=readerPages(allBlocks);
  lastPage=Math.min(lastPage,pages.length-1);
  void speakers(data);if(ticket!==loadGeneration)return;drawMarkers(data);
  renderPage=(until=lastPage,append=false)=>{
   if(textEditing||textOpening){focusEditor();return;}
   const start=append?lastPage+1:0;
   if(!append)content.replaceChildren();
   for(const {index,block,original,offset} of pages.slice(start,until+1).flat()){
   const row=document.createElement('section');row.className='phrase transcript-block';row.id='timeline-'+index+'-'+offset;
   const timing=document.createElement('div');timing.className='block-timing';timing.append(timeRange(block,true));
   const body=document.createElement('div');body.className='block-body';
   const origin=document.createElement('div');origin.className='origin';
   const person=data.speakers.find(s=>s.id===block.speakerId);
   const name=person?speakerDisplay({...person,name:block.speakerName||person.name}):block.speakerName||sourceName(block.source);
   const speaker=document.createElement('span');speaker.className='speaker-name';speaker.textContent=name;if(block.nameOrigin==='microphone-default')speaker.title='Nome padrão do microfone · altere em Falantes';origin.append(speaker);
   const reasons=reviewReasons(block);
   if(reasons.length){const badge=document.createElement('button');badge.type='button';badge.className='review-badge';badge.onclick=()=>{detail.open=true;detail.buildDetails?.();detail.querySelector('.segment-review')?.setAttribute('open','');};badge.textContent='Revisar';badge.title=reasons.join(' · ');origin.append(badge);}
   const menu=document.createElement('div'),trigger=document.createElement('button'),editBlock=document.createElement('button');
   menu.id='reader-actions-'+index+'-'+offset;menu.className='reader-menu reader-block-menu';menu.setAttribute('popover','auto');
   trigger.type='button';trigger.className='reader-icon block-options';trigger.dataset.blockIndex=String(index);trigger.textContent='⋯';trigger.title='Ações do trecho';
   trigger.setAttribute('aria-label',trigger.title);trigger.setAttribute('popovertarget',menu.id);
   editBlock.type='button';editBlock.className='block-edit';editBlock.dataset.blockIndex=String(index);editBlock.textContent='Editar';editBlock.disabled=readOnly;
   editBlock.setAttribute('aria-label','Editar bloco de '+name+' · '+rangeLabel(block));
   editBlock.onclick=()=>{menu.hidePopover?.();return beginBlockEdit(data,index,trigger);};
   menu.append(editBlock);
   for(const [side,label,value] of [['startMs','Marcar como início',block.startMs],['endMs','Marcar como fim',block.endMs]]){
    const choose=document.createElement('button');choose.type='button';choose.textContent=label;
    choose.disabled=!data.audioUrl;choose.onclick=()=>{menu.hidePopover();markBoundary(side,value);};menu.append(choose);
   }
   origin.append(trigger,menu);
   if(block.origin?.evidenceVersion===2&&block.origin.simultaneousSpeech){const together=document.createElement('span');together.className='simultaneous-note';together.textContent='Fala simultânea';origin.append(together);}body.append(origin);timing.append(rowButton(data,original,index,name),markerButton(data,block));
   const detail=document.createElement('details');detail.className='block-segments';
   const summary=document.createElement('summary');summary.textContent='Trechos';summary.title='Tempos e áudio de '+block.phrases.length+' '+(block.phrases.length===1?'trecho':'trechos');detail.append(summary);
   if(reasons.length){const caution=document.createElement('p');caution.className='segment-caution';caution.textContent=reasons.join(' · ');detail.append(caution);}
   let paragraph=null,paragraphLength=0;
   for(const [part,phrase] of block.phrases.entries()){
    if(!paragraph||paragraphLength>=900){paragraph=document.createElement('p');body.append(paragraph);paragraphLength=0;}
    if(paragraphLength)paragraph.append(document.createTextNode(' '));
    paragraph.append(editableText(data,phrase));paragraphLength+=phrase.text.length+1;
   }
   let detailsBuilt=false;detail.buildDetails=()=>{if(detailsBuilt)return;detailsBuilt=true;for(const [part,phrase] of block.phrases.entries()){
    const item=document.createElement('div');item.className='segment-detail';
    const label=document.createElement('span');label.className='segment-label';label.textContent='Trecho '+(offset+part+1);
    item.append(label,timeRange(phrase),phraseButton(data,phrase,index+':'+(offset+part)));detail.append(item);const review=reviewControl(data,phrase);if(review)detail.append(review);
   }
   };detail.addEventListener('toggle',()=>{if(detail.open)detail.buildDetails();});
   body.append(detail);row.append(timing,body);content.append(row);
  }
   lastPage=until;
   more.hidden=lastPage>=pages.length-1;
  };
  renderPage();
  if(previous?.id===data.id&&previous.resultId===data.resultId)document.querySelector('main').scrollTop=oldScroll;
  $('reader-error').hidden=true;$('reader-error').textContent='';window.readerReady=true;
 }catch(error){if(ticket!==loadGeneration)return;currentData=null;setMeetingAudio({});retryControls();closeRename(false);renameControls();$('reader-error').hidden=false;$('reader-error').textContent=error.message;window.readerReady=true;}finally{if(ticket===loadGeneration)loading(false);}
}
$('reader-close').onclick=()=>{playback.stop();window.reader.close();};window.reader.changed(load);
window.reader.profile?.(value=>{if(currentData){currentData.defaultUserName=value.userName;void load();}});
window.reader.renamed(value=>{if(currentData?.id===value.id)meetingTitle(value.title);});
window.readerDiagnostics=()=>({passed:$('reader-content').children.length>=2&&!$('reader-error').textContent,blocks:$('reader-content').children.length,grouped:document.querySelectorAll('.block-play').length,phrases:document.querySelectorAll('.phrase-play').length,playable:document.querySelectorAll('.phrase-play:not(:disabled)').length,unavailable:document.querySelectorAll('.phrase-play:disabled').length,hasApproximateTimes:$('reader-content').textContent.includes('~'),width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth});
// Diagnostic uses the isolated generated fixture only; it never opens a capture device.
window.readerPlaybackDiagnostics=async()=>{
 const audio=$('phrase-audio');for(const detail of document.querySelectorAll('.block-segments'))detail.open=true;await new Promise(r=>setTimeout(r,0));const buttons=[...document.querySelectorAll('.phrase-play:not(:disabled)')];audio.muted=true;
 const wait=async test=>{const until=Date.now()+5000;while(!test()){if(Date.now()>until)throw Error('Timeout de reprodução');await new Promise(r=>setTimeout(r,25));}};
 buttons[0].click();await wait(()=>!audio.paused&&audio.currentTime>0.05);const progressed=audio.currentTime;buttons[0].click();const paused=audio.paused;
 buttons[0].click();await wait(()=>!audio.paused);buttons[1].click();await wait(()=>!audio.paused&&audio.duration>0&&$('playback-state').textContent.includes('00:00:02'));
 const blockButton=document.querySelector('.block-play');let blockDuration=0;if(blockButton){blockButton.click();await wait(()=>!audio.paused&&$('playback-state').textContent.includes('00:00:06'));blockDuration=audio.duration;}
 const duration=audio.duration;audio.currentTime=duration-0.05;await wait(()=>audio.ended);const ended=audio.ended;playback.stop();for(const detail of document.querySelectorAll('.block-segments'))detail.open=false;
 return {passed:progressed>0&&paused&&ended&&blockDuration===6&&document.querySelectorAll('.phrase-play:disabled').length===1,progressed,paused,ended,duration,blockDuration,unavailable:document.querySelectorAll('.phrase-play:disabled').length};
};
await load();

$('reader-export').onclick=async()=>{if(!currentData)return;const data=currentData;const button=$('reader-export');button.disabled=true;try{const result=await window.reader.exportText(data.id,data.revision);$('speaker-state').textContent=result.cancelled?'Exportação cancelada.':'Texto revisado exportado.';}catch(e){$('speaker-state').textContent=e.message;}finally{button.disabled=false;}};

function renderSummary(summary){
 const root=$('openai-summary-content');
 $('openai-summary').hidden=!summary;
 if(!summary){root.replaceChildren();return;}
 const source=summarySource(summary,currentData.revision);
 renderMarkdown(document,root,source.markdown,goToTime,{
  blocks:source.blocks,decorate:(node,block)=>comments.decorateSummary(node,block,source.id)
 });
}
