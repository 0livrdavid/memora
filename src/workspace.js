import {processingTimeLabel} from './estimate-label.mjs';
import {historyNotice} from './history-notice.mjs';
import {localDay,dayDate,monthDays,shiftMonth,groupDays,dayLabel,sessionStatus} from './history-calendar.mjs';
import {createAudioAppPicker} from './audio-app-picker.mjs';
import {mountOpenAIUsage} from './openai-usage.mjs';
const $=id=>document.getElementById(id),api=window.memora;
const readOnly=api.readOnly===true;
const renderOpenAIUsage=mountOpenAIUsage($);
const mode=new URLSearchParams(location.search).get('view')==='settings'?'settings':'history';
const recordingList=$('recording-list'),selectionDetails=$('selection-details');
const meetingDeletionActions=[
 {id:'delete-audio',kind:'audio',available:session=>session.hasAudio,success:'Áudio apagado. Transcrição, nomes, etiquetas, marcadores e calendário preservados.'},
 {id:'delete-transcript',kind:'transcript',available:session=>session.hasTranscript||session.transcriptCandidate,success:'Transcrição apagada.'},
 {id:'delete-images',kind:'images',available:session=>session.imageCount>0,success:'Imagens apagadas.'},
 {id:'delete-both',kind:'both',available:()=>true,success:'Reunião excluída por completo e removida do calendário.'}
];
let analysisMessageId=null,analysisMessageAttempt=null,analysisMessageKind='',analysisMessage='';
let historyQuery='';let openaiDirty=false;let data,groups=new Map(),selectedDay=null,month='',selectedId=null,renameId=null,pending=false,refreshRevision=0,tagFilter='',panelState={ready:false};
let appCatalog=[],appCatalogStatus='',appCatalogRevision=0;
const appPicker=createAudioAppPicker(ids=>action(async()=>{
 try{
  const preferences=await api.preferences({systemAudioApps:ids});
  renderAppSelection(preferences);
  return preferences;
 }finally{await refresh();}
}));
const duration=ms=>ms<60000?`${Math.round((ms||0)/1000)} s`:`${Math.round(ms/60000)} min`;
const shortcutText=value=>(value||'').replace(/CommandOrControl|Command/g,'⌘').replace(/Control/g,'⌃').replace(/Alt/g,'⌥').replace(/Shift/g,'⇧').replace(/\+/g,' ')||'Sem atalho';
const shortcutFields=[
 {id:'shortcut',preference:'shortcut',error:'error'},
 {id:'marker-shortcut',preference:'markerShortcut',error:'markerError'},
 {id:'image-shortcut',preference:'imageShortcut',error:'imageError'}
].map(field=>({
 ...field,
 input:$(field.id+'-input'),
 keys:$(field.id+'-keys'),
 save:$(field.id+'-save'),
 disable:$(field.id+'-disable'),
 status:$(field.id+'-state'),
 hint:$(field.id+'-state').textContent,
 draft:'',
 dirty:false
}));
function drawShortcutDraft(field){
 const text=shortcutText(field.draft);
 field.input.value=text;
 field.keys.classList.toggle('is-empty',!field.draft);
 if(!field.draft){
  field.keys.textContent=text;
  return;
 }
 field.keys.replaceChildren(...text.split(' ').map(key=>{
  const keycap=document.createElement('kbd');
  keycap.textContent=key;
  return keycap;
 }));
}
const errorMessage=value=>String(value?.message||value||'').replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
const error=value=>{$('workspace-error').textContent=errorMessage(value);$('workspace-error').hidden=!value;};
const selected=()=>data?.sessions.find(session=>session.id===selectedId);
const canTranscribe=()=>{
 const session=selected();
 return !readOnly&&!pending&&(panelState.ready||session?.imported)&&!panelState.recording&&!data?.active&&session?.hasAudio&&!session.editing&&!session.queuePosition&&data?.processing?.id!==selectedId;
};
const locked=()=>pending||!panelState.ready||panelState.busy||panelState.recording||Boolean(data?.processing)||Boolean(data?.active);
async function action(operation){if(pending)return;pending=true;error('');controls();try{return await operation();}catch(e){error(e);return null;}finally{pending=false;controls();}}
function controls(){
 const transcriptTab=document.querySelector('.main-tabs [data-view=reader]');if(transcriptTab)transcriptTab.disabled=mode==='history'||!data?.readerAvailable;
 const session=selected(),blocked=locked(),sessionBlocked=pending||Boolean(session?.queuePosition)||data?.active?.id===session?.id||data?.processing?.id===session?.id;
 $('record-images').disabled=!session?.imageCount;$('record-rename').disabled=pending||!session||session.status==='recording'||session.editing;for(const id of ['rename-title','rename-save','rename-cancel'])$(id).disabled=pending||data?.sessions.find(s=>s.id===renameId)?.status==='recording'||Boolean(data?.sessions.find(s=>s.id===renameId)?.editing);for(const id of ['record-tags','tags-save'])$(id).disabled=sessionBlocked||!session;for(const button of $('tag-choices').querySelectorAll('button'))button.disabled=sessionBlocked;$('record-retry').disabled=!canTranscribe();
 const supportedDeletions=data?.meetingDeletionModes??['audio','both'];
 for(const {id,kind,available} of meetingDeletionActions){
  const button=$(id),supported=supportedDeletions.includes(kind);
  button.disabled=readOnly||!session||sessionBlocked||Boolean(session.editing)||!supported||!available(session);
  button.title=readOnly?'Prévia local em modo somente leitura':!supported?'Reabra o Memora no Mac para ativar esta opção.':'';
 }
 const matching=Boolean(session&&data?.processing?.id===session.id);const queued=Boolean(session?.queuePosition);$('record-analysis-cancel').hidden=!matching&&!queued;$('record-analysis-cancel').disabled=pending||(!queued&&(!matching||Boolean(data?.processing?.cancelling)));$('record-analysis-cancel').textContent=queued?'Remover da fila':data?.processing?.cancelling?'Encerrando análise…':'Cancelar análise';
 $('record-retry').textContent=session?.queuePosition?'Na fila · posição '+session.queuePosition:data?.processing&&data.processing.id!==session?.id?'Adicionar à fila':session?.hasTranscript?'Transcrever novamente':'Transcrever selecionada';
 for(const id of ['record-mic','record-source','record-refresh','user-name','user-name-save','speech-warning','speech-warning-seconds','speech-warning-save'])$(id).disabled=blocked;
 for(const field of shortcutFields){
  field.input.disabled=blocked;
  field.save.disabled=blocked||!field.draft;
  field.disable.hidden=!data?.preferences[field.preference];
  field.disable.disabled=blocked;
 }
 for(const id of ['record-mic','record-source'])$(id).disabled=blocked||!panelState.sourcesReady;
 $('record-refresh').disabled=pending||panelState.busy||panelState.recording||Boolean(data?.processing);
 syncOpenAIControls();
 $('retroactive-seconds').disabled=blocked;$('feedback-enabled').disabled=pending||!data;$('retroactive-enabled').disabled=pending||!data;
 $('system-audio-mode').disabled=blocked;appPicker.setDisabled(blocked);
 if(readOnly){
  for(const id of ['history-import','record-folder-open','record-rename','record-tags','tags-save','record-analysis-cancel','record-retry']){
   $(id).disabled=true;$(id).title='Prévia local em modo somente leitura';
  }
  for(const button of $('tag-choices').querySelectorAll('button'))button.disabled=true;
 }
}
function drawCalendar(focusKey){
 $('calendar-month').textContent=dayDate(month+'-01').toLocaleDateString('pt-BR',{month:'long',year:'numeric'});
 $('calendar-days').replaceChildren();
 for(const key of monthDays(month)){
  if(!key){$('calendar-days').append(document.createElement('span'));continue;}
  const button=document.createElement('button'),count=groups.get(key)?.length||0;
  button.className='calendar-day'+(count?' has-recordings':'')+(key===localDay(new Date())?' today':'');button.dataset.day=key;button.textContent=String(Number(key.slice(-2)));button.setAttribute('aria-pressed',String(key===selectedDay));button.setAttribute('aria-label',`${dayLabel(key)} de ${key.slice(0,4)}, ${count} ${count===1?'gravação':'gravações'}`);
  if(key===localDay(new Date()))button.setAttribute('aria-current','date');
  button.onclick=()=>selectDay(key,true);
  button.onkeydown=event=>{const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];if(offset!==undefined){event.preventDefault();const next=dayDate(key);next.setDate(next.getDate()+offset);selectDay(localDay(next),true);}};
  $('calendar-days').append(button);
 }
 $('undated-recordings').hidden=!groups.has('');if(focusKey)$('calendar-days').querySelector(`[data-day="${focusKey}"]`)?.focus();
}
function selectDay(key,focus=false){historyQuery='';$('history-search').value='';selectedDay=key;if(key)month=key.slice(0,7);selectedId=null;closeRename(false);drawCalendar(focus?key:null);drawDay();}
function drawSelection(){
 if(analysisMessageKind==='queued'&&data?.processing?.id===analysisMessageId){analysisMessageKind='started';analysisMessage='Análise iniciada automaticamente após a anterior.';}
 $('analysis-action-state').textContent=analysisMessage;$('analysis-action-state').hidden=!analysisMessage||analysisMessageId!==selectedId;
 const session=selected();selectionDetails.hidden=!session;if(document.activeElement!==$('record-tags'))$('record-tags').value='';const choices=$('tag-choices');choices.replaceChildren();const allTags=[...new Map((data?.sessions||[]).flatMap(s=>s.tags||[]).map(t=>[t.toLocaleLowerCase('pt-BR'),t])).values()].sort((a,b)=>a.localeCompare(b,'pt-BR'));for(const tag of allTags){const button=document.createElement('button');button.type='button';button.className='tag-badge';const on=session?.tags?.some(t=>t.toLocaleLowerCase('pt-BR')===tag.toLocaleLowerCase('pt-BR'));button.textContent=tag;button.setAttribute('aria-pressed',String(Boolean(on)));button.onclick=()=>{if(!session)return;void action(async()=>{await api.tags(session.id,on?session.tags.filter(t=>t.toLocaleLowerCase('pt-BR')!==tag.toLocaleLowerCase('pt-BR')):[...(session.tags||[]),tag]);await refresh();});};choices.append(button);}$('tags-form').hidden=!session;
 $('selection-state').textContent=historyNotice(session);$('selection-state').hidden=!$('selection-state').textContent;
 controls();
}
function placeSelection(){
 let selectedCard;
 for(const row of recordingList.querySelectorAll('.recording-row')){
  const expanded=row.dataset.id===selectedId,card=row.parentElement;
  row.setAttribute('aria-expanded',String(expanded));
  card.classList.toggle('is-selected',expanded);
  card.querySelector('.recording-options')?.setAttribute('aria-expanded',String(expanded));
  if(expanded)selectedCard=card;
 }
 if(selectedCard&&selectedCard.nextElementSibling!==selectionDetails){
  const focused=document.activeElement;
  if(recordingList.moveBefore)recordingList.moveBefore(selectionDetails,selectedCard.nextElementSibling);
  else{
   recordingList.insertBefore(selectionDetails,selectedCard.nextElementSibling);
   if(selectionDetails.contains(focused))focused.focus({preventScroll:true});
  }
 }
 drawSelection();
}
function selectRecording(id){
 if(id===selectedId)return;
 selectedId=id;
 closeRename(false);
 $('record-tags').value='';
 $('tags-state').textContent='';
 placeSelection();
}
function drawDay(){
 drawQueue();
 const sessions=historyQuery?(data?.sessions||[]).filter(s=>(!tagFilter||s.tags?.some(t=>t.toLocaleLowerCase('pt-BR')===tagFilter.toLocaleLowerCase('pt-BR')))&&[s.title,...(s.tags||[])].join(' ').toLocaleLowerCase('pt-BR').includes(historyQuery)):groups.get(selectedDay)||[];
 if(selectedId&&!sessions.some(session=>session.id===selectedId)){selectedId=null;closeRename(false);}
 $('day-title').textContent=historyQuery?'Resultados da busca':dayLabel(selectedDay);$('day-count').textContent=`${sessions.length} ${sessions.length===1?'gravação':'gravações'}`;
 const focused=document.activeElement;
 const rows=document.createDocumentFragment();
 recordingList.hidden=!sessions.length;$('day-empty').hidden=Boolean(sessions.length);
 for(const session of sessions){
  const card=document.createElement('div');card.className='recording-card';
  const row=document.createElement('button');row.type='button';row.className='recording-row';row.dataset.id=session.id;row.setAttribute('aria-controls',selectionDetails.id);
  const time=document.createElement('span');time.className='recording-time';time.textContent=(!session.imported||session.hasStartTime)&&localDay(session.startedAt)?new Date(session.startedAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'—';
  const copy=document.createElement('span');copy.className='recording-copy';const title=document.createElement('span');title.className='recording-title';title.textContent=session.title;const meta=document.createElement('span');meta.className='recording-meta';const sources=(session.sources||[]).map(source=>source.key==='microphone'?'Microfone':source.key==='computer'&&!session.imported?'sistema':source.label).filter(Boolean);meta.textContent=duration(session.durationMs)+' · '+(sources.join(' + ')||'Fontes não registradas');copy.append(title,meta);if(session.tags?.length){const tags=document.createElement('span');tags.className='recording-tags';tags.textContent=session.tags.map(t=>'#'+t).join(' · ');copy.append(tags);}if(session.imageCount){const images=document.createElement('span');images.className='recording-tags';images.textContent=session.imageCount+' imagem(ns)';copy.append(images);}if(session.markerCount){const markers=document.createElement('span');markers.className='recording-tags';markers.textContent='☆ '+session.markerCount+' marcador(es)';copy.append(markers);}
  const settledTranscript=session.hasTranscript&&!['recording','transcribing','cancelled','failed','interrupted'].includes(session.status);const status=document.createElement('span');status.className='recording-status'+(session.status==='review-needed'?' review':settledTranscript?' ready':'');status.textContent=(settledTranscript&&session.status!=='review-needed'?'✓ ':'')+sessionStatus(session);
  row.append(time,copy,status);if(session.status==='transcribing'){const progress=document.createElement('progress');progress.className='meeting-progress';progress.setAttribute('aria-label','Transcrição e diarização em andamento');copy.append(progress);const phase=document.createElement('span');phase.className='recording-tags';phase.textContent=(session.progress?.stage==='speakers'?'Diarização':session.progress?.phase||'Processando')+(Number.isFinite(session.progress?.percent)?' · '+session.progress.percent+'% do áudio':'');copy.append(phase);const clock=document.createElement('span');clock.className='recording-tags analysis-time';clock.dataset.analysisTime=session.id;clock.textContent=data.processing?.id===session.id?processingTimeLabel(data.processing):'';clock.hidden=!clock.textContent;copy.append(clock);}
  row.setAttribute('aria-label',`${session.title}, ${time.textContent}, ${sessionStatus(session)}`);
  row.onclick=()=>selectRecording(session.id);
  const button=document.createElement('button');button.type='button';button.className='recording-action';button.dataset.actionFor=session.id;
  if(session.hasTranscript||(session.hasAudio&&session.status!=='recording')){
   button.textContent='Abrir →';
   button.setAttribute('aria-label',`Abrir ${session.hasTranscript?'transcrição':'gravação'}: ${session.title}`);
   button.onclick=()=>void action(()=>api.reader(session.id));
  }else{
   button.textContent='Opções →';
   button.setAttribute('aria-label',`Opções: ${session.title}`);
   button.setAttribute('aria-controls',selectionDetails.id);
   button.classList.add('recording-options');
   button.onclick=row.onclick;
  }
  card.append(row,button);
  rows.append(card);
 }
 for(const card of recordingList.querySelectorAll('.recording-card'))card.remove();
 recordingList.append(rows);
 placeSelection();
 const rowId=focused?.dataset.id,actionFor=focused?.dataset.actionFor;
 if(rowId||actionFor){
  recordingList.querySelector(rowId?`[data-id="${rowId}"]`:`[data-action-for="${actionFor}"]`)?.focus({preventScroll:true});
 }
}
function drawState(state){
 panelState=state||panelState;
 for(const [id,key] of [['record-mic','microphone'],['record-source','computer']]){
  const source=panelState.sources?.[key];if(source){const node=$(id),signature=JSON.stringify(source.options);if(node.dataset.options!==signature){node.replaceChildren(...source.options.map(option=>new Option(option.label,option.value)));node.dataset.options=signature;}node.value=source.value;}
  $(`level-${key}`).value=panelState.levels?.[key]||0;
 }
 const monitorState=$('monitor-state');monitorState.textContent=panelState.message||'';monitorState.hidden=!monitorState.textContent;
 controls();
}
function drawSettings(){
 renderOpenAI();const p=data.preferences;
 const enteringAppMode=p.systemAudioMode==='apps'&&$('system-audio-apps-settings').hidden;
 if(enteringAppMode)void refreshApps();else renderAppSelection(p);
 for(const field of shortcutFields){
  const saved=p[field.preference]||'';
  if(!field.dirty&&(field.draft!==saved||!field.input.value)){
   field.draft=saved;
   drawShortcutDraft(field);
  }
  const status=p[field.error]||field.hint;
  if(field.status.textContent!==status)field.status.textContent=status;
 }
 $('image-window-state').textContent=data.windowImages?.message||'Escolha uma janela.';$('retroactive-enabled').checked=p.retroactive===true;$('retroactive-seconds').value=String(p.retroactiveSeconds||120);$('retroactive-settings-state').textContent=p.retroactive?(panelState.retroactive?.enabled?panelState.retroactive.message:'Preparando captura temporária…'):'Desligada · nenhum áudio retido antes de Gravar.';$('speech-warning').checked=p.speechWarning;if(document.activeElement!==$('speech-warning-seconds'))$('speech-warning-seconds').value=p.speechWarningSeconds;$('speech-warning-state').textContent=data.speechWatch?.state==='unavailable'?'Detector indisponível. A gravação continua sem esse aviso.':'Detecção local. Nunca encerra sem sua escolha.';if(document.activeElement!==$('user-name'))$('user-name').value=p.userName||'';
 $('feedback-enabled').checked=p.popover;
 drawState(data.panelState);
}
async function refresh(){const revision=++refreshRevision;try{const next=await api.info();if(revision!==refreshRevision)return;data=next;const messageSession=data.sessions.find(s=>s.id===analysisMessageId);if(analysisMessageKind==='cancelled'&&messageSession?.status!=='cancelled'||data.processing?.id===analysisMessageId&&data.processing.attempt!==analysisMessageAttempt){analysisMessage='';analysisMessageId=null;analysisMessageAttempt=null;analysisMessageKind='';}panelState=next.panelState||panelState;const tags=[...new Map(data.sessions.flatMap(s=>s.tags||[]).map(tag=>[tag.toLocaleLowerCase('pt-BR'),tag])).values()].sort((a,b)=>a.localeCompare(b,'pt-BR'));$('tag-filter').replaceChildren(new Option('Todas as etiquetas',''),...tags.map(tag=>new Option(tag,tag)));if(tagFilter&&!tags.includes(tagFilter))tagFilter='';$('tag-filter').value=tagFilter;groups=groupDays(data.sessions.filter(s=>!tagFilter||s.tags?.some(t=>t.toLocaleLowerCase('pt-BR')===tagFilter.toLocaleLowerCase('pt-BR'))));if(selectedDay===null){selectedDay=groups.has(localDay(new Date()))?localDay(new Date()):([...groups.keys()].filter(Boolean).sort().at(-1)??(groups.has('')?'':localDay(new Date())));month=(selectedDay||localDay(new Date())).slice(0,7);selectedId=null;}if(renameId&&!data.sessions.some(session=>session.id===renameId))closeRename(false);if(mode==='history'){const focusedDay=document.activeElement?.dataset.day;drawCalendar();drawDay();if(focusedDay)$('calendar-days').querySelector(`[data-day="${focusedDay}"]`)?.focus();}else drawSettings();controls();}catch(e){error(e);}}
function closeRename(focus=true){renameId=null;$('rename-form').hidden=true;if(focus)$('record-rename').focus();}
$('window-title').textContent='Memora · '+(mode==='history'?'Histórico':'Configurações');document.title=$('window-title').textContent;$(mode+'-page').hidden=false;
$('tag-filter').onchange=async()=>{tagFilter=$('tag-filter').value;selectedDay=null;await refresh();};
$('tags-form').onsubmit=event=>{event.preventDefault();if(pending||!selected()||data.processing?.id===selectedId||data.active?.id===selectedId)return;const id=selectedId,tags=[...(selected().tags||[]),...$('record-tags').value.split(',').map(t=>t.trim()).filter(Boolean)];void action(async()=>{await api.tags(id,tags);await refresh();$('tags-state').textContent='Etiquetas salvas.';});};
const importPopover=$('history-import-popover'),importForm=$('history-import-form'),importDate=$('history-import-date');
const importName=$('history-import-name'),importTime=$('history-import-time');
const importFile=$('history-import-file'),importError=$('history-import-error'),importSave=$('history-import-save');
const importCancel=$('history-import-cancel'),importFilename=$('history-import-filename');
const importFields=[importName,importDate,importTime,importFile,importCancel];
function clearImportError(){importError.hidden=true;importError.textContent='';}
function resetImportForm(){importForm.reset();importDate.setCustomValidity('');clearImportError();}
function updateImportFields(){
 const name=importFile.files[0]?.name||'';
 importFilename.hidden=!name;
 importFilename.textContent=importFilename.title=name;
 importSave.disabled=importFile.disabled||!name||!importDate.validity.valid;
}
importPopover.addEventListener('beforetoggle',event=>{
 if(event.newState!=='open')return;
 if(!importDate.value)importDate.value=localDay(new Date()).split('-').reverse().join('/');
 updateImportFields();
});
importCancel.onclick=()=>{resetImportForm();updateImportFields();importPopover.hidePopover();};
importDate.oninput=()=>{
 const formatted=importDate.value.replace(/^(\d{2})(\d{2})(\d{4})$/,'$1/$2/$3');
 if(formatted!==importDate.value)importDate.value=formatted;
 importDate.setCustomValidity('');
};
importForm.oninput=()=>{clearImportError();updateImportFields();};
importForm.onsubmit=async event=>{
 event.preventDefault();
 if(importSave.disabled||!importFile.files.length)return;
 const file=importFile.files[0],day=importDate.value.split('/').reverse().join('-');
 if(!/^\d{2}\/\d{2}\/\d{4}$/.test(importDate.value)||!dayDate(day)){
  importDate.setCustomValidity('Informe uma data válida no formato dd/mm/yyyy.');
  importDate.reportValidity();
  return;
 }
 const details={title:importName.value,time:importTime.value};
 clearImportError();
 for(const field of [...importFields,importSave])field.disabled=true;
 importSave.textContent='Importando…';
 try{
  const result=await api.importMedia(file,day,details);
  const focusResult=importPopover.matches(':popover-open');
  importPopover.hidePopover();
  resetImportForm();
  tagFilter='';
  selectDay(day);
  await refresh();
  selectedId=result.id;
  drawDay();
  const notice=$('history-action-state');
  notice.textContent=result.queued?'Mídia importada. Transcrição na fila.':result.started?'Mídia importada. Transcrição iniciada.':'Mídia importada.';
  notice.hidden=false;
  if(focusResult)$('recording-list').querySelector(`[data-id="${result.id}"]`)?.focus();
 }catch(error){
  importError.hidden=false;
  importError.textContent=errorMessage(error);
 }finally{
  for(const field of importFields)field.disabled=false;
  importSave.textContent='Salvar';
  updateImportFields();
  if(!importError.hidden&&importPopover.matches(':popover-open'))importFile.focus();
 }
};
$('window-close').onclick=()=>api.close();document.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();if(importPopover.matches(':popover-open')){importPopover.hidePopover();return;}if(appPicker.close())return;if(renameId)closeRename();else api.close();}});
$('month-previous').onclick=()=>{month=shiftMonth(month,-1);drawCalendar();};$('month-next').onclick=()=>{month=shiftMonth(month,1);drawCalendar();};$('calendar-today').onclick=()=>selectDay(localDay(new Date()),true);$('undated-recordings').onclick=()=>selectDay('');
$('record-folder-open').onclick=()=>action(()=>api.reveal(selectedId));
if(api.showControls){
 const macControls=$('record-mac-controls');
 macControls.hidden=false;
 macControls.onclick=()=>void action(()=>api.showControls());
}
$('record-rename').onclick=()=>{if(pending||!selected()||selected().status==='recording'||selected().editing)return;renameId=selectedId;$('rename-title').value=selected().title;$('rename-form').hidden=false;$('rename-title').focus();};$('rename-cancel').onclick=()=>closeRename();
$('rename-form').onsubmit=event=>{event.preventDefault();if(pending||!renameId)return;const id=renameId;void action(async()=>{await api.rename(id,$('rename-title').value);closeRename();await refresh();});};
$('record-analysis-cancel').onclick=()=>{
 const job=data?.processing,id=selectedId;if(!pending&&selected()?.queuePosition){void action(async()=>{const result=await api.cancelQueued(id);analysisMessageId=id;analysisMessageKind='removed';analysisMessage=result.removed?'Removida da fila. Áudio e transcrição preservados.':'Esta reunião já saiu da fila. Histórico atualizado.';await refresh();});return;}if(pending||!job||job.id!==id||job.cancelling)return;
 const attempt=job.attempt;void action(async()=>{analysisMessageId=id;analysisMessageAttempt=attempt;analysisMessageKind='cancelling';analysisMessage='Encerrando análise…';drawSelection();const result=await api.cancelAnalysis(id,attempt);analysisMessageKind=result.cancelled?'cancelled':'finished';analysisMessage=result.cancelled?'Análise cancelada. Áudio, título e registro preservados. Você pode transcrever novamente.':result.stale?'Esta tentativa já terminou ou mudou. Histórico atualizado.':'A análise já foi concluída. O resultado foi preservado.';await refresh();});
};
$('record-retry').onclick=()=>{if(canTranscribe())void action(async()=>{const id=selectedId,result=await api.transcribe(id);analysisMessageId=id;analysisMessageKind=result.queued?'queued':'started';analysisMessage=result.queued?`Na fila, posição ${result.position}. Será transcrita assim que as anteriores terminarem. A fila é mantida enquanto o Memora estiver aberto.`:'Análise iniciada.';await refresh();});};
for(const [id,key] of [['record-mic','microphone'],['record-source','source']])$(id).onchange=()=>{const value=$(id).value;void action(async()=>{try{await api.preferences({[key]:value});}finally{await refresh();}});};
$('record-refresh').onclick=()=>action(async()=>{await api.refreshSources();await refresh();});
for(const field of shortcutFields){
 field.input.onkeydown=event=>{
  if(['Tab','Escape'].includes(event.key))return;
  event.preventDefault();
  if(['Shift','Meta','Alt','Control'].includes(event.key))return;
  const key=event.code.startsWith('Key')?event.code.slice(3):event.code.startsWith('Digit')?event.code.slice(5):event.code==='Space'?'Space':event.key;
  field.draft=[event.metaKey?'Command':'',event.ctrlKey?'Control':'',event.altKey?'Alt':'',event.shiftKey?'Shift':'',key].filter(Boolean).join('+');
  field.dirty=true;
  drawShortcutDraft(field);
  field.save.disabled=!field.draft;
 };
 const save=async (value,button)=>{
  const restoreFocus=document.activeElement===button;
  await action(async()=>{
   await api.preferences({[field.preference]:value});
   field.dirty=false;
   await refresh();
   field.status.textContent=value?'Atalho registrado.':'Atalho desativado.';
  });
  if(restoreFocus&&document.activeElement===document.body&&!field.input.disabled&&field.input.getClientRects().length){
   (button.hidden||button.disabled?field.input:button).focus();
  }
 };
 field.save.onclick=()=>save(field.draft,field.save);
 field.disable.onclick=()=>save('',field.disable);
}
$('feedback-enabled').onchange=()=>action(async()=>{try{await api.preferences({popover:$('feedback-enabled').checked});}finally{await refresh();}});
$('user-name-form').onsubmit=event=>{event.preventDefault();if(locked())return;void action(async()=>{await api.preferences({userName:$('user-name').value});await refresh();$('user-name-state').textContent='Nome padrão do microfone salvo.';});};
$('speech-warning-form').onsubmit=event=>{event.preventDefault();void action(async()=>{await api.preferences({speechWarning:$('speech-warning').checked,speechWarningSeconds:Number($('speech-warning-seconds').value)});await refresh();});};
for(const {id,kind,success} of meetingDeletionActions){
 const button=$(id),notice=$('history-action-state');
 button.onclick=async()=>{
  if(button.disabled||!selected())return;
  const meetingId=selectedId;
  notice.textContent='';notice.hidden=true;
  const result=await action(async()=>{
   let outcome;
   try{outcome=await api.deleteMeeting(meetingId,kind);}finally{await refresh();}
   notice.textContent=outcome.cancelled?'Exclusão cancelada.':success;
   notice.hidden=false;
   return outcome;
  });
  if(result&&!result.cancelled)$('calendar-days').querySelector(`[data-day="${selectedDay}"]`)?.focus();
  else button.focus();
 };
}
const analysisClock=setInterval(()=>{if(mode==='history')for(const node of document.querySelectorAll('[data-analysis-time]')){node.textContent=data?.processing?.id===node.dataset.analysisTime?processingTimeLabel(data.processing):'';node.hidden=!node.textContent;}},1000);window.addEventListener('beforeunload',()=>clearInterval(analysisClock));
api.changed(()=>void refresh());api.state(drawState);await refresh();
window.workspaceReady=true;
// Only enabled by the isolated diagnostic profile. No fixtures or UI mutations reach user data.
window.workspaceDiagnostics=async()=>{if(!data?.diagnostic)throw Error('Perfil de diagnóstico necessário.');return {mode,noOverflow:document.documentElement.scrollWidth<=innerWidth,ordinaryPage:!document.querySelector('#record-toggle'),sourcesDisabled:locked(),selectedDay,selectedId,rows:recordingList.querySelectorAll('.recording-row').length,settingsSections:!$('capture-info').open,calendarDayCount:$('calendar-days').children.length};};
window.selectWorkspaceFixture=async day=>{if(!data?.diagnostic)throw Error('Perfil de diagnóstico necessário.');await refresh();selectDay(day);};

$('retroactive-seconds').onchange=()=>action(async()=>{try{await api.preferences({retroactiveSeconds:Number($('retroactive-seconds').value)});}finally{await refresh();}});
$('retroactive-enabled').onchange=()=>action(async()=>{try{await api.preferences({retroactive:$('retroactive-enabled').checked});}finally{await refresh();}});

function renderAppSelection(p){
 $('system-audio-mode').value=p.systemAudioMode||'all';$('system-audio-mode').disabled=locked();
 const appSettings=$('system-audio-apps-settings');appSettings.hidden=p.systemAudioMode!=='apps';
 $('audio-apps-refresh').hidden=appSettings.hidden;
 if(appSettings.hidden){appPicker.close();return;}
 const ids=p.systemAudioApps||[];
 appPicker.render(appCatalog,ids);
 const status=$('system-audio-state');
 const message=appCatalog.length?'Selecione um aplicativo para capturar seu áudio.':'Nenhum aplicativo encontrado.';
 status.textContent=appCatalogStatus||(ids.length?'':message);
 status.hidden=!status.textContent;
}
async function refreshApps(){
 if(data?.preferences.systemAudioMode!=='apps')return;
 const revision=++appCatalogRevision,button=$('audio-apps-refresh');
 button.disabled=true;appCatalogStatus='Buscando aplicativos…';renderAppSelection(data.preferences);
 try{
  const {apps}=await api.audioApps();
  if(revision!==appCatalogRevision)return;
  appCatalog=apps;appCatalogStatus='';
 }catch(error){
  if(revision!==appCatalogRevision)return;
  appCatalogStatus='Não foi possível carregar os aplicativos. '+error.message;
 }finally{
  if(revision===appCatalogRevision){button.disabled=false;renderAppSelection(data.preferences);}
 }
}
$('system-audio-mode').onchange=()=>action(async()=>{try{await api.preferences({systemAudioMode:$('system-audio-mode').value});}finally{await refresh();}});
$('audio-apps-refresh').onclick=()=>void refreshApps();

$('record-images').onclick=()=>{if(selectedId)void action(()=>api.images(selectedId));};
$('image-window-choose').onclick=()=>action(async()=>{await api.chooseImageWindow();await refresh();});
function syncOpenAIControls(){
 const configured=Boolean(data?.openai?.key.configured);
 $('openai-enabled').disabled=pending||!data?.openai;
 $('openai-options').disabled=pending||!$('openai-enabled').checked;
 $('openai-settings-save').disabled=pending||!data?.openai;
 const cancel=$('openai-settings-cancel');
 if(cancel)cancel.disabled=pending;
 $('openai-key-test').disabled=!configured||Boolean($('openai-key').value);
 $('openai-diarization-option').hidden=$('openai-file-model').value!=='gpt-transcribe';
 $('openai-summary-option').hidden=!$('openai-text-model').value;
}
function renderOpenAI(){
 const state=data.openai;
 renderOpenAIUsage(state?.usage);
 if(!state)return;
 const v=state.settings,textModel=$('openai-text-model');
 if(textModel.options.length===1)textModel.append(...v.textModels.filter(Boolean).map(model=>new Option(model,model)));
 if(!openaiDirty){
  $('openai-enabled').checked=v.enabled;
  $('openai-file-model').value=v.fileModel;
  $('openai-live-enabled').checked=v.liveEnabled;
  textModel.value=v.textModel;
  $('openai-diarization').checked=v.diarization==='local';
  $('openai-summary-enabled').checked=v.summaryEnabled;
 }
 $('openai-key').placeholder=state.key.configured?'********'+(state.key.suffix||''):'Insira sua chave da API';
 $('openai-key-state').textContent=state.key.configured?'Chave salva':'Nenhuma chave salva';
 $('openai-key-remove').hidden=!state.key.configured;
 syncOpenAIControls();
}
for(const id of ['openai-enabled','openai-file-model','openai-diarization','openai-live-enabled','openai-text-model','openai-summary-enabled']){
 $(id).oninput=()=>{
  openaiDirty=true;
  syncOpenAIControls();
  $('openai-settings-state').textContent='';
 };
}
$('openai-settings-save').onclick=()=>action(async()=>{
 const enabled=$('openai-enabled').checked,liveEnabled=$('openai-live-enabled').checked;
 await api.openaiSettings({
  enabled,
  consent:enabled,
  fileModel:$('openai-file-model').value,
  diarization:$('openai-diarization').checked?'local':'off',
  liveEnabled,
  liveModel:liveEnabled?'gpt-live-transcribe':'off',
  textModel:$('openai-text-model').value,
  summaryEnabled:$('openai-summary-enabled').checked
 });
 openaiDirty=false;
 await refresh();
 $('openai-settings-state').textContent='Opções salvas.';
});

$('openai-key').oninput=()=>{
 $('openai-key-test-state').textContent='';
 syncOpenAIControls();
};
$('openai-key-form').onsubmit=event=>{
 event.preventDefault();
 const input=$('openai-key'),value=input.value;
 if(!value)return;
 input.value='';
 $('openai-key-test-state').textContent='';
 void action(async()=>{
  await api.saveOpenAIKey(value);
  await refresh();
 });
};
$('openai-key-remove').onclick=()=>action(async()=>{
 await api.removeOpenAIKey();
 $('openai-key').value='';
 $('openai-key-test-state').textContent='';
 await refresh();
});
$('openai-key-test').onclick=()=>action(async()=>{
 const status=$('openai-key-test-state');
 status.textContent='Testando acesso à API…';
 try{
  const result=await api.testOpenAIKey();
  status.textContent=result.availableModels.length?'Acesso confirmado · '+result.availableModels.join(', '):'Chave aceita. Nenhum modelo do Memora apareceu na conta.';
 }catch(e){
  status.textContent='';
  throw e;
 }
});

function drawQueue(){
 const queue=(data?.sessions||[]).filter(s=>s.queuePosition).sort((a,b)=>a.queuePosition-b.queuePosition),job=data?.processing,current=(data?.sessions||[]).find(s=>s.id===job?.id);$('queue-overview').hidden=!job&&!queue.length;$('queue-count').textContent=(Number.isFinite(current?.progress?.percent)?current.progress.percent+'%':'')+(queue.length?(Number.isFinite(current?.progress?.percent)?' · ':'')+queue.length+' na fila':'');$('queue-current').textContent=current?current.title:queue.length?'Aguardando início da próxima transcrição':'';$('queue-time').textContent=job?processingTimeLabel(job):'A fila avança automaticamente enquanto o Memora está aberto.';const percent=current?.progress?.percent??job?.percent;if(Number.isFinite(percent))$('queue-progress').value=Math.max(0,Math.min(100,percent));else $('queue-progress').removeAttribute('value');$('queue-progress').hidden=!job;const list=$('queue-jobs');list.replaceChildren();for(const session of [...(current?[current]:[]),...queue]){const button=document.createElement('button');button.type='button';button.textContent=(session===current?'Em andamento':session.queuePosition+'º')+' · '+session.title;button.onclick=()=>{historyQuery='';$('history-search').value='';const day=localDay(session.startedAt);selectDay(day);selectedId=session.id;drawDay();$('recording-list').querySelector(`[data-id="${session.id}"]`)?.focus();};list.append(button);}
}
$('history-search-form').onsubmit=event=>event.preventDefault();$('history-search').oninput=()=>{historyQuery=$('history-search').value.trim().toLocaleLowerCase('pt-BR');drawDay();};
document.addEventListener('memora:settings-cancel',event=>{if(event.detail?.section==='openai'){openaiDirty=false;$('openai-key').value='';$('openai-key-test-state').textContent='';renderOpenAI();error('');$('openai-settings-state').textContent='Alterações não salvas descartadas.';}});
