// Isolated-profile UI checks; existing fake active job prevents real inference.
const fs=require('node:fs'),path=require('node:path');
module.exports=async({app,store,library,createFixture,openWorkspace,getMain})=>{
 const job=store.job;store.job=null;let id;try{id=createFixture();}finally{store.job=job;}const s=store.sessions.get(id);fs.unlinkSync(path.join(s.directory,'transcript.json'));s.metadata.status='saved';s.metadata.title='Próxima reunião · teste da fila';store.persist(s);
 await openWorkspace('history');const win=getMain();
 const result=await win.webContents.executeJavaScript(`(async id=>{
 const $=id=>document.getElementById(id),wait=async fn=>{for(let i=0;i<200;i++){if(await fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Fila UI: timeout');};
 await wait(()=>window.workspaceReady);await window.selectWorkspaceFixture(new Date().toLocaleDateString('en-CA'));document.querySelector('[data-id="'+id+'"]').click();
 const enabled=!$('record-retry').disabled&&$('record-retry').textContent==='Adicionar à fila';$('record-retry').click();await wait(async()=>(await window.memora.info()).queue.some(q=>q.id===id));await wait(()=>$('record-analysis-cancel').textContent==='Remover da fila'&&!$('record-analysis-cancel').disabled);
 const state=await window.memora.info();const queued=state.queue.find(q=>q.id===id)?.position===1&&$('selection-state').textContent.includes('posição 1')&&$('record-retry').disabled;
 const duplicate=await window.memora.transcribe(id);const dedup=duplicate.duplicate&&(await window.memora.info()).queue.length===1;
 return {enabled,queued,dedup,id};
 })(${JSON.stringify(id)})`,true);
 fs.writeFileSync(path.join(app.getPath('userData'),'queue.png'),(await win.webContents.capturePage()).toPNG());
 const removed=await win.webContents.executeJavaScript(`(async()=>{document.getElementById('record-analysis-cancel').click();for(let i=0;i<200;i++){if(!(await window.memora.info()).queue.length)return true;await new Promise(r=>setTimeout(r,25));}return false;})()`,true);
 if(store.queueInfo().length)store.cancelQueued(id);
 return {passed:result.enabled&&result.queued&&result.dedup&&removed,...result,removed,realInference:false};
};
