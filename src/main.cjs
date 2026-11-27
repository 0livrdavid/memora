const {anchorDisplay,popoverBounds}=require('./status-placement.cjs');
const {StatusItemBridge,statusSnapshot}=require('./status-item.cjs');const {imageRequest}=require('./image-request.cjs');let nativeStatus,nativeStatusTimer,nativeStatusUnavailable=false,nativeStatusNotice='',requestWindowImage=async()=>({ignored:true});
const {windowAlive,windowSender}=require('./window-lifecycle.cjs');
const {OptionalOpenAI}=require('./openai-service.cjs');let optionalOpenAI;
const {WindowImages}=require('./window-images.cjs');let windowImages,imageWindow,imageMeetingId;
const {cleanupDialog}=require('./cleanup-dialog.cjs');
const {ReaderTextEdit}=require('./reader-text-edit.cjs');let readerTextEdit;
const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, protocol, screen, session, nativeTheme, dialog, shell, globalShortcut, systemPreferences } = require('electron');
const path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {randomUUID}=require('node:crypto');
const {Readable}=require('node:stream');
const {meetingAudio}=require('./meeting-audio.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'memora-audio',privileges:{standard:true,stream:true}}]);
const {CaptureBridge}=require('./native.cjs');
const {RecordingStore,privateJSON}=require('./recordings.cjs');
const {decodeMedia}=require('./media-import.cjs');
const {parseRequest,performRequest}=require('./transcribe-request.cjs');
let actionsReady;const actionGate=new Promise(resolve=>{actionsReady=resolve;});
const {readBuild}=require('./app-build.cjs');
let runtimeBuild;
const {Library,meetingDeletionModes}=require('./library.cjs');
const {start:startMCP}=require('./mcp.cjs');
const {startWebRuntime}=require('./web-runtime.cjs');
const {createWebDispatch}=require('./web-actions.cjs');
const {splitMeeting}=require('./meeting-split.cjs');
let webRuntime,webEditOwner;
let mcp,mcpStatus={running:false};
const {Preferences}=require('./preferences.cjs');
const {ReaderRetranscribe}=require('./reader-retranscribe.cjs');
const {MonitorStatus}=require('./monitor-status.cjs');
const {SpeechWatch}=require('./speech-watch.cjs');
const {sampleMemory}=require('./process-memory.cjs');
process.umask(0o077);app.setName('Memora');
const smoke=Boolean(process.env.SONORA_SMOKE);
const base=process.env.SONORA_DATA||path.join(__dirname,'../.local');
app.setPath('userData',smoke?path.join(base,'smoke-profile'):base);
const page=name=>pathToFileURL(path.join(__dirname,name)).href;
const mainPages=new Map([['history','workspace.html'],['reader','reader.html'],['settings','workspace.html'],['storage','storage.html']]);
const mainPageURLs=new Set([...mainPages.values()].map(page));
const capture=new CaptureBridge();
let mainWindow,mainView,mainNavigation=Promise.resolve(),trayPulse,quietDialog,speechWatch,memoryCache={ram:0,partial:true},memoryAt=0;
let readerRetry,readerOperationFingerprint,mediaImport,readerAudioToken;
let panel,tray,notice,reader,readerId,readerFingerprint,store,library,preferences,monitorStatus,noticeTimer,recording=false,modalDepth=0;
const completionAttempts=new Map();const workspaceWindows=new Map();let panelState={ready:false},workspaceUpdateKey='';
function workspaceChanged(){webRuntime?.publish('workspace');for(const win of workspaceWindows.values())if(windowAlive(win))win.webContents.send('workspace:changed');}
function syncDock(){if(!mainWindow)app.dock?.hide();}
function refreshLibrary(ids,renamed){
 if(renamed)webRuntime?.publish('renamed',renamed);
 else if(ids)for(const id of ids)webRuntime?.publish('reader',id);else webRuntime?.publish('reader');
 if(panel&&!panel.isDestroyed())panel.webContents.send('record:refresh');workspaceChanged();if(reader&&!reader.isDestroyed()&&(!ids||ids.includes(readerId))){readerFingerprint=null;if(renamed?.id===readerId)reader.webContents.send('reader:renamed',{id:renamed.id,title:renamed.title});else reader.webContents.send('reader:changed');}}
function bringToCurrentSpace(win,bounds){
 if(win.isMinimized())win.restore();
 if(bounds)win.setBounds(bounds);
 win.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true,skipTransformProcessType:true});win.show();win.focus();
 setTimeout(()=>{if(!win.isDestroyed())win.setVisibleOnAllWorkspaces(false,{skipTransformProcessType:true});},150);
}
function navigateMain(view,workArea){const operation=mainNavigation.then(async()=>{
 if(!mainPages.has(view))throw Error('Tela inválida.');
 if(view!==mainView)readerTextEdit?.guard();
 const reuse=mainWindow&&!mainWindow.isDestroyed();
 if(!reuse){
  let bounds=workArea;
  if(!bounds){
   const area=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,width=Math.min(1020,area.width),height=Math.min(760,area.height);
   bounds={x:Math.round(area.x+(area.width-width)/2),y:Math.round(area.y+(area.height-height)/2),width,height};
  }
  const win=mainWindow=new BrowserWindow({...bounds,minWidth:700,minHeight:500,show:false,resizable:true,minimizable:true,maximizable:true,fullscreenable:false,skipTaskbar:false,title:'Memora',titleBarStyle:'hiddenInset',trafficLightPosition:{x:18,y:20},backgroundColor:'#fafafc',webPreferences:webPreferences('main-preload.cjs')});
  if(smoke)win.webContents.on('console-message',(...args)=>console.log('main-renderer:',args.find(a=>a&&typeof a==='object'&&a.message)?.message||args.filter(a=>typeof a==='string').join(' ')));win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(event,url)=>{if(!mainPageURLs.has(url.split('?')[0]))event.preventDefault();});
  win.on('close',event=>{if(readerTextEdit?.current){event.preventDefault();try{readerTextEdit.guard();}catch{}}});
  win.webContents.on('render-process-gone',()=>{if(!webEditOwner)readerTextEdit?.abandon();});
  win.on('closed',()=>{if(mainWindow===win){mainWindow=null;mainView=null;reader=null;readerFingerprint=null;workspaceWindows.clear();syncDock();}});
 }
 const win=mainWindow,changed=mainView!==view;mainView=view;reader=view==='reader'?win:null;workspaceWindows.clear();workspaceWindows.set(view,win);await app.dock?.show();
 if(changed)await win.loadFile(path.join(__dirname,mainPages.get(view)),{query:{view}});
 if(!win.isDestroyed())bringToCurrentSpace(win,reuse?workArea:undefined);return win;
 });mainNavigation=operation.catch(()=>{});return operation;
}
async function openWorkspace(view,workArea){if(view==='reader'){if(!readerId)throw Error('Selecione uma reunião no Histórico.');return openReader(readerId);}return navigateMain(view,workArea);}
function requireWorkspace(event){if(mainWindow&&!mainWindow.isDestroyed()&&event.sender===mainWindow.webContents)return {view:mainView,win:mainWindow};throw Error('Janela inválida.');}
function publishReaderOperation(){webRuntime?.publish('operationRefresh');if(!readerRetry||!reader||reader.isDestroyed()||reader.webContents.isDestroyed())return;try{const state=readerRetry.status(readerId),fingerprint=JSON.stringify(state);if(fingerprint===readerOperationFingerprint)return;readerOperationFingerprint=fingerprint;reader.webContents.send('reader:operation',state);}catch{}}
function requireEditable(id){if(library.protected(id))throw Error('Esta reunião está em uso. Aguarde a gravação ou análise terminar.');}
async function memory(){if(Date.now()-memoryAt>2500){memoryCache=await sampleMemory(app,[store.job?.child?.pid,speechWatch?.child?.pid]);memoryAt=Date.now();}return memoryCache;}
async function quietPrompt(id){if(store.active?.metadata.id!==id||!preferences.value.speechWarning)return;
 const parent=mainWindow||panel;if(parent===panel)showPanel();else bringToCurrentSpace(parent);const controller=quietDialog=new AbortController();try{const result=await modal(()=>dialog.showMessageBox(parent,{type:'question',title:'Continuar gravando?',message:'Não foi detectada fala nas fontes gravadas. Deseja continuar?',detail:'O detector local pode falhar com vozes baixas ou ruído. A gravação continua até sua escolha.',buttons:['Não, encerrar','Sim','Sim, não perguntar mais'],defaultId:1,cancelId:1,noLink:true,signal:controller.signal}));if(store.active?.metadata.id!==id)return;if(result.response===0)panel.webContents.send('record:stop-request',id);else{if(result.response===2){preferences.update({speechWarning:false});speechWatch.stop();}speechWatch.continue(id);workspaceChanged();}}
 finally{if(parent===panel&&recording)panel.hide();if(quietDialog===controller)quietDialog=null;}}
function requireIdleWorkspace(requireSources=true){if(readerRetry?.pending||(requireSources&&!panelState.ready)||panelState.busy||panelState.recording||store.active||store.job)throw Error('Aguarde a gravação ou análise terminar.');}

const webPreferences=preload=>({preload:path.join(__dirname,preload),contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false});
function rendererAudioPermission(contents,permission,details){
 if(!contents)return false;
 if(contents===panel?.webContents)return ['media','speaker-selection'].includes(permission);
 return permission==='speaker-selection'&&mainView==='reader'&&contents===reader?.webContents&&
   details?.isMainFrame!==false&&contents.getURL().split('?')[0]===page('reader.html');
}
function secure(win,name){if(smoke)win.webContents.on('console-message',(...args)=>console.log('main-renderer:',args.find(a=>a&&typeof a==='object'&&a.message)?.message||args.filter(a=>typeof a==='string').join(' ')));win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(e,url)=>{if(url!==page(name))e.preventDefault();});}
function allSpaces(win){win.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true,skipTransformProcessType:true});win.setHiddenInMissionControl(true);}
function info({keyPreview=false}={}){return {...store.info(),nativeStatus:{registered:Boolean(nativeStatus?.ready),presented:Boolean(nativeStatus?.presented),unavailable:nativeStatusUnavailable,anchor:nativeStatus?.anchor||null,health:nativeStatus?.health||null},diagnostic:smoke,sessions:library.list(),latest:library.list()[0]||null,build:runtimeBuild,openai:optionalOpenAI?.info({keyPreview}),windowImages:windowImages?.info(),mcp:mcpStatus,preferences:preferences.info(),readerAvailable:Boolean(readerId),currentView:mainView,speechWatch:{state:speechWatch?.state||'idle'}};}
function markMoment(){const marker=library.annotations.markActive();if(panel&&!panel.isDestroyed())panel.webContents.send('record:marker-added',marker);workspaceChanged();feedback('marked');return marker;}
function updateTray(){refreshNativeStatus();if(!tray||tray.isDestroyed())return;clearInterval(trayPulse);tray.setTitle('');tray.setToolTip(recording?'Memora · gravando localmente':'Memora · pronto para gravar');if(!recording){tray.setImage(icon());return;}let dim=false;tray.setImage(icon());trayPulse=setInterval(()=>{if(tray.isDestroyed())return;dim=!dim;tray.setImage(icon(dim));},1100);}
function statusAnchor(){if(nativeStatus?.presented&&anchorDisplay(nativeStatus.anchor,screen.getAllDisplays()))return nativeStatus.anchor;if(tray&&!tray.isDestroyed()){const bounds=tray.getBounds();if(anchorDisplay(bounds,screen.getAllDisplays()))return bounds;}const area=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;return {x:area.x+area.width-40,y:area.y,width:24,height:0};}
function position(win){if(app.isQuitting||!windowAlive(win))return;const anchor=statusAnchor(),display=anchorDisplay(anchor,screen.getAllDisplays())||screen.getDisplayNearestPoint(screen.getCursorScreenPoint()),[width,height]=win.getSize(),bounds=popoverBounds(anchor,{width,height},display);win.setBounds(bounds);}
function showPanel(mode='home'){if(!windowAlive(panel)||app.isQuitting)return;const next=mode==='ask'?'ask':store?.active?'recording':'idle';const area=screen.getDisplayNearestPoint({x:Math.round(statusAnchor().x),y:Math.round(statusAnchor().y)}).workArea;panel.setSize(Math.min(next==='ask'?466:next==='recording'?305:350,area.width-16),panel.getSize()[1]);panel.webContents.send('record:popover',next);allSpaces(panel);position(panel);/* Nonactivating panels do not activate Electron via show/focus. Explicit opening must own keyboard focus so blur and Escape can dismiss it. Never activate during hidden startup or passive notices. */app.focus({steal:true});panel.show();panel.focus();}
function refreshNativeStatus(){if(!nativeStatus?.ready||app.isQuitting)return;nativeStatus.update({...statusSnapshot({store,images:windowImages?.info(),openai:optionalOpenAI?.info(),ready:Boolean(panelState.ready)}),fatalMessage:nativeStatusNotice});}
function toggleStatusPanel(){if(windowAlive(panel)&&panel.isVisible())panel.hide();else showPanel();}
function openWorkspaceFromStatusItem(view,anchor){
 const display=anchorDisplay(anchor,screen.getAllDisplays())||screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
 return openWorkspace(view,display.workArea);
}
function createFallbackTray(){
 if(app.isQuitting||tray&&!tray.isDestroyed())return;
 tray=new Tray(icon());tray.setToolTip(nativeStatusUnavailable?'Memora · controles nativos indisponíveis, acesso alternativo':'Memora');
 tray.on('click',toggleStatusPanel);
 tray.on('right-click',()=>{
  if(!tray||tray.isDestroyed())return;
  if(store?.active){toggleStatusPanel();return;}
  const anchor=tray.getBounds();
  tray.popUpContextMenu(Menu.buildFromTemplate([
   {label:'Abrir Memora',click:()=>showPanel()},
   {label:'Histórico',click:()=>void openWorkspaceFromStatusItem('history',anchor)},
   {label:'Configurações',click:()=>void openWorkspaceFromStatusItem('settings',anchor)},
   {type:'separator'},{label:'Encerrar Memora',click:()=>app.quit()}
  ]));
 });
 updateTray();
}
function makeMeetingLocal(id){
 const session=store.active;
 if(!session||session.metadata.id!==id||session.finalizing||!session.metadata.samples)throw Error('Gravação indisponível.');
 if(!session.metadata.localOnly){
  store.persist({...session,metadata:{...session.metadata,localOnly:true}});
  session.metadata.localOnly=true;
  optionalOpenAI?.localOnly(id);
  workspaceChanged();
 }
 return true;
}
async function nativeStatusAction(event){if(app.isQuitting)return;const action=event.action,id=store?.active?.metadata.id;if(['marker','image','stop','live','local-only'].includes(action)&&(!id||event.sessionId!==id||store.active.finalizing))return;
 if(action==='open')toggleStatusPanel();else if(action==='settings'||action==='history')await openWorkspaceFromStatusItem(action,event.anchor);else if(action==='marker')markMoment();else if(action==='image')await requestWindowImage();else if(action==='choose-window'){if(id&&event.sessionId!==id)return;await modal(()=>windowImages.choose());}else if(action==='stop'&&windowAlive(panel))panel.webContents.send('record:stop-request',id);else if(action==='live')showPanel('ask');else if(action==='local-only'){makeMeetingLocal(id);if(windowAlive(panel))panel.webContents.send('record:local-only',id);}refreshNativeStatus();}
function startNativeStatus(){nativeStatus=new StatusItemBridge({binary:path.join(__dirname,'../.local/memora-status'),assets:path.join(__dirname,'../assets'),validateAnchor:anchor=>Boolean(anchorDisplay(anchor,screen.getAllDisplays())),onReady:()=>{nativeStatusUnavailable=false;refreshNativeStatus();},onPresented:()=>{if(tray&&!tray.isDestroyed())tray.destroy();tray=null;clearInterval(trayPulse);refreshNativeStatus();},onAction:event=>void nativeStatusAction(event).catch(error=>{if(windowAlive(panel))panel.webContents.send('record:action-error',String(error.message||error));nativeStatusNotice=String(error.message||error).slice(0,240);refreshNativeStatus();showPanel();}),onExit:()=>{nativeStatusUnavailable=true;if(!app.isQuitting)createFallbackTray();}});nativeStatus.start();nativeStatusTimer=setInterval(refreshNativeStatus,1000);}
function feedback(phase){
 const texts={'review-complete':['Análise concluída com revisão','Confira os trechos indicados no Histórico.'],complete:['Transcrição concluída','A reunião está disponível no Histórico.'],'marker-error':['Não foi possível marcar','A gravação continua. Confira o espaço disponível.'],marked:['Momento marcado','O horário foi salvo nesta gravação.'],starting:['Iniciando gravação','Aguardando confirmação das fontes.'],started:['Gravação iniciada','Áudio salvo somente neste Mac.'],saving:['Finalizando gravação','Salvando os últimos trechos…'],saved:['Gravação salva','Disponível no histórico para transcrever depois.'],error:['Gravação interrompida','Confira a mensagem no Memora.']};
 if(app.isQuitting)return;if(nativeStatus?.ready){if(['error','marker-error'].includes(phase)){nativeStatusNotice=texts[phase].join(' · ');refreshNativeStatus();showPanel();}else if(phase==='started'){nativeStatusNotice='';refreshNativeStatus();}return;}if(['complete','review-complete'].includes(phase)&&windowAlive(panel))panel.hide();if((!preferences.value.popover&&!['complete','review-complete'].includes(phase))||!texts[phase]||!windowAlive(notice))return;position(notice);notice.webContents.send('feedback',texts[phase]);notice.showInactive();clearTimeout(noticeTimer);const shownNotice=notice;noticeTimer=setTimeout(()=>{if(!app.isQuitting&&windowAlive(shownNotice))shownNotice.hide();},phase==='starting'?5000:3000);
}
async function modal(action){modalDepth++;try{return await action();}finally{modalDepth--;}}
function confirmation(parent,options){return modal(()=>windowAlive(parent)?dialog.showMessageBox(parent,options):dialog.showMessageBox(options));}
function restoreReader(){if(!reader||reader.isDestroyed())return false;bringToCurrentSpace(reader);return true;}
function activateMemora(){if(mainWindow&&!mainWindow.isDestroyed()){bringToCurrentSpace(mainWindow);return;}showPanel();}
async function openReader(id){if(id!==readerId)readerTextEdit?.guard();const data=library.reader(id),fingerprint=JSON.stringify([data.revision,data.title,data.speakers,data.audioSources,data.warning,data.markers]);const changed=readerId!==id||readerFingerprint!==fingerprint;const wasReader=mainView==='reader';if(readerId!==id||!wasReader)readerAudioToken=randomUUID();readerId=id;readerFingerprint=fingerprint;const win=await navigateMain('reader');if(wasReader&&changed)win.webContents.send('reader:changed');return win;}
async function dispatchTranscriptionRequest(argv){
 let id;try{id=parseRequest(argv);}catch{console.error('Solicitação local de transcrição inválida.');return;}if(!id)return;
 await actionGate;const file=path.join(app.getPath('userData'),'transcription-request.json'),started=Date.now();
 try{if(store.active||store.job||readerRetry?.pending){const e=Error('BUSY');e.code='BUSY';throw e;}privateJSON(file,{sessionId:id,phase:'accepted',backend:store.config.backend,startedAt:new Date(started).toISOString()});showPanel();const result=await performRequest(store,id);privateJSON(file,{sessionId:id,phase:'finished',backend:store.config.backend,status:result.status,elapsedSeconds:(Date.now()-started)/1000,finishedAt:new Date().toISOString()});}
 catch(error){privateJSON(file,{sessionId:id,phase:'refused',code:['BUSY','EXPERIMENTAL_NOT_SELECTED','UNKNOWN_SESSION','INVALID_SESSION'].includes(error.code)?error.code:'FAILED',at:new Date().toISOString()});}
}
if(!app.requestSingleInstanceLock())app.quit();else{
 app.on('second-instance',(_event,argv)=>{if(argv.some(a=>a.startsWith('--memora-transcribe-experimental')))void dispatchTranscriptionRequest(argv);else activateMemora();});
 app.on('activate',activateMemora);
 app.whenReady().then(async()=>{
  runtimeBuild=readBuild(app);nativeTheme.themeSource='light';app.dock?.hide();
  store=new RecordingStore(path.join(app.getPath('userData'),'recordings'),{notify:metadata=>{if(panel&&!panel.isDestroyed()&&!panel.webContents.isDestroyed())panel.webContents.send('record:update',metadata);const key=metadata.id+':'+metadata.status;workspaceUpdateKey=key;publishReaderOperation();if(['completed','review-needed'].includes(metadata.status))webRuntime?.publish('reader',metadata.id);if(reader&&readerId===metadata.id&&['completed','review-needed'].includes(metadata.status)){readerFingerprint=null;reader.webContents.send('reader:changed');}if(metadata.status==='transcribing')completionAttempts.set(metadata.id,true);workspaceChanged();if(['completed','review-needed'].includes(metadata.status))void optionalOpenAI?.afterPublish(metadata.id).catch(()=>{});if(['completed','review-needed'].includes(metadata.status)&&completionAttempts.get(metadata.id)===true){completionAttempts.delete(metadata.id);feedback(metadata.status==='review-needed'?'review-complete':'complete');}else if(['failed','cancelled'].includes(metadata.status))completionAttempts.delete(metadata.id);}});
  store.useStandardBackend();
  monitorStatus=new MonitorStatus(path.join(app.getPath('userData'),'monitor-status.json'));
  library=new Library(store,path.join(app.getPath('userData'),'whisper'),{getUserName:()=>preferences?.value.userName||''});
  protocol.handle('memora-audio',request=>{
   const url=new URL(request.url);
   if(!windowAlive(reader)||mainView!=='reader'||url.hostname!=='meeting'||url.pathname!=='/'+readerAudioToken||!['GET','HEAD'].includes(request.method))return new Response(null,{status:404});
   try{
    const {status,headers,stream}=meetingAudio(library.session(readerId),{range:request.headers.get('range'),head:request.method==='HEAD'});
    return new Response(stream?Readable.toWeb(stream):null,{status,headers});
   }catch{return new Response(null,{status:404});}
  });
  readerRetry=new ReaderRetranscribe(store,library,{
   controllerBusy:()=>Boolean(panelState.busy||panelState.recording),notify:publishReaderOperation,
   confirm:async(data,range)=>{
    const title=data.hasTranscript?'Refazer transcrição':'Transcrever reunião';
    const scope=range?'O intervalo selecionado será processado localmente.':'A análise cobre toda a gravação.';
    const prior=data.hasTranscript?' O áudio e o resultado anterior são preservados. O resultado anterior fica no backup. Nomes, correções, remoções e junções precisam ser revistos no novo resultado.':'';
    const result=await confirmation(mainWindow,{type:'question',title,message:title+'?',detail:data.title+'\n'+scope+prior,buttons:['Cancelar',title],defaultId:0,cancelId:0,noLink:true});
    return result.response===1;
   }
  });
  if(!smoke){try{mcp=await startMCP(library,path.join(app.getPath('userData'),'memora-mcp.sock'));mcpStatus={running:true,transport:'stdio via private local socket'};}catch{mcpStatus={running:false,error:'MCP local indisponível. Confira se outra instância está aberta.'};}}
  readerTextEdit=new ReaderTextEdit(store,library,{confirmationPending:()=>Boolean(readerRetry.pending),notify:message=>{if(reader&&!reader.isDestroyed())reader.webContents.send('reader:edit-blocked',message);}});
  const shortcutAdapter=smoke?{register:()=>true,unregister:()=>{}}:globalShortcut;
  speechWatch=new SpeechWatch({onState:()=>workspaceChanged(),onQuiet:id=>void quietPrompt(id).catch(()=>speechWatch.continue(id))});
  preferences=new Preferences(path.join(app.getPath('userData'),'preferences.json'),shortcutAdapter,()=>panel?.webContents.send('record:toggle'),()=>{try{markMoment();}catch{feedback('marker-error');}},()=>void requestWindowImage().catch(()=>{}));
  windowImages=new WindowImages({store,images:library.images,notify:()=>{workspaceChanged();if(panel&&!panel.isDestroyed())panel.webContents.send('record:refresh');}});
  requestWindowImage=imageRequest({active:()=>store.active&&!store.active.finalizing?store.active.metadata.id:null,selection:()=>windowImages.selection,choose:()=>windowImages.choose(),capture:()=>windowImages.capture(),confirm:async()=>{const result=await modal(()=>dialog.showMessageBox({type:'question',title:'Escolher janela para imagem',message:'Escolha a janela que deseja capturar.',detail:'Depois que você escolher a janela no seletor do macOS, uma imagem será salva nesta gravação. Nenhuma captura automática será habilitada.',buttons:['Cancelar','Escolher janela e capturar'],defaultId:0,cancelId:0,noLink:true}));return result.response===1;}});
  optionalOpenAI=new OptionalOpenAI(app.getPath('userData'),{safeStorage:require('electron').safeStorage,store,library,notify:change=>{workspaceChanged();if(panel&&!panel.isDestroyed())panel.webContents.send('record:cloud',optionalOpenAI?.info());if(change?.type==='summary'){webRuntime?.publish('reader',change.id);if(readerId===change.id&&reader&&!reader.isDestroyed())reader.webContents.send('reader:changed');}}});store.optionalTranscriber=optionalOpenAI;
  session.defaultSession.setPermissionCheckHandler((contents,permission,_origin,details)=>rendererAudioPermission(contents,permission,details));
  session.defaultSession.setPermissionRequestHandler((contents,permission,callback,details)=>callback(rendererAudioPermission(contents,permission,details)));
  panel=new BrowserWindow({type:'panel',width:380,height:300,show:false,frame:false,resizable:false,fullscreenable:false,minimizable:false,maximizable:false,skipTaskbar:true,transparent:true,backgroundColor:'#00000000',vibrancy:'menu',visualEffectState:'active',hasShadow:true,webPreferences:webPreferences('preload.cjs')});
  secure(panel,'index.html');allSpaces(panel);
  panel.on('close',e=>{if(!app.isQuitting){e.preventDefault();panel.hide();}});const closeOnBlur=()=>{if(!modalDepth)panel.hide();};panel.on('blur',closeOnBlur);
  panel.webContents.on('before-input-event',(e,input)=>{if(input.key==='Escape'){e.preventDefault();if(input.type==='keyDown')void panel.webContents.executeJavaScript('window.dismissMemoraPopover?.() === true').then(handled=>{if(!handled&&!panel.isDestroyed())panel.hide();}).catch(()=>{if(!panel.isDestroyed())panel.hide();});}});
  notice=new BrowserWindow({type:'panel',width:300,height:94,show:false,frame:false,resizable:false,focusable:false,skipTaskbar:true,alwaysOnTop:true,webPreferences:webPreferences('feedback-preload.cjs')});secure(notice,'feedback.html');allSpaces(notice);await notice.loadFile(path.join(__dirname,'feedback.html'));
  createFallbackTray();
  const handler=(name,fn)=>ipcMain.handle(`record:${name}`,(event,...args)=>{if(!windowSender(panel,event))throw Error('Janela inválida.');return fn(...args);});
  handler('choose-image-window',()=>modal(()=>windowImages.choose()));handler('capture-image',()=>requestWindowImage());handler('images',id=>openImages(id));handler('local-only',makeMeetingLocal);handler('question',question=>optionalOpenAI.question(question));handler('info',()=>info());handler('mark-moment',()=>markMoment());handler('preferences',update=>preferences.update(update));
  handler('devices',()=>capture.request('list'));handler('audio-apps',()=>capture.request('apps'));handler('capture-start',async uid=>{if(typeof uid!=='string'||uid.length>512)throw Error('Dispositivo inválido.');const mode=preferences.value.systemAudioMode;const result=await capture.request('start',uid,undefined,{mode,apps:preferences.value.systemAudioApps});if(mode==='apps'&&result.scope!=='selected-apps'){await capture.request('stop');throw Error('O helper não confirmou o filtro. Áudio global não será usado.');}return result;});handler('capture-stop',()=>capture.request('stop'));handler('capture-validate',identity=>{if(!identity||Object.keys(identity).some(k=>!['uid','generation','sourceUID'].includes(k))||Object.values(identity).some(v=>typeof v!=='string'||v.length>512))throw Error('Identidade inválida.');return capture.request('validate',undefined,identity);});
  handler('prepare',()=>{if(readerRetry.pending)throw Error('Confirme ou cancele a nova transcrição.');return store.prepareRecording(async processing=>{
   showPanel();
   const result=await modal(()=>dialog.showMessageBox(panel,{type:'question',title:'Iniciar nova gravação',message:'Deseja interromper a transcrição atual para iniciar outra gravação?',detail:`${processing.title||'A gravação anterior'} está em análise. A tentativa atual será encerrada e a prévia provisória não será concluída. O áudio, os arquivos e qualquer transcrição já salva serão preservados. Você poderá transcrever novamente pelo Histórico; o processamento recomeça, não continua de onde parou. A nova gravação só começa depois que a análise encerrar.`,buttons:['Cancelar','Interromper e gravar'],defaultId:0,cancelId:0,noLink:true}));
   return result.response===1;
  });});
  handler('release',token=>store.releaseRecording(token));
  handler('prepare-retro',()=>{if(!preferences.value.retroactive||store.active||store.job||readerRetry.pending)throw Error('Aguarde a gravação ou análise atual terminar.');return store.prepareRecording(async()=>false);});

  handler('begin',(sources,token,history,policy)=>{const result=store.begin(sources,token,history,policy);optionalOpenAI?.startLive(result.id);if(!smoke&&preferences.value.speechWarning)try{speechWatch.start(result.id,require('./experimental.cjs').paths(app.getPath('userData')).python,preferences.value.speechWarningSeconds);}catch{speechWatch.state='unavailable';}return result;});handler('append',(id,sequence,chunks)=>{const startFrame=store.active?.metadata.samples||0;const result=store.append(id,sequence,chunks);optionalOpenAI?.feed(id,startFrame,chunks);try{speechWatch.feed(id,chunks);}catch{speechWatch.state='unavailable';}return result;});
  handler('finish',async(id,error,automatic=true)=>{if(typeof automatic!=='boolean')throw Error('Opção inválida.');quietDialog?.abort();speechWatch.stop();try{await optionalOpenAI?.finishLive(id);}catch{if(store.active?.metadata.id===id)store.active.metadata.realtimeError='Prévia ao vivo não concluída; final local sem reenvio pago.';}const result=store.finishAndTranscribe(id,typeof error==='string'?error.slice(0,2000):null,{automatic:automatic&&!smoke});recording=false;updateTray();feedback(error?'error':'saved');return result;});
  handler('transcribe',id=>{if(readerRetry.pending)throw Error('Confirme ou cancele a nova transcrição.');return store.requestTranscription(id);});handler('cancel',()=>store.cancel());
  handler('rename',(id,title)=>{const result=library.rename(id,title);refreshLibrary([id]);return result;});handler('reader',async id=>{await openReader(id);return true;});
  handler('storage',async()=>({...library.storage(),...await memory()}));
  const cleanupPreview=options=>{
    const {date,audio,transcripts,images}=options||{};
    if(typeof audio!=='boolean'||typeof transcripts!=='boolean'||(images!==undefined&&typeof images!=='boolean')||!audio&&!transcripts&&!images)throw Error('Escolha os arquivos que deseja apagar.');
    return library.preview({date,audio,transcripts,images});
  };handler('cleanup-preview',cleanupPreview);
  const cleanupApply=async(token,parent=panel)=>{
    const result=await library.confirm(token,async plan=>{
      const result=await confirmation(parent,cleanupDialog(plan));
      return result.response===1;
    });
    if(!result.cancelled){
      if(result.transcriptRemovedIds?.includes(readerId)||(result.removeMeeting&&result.ids.includes(readerId))){
        readerId=null;
        readerFingerprint=null;
        if(mainView==='reader')await openWorkspace('history');
      }
      refreshLibrary(result.ids);
    }
    return result;
  };handler('cleanup-apply',cleanupApply);

  handler('reveal',async id=>{const target=id?library.session(id).directory:store.root;const error=await shell.openPath(target);if(error)throw Error(error);});
  ipcMain.on('workspace:navigate',(event,view)=>{if(event.sender!==mainWindow?.webContents||!mainPages.has(view))return;void openWorkspace(view).catch(error=>console.error('Falha na navegação:',error.message));});
  ipcMain.handle('workspace:open',async(event,view)=>{
   const fromPanel=windowSender(panel,event);
   if(!fromPanel&&event.sender!==mainWindow?.webContents)throw Error('Janela inválida.');
   const workArea=fromPanel&&(view==='history'||view==='settings')?screen.getDisplayMatching(panel.getBounds()).workArea:undefined;
   await openWorkspace(view,workArea);return true;
  });
  const workspaceActions=new Map(),readerActions=new Map();
  const workspaceHandler=(name,fn)=>{
   workspaceActions.set(name,fn);
   ipcMain.handle('workspace:'+name,(event,...args)=>fn(requireWorkspace(event),...args));
  };
  const showWebControls=()=>{showPanel();return true;};
  workspaceActions.set('show-controls',showWebControls);
  workspaceHandler('choose-image-window',()=>windowImages.choose());workspaceHandler('images',(_context,id)=>openImages(id));
  workspaceHandler('audio-apps',({view})=>{
   if(view!=='settings')throw Error('Janela inválida.');
   return capture.appCatalog();
  });
  workspaceHandler('openai-settings',({view},update)=>{if(view!=='settings')throw Error('Janela inválida.');const result=optionalOpenAI.update(update);workspaceChanged();return result;});workspaceHandler('openai-key-save',({view},value)=>{if(view!=='settings')throw Error('Janela inválida.');return optionalOpenAI.saveKey(value);});workspaceHandler('openai-key-remove',({view})=>{if(view!=='settings')throw Error('Janela inválida.');return optionalOpenAI.removeKey();});workspaceHandler('openai-key-test',({view})=>{if(view!=='settings')throw Error('Janela inválida.');return optionalOpenAI.client.test();});workspaceHandler('openai-diagnostic',({view})=>{if(view!=='settings')throw Error('Janela inválida.');return optionalOpenAI.syntheticDiagnostic();});
  workspaceHandler('info',({view,web,lastId})=>{
   if(!web)return {...info({keyPreview:view==='settings'}),view,panelState,meetingDeletionModes};
   return {
    sessions:view==='history'?library.list():[],active:store.active?.metadata??null,processing:store.processing(),
    currentView:view,readerAvailable:store.sessions.has(lastId),panelState,meetingDeletionModes,
    preferences:view==='settings'?preferences.info():{},
    openai:view==='settings'?optionalOpenAI.info({includeUsage:true}):null,
    windowImages:view==='settings'?windowImages.info():null,speechWatch:{state:speechWatch?.state||'idle'}
   };
  });
  const importMeeting=async(file,day,details)=>{
   if(app.isQuitting||mediaImport)throw Error('Aguarde a importação atual terminar.');
   const controller=new AbortController();
   const done=store.importMedia(file,day,decodeMedia,controller.signal,details);
   mediaImport={controller,done};
   try{return await done;}finally{mediaImport=null;}
  };
  workspaceHandler('import-media',({view},file,day,details)=>{
   if(view!=='history')throw Error('Janela inválida.');
   return importMeeting(file,day,details);
  });
  workspaceHandler('tags',(_context,id,tags)=>{requireEditable(id);const result=library.annotations.tags(id,tags);refreshLibrary([id]);return result;});
  workspaceHandler('delete-meeting',async({win},id,mode)=>{requireEditable(id);const plan=library.previewMeeting(id,mode);return cleanupApply(plan.token,win);});
  workspaceHandler('reader',async(_context,id)=>{await openReader(id);return true;});
  workspaceHandler('rename',(_context,id,title)=>{const result=library.rename(id,title);refreshLibrary([id]);return result;});
  workspaceHandler('cancel-analysis',async({view},id,attempt)=>{if(view!=='history')throw Error('Janela inválida.');const result=await store.cancelAnalysis(id,attempt);refreshLibrary([id]);return result;});
  workspaceHandler('transcribe',async(_context,id)=>{if(readerRetry.pending||store.active||store.recordingReservation||panelState.recording)throw Error('Aguarde a gravação ou confirmação terminar.');const receipt=store.requestTranscription(id);if(receipt.started)showPanel();workspaceChanged();return receipt;});
  workspaceHandler('cancel-queued',(_context,id)=>{const result=store.cancelQueued(id);workspaceChanged();return result;});
  workspaceHandler('reveal',async(_context,id)=>{const target=id?library.session(id).directory:store.root;const error=await shell.openPath(target);if(error)throw Error(error);});
  workspaceHandler('preferences',async({view},update)=>{
   if(view!=='settings')throw Error('Janela inválida.');
   if(Object.keys(update||{}).some(key=>!['popover','retroactive'].includes(key)))requireIdleWorkspace();
   if(Object.keys(update||{}).length===1&&typeof update.microphone==='string'&&update.microphone&&update.microphone.length<=1024&&preferences.value.retroactive){
    const change=await panel.webContents.executeJavaScript(`window.switchRetroMicrophone(${JSON.stringify(update.microphone)}).then(preferences=>({preferences}),error=>({error:error.message}))`);
    if(change.error)throw Error(change.error);
    if(change.preferences){workspaceChanged();return change.preferences;}
   }
   const result=preferences.update(update);
   if(update.userName!==undefined){webRuntime?.publish('profile',{userName:result.userName});if(reader&&!reader.isDestroyed())reader.webContents.send('reader:profile',{userName:result.userName});}
   await panel.webContents.executeJavaScript('window.applyMemoraPreferences()');workspaceChanged();return result;
  });
  workspaceHandler('refresh-sources',async({view})=>{if(view!=='settings')throw Error('Janela inválida.');requireIdleWorkspace(false);await panel.webContents.executeJavaScript('window.refreshMemoraSources()');return true;});
  const storageHandler=(name,fn)=>workspaceHandler(name,(context,...args)=>{if(context.view!=='storage')throw Error('Janela inválida.');return fn(context,...args);});
  storageHandler('memory',()=>memory());
  storageHandler('storage',()=>library.storage());
  storageHandler('cleanup-preview',(_win,options)=>cleanupPreview(options));
  storageHandler('cleanup-apply',async({win,web,lastId},token)=>({...await cleanupApply(token,win),readerAvailable:web?store.sessions.has(lastId):Boolean(readerId)}));
  ipcMain.on('workspace:close',event=>{try{requireWorkspace(event).win.close();}catch{}});
  ipcMain.on('panel:state',(event,value)=>{if(!windowSender(panel,event)||!value||typeof value!=='object')return;const wasBusy=Boolean(panelState.busy||panelState.recording);panelState=value;webRuntime?.publish('state',panelState);if(wasBusy!==Boolean(value.busy||value.recording))publishReaderOperation();for(const win of workspaceWindows.values())if(!win.isDestroyed())win.webContents.send('workspace:state',panelState);});
  const readerHandler=(name,fn)=>{
   readerActions.set(name,fn);
   ipcMain.handle('reader:'+name,(event,...args)=>{
    if(!reader||event.sender!==reader.webContents)throw Error('Janela inválida.');
    const id=readerId;
    const sender=event.sender;
    return fn({id,win:reader,stillViewing:()=>windowAlive(reader)&&reader.webContents===sender&&readerId===id},...args);
   });
  };
  const checkReader=(context,id)=>{
   if(context.id!==id||!context.stillViewing())throw Error('A reunião mudou. Reabra a transcrição desejada.');
  };
  const checkEditOwner=(context,id)=>{
   checkReader(context,id);
   if((context.client||null)!==(webEditOwner||null))throw Error('A edição pertence a outra janela.');
  };
  readerHandler('rename',(context,id,title)=>{
   checkReader(context,id);
   const result=library.rename(id,title);refreshLibrary([id],result);return result;
  });
  readerHandler('images',({id})=>openImages(id));
  const readerAI=new (require('./reader-ai.cjs').ReaderAI)(optionalOpenAI);
  readerHandler('summary',async(context,id,revision,regenerate)=>{
   checkReader(context,id);const result=await readerAI.summarize(id,revision,regenerate);checkReader(context,id);refreshLibrary([id]);return result;
  });
  readerHandler('question',async(context,id,revision,question,commentIds,options)=>{
   checkReader(context,id);const result=await readerAI.ask(id,revision,question,commentIds,options,context.client);checkReader(context,id);
   if(result.annotations)refreshLibrary([id]);return result;
  });
  readerHandler('chat-clear',(context,id,chatId)=>{
   checkReader(context,id);return readerAI.clear(id,chatId,context.client);
  });
  readerHandler('get',({id,web})=>{
   const data=library.reader(id,{management:true});
   const audioUrl=web?'/web/audio?id='+encodeURIComponent(id):'memora-audio://meeting/'+readerAudioToken;
   let comments=[],commentsError='';
   if(data.hasTranscript)try{comments=library.annotations.comments(id).items;}catch(error){commentsError=error.message;}
   return {...data,comments,commentsError,images:library.images.list(id),canSplit:data.audioSources.length>0&&!library.protected(id),audioUrl:data.audioSources.length?audioUrl:null,ai:data.hasTranscript?readerAI.state(id,data):null,
    defaultUserName:preferences.info().userName,retry:readerRetry.status(id),textEdit:readerTextEdit.status(id)};
  });
  readerHandler('comment',(context,id,revision,change)=>{
   checkReader(context,id);const items=library.annotations.changeComment(id,revision,change);refreshLibrary([id]);return items;
  });
  readerHandler('image',({id},imageId)=>library.images.read(id,imageId));
  readerHandler('split',async(context,id,revision,atMs)=>{
   checkReader(context,id);requireEditable(id);
   const data=library.reader(id);
   if(data.revision!==revision||!data.audioSources.length)throw Error('Atualize a gravação antes de dividir.');
   if(!Number.isFinite(atMs)||atMs<=0||atMs>=data.durationMs)throw Error('Escolha um ponto entre o início e o fim da gravação.');
   const response=await confirmation(context.win,{type:'warning',title:'Dividir gravação',message:'Substituir “'+data.title+'” por duas reuniões?',
    detail:'O Memora salva as duas partes e exclui a reunião original. O áudio, o texto revisado, as imagens, os momentos e as anotações da transcrição são distribuídos pelo horário. A exclusão inclui o resumo, suas anotações e os arquivos internos de análise da original. A operação é permanente.',
    buttons:['Cancelar','Dividir e excluir original'],defaultId:0,cancelId:0,noLink:true});
   if(response.response!==1)return {cancelled:true};
   checkReader(context,id);
   if(library.reader(id).revision!==revision)throw Error('A gravação mudou durante a confirmação.');
   const result=await splitMeeting(library,id,atMs);
   if(readerId===id){readerId=null;readerFingerprint=null;if(mainView==='reader')await openWorkspace('history');}
   refreshLibrary([id,...result.ids]);
   return result;
  });
  const beginEdit=kind=>async(context,id,revision,...args)=>{
   checkReader(context,id);
   const begin=kind==='word'?readerTextEdit.beginWord.bind(readerTextEdit):readerTextEdit.beginBlock.bind(readerTextEdit);
   const result=await begin(id,revision,...args,context.stillViewing);
   webEditOwner=context.client||null;publishReaderOperation();return result;
  };
  readerHandler('edit-word',beginEdit('word'));
  readerHandler('edit-block',beginEdit('block'));
  readerHandler('edit-save',(context,id,token,text)=>{
   checkEditOwner(context,id);const data=readerTextEdit.save(id,token,text);
   readerFingerprint=null;workspaceChanged();
   if(context.web)refreshLibrary([id]);
   else if(panel&&!panel.isDestroyed())panel.webContents.send('record:refresh');
   return {revision:data.revision};
  });
  readerHandler('edit-end',(context,id,token)=>{
   // pagehide can deliver the release after the event stream closes.
   if(context.web&&context.id===id&&context.client===webEditOwner)readerTextEdit.require(id,token);
   else checkEditOwner(context,id);
   const result=readerTextEdit.end(id,token);webEditOwner=null;publishReaderOperation();return result;
  });
  readerHandler('retry-state',(context,id)=>{if(context.id!==id)throw Error('Reunião inválida.');return readerRetry.status(id);});
  readerHandler('retranscribe',(context,id,revision,range)=>{
   checkReader(context,id);return readerRetry.request(id,revision,context.stillViewing,range);
  });
  readerHandler('review',(context,id,revision,segmentId,selection)=>{
   checkReader(context,id);requireEditable(id);const result=library.annotations.review(id,revision,segmentId,selection,preferences.info().userName);
   refreshLibrary([id]);return {...result,defaultUserName:preferences.info().userName};
  });
  readerHandler('marker-add',(context,id,revision,timeMs,label)=>{
   checkReader(context,id);const data=library.transcript(id);
   if(data.revision!==revision)throw Error('A transcrição mudou. Reabra o marcador.');
   library.annotations.addMarker(id,timeMs,label);refreshLibrary([id]);
   return library.annotations.notes(id).markers;
  });
  readerHandler('marker-remove',(context,sessionId,id)=>{
   checkReader(context,sessionId);const result=library.annotations.removeMarker(sessionId,id);
   refreshLibrary([sessionId]);return result;
  });
  for(const [name,method] of [['block','block'],['phrase','phrase'],['sample','sample'],['clips','speakerClips'],['clip','speakerClip']]){
   readerHandler(name,({id},...args)=>library[method](id,...args));
  }
  readerHandler('name',({id},...args)=>{
   const result=library.nameSpeaker(id,...args);refreshLibrary([id]);return result;
  });
  readerHandler('decide',async(context,id,revision,selection)=>{
   checkReader(context,id);readerTextEdit.guard();requireEditable(id);const plan=library.decisions.prepare(id,revision,selection);
   const response=await confirmation(context.win,{type:'question',title:'Revisar participação na reunião',message:plan.label+'?',detail:plan.count+' trecho(s). '+(plan.type==='merge'?'Reatribui à pessoa escolhida, mantendo horários e origem. Nenhuma identidade nova é criada. ':'A transcrição principal, busca/MCP e exportação revisada usarão esta decisão. ')+'Os arquivos originais são preservados. A decisão pode ser desfeita em Falantes → Removidos e junções.',buttons:['Cancelar',plan.type==='undo'?'Desfazer decisão':'Confirmar'],defaultId:0,cancelId:0,noLink:true});
   if(response.response!==1)return {cancelled:true};
   checkReader(context,id);readerTextEdit.guard();requireEditable(id);library.decisions.apply(id,revision,selection);refreshLibrary([id]);return {cancelled:false};
  });
  readerHandler('export',async(context,id,revision)=>{
   checkReader(context,id);readerTextEdit.guard();
   if(library.transcript(id).revision!==revision)throw Error('A transcrição mudou. Reabra antes de exportar.');
   if(context.web)return {text:library.exportText(id)};
   const result=await modal(()=>dialog.showSaveDialog(context.win,{title:'Exportar texto revisado',defaultPath:'Memora-revisado.txt',filters:[{name:'Texto revisado',extensions:['txt']}]}));
   if(result.canceled||!result.filePath)return {cancelled:true};
   checkReader(context,id);
   if(library.transcript(id).revision!==revision)throw Error('A transcrição mudou durante a escolha do arquivo. Exporte novamente.');
   fs.writeFileSync(result.filePath,library.exportText(id),{mode:0o600});return {cancelled:false};
  });
  ipcMain.on('reader:close',event=>{if(reader&&event.sender===reader.webContents)reader.close();});
  ipcMain.on('monitor:status',(event,value)=>{if(!windowSender(panel,event))return;try{monitorStatus.update(value,{recording:Boolean(store.active),transcribing:Boolean(store.job),editing:Boolean(readerTextEdit?.current),backend:store.config.backend||'legacy',backendReady:store.checkConfig().ready,microphonePermission:systemPreferences.getMediaAccessStatus('microphone'),buildId:runtimeBuild?.id,bundlePath:runtimeBuild?.bundle});}catch(error){console.error('Falha no diagnóstico de níveis:',error.message);}});
  ipcMain.on('record:status',(event,value)=>{if(!windowSender(panel,event))return;recording=value===true;updateTray();if(recording){panel.hide();feedback('started');}});
  ipcMain.on('record:feedback',(event,phase)=>{if(windowSender(panel,event)&&['starting','saving','error'].includes(phase)){if(phase==='starting')panel.hide();feedback(phase);}});
  ipcMain.on('panel:resize',(event,height)=>{if(app.isQuitting||!windowSender(panel,event)||!Number.isFinite(height))return;const area=screen.getDisplayNearestPoint({x:Math.round(statusAnchor().x),y:Math.round(statusAnchor().y)}).workArea,desired=Math.min(area.height-12,Math.max(1,Math.ceil(height)));if(panel.getSize()[1]!==desired)panel.setSize(panel.getSize()[0],desired);if(panel.isVisible())position(panel);});
  ipcMain.on('record:popover-mode',(event,mode)=>{if(windowSender(panel,event)&&['home','ask'].includes(mode))showPanel(mode);});
  ipcMain.on('record:hide-popover',event=>{if(windowSender(panel,event))panel.hide();});
  ipcMain.on('app:quit',event=>{if(windowSender(panel,event))app.quit();});
  capture.onExit=()=>{if(!app.isQuitting&&windowAlive(panel))panel.webContents.send('record:capture-ended');};
  panel.webContents.on('render-process-gone',()=>{store.close();optionalOpenAI?.live?.halt('Aplicativo encerrando.');optionalOpenAI?.client.abort();void windowImages?.close();capture.close();recording=false;updateTray();});
  panel.webContents.on('console-message',(_event,details)=>console.log('renderer:',details.message));
  require('electron').powerMonitor.on('suspend',()=>panel?.webContents.send('record:power','suspend'));require('electron').powerMonitor.on('resume',()=>panel?.webContents.send('record:power','resume'));
  ipcMain.handle('images:list',event=>{if(event.sender!==imageWindow?.webContents)throw Error('Janela inválida.');const s=library.session(imageMeetingId);return {id:imageMeetingId,title:s.metadata.title||'Imagens da reunião',images:library.images.list(imageMeetingId)};});ipcMain.handle('images:read',(event,id)=>{if(event.sender!==imageWindow?.webContents)throw Error('Janela inválida.');return library.images.read(imageMeetingId,id);});
  await panel.loadFile(path.join(__dirname,'index.html'));actionsReady();if(!smoke){
   startNativeStatus();
   try{
    webRuntime=await startWebRuntime(app.getPath('userData'),{
     dispatch:createWebDispatch({workspaceActions,readerActions,library,parent:()=>windowAlive(mainWindow)?mainWindow:null}),
     audio:(id,options)=>meetingAudio(library.session(id),options),
     importMedia:importMeeting,
     disconnected:client=>{if(webEditOwner===client){webEditOwner=null;readerTextEdit.abandon();publishReaderOperation();workspaceChanged();}}
    });
   }catch{console.error('Conexão web local do Memora indisponível.');}
  }if(!smoke)void dispatchTranscriptionRequest(process.argv);console.log('Memora iniciado · Electron',process.versions.electron);console.log('ATALHO',JSON.stringify({registered:preferences.info().registered,error:preferences.info().error,simulated:smoke}));
  if(smoke){try{const report=await require('./unified-smoke.cjs')({app,BrowserWindow,panel,notice,store,library,preferences,speechWatch,quietPrompt,dialog,createFixture,openWorkspace,openReader,getMain:()=>mainWindow,getView:()=>mainView,runInterruptionSmoke,updateTray,feedback});fs.writeFileSync(path.join(app.getPath('userData'),'smoke.json'),JSON.stringify(report,null,2));console.log('SMOKE',JSON.stringify(report));optionalOpenAI?.live?.halt('Aplicativo encerrando.');optionalOpenAI?.client.abort();void windowImages?.close();capture.close();app.exit(report.passed?0:1);}catch(error){console.error(error);optionalOpenAI?.live?.halt('Aplicativo encerrando.');optionalOpenAI?.client.abort();void windowImages?.close();capture.close();app.exit(1);}}
 }).catch(error=>{console.error(error);app.exit(1);});
}
function createFixture(){const fixture=store.begin([{key:'microphone',label:'Áudio de exemplo (sem microfone)'}]);const data=Buffer.alloc(32000*12);for(let i=0;i<16000*12;i++)data.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*440/16000)*1000),i*2);for(let offset=0,sequence=0;offset<data.length;offset+=32000)store.append(fixture.id,sequence++,{microphone:data.subarray(offset,offset+32000)});store.finish(fixture.id);const s=store.sessions.get(fixture.id);s.metadata.title='Planejamento da semana · exemplo';s.metadata.status='completed';store.persist(s);fs.writeFileSync(path.join(s.directory,'transcript.json'),JSON.stringify({resultId:'smoke-blocks',speakers:[{id:'local-fixture',label:'Falante 1'},{id:'remote-fixture',label:'Falante 2'}],segments:[{source:'microphone',speakerId:'local-fixture',startMs:0,endMs:2000,text:'Vamos organizar as prioridades.'},{source:'microphone',speakerId:'local-fixture',startMs:2200,endMs:6000,text:'Cada etapa terá uma pessoa responsável.'},{source:'computer',speakerId:'remote-fixture',uncertain:true,startMs:6200,endMs:12000,text:'Podemos começar pela revisão da proposta e depois confirmar as pendências.'}]}),{mode:0o600});return fixture.id;}
async function runInterruptionSmoke(){
 if(!smoke||store.active||store.job)throw Error('Diagnóstico exige perfil isolado ocioso.');
 const id=createFixture(),session=store.sessions.get(id),priorConfig={...store.config},priorSpawn=store.spawn,priorDialog=dialog.showMessageBox;
 const audio=fs.readFileSync(path.join(session.directory,'microphone.wav')),transcript=fs.readFileSync(path.join(session.directory,'transcript.json'));
 const model=path.join(app.getPath('userData'),'fixture-model');fs.writeFileSync(model,'diagnostic only');
 let prompts=0,child,readyResolve;const ready=new Promise(resolve=>{readyResolve=resolve;});
 store.configure({backend:'legacy',binary:process.execPath,model});
 store.spawn=(_binary,_args,options)=>{child=require('node:child_process').spawn(process.execPath,['-e',"process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),80));console.error('READY');setInterval(()=>{},1000)"],{...options,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});child.stderr.on('data',()=>readyResolve());return child;};
 dialog.showMessageBox=async(_parent,options)=>{if(options.message!=='Deseja interromper a transcrição atual para iniciar outra gravação?'||options.defaultId!==0||options.cancelId!==0||!options.detail.includes('preservados'))throw Error('Confirmação incompleta.');prompts++;await new Promise(resolve=>setTimeout(resolve,80));return {response:prompts===1?0:1};};
 const job=store.transcribe(id);job.catch(()=>{});
 try{
  await ready;await panel.webContents.executeJavaScript('window.refreshMemora()');
  console.log('SMOKE_STAGE interface');const report=await panel.webContents.executeJavaScript('window.runNextRecordingDiagnostics()',true);await job;
  report.previousFilesUnchanged=audio.equals(fs.readFileSync(path.join(session.directory,'microphone.wav')))&&transcript.equals(fs.readFileSync(path.join(session.directory,'transcript.json')));
  report.twoPromptsOnly=prompts===2;report.processExited=child.exitCode!==null||child.signalCode!==null;report.confirmationResponsesSimulated=true;
  report.passed=report.passed&&report.previousFilesUnchanged&&report.twoPromptsOnly&&report.processExited;return report;
 }finally{
  if(store.job){store.cancel();await job;}dialog.showMessageBox=priorDialog;store.spawn=priorSpawn;store.configure(priorConfig);await panel.webContents.executeJavaScript('window.refreshMemora()');
 }
}
let captureShutdown=false;
app.on('before-quit',event=>{if(readerTextEdit?.current){event.preventDefault();try{readerTextEdit.guard();}catch{}if(reader&&!reader.isDestroyed())bringToCurrentSpace(reader);return;}if(captureShutdown)return;event.preventDefault();app.isQuitting=true;clearInterval(nativeStatusTimer);nativeStatus?.close();try{monitorStatus?.update({mode:'closed',message:'Aplicativo encerrado'},{recording:Boolean(store?.active)});}catch{}mcp?.close();webRuntime?.close();webRuntime=null;preferences?.close();clearTimeout(noticeTimer);clearInterval(trayPulse);quietDialog?.abort();speechWatch?.stop();mediaImport?.controller.abort();void Promise.all([capture.close(),store?.shutdown(),mediaImport?.done.catch(()=>{})]).finally(()=>{captureShutdown=true;app.quit();});});
process.on('exit',()=>{nativeStatus?.close();mcp?.close();webRuntime?.close();store?.close();optionalOpenAI?.live?.halt('Aplicativo encerrando.');optionalOpenAI?.client.abort();void windowImages?.close();capture.close();});app.on('window-all-closed',()=>{});
function icon(dim=false){const image=nativeImage.createFromPath(path.join(__dirname,'../assets',dim?'memora-tray-dimTemplate.png':'memora-trayTemplate.png'));image.setTemplateImage(true);return image;}

async function openImages(id){
 library.session(id);imageMeetingId=id;
 if(!imageWindow||imageWindow.isDestroyed()){imageWindow=new BrowserWindow({width:1100,height:800,minWidth:620,minHeight:450,show:false,backgroundColor:'#fafafc',webPreferences:webPreferences('images-preload.cjs')});secure(imageWindow,'images.html');imageWindow.on('closed',()=>imageWindow=null);}
 await imageWindow.loadFile(path.join(__dirname,'images.html'));bringToCurrentSpace(imageWindow);return true;
}
