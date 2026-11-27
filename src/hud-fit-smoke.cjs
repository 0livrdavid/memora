const fs=require('node:fs'),path=require('node:path');
module.exports=async({app,panel})=>{
 const states=['empty','idle','rename','starting','preparing','recording','recording-selected','marked','saving','error','long-error','review','analysis','analysis-expanded','analysis-preview','cancelling','restored'],results=[];
 const [initialWidth]=panel.getContentSize();
 const run=(fn,arg)=>panel.webContents.executeJavaScript(`(${fn.toString()})(${JSON.stringify(arg)})`,true);
 try{
  for(const state of states){
   const recording=['preparing','recording','recording-selected','marked','saving'].includes(state);
   panel.setContentSize(recording?305:initialWidth,panel.getContentSize()[1]);
   await run(state=>window.setHudLayoutFixture(state),state);
   let geometry,previous='',stable=0;
   for(let n=0;n<80;n++){
    await new Promise(resolve=>setTimeout(resolve,25));
    geometry=await run(()=>{
     const rect=id=>{const r=document.getElementById(id).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom};};
     const panel=rect('menu-panel'),main=document.querySelector('main');
     return {viewport:{width:innerWidth,height:innerHeight},panel,stop:rect('status-stop'),mark:rect('record-mark'),capture:rect('record-image'),window:rect('status-image-window'),privacy:rect('status-session-actions'),pickerLabel:document.getElementById('status-choose-window').textContent,main:{height:main.clientHeight,scrollHeight:main.scrollHeight},overflow:document.documentElement.scrollWidth>innerWidth};
    });
    const key=JSON.stringify([geometry,panel.getContentSize()]);if(key===previous)stable++;else stable=0;previous=key;if(stable>=3)break;
   }
   const native=panel.getContentSize(),bottomGap=geometry.viewport.height-geometry.panel.bottom;
   const fits=Math.abs(bottomGap)<=1&&!geometry.overflow&&native[0]===geometry.viewport.width&&native[1]===geometry.viewport.height;
   const {stop,mark,capture,window:windowBlock,privacy}=geometry;
   const aligned=[mark,capture].every(button=>button.height>=36&&Math.abs(button.width-stop.width)<1&&Math.abs(button.x-stop.x)<1);
   const actionsFit=stop.height>=38&&aligned&&mark.bottom<=capture.y&&capture.bottom<=windowBlock.y&&windowBlock.height>0&&windowBlock.bottom<=privacy.y&&privacy.height>0&&privacy.bottom<=stop.y&&stop.bottom<=geometry.panel.bottom;
   const expectedPicker=state==='recording-selected'?'Trocar janela':'Escolher janela';
   const buttonsFit=recording?actionsFit&&geometry.pickerLabel===expectedPicker:stop.height===0&&windowBlock.height===0&&privacy.height===0;
   results.push({state,native,...geometry,bottomGap,buttonsFit,passed:fits&&buttonsFit});
   fs.writeFileSync(path.join(app.getPath('userData'),'hud-'+state+'.png'),(await panel.webContents.capturePage()).toPNG());
   const scroll=await run(()=>{const main=document.querySelector('main');main.scrollTop=main.scrollHeight;return {reachable:document.querySelector('.record-zone').getBoundingClientRect().bottom<=main.getBoundingClientRect().bottom+1,scrollTop:main.scrollTop,scrollable:main.scrollHeight>main.clientHeight};});
   results.at(-1).scroll=scroll;results.at(-1).noUnnecessaryScroll=scroll.scrollable||scroll.scrollTop===0;results.at(-1).passed&&=scroll.reachable&&results.at(-1).noUnnecessaryScroll;
   if(scroll.scrollable)fs.writeFileSync(path.join(app.getPath('userData'),'hud-'+state+'-bottom.png'),(await panel.webContents.capturePage()).toPNG());
   await run(()=>{document.querySelector('main').scrollTop=0;});
  }
 }finally{panel.setContentSize(initialWidth,panel.getContentSize()[1]);await run(state=>window.setHudLayoutFixture(state),'restored');await run(()=>window.refreshMemora());}
 return {passed:results.every(r=>r.passed),states:results,realCapture:false};
};
