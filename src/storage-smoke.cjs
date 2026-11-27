// Exercise the storage renderer and native confirmation with isolated fixture files.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

module.exports=async function({app,run,ready,dialog,store,library,createFixture,openWorkspace,openReader}){
  const report={};
  const win=await openWorkspace('settings');
  await ready('settings');
  report.settings=await run(win,()=>Boolean(document.querySelector('.main-tabs [data-view=storage]'))
    && !document.querySelector('[data-settings-tab=storage],#cleanup-mode,#memory-live'));
  report.ipc=await run(win,async()=>{
    try {
      await window.memora.cleanupPreview({date:'2001-05-10',audio:true,transcripts:false});
      return false;
    } catch(error) {
      return error.message.includes('Janela inválida.');
    }
  });
  const id=createFixture();
  const meeting=store.sessions.get(id);
  meeting.metadata.startedAt=new Date(2001,4,10,12).toISOString();
  store.persist(meeting);
  const audio=path.join(meeting.directory,'microphone.wav');
  const transcript=path.join(meeting.directory,'transcript.json');
  const imageId='00000000-0000-4000-8000-000000000001';
  const image=path.join(meeting.directory,`image-${imageId}.png`);
  const imageMetadata=path.join(meeting.directory,`image-${imageId}.json`);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=','base64');
  fs.writeFileSync(image,png);
  fs.writeFileSync(imageMetadata,JSON.stringify({id:imageId,sessionId:id,timeMs:500,bytes:png.length}));
  fs.mkdirSync(library.engineRoot,{recursive:true});
  fs.writeFileSync(path.join(library.engineRoot,'storage-fixture.bin'),Buffer.alloc(680000));

  await openReader(id);
  await ready('reader');
  await run(win,()=>{setTimeout(()=>document.querySelector('[data-view=storage]').click(),60);return true;});
  await ready('storage');
  report.navigation=await run(win,()=>document.querySelector('[data-view=storage]').getAttribute('aria-current')==='page'
    && [...document.querySelectorAll('.main-tabs button')].map(button=>button.dataset.view).join(',')==='history,reader,settings,storage');

  report.disk=await run(win,async()=>{
    const data=await window.memora.storage();
    const widths=[...document.querySelectorAll('#disk-bar rect')].map(segment=>Number(segment.getAttribute('width')));
    return data.usage.audio>0&&data.usage.transcripts>0&&data.usage.engine>=680000&&Math.abs(widths.reduce((sum,width)=>sum+width,0)-100)<0.001
      && document.getElementById('disk-total').textContent!=='—';
  });
  report.ram=await run(win,async()=>{
    const m=await window.memora.memory();
    for(let attempt=0;attempt<90;attempt++){
      if(document.getElementById('ram-total-line').getAttribute('d')?.includes('L')){
        return m.ram>0&&!m.partial&&m.processCount>0&&document.getElementById('ram-total').textContent!=='—';
      }
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    return false;
  });

  const [width,height]=win.getSize();
  for(const [size,sizeHeight,name] of [[1020,760,'storage.png'],[700,600,'storage-narrow.png']]){
    win.setSize(size,sizeHeight);
    await new Promise(resolve=>setTimeout(resolve,150));
    report['layout'+size]=await run(win,()=>{
      const bounds=selector=>document.querySelector(selector).getBoundingClientRect();
      return document.documentElement.scrollWidth<=innerWidth
        && bounds('.main-tabs').right<=bounds('#window-close').left
        && bounds('.storage-overview').bottom<=bounds('.storage-cleanup').top
        && bounds('#cleanup-preview').right<=innerWidth
        && bounds('#cleanup-preview').bottom<=innerHeight;
    });
    fs.writeFileSync(path.join(app.getPath('userData'),name),(await win.webContents.capturePage()).toPNG());
  }
  win.setSize(width,height);

  const preview=async()=>run(win,async()=>{
    const $=id=>document.getElementById(id);
    $('cleanup-form').requestSubmit();
    for(let attempt=0;attempt<100;attempt++){
      if(!$('cleanup-review').hidden&&!$('cleanup-preview').disabled)return true;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    return false;
  });
  const apply=async()=>run(win,async()=>{
    const $=id=>document.getElementById(id);
    $('cleanup-apply').click();
    for(let attempt=0;attempt<100;attempt++){
      if($('cleanup-review').hidden&&!$('cleanup-preview').disabled)return $('cleanup-state').textContent;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    return '';
  });

  await run(win,()=>{
    document.getElementById('cleanup-date').value='2001-05-10';
    return true;
  });
  report.options=await run(win,()=>{
    const mode=document.getElementById('cleanup-mode');
    return mode.value==='audio'&&[...mode.options].map(option=>option.textContent).join('|')==='Tudo|Somente áudio|Somente imagem|Áudio e imagem';
  });
  report.noInfoBlock=await run(win,()=>!document.querySelector('.storage-cleanup details'));
  report.previews=true;
  report.invalidate=true;
  for(const [mode,count,types] of [
    ['audio',1,'áudios'],['images',2,'imagens'],['audio-images',3,'áudios e imagens'],['all',4,'áudios, imagens e transcrições']
  ]){
    const invalidated=await run(win,mode=>{
      const control=document.getElementById('cleanup-mode');
      control.value=mode;
      control.dispatchEvent(new Event('change'));
      return document.getElementById('cleanup-review').hidden;
    },mode);
    report.invalidate&&=invalidated;
    assert.ok(await preview());
    report.previews&&=await run(win,([count,types])=>
      document.getElementById('cleanup-summary').textContent.startsWith(`${count} arquivo(s)`)
      &&document.getElementById('cleanup-detail').textContent.startsWith(`Excluir ${types}.`),[count,types]);
  }

  const original=dialog.showMessageBox;
  let response=0;
  const confirmations=[];
  dialog.showMessageBox=async(parent,options)=>{
    confirmations.push(parent===win&&options.defaultId===0&&options.cancelId===0
      &&options.message.includes('4 arquivo(s)')&&options.detail.includes('áudio, imagens')
      &&options.detail.includes('e transcrições'));
    return {response};
  };
  try {
    assert.ok(await preview());
    report.cancel=(await apply())==='Limpeza cancelada.'&&fs.existsSync(audio)&&fs.existsSync(transcript)&&fs.existsSync(image);
    response=1;
    assert.ok(await preview());
    fs.appendFileSync(transcript,'\n');
    report.stale=(await apply()).includes('mudaram')&&fs.existsSync(audio)&&fs.existsSync(transcript)&&fs.existsSync(image);
    assert.ok(await preview());
    const before=library.storage().total;
    report.apply=(await apply()).includes('removido(s)')&&!fs.existsSync(audio)&&!fs.existsSync(transcript)&&!fs.existsSync(image)&&!fs.existsSync(imageMetadata)
      &&fs.existsSync(path.join(meeting.directory,'session.json'))&&library.storage().total<before
      &&await run(win,()=>document.querySelector('[data-view=reader]').disabled);
    report.confirmation=confirmations.length===3&&confirmations.every(Boolean);
  } finally {
    dialog.showMessageBox=original;
  }

  report.passed=Object.values(report).every(Boolean);
  return report;
};
