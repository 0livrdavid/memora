// Presentation only: caller owns capture, IPC, windows and question submission.
export function formatPopoverTime(ms){const seconds=Math.max(0,Math.floor((Number.isFinite(ms)?ms:0)/1000));return [Math.floor(seconds/60),seconds%60].map(v=>String(v).padStart(2,'0')).join(':');}
export function finalizedCoverage(segments=[]){
 const ends=segments.filter(s=>s&&s.partial!==true&&s.final!==false&&Number.isFinite(s.endMs)&&s.endMs>=0).map(s=>s.endMs);
 return ends.length?Math.max(...ends):null;
}
export function mountStatusPopover(document){
 const get=id=>document.getElementById(id);
 const text=(id,value)=>{const el=get(id);if(el&&el.textContent!==value)el.textContent=value;};
 return {render(state={}){
  const mode=['idle','recording','ask'].includes(state.mode)?state.mode:'idle';
  document.body.dataset.popoverMode=mode;
  text('record-state',mode==='idle'?'Pronto para gravar':state.stopping?'Salvando…':state.preparing?'Preparando gravação…':`Gravando · ${formatPopoverTime(state.elapsedMs)}`);
  text('status-readiness',state.readinessText||'');
  if(get('status-readiness'))get('status-readiness').hidden=state.readinessImportant===false||!state.readinessText;
  text('status-clock',formatPopoverTime(state.elapsedMs));
  if(get('status-clock'))get('status-clock').hidden=true;
  if(get('status-stop')){get('status-stop').hidden=mode==='idle';get('status-stop').disabled=Boolean(state.stopping||state.preparing);get('status-stop').textContent=state.stopping?'Salvando…':'Parar e salvar';}
  const recording=mode==='recording',busy=Boolean(state.preparing||state.stopping);
  get('status-image-window').hidden=!recording;
  text('status-window',state.windowLabel||'Nenhuma janela escolhida');
  const chooseWindow=get('status-choose-window');
  text('status-choose-window',state.windowLabel?'Trocar janela':'Escolher janela');
  chooseWindow.disabled=busy||Boolean(state.imageSelectionPending);
  get('status-session-actions').hidden=!recording;
  const localOnly=get('status-local-only');
  localOnly.hidden=Boolean(state.localOnly);
  localOnly.disabled=busy||Boolean(state.localOnlyPending);
  get('status-local-only-state').hidden=!state.localOnly;
  const covered=finalizedCoverage(state.finalizedSegments);
  text('status-coverage',covered===null?'Sem trechos finalizados disponíveis':`Texto confirmado até ~${formatPopoverTime(covered)}`);
  if(state.liveEnabled===false&&get('meeting-question-open'))get('meeting-question-open').hidden=true;
  if(Object.hasOwn(state,'lastQuestion')){text('status-last-question',state.lastQuestion||'');if(get('status-last-question'))get('status-last-question').hidden=!state.lastQuestion;}
  if(Object.hasOwn(state,'answer'))text('meeting-answer',state.answer||'');
  // Never replace/recreate the form or clear its input when this window is dismissed.
 }};
}
