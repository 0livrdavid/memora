const {contextBridge,ipcRenderer}=require('electron');
const invoke=(name,...args)=>ipcRenderer.invoke('workspace:'+name,...args);
contextBridge.exposeInMainWorld('memora',{
 openaiSettings:update=>invoke('openai-settings',update),saveOpenAIKey:value=>invoke('openai-key-save',value),removeOpenAIKey:()=>invoke('openai-key-remove'),testOpenAIKey:()=>invoke('openai-key-test'),testOpenAIDiagnostic:()=>invoke('openai-diagnostic'),images:id=>invoke('images',id),chooseImageWindow:()=>invoke('choose-image-window'),audioApps:()=>invoke('audio-apps'),memory:()=>invoke('memory'),deleteMeeting:(id,mode)=>invoke('delete-meeting',id,mode),tags:(id,tags)=>invoke('tags',id,tags),info:()=>invoke('info'),rename:(id,title)=>invoke('rename',id,title),reader:id=>invoke('reader',id),transcribe:id=>invoke('transcribe',id),cancelQueued:id=>invoke('cancel-queued',id),cancelAnalysis:(id,attempt)=>invoke('cancel-analysis',id,attempt),reveal:id=>invoke('reveal',id),
 preferences:update=>invoke('preferences',update),refreshSources:()=>invoke('refresh-sources'),storage:()=>invoke('storage'),cleanupPreview:options=>invoke('cleanup-preview',options),cleanupApply:token=>invoke('cleanup-apply',token),
 changed:fn=>ipcRenderer.on('workspace:changed',()=>fn()),state:fn=>ipcRenderer.on('workspace:state',(_event,value)=>fn(value)),close:()=>ipcRenderer.send('workspace:close')
});
