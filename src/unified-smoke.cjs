// Explicit isolated-profile diagnostics. All deletion/recording uses generated fixtures.
const fs=require('node:fs'),path=require('node:path');
module.exports=async function(c){const {app,BrowserWindow,panel,notice,store,library,preferences,dialog,createFixture,openWorkspace,openReader,getMain,getView,runInterruptionSmoke,feedback,quietPrompt}=c;
 const report={realCapture:false},wait=async check=>{for(let n=0;n<200;n++){if(await check())return;await new Promise(r=>setTimeout(r,25));}throw Error('Diagnóstico: tempo excedido');},run=(win,fn,arg)=>win.webContents.executeJavaScript(`(${fn.toString()})(${JSON.stringify(arg??null)})`,true).catch(error=>{console.error('SMOKE_SCRIPT',fn.toString().slice(0,120));throw error;}),ready=async(view)=>{await wait(()=>getView()===view&&!getMain().webContents.isLoadingMainFrame()&&getMain().webContents.getURL()&&new URL(getMain().webContents.getURL()).searchParams.get('view')===view);const win=getMain();await run(win,async()=>{for(let n=0;n<200;n++){if((window.workspaceReady||window.readerReady)&&window.mainNavigationReady)return;await new Promise(r=>setTimeout(r,25));}throw Error('Tela indisponível')});return win;};
 const storage=()=>require('./storage-smoke.cjs')({app,run,ready,dialog,store,library,createFixture,openWorkspace,openReader});
 if(process.env.SONORA_STORAGE_TEST)return {realCapture:false,...await storage()};
 await run(panel,async()=>{for(let n=0;n<200;n++){if(window.runInterfaceDiagnostics)return;await new Promise(r=>setTimeout(r,25));}throw Error('HUD indisponível');});
 async function verifyRetroMicrophone(){
  const settingsWindow=getMain();
  try{
   const {alternate,unavailable,waitsForSources,refreshWhileBuffering}=await run(panel,()=>window.prepareRetroMicrophoneFixture());
   const state=()=>run(panel,()=>window.retroMicrophoneFixtureState());
   const choose=value=>run(settingsWindow,value=>{const select=document.getElementById('record-mic');if(select.disabled||![...select.options].some(option=>option.value===value))return false;select.value=value;select.dispatchEvent(new Event('change'));return true;},value);
   const selectorsReady=()=>run(settingsWindow,()=>!document.getElementById('record-mic').disabled&&!document.getElementById('record-source').disabled);
   const before=await state();
   await wait(selectorsReady);
   if(!await choose(unavailable))throw Error('O seletor de microfone não aceitou o dispositivo de teste indisponível.');
   await wait(()=>run(settingsWindow,()=>document.getElementById('workspace-error').textContent.includes('Não foi possível abrir o microfone selecionado.')));
   await wait(selectorsReady);
   const failure=await state(),fallbackSaved=preferences.value.microphone===before.selection;
   if(!await choose(alternate))throw Error('O seletor de microfone não aceitou o dispositivo de teste alternativo.');
   await wait(async()=>{const next=await state();return next.selection===alternate&&next.peak>.4;});
   const success=await state();
   const outcome={
    waitsForSources,refreshWhileBuffering,
    failurePreservesMicrophone:fallbackSaved&&failure.sameBuffer&&failure.oldMicLive&&!failure.newTrack&&failure.selection===before.selection,
    successPreservesBuffer:success.sameBuffer&&success.frames>before.frames&&success.sameComputer,
    newSignal:before.peak<.2&&success.newTrack&&success.currentMicLive&&success.previousLiveWhileOpening&&!success.oldMicLive&&preferences.value.microphone===alternate,
    noRecording:failure.noRecording&&success.noRecording
   };
   outcome.passed=Object.values(outcome).every(Boolean);
   console.log('SMOKE_RETRO_MICROPHONE',JSON.stringify(outcome));
   return outcome;
  }finally{await run(panel,()=>window.closeRetroMicrophoneFixture?.());}
 }
 if(process.env.SONORA_RECORD_TEST==='retro-microphone'){
  await openWorkspace('settings');await ready('settings');
  report.retroMicrophone=await verifyRetroMicrophone();report.passed=report.retroMicrophone.passed;return report;
 }
 const id=createFixture();await run(panel,()=>window.refreshMemora());report.hudLayout=await require('./hud-fit-smoke.cjs')({app,panel});report.hud=await panel.webContents.executeJavaScript(`window.runInterfaceDiagnostics(${JSON.stringify(id)})`,true);report.meter=await run(panel,()=>window.runMeterDiagnostics());report.audioRecovery=await run(panel,()=>window.runRecoveryRecordingDiagnostics());report.processing=await run(panel,()=>window.runProcessingDiagnostics());report.overallIndeterminate=await run(panel,()=>!document.getElementById('processing-progress').hasAttribute('value'));await run(panel,()=>window.endProcessingDiagnostics());
 if(process.env.SONORA_RECORD_TEST){let hiddenOnStart=false;const hidden=()=>{if(store.active?.metadata.samples>0&&!panel.isVisible())hiddenOnStart=true;};const hideTimer=setInterval(hidden,10);report.recording=await run(panel,()=>window.runRecordingDiagnostics());report.nextRecording=await runInterruptionSmoke();clearInterval(hideTimer);report.hudHiddenOnRecord=hiddenOnStart&&!panel.isVisible();}
 console.log('SMOKE_STAGE navigation');let win=await openWorkspace('history');await ready('history');const mainId=win.id;report.noCaptureAPI=await run(win,()=>!window.sonora&&!('recordBegin'in window.memora));
 const otherTag=createFixture();library.annotations.tags(otherTag,['Equipe']);library.annotations.tags(id,['Revisar '+id.slice(0,8)]);await run(win,()=>window.selectWorkspaceFixture(new Date().toLocaleDateString('en-CA')));
 report.historySelection=await run(win,async({first,second})=>{
  const details=document.getElementById('selection-details');
  const row=id=>document.querySelector(`.recording-row[data-id="${id}"]`);
  const expanded=id=>!details.hidden&&row(id).getAttribute('aria-expanded')==='true'&&row(id).parentElement.nextElementSibling===details;
  if(!details.hidden)return false;
  row(first).focus();
  if(!details.hidden)return false;
  row(first).click();
  if(!expanded(first))return false;
  row(second).click();
  if(!expanded(second)||row(first).getAttribute('aria-expanded')!=='false')return false;
  document.getElementById('record-rename').click();
  document.getElementById('rename-title').value='Gravação renomeada no Histórico';
  document.getElementById('rename-form').requestSubmit();
  for(let n=0;n<100;n++){
   if(row(second)?.querySelector('.recording-title').textContent==='Gravação renomeada no Histórico'&&!document.getElementById('record-rename').disabled)return expanded(second)&&(await window.memora.info()).currentView==='history';
   await new Promise(r=>setTimeout(r,20));
  }
  return false;
 },{first:id,second:otherTag});
 await run(win,target=>{document.querySelector(`[data-action-for="${target}"]`).click();},otherTag);
 await ready('reader');
 report.historyOpen=await run(win,async target=>(await window.reader.get()).id===target,otherTag);
 await openWorkspace('history');await ready('history');
 report.tags=await run(win,async id=>{const $=id=>document.getElementById(id),tag='Revisar '+id.slice(0,8);$('tag-filter').value=tag;$('tag-filter').dispatchEvent(new Event('change'));for(let n=0;n<100;n++){if(document.querySelectorAll('.recording-row').length===1)break;await new Promise(r=>setTimeout(r,20));}document.querySelector(`.recording-row[data-id="${id}"]`)?.click();const badge=[...document.querySelectorAll('.tag-badge')].find(b=>b.textContent===tag);if(!badge||badge.getAttribute('aria-pressed')!=='true')return false;$('record-tags').value='Nova '+id.slice(0,8);$('tags-form').requestSubmit();for(let n=0;n<100;n++){if((await window.memora.info()).sessions.find(s=>s.id===id).tags.length===2){const choice=()=>[...document.querySelectorAll('.tag-badge')].find(b=>b.textContent==='Equipe');for(let k=0;k<100;k++){if(choice()&&!choice().disabled)break;await new Promise(r=>setTimeout(r,20));}choice().click();for(let k=0;k<100;k++){if((await window.memora.info()).sessions.find(s=>s.id===id).tags.includes('Equipe'))break;await new Promise(r=>setTimeout(r,20));}for(let k=0;k<100;k++){if(choice()?.getAttribute('aria-pressed')==='true'&&!choice().disabled)break;await new Promise(r=>setTimeout(r,20));}if(choice()?.getAttribute('aria-pressed')!=='true')return false;choice().click();for(let k=0;k<100;k++){if(!(await window.memora.info()).sessions.find(s=>s.id===id).tags.includes('Equipe'))return true;await new Promise(r=>setTimeout(r,20));}return false;}await new Promise(r=>setTimeout(r,20));}return false;},id);
 const noticeFixture=store.sessions.get(id);noticeFixture.metadata.warning='Confira nomes por amostra. Diarização identifica grupos por fonte, não pessoas conhecidas. Simultaneidade, evidência de referência/eco e tempos aproximados são independentes. Nenhum nome é atribuído automaticamente. Nemotron v0.2.0 usa pós-processamento padrão; respostas curtas podem não ser detectadas.';store.persist(noticeFixture);
 await openReader(id);await ready('reader');report.readerNotice=await run(win,()=>!document.getElementById('reader-warning')&&!document.body.textContent.includes('Confira nomes por amostra')&&!document.getElementById('reader-warning-indicator').hidden&&Boolean(document.getElementById('speaker-settings'))&&Boolean(document.getElementById('reader-retranscribe')));report.sameReaderWindow=getMain().id===mainId;report.reader=await run(win,()=>window.readerDiagnostics());
 report.textEditing=await require('./reader-edit-smoke.cjs')({app,store,library,createFixture,openReader,openWorkspace,getMain});report.autoLocalName=await require('./auto-name-smoke.cjs')({app,store,library,preferences,createFixture,openReader,openWorkspace,getMain});await openReader(id);await ready('reader');
 await run(win,()=>{setTimeout(()=>document.querySelector('[data-view="settings"]').click(),60);return true;});await ready('settings');report.sameSettingsWindow=getMain().id===mainId;report.settings=await run(win,()=>!document.getElementById('app-information')&&!document.querySelector('[data-settings-tab=storage],#cleanup-mode,#memory-live')&&Boolean(document.querySelector('.main-tabs [data-view=storage]'))&&document.getElementById('speech-warning-seconds').value==='180');report.warningSettings=await run(win,async()=>{const p=(await window.memora.info()).preferences;await window.memora.preferences({speechWarningSeconds:60});let rejected=false;try{await window.memora.preferences({speechWarningSeconds:0});}catch{rejected=true;}const okay=(await window.memora.info()).preferences.speechWarningSeconds===60;await window.memora.preferences({speechWarningSeconds:p.speechWarningSeconds});return rejected&&okay;});
 report.storage=await storage();
 preferences.update({userName:'Pessoa de teste'});await openReader(id);await ready('reader');report.review=await run(win,async()=>{let d=await window.reader.get(),s=d.segments[0];d=await window.reader.review(d.id,d.revision,s.segmentId,{self:true});const okay=d.segments[0].reviewed&&d.speakers.find(x=>x.id===d.segments[0].speakerId).name==='Pessoa de teste';d=await window.reader.review(d.id,d.revision,s.segmentId,{reset:true});return okay&&!d.segments[0].reviewed;});
 report.readerRetry=await require('./reader-retry-smoke.cjs')({app,store,library,panel,dialog,createFixture,openReader,getMain});
 const busyId=createFixture(),busy=store.sessions.get(busyId),prior={...busy.metadata};store.job={id:busyId,attempt:'diagnostic',startedMs:Date.now(),preview:[],estimate:{available:false}};busy.metadata.status='transcribing';busy.metadata.progress={stage:'speakers',phase:'Diarização · microfone'};store.persist(busy);
 await openWorkspace('history');await ready('history');await run(win,()=>window.selectWorkspaceFixture(new Date().toLocaleDateString('en-CA')));report.historyProgress=await run(win,id=>document.querySelector(`[data-id="${id}"]`).textContent.includes('Diarização')&&Boolean(document.querySelector('.meeting-progress')),busyId);
 await openReader(id);await ready('reader');report.browseDuringAnalysis=await run(win,async id=>(await window.reader.get()).id===id,id);const otherBefore=fs.readFileSync(path.join(library.session(id).directory,'transcript.json'));report.editOtherSafe=await run(win,async id=>(await window.reader.rename(id,'Consulta durante análise')).id===id,id);
 report.activeProtected=await run(win,async id=>{try{await window.memora.deleteMeeting(id,'both');return false;}catch{return true;}},busyId);
 report.transcriptionQueue=await require('./queue-smoke.cjs')({app,store,library,createFixture,openWorkspace,getMain});
 store.job=null;busy.metadata=prior;store.persist(busy);await run(panel,()=>window.refreshMemora());
 report.completeMeetingDeletion=await require('./meeting-delete-smoke.cjs')({app,store,library,panel,dialog,createFixture,openReader,openWorkspace,getMain});
 console.log('SMOKE_STAGE confirmations');const originalDialog=dialog.showMessageBox;let response=0,seen=[];dialog.showMessageBox=async(_parent,options)=>{seen.push(options);return {response};};try{
  await openWorkspace('history');await ready('history');const target=createFixture(),dir=library.session(target).directory;library.annotations.tags(target,['Keep']);library.annotations.addMarker(target,1000,'Keep');const audio=fs.readFileSync(path.join(dir,'microphone.wav'));
  report.deleteCancel=await run(win,async id=>(await window.memora.deleteMeeting(id,'audio')).cancelled,target);report.deleteCancel&&=audio.equals(fs.readFileSync(path.join(dir,'microphone.wav')));response=1;
  report.deleteAudio=await run(win,async id=>(await window.memora.deleteMeeting(id,'audio')).files>0,target);report.deleteAudio&&=fs.existsSync(path.join(dir,'transcript.json'))&&!fs.existsSync(path.join(dir,'microphone.wav'));
  report.deleteBoth=await run(win,async id=>(await window.memora.deleteMeeting(id,'both')).removeMeeting===true,target);report.deleteBoth&&=!fs.existsSync(dir)&&!store.sessions.has(target)&&!library.list().some(s=>s.id===target)&&otherBefore.equals(fs.readFileSync(path.join(library.session(id).directory,'transcript.json')));
  report.deleteConfirmation=seen.filter(x=>x.title==='Confirmar limpeza do Memora').every(x=>x.defaultId===0&&x.cancelId===0&&x.detail.includes('etiquetas, marcadores'))&&seen.some(x=>x.title==='Excluir reunião completa'&&x.defaultId===0&&x.cancelId===0&&x.message.includes('calendário')&&x.detail.includes('todos os arquivos')&&x.detail.includes('exportações fora'));

  const active=store.begin([{key:'microphone',label:'Synthetic'}]);store.append(active.id,0,{microphone:Buffer.alloc(32000)});response=1;await quietPrompt(active.id);report.quietContinue=store.active?.metadata.id===active.id;response=2;await quietPrompt(active.id);report.quietDisable=preferences.value.speechWarning===false&&Boolean(store.active);preferences.update({speechWarning:true});let stopRequested=false;const send=panel.webContents.send.bind(panel.webContents);panel.webContents.send=(name,...args)=>{if(name==='record:stop-request'&&args[0]===active.id)stopRequested=true;else send(name,...args);};response=0;try{await quietPrompt(active.id);}finally{panel.webContents.send=send;}report.quietStopChoice=stopRequested&&Boolean(store.active);store.finish(active.id);report.quietButtons=seen.filter(x=>x.title==='Continuar gravando?').every(x=>JSON.stringify(x.buttons)===JSON.stringify(['Não, encerrar','Sim','Sim, não perguntar mais'])&&x.cancelId===1&&x.defaultId===1);
 }finally{dialog.showMessageBox=originalDialog;}
 store.notify({...library.session(id).metadata,status:'transcribing',processing:{id,attempt:'complete-fixture',progress:{stage:'finalization'},preview:[]}});store.notify({...library.session(id).metadata,status:'completed',warning:'Informações locais sobre falantes.'});await new Promise(r=>setTimeout(r,100));report.completion=await run(notice,()=>document.getElementById('feedback-title').textContent==='Transcrição concluída');report.noRedSuccess=await run(panel,()=>document.getElementById('record-message').hidden);
 const output=app.getPath('userData');for(const view of ['history','settings','reader']){if(view==='reader')await openReader(id);else await openWorkspace(view);await ready(view);win.setSize(1020,760);await new Promise(r=>setTimeout(r,150));fs.writeFileSync(path.join(output,view+'.png'),(await win.webContents.capturePage()).toPNG());if(view==='settings'){await run(win,()=>{document.querySelector('[data-settings-tab=recording]').click();document.getElementById('speech-warning-form').scrollIntoView({block:'center'});});await new Promise(r=>setTimeout(r,100));fs.writeFileSync(path.join(output,'speech-warning.png'),(await win.webContents.capturePage()).toPNG());}win.setSize(700,600);await new Promise(r=>setTimeout(r,150));report[view+'NoOverflow']=await run(win,()=>document.documentElement.scrollWidth<=innerWidth);fs.writeFileSync(path.join(output,view+'-narrow.png'),(await win.webContents.capturePage()).toPNG());}
 await new Promise(r=>setTimeout(r,200));report.currentSpacePolicy=!win.isVisibleOnAllWorkspaces();report.singleWindow=BrowserWindow.getAllWindows().filter(w=>w!==panel&&w!==notice).length===1;win.minimize();await new Promise(r=>setTimeout(r,200));await openWorkspace('history');report.restore=!win.isMinimized();win.close();await wait(()=>!getMain());await openWorkspace('settings');await ready('settings');report.reopen=getMain().id!==mainId;
 if(process.env.SONORA_RECORD_TEST)report.retroMicrophone=await verifyRetroMicrophone();
 const {screen}=require('electron');
 const reopened=getMain(),currentDisplay=screen.getDisplayMatching(reopened.getBounds());
 const hudDisplay=screen.getAllDisplays().find(display=>display.id!==currentDisplay.id)||currentDisplay;
 const area=hudDisplay.workArea;
 panel.setPosition(area.x+20,area.y+20);
 const filled=window=>{const bounds=window.getBounds();return !window.isFullScreen()&&Object.entries(area).every(([key,value])=>bounds[key]===value);};
 const openFromHud=id=>run(panel,id=>document.getElementById(id).onclick(),id);
 reopened.minimize();await wait(()=>reopened.isMinimized());
 await openFromHud('history-open');
 report.hudHistoryFillsDisplay=getMain()===reopened&&getView()==='history'&&!reopened.isMinimized()&&filled(reopened);
 reopened.setSize(700,600);
 await openWorkspace('settings');
 report.workspaceKeepsManualSize=reopened.getSize().join('x')==='700x600';
 await openFromHud('settings-open');
 report.hudSettingsFillsDisplay=getMain()===reopened&&getView()==='settings'&&filled(reopened);
 reopened.close();await wait(()=>!getMain());
 await openFromHud('history-open');
 report.hudNewWindowFillsDisplay=getView()==='history'&&getMain()!==reopened&&filled(getMain());
 report.passed=Object.entries(report).filter(([k])=>k!=='realCapture').every(([,v])=>typeof v==='object'?v.passed===true:v===true);return report;
};
