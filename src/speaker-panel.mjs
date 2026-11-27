import {timestamp} from './phrases.mjs';
const clock=ms=>timestamp(ms)+'.'+String(Math.floor(ms)%1000).padStart(3,'0');
export function speakerDisplay(speaker) {
 const {id,name,label}=speaker;
 if(name&&name!==label&&name!==id)return name;
 if(id==='microphone-1')return 'Você';
 if(/unknown|uncertain/i.test(id))return 'Pessoa Desconhecida';
 const remote=/^remote-(\d+)$/.exec(id);
 if(remote)return label&&!/^(?:remote|remoto|falante|pessoa)[ -]?\d+$/i.test(label)?label:'Pessoa '+remote[1];
 return name||label||'Falante';
}
function icon(button,character,label){
 button.textContent=character;button.classList?.add('reader-icon');
 button.title=label;button.setAttribute('aria-label',label);
}
const positions=new Map(),normal=s=>String(s||'').normalize('NFKC').trim().toLocaleLowerCase('pt-BR');
export async function renderSpeakerPanel({document,data,select,list,history,state,api,playback,reload,isCurrent}){
 const readOnly=api.readOnly===true;
 history.replaceChildren();
 const review=data.speakerReview||{speakers:data.speakers,segments:data.segments,actions:[]},visible=new Set(data.speakers.map(s=>s.id));
 const speakers=review.speakers.filter(speaker=>visible.has(speaker.id));
 const sameResult=select.dataset.meetingId===data.id&&select.dataset.resultId===data.resultId;
 const selected=sameResult&&speakers.find(speaker=>speaker.id===select.value);
 const options=speakers.map(speaker=>{
  const option=document.createElement('option');option.value=speaker.id;option.textContent=speakerDisplay(speaker);
  return option;
 });
 select.replaceChildren(...options);
 select.value=selected?.id??speakers[0]?.id??'';
 select.hidden=!options.length;
 select.dataset.meetingId=data.id;select.dataset.resultId=data.resultId;
 const decide=async(selection,button)=>{button.disabled=true;state.textContent='Salvando decisão…';try{const result=await api.decide(data.id,data.revision,selection);if(!isCurrent())return;if(!result.cancelled){await reload();state.textContent='Decisão salva. Os arquivos originais foram preservados.';}else state.textContent='Nenhuma alteração.';}catch(e){if(isCurrent())state.textContent=e.message;}finally{if(isCurrent())button.disabled=false;}};
 const panel=list.closest?.('details');
 function drawSelected(){
  const speaker=speakers.find(speaker=>speaker.id===select.value);
  list.replaceChildren();
  if(!speaker)return;
  const row=document.createElement('section');row.className='speaker-row';row.dataset.speakerId=speaker.id;
  row.setAttribute('aria-label',speakerDisplay(speaker));
  const isSelected=()=>isCurrent()&&list.children[0]===row;
  const form=document.createElement('form');form.className='speaker-name-form';const label=document.createElement('label');
  const input=document.createElement('input');input.value=!speaker.autoNamed&&speaker.name===speaker.label?'':speaker.name;input.placeholder='Nome da pessoa';input.setAttribute('aria-label','Nome de '+speakerDisplay(speaker));input.maxLength=100;input.disabled=readOnly;label.append(input);
  const save=document.createElement('button');save.type='submit';icon(save,'✓','Salvar nome');save.disabled=readOnly;form.append(label,save);
  form.onsubmit=async event=>{event.preventDefault();save.disabled=true;state.textContent='Salvando nome…';try{await api.name(data.resultId,speaker.id,input.value);if(isCurrent()){await reload();state.textContent='Nome salvo nesta gravação.';}}catch(e){if(isCurrent())state.textContent=e.message;}finally{save.disabled=false;}};
  if(speaker.autoNamed){const note=document.createElement('span');note.className='speaker-auto-note';note.textContent='Nome padrão do microfone';label.append(note);}
  const player=document.createElement('div');player.className='speaker-clip-player';
  const previous=document.createElement('button');previous.type='button';previous.className='clip-previous';icon(previous,'‹','Trecho anterior');
  const listen=document.createElement('button');listen.type='button';listen.className='clip-listen';icon(listen,'▶','Ouvir trecho');
  const next=document.createElement('button');next.type='button';next.className='clip-next';icon(next,'›','Próximo trecho');
  const counter=document.createElement('span');counter.className='clip-counter';counter.setAttribute('role','status');
  const preview=document.createElement('p');preview.className='clip-preview';
  const removeClip=document.createElement('button');removeClip.type='button';removeClip.className='clip-remove';icon(removeClip,'−','Remover este trecho');
  const key=data.id+':'+data.resultId+':'+speaker.id;let clips=[],index=positions.get(key)||0;
  const draw=()=>{const clip=clips[index];previous.disabled=!clip||index===0;next.disabled=!clip||index===clips.length-1;listen.disabled=!clip;removeClip.disabled=readOnly||!clip||clip.excluded;counter.textContent=clip?`Trecho ${index+1} de ${clips.length} · ${clock(clip.startMs)}–${clock(clip.endMs)} · ${clip.source==='microphone'?'Microfone':'Computador'}${clip.uncertain?' · incerto':''}${clip.excluded?' · removido da reunião':''}`:'Áudio indisponível para este grupo';preview.textContent=clip?.text||'';positions.set(key,index);};
  const move=delta=>{playback.stop();index+=delta;draw();};previous.onclick=()=>move(-1);next.onclick=()=>move(1);
  listen.onclick=()=>{const clip=clips[index];if(!clip)return;return playback.play('speaker:'+key+':'+index,speakerDisplay(speaker)+' · trecho '+(index+1),()=>api.clip(data.revision,speaker.id,index),{set textContent(value){icon(listen,value==='Pausar'?'Ⅱ':value==='Cancelar'?'×':'▶',value);},setAttribute(...args){listen.setAttribute(...args);}},'Ouvir trecho');};
  removeClip.onclick=()=>clips[index]&&decide({type:'hide-segment',segmentId:clips[index].segmentId},removeClip);
  player.append(previous,listen,next,counter);row.append(form,player,preview);
  const actions=document.createElement('div');actions.className='speaker-actions';
  const remove=document.createElement('button');remove.type='button';remove.className='group-remove';icon(remove,'×','Remover falante da reunião');remove.disabled=readOnly;remove.onclick=()=>decide({type:'hide-group',speakerId:speaker.id},remove);actions.append(removeClip,remove);
  const targets=speakers.filter(s=>s.id!==speaker.id&&s.named);
  if(targets.length&&!readOnly){
   const chooser=document.createElement('div'),select=document.createElement('select'),open=document.createElement('button'),merge=document.createElement('button');
   chooser.className='reader-menu speaker-merge-menu';chooser.setAttribute('popover','auto');
   chooser.id='speaker-merge';
   select.className='merge-target';select.setAttribute('aria-label','Escolher pessoa para juntar');
   const blank=document.createElement('option');blank.value='';blank.textContent='Escolha a pessoa…';select.append(blank);
   for(const target of targets){const option=document.createElement('option');option.value=target.id;option.textContent=speakerDisplay(target);select.append(option);}
   open.type='button';icon(open,'↪','Juntar falantes');open.setAttribute('popovertarget',chooser.id);
   merge.type='button';merge.textContent='Juntar';merge.disabled=true;select.onchange=()=>{merge.disabled=!select.value;};
   merge.onclick=()=>{chooser.hidePopover();return decide({type:'merge',speakerId:speaker.id,targetId:select.value},merge);};
   chooser.append(select,merge);actions.append(open,chooser);
   if(speaker.named&&targets.some(s=>normal(s.name)===normal(speaker.name)))open.title='Juntar falantes · outro grupo tem o mesmo nome';
  }
  row.append(actions);list.append(row);draw();
  async function requestClips(){
   counter.textContent='Carregando trechos…';
   try{
    const items=await api.clips(data.revision,speaker.id);
    if(!isSelected())return;
    clips=items;index=Math.min(positions.get(key)||0,Math.max(0,clips.length-1));draw();
   }catch(error){if(isSelected()){draw();counter.textContent='Áudio indisponível · '+error.message;}}
  }
  if(!panel||panel.open)return requestClips();
  const onToggle=()=>{
   if(isSelected()&&!panel.open)return;
   panel.removeEventListener('toggle',onToggle);
   if(isSelected())void requestClips();
  };
  panel.addEventListener('toggle',onToggle);
 }
 select.onchange=()=>{playback.stop();state.textContent='';return drawSelected();};
 const pending=drawSelected();
 for(const action of review.actions){const row=document.createElement('div');row.className='decision-row';const text=document.createElement('span');text.textContent=action.label+' · '+action.count+' trecho(s)';const undo=document.createElement('button');undo.type='button';undo.className='decision-undo';undo.disabled=readOnly;undo.textContent=action.type==='merge'?'Desfazer junção':'Restaurar';undo.onclick=()=>decide({type:'undo',actionId:action.id},undo);row.append(text,undo);history.append(row);}
 if(!review.actions.length){const empty=document.createElement('p');empty.className='timing-note';empty.textContent='Nenhuma remoção ou junção nesta transcrição.';history.append(empty);}
 await pending;
}
