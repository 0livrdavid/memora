const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('meetingImages',{list:()=>ipcRenderer.invoke('images:list'),read:id=>ipcRenderer.invoke('images:read',id)});
