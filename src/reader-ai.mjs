import {timestamp} from './phrases.mjs';
import {renderMarkdown} from './reader-markdown.mjs';

const number=new Intl.NumberFormat('pt-BR');
const percent=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1});
const counted=(count,label)=>number.format(count)+' '+label+(count===1?'':'s');
const chatMarkdown={timeLinks:false,orderedLists:true};
const chatError=error=>error?.message?.replace(/^Error invoking remote method 'reader:(?:question|summary|chat-clear)':\s*(?:Error:\s*)?/, '')||
 'O chat encontrou um erro. Tente novamente.';

export function mountReaderAI(document,api,current,showSummary,{seek,receivedComments}={}){
 const $=id=>document.getElementById(id);
 const responseLog=$('reader-ai-answer'),chatForm=$('reader-question-form'),input=$('reader-question');
 const sendButton=$('reader-question-send');
 const summaryButton=$('reader-summary-generate'),summaryState=$('reader-summary-state');
 const clearButton=$('reader-chat-clear'),contextPanel=$('reader-context-controls');
 const meter=$('reader-context-meter'),scopeToggle=$('reader-context-excerpts');
 let identity='',busy=false,epoch=0,chatId,usage=null;
 const available=data=>(data?.comments||[]).filter(item=>!item.sent);
 const limitReached=context=>Boolean(context&&context.baseTokens>=context.limit);

 function updateContext(data){
  const context=data?.ai?.context;
  contextPanel.hidden=!context;
  clearButton.disabled=busy||!usage?.turns;
  if(!context)return;
  const tooLarge=limitReached(context),partial=tooLarge&&scopeToggle.checked;
  $('reader-context-fallback').hidden=!tooLarge;
  scopeToggle.disabled=busy||Boolean(usage?.turns);
  const base=partial?usage?.sourceTokens:context.baseTokens;
  const history=usage?.historyTokens||0;
  const estimate=Number.isFinite(base)?base+history+Math.ceil(input.value.trim().length/3):null;
  meter.hidden=estimate===null;
  if(estimate!==null)meter.value=Math.min(100,estimate/context.limit*100);
  $('reader-context-label').textContent=estimate===null?'Contexto por trechos':
   'Contexto ~'+number.format(estimate)+' tokens · '+percent.format(estimate/context.limit*100)+'%';
  const range=context.cutoffMs?'Disponível a partir de '+timestamp(context.cutoffMs)+'.':'Transcrição integral disponível.';
  const lines=[
   partial?'Consulta por trechos. A seleção depende da pergunta.':range,
   counted(context.segments,'trecho')+' · '+counted(context.moments,'momento')+' · '+(context.hasSummary?'resumo salvo':'sem resumo salvo'),
   'Histórico: ~'+number.format(history)+' tokens · limite: '+number.format(context.limit),
   usage?.inputTokens!=null?'Último envio: '+number.format(usage.inputTokens)+' tokens de entrada medidos.':'Estimativa local antes do envio.',
   tooLarge&&!partial?'A transcrição inteira ultrapassa o limite estimado.':''
  ];
  $('reader-context-detail').textContent=lines.filter(Boolean).join('\n');
 }

 function controls(){
  const data=current(),ai=data?.ai||{},context=ai.context;
  const blocked=limitReached(context)&&!scopeToggle.checked;
  sendButton.disabled=busy||!ai.enabled||blocked||context?.segments===0||(!input.value.trim()&&!available(data).length);
  updateContext(data);
 }

 function reset(){
  epoch++;busy=false;usage=null;
  chatId=globalThis.crypto?.randomUUID?.();
  scopeToggle.checked=false;
  responseLog.replaceChildren();
  $('reader-ai-state').textContent='';
  summaryState.textContent='';
 }

 function render(data){
  const next=data?.id+'|'+data?.revision;
  if(next!==identity){identity=next;reset();input.value='';}
  const ai=data?.ai||{};
  $('reader-ai-notice').textContent=ai.notice||'';
  $('reader-ai-reason').textContent=data?.commentsError||ai.reason||'';
  const hasSummary=Boolean(data?.summary);
  $('reader-summary-card').hidden=!hasSummary&&(!data?.ai||data.hasTranscript===false);
  $('reader-summary-heading').hidden=hasSummary;
  const needsUpdate=hasSummary&&!ai.summaryRegeneration;
  summaryButton.disabled=busy||!ai.summaryEnabled||needsUpdate;
  summaryButton.textContent=hasSummary?'Refazer resumo':'Gerar resumo';
  summaryButton.title=ai.summaryReason||(needsUpdate?'Reabra o Memora atualizado para refazer o resumo.':ai.notice)||summaryButton.textContent;
  input.disabled=busy||!ai.enabled;
  controls();
 }

 function message(tag,text,parent=responseLog){
  const item=document.createElement('p');
  item.className=tag;item.textContent=text;
  parent.append(item);
  return item;
 }

 function answer(result){
  const container=document.createElement('div');container.className='chat-response';
  for(const part of result.parts||[]){
   const content=document.createElement('div');content.className='chat-part';
   renderMarkdown(document,content,part.text,undefined,chatMarkdown);
   const sources=document.createElement('p');sources.className='chat-citations';
   for(const citation of part.citations){
    const time=timestamp(citation.startMs),button=document.createElement('button');
    button.className='reader-time-link';button.type='button';button.textContent=time;
    button.title='Ir para '+time;
    button.onclick=()=>seek?.(citation.startMs,citation.id);
    sources.append(button);
   }
   content.append(sources);
   container.append(content);
  }
  if(result.limitation){
   const limitation=document.createElement('div');limitation.className='chat-limitation';
   renderMarkdown(document,limitation,result.limitation,undefined,chatMarkdown);
   container.append(limitation);
  }
  responseLog.append(container);
 }

 async function request(kind){
  const data=current(),question=input.value,notes=available(data),context=data?.ai?.context;
  const partial=limitReached(context)&&scopeToggle.checked;
  const regenerate=Boolean(data?.summary);
  if(busy||!data?.ai?.enabled||kind==='summary'&&(data.hasTranscript===false||!data.ai.summaryEnabled||regenerate&&!data.ai.summaryRegeneration)||
   kind==='question'&&((!question.trim()&&!notes.length)||limitReached(context)&&!partial||context?.segments===0))return;
  const state=kind==='summary'?summaryState:$('reader-ai-state');
  const token=epoch;busy=true;render(data);
  state.textContent=kind==='summary'?(regenerate?'Refazendo resumo…':'Gerando resumo…'):'Preparando resposta…';
  try{
   const result=kind==='summary'?await api.summary(data.id,data.revision,regenerate):
    await api.question(data.id,data.revision,question,notes.map(item=>item.id),{chatId,scope:partial?'excerpts':'full'});
   if(token!==epoch||current()?.id!==data.id||current()?.revision!==data.revision)return;
   if(kind==='summary'){
    current().summary=result;showSummary(result);
   }else{
    const noteCount=notes.length===1?'1 anotação':number.format(notes.length)+' anotações';
    const noteStatus=result.annotations?'enviada':'pendente';
    const noteLabel=notes.length?noteCount+' '+noteStatus+(notes.length===1?'':'s'):'';
    message('chat-user',[question.trim(),noteLabel].filter(Boolean).join('\n'));
    answer(result);usage=result.usage||usage;
    if(result.annotations)receivedComments?.(result.annotations);
    input.value='';responseLog.scrollTop=responseLog.scrollHeight;
   }
   state.textContent='';
  }catch(error){if(token===epoch)state.textContent=chatError(error);}
  finally{if(token===epoch){busy=false;render(current());}}
 }

 clearButton.onclick=async()=>{
  if(busy||!usage?.turns)return;
  const data=current(),token=epoch;
  busy=true;render(data);
  try{
   await api.clearChat(data.id,chatId);
   if(token!==epoch)return;
   reset();render(current());
   $('reader-ai-state').textContent='Contexto limpo.';
   input.focus();
  }catch(error){
   if(token===epoch){busy=false;render(current());$('reader-ai-state').textContent=chatError(error);}
  }
 };
 summaryButton.onclick=()=>request('summary');
 input.oninput=controls;scopeToggle.onchange=controls;
 input.onkeydown=event=>{
  if(event.key!=='Enter'||event.shiftKey||event.ctrlKey||event.altKey||event.metaKey||event.isComposing||event.defaultPrevented)return;
  event.preventDefault();
  if(!event.repeat&&!sendButton.disabled)chatForm.requestSubmit(sendButton);
 };
 chatForm.onsubmit=event=>{event.preventDefault();return request('question');};
 return {render};
}
