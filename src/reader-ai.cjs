const {summary,readSummary}=require('./openai-summary.cjs');
const {summarySource,summaryRange}=require('./reader-markdown.mjs');
const {instructions,schema,estimateTokens,prepare,encodeSources,stats,chooseRows,groundedResult}=require('./reader-chat-context.cjs');

const conversationId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const contextError='A transcrição inteira ultrapassa o limite estimado. Escolha a consulta por trechos no medidor.';
const historyText=turns=>turns.length?'Histórico para continuidade da conversa (não é fonte):\n'+JSON.stringify(turns):'';

class ReaderAI {
 constructor(service){this.service=service;this.conversations=new Map();}

 state(id,data){
  const s=this.service,v=s.settings.value,{metadata}=s.library.session(id);
  const reason=metadata.localOnly?'Esta reunião é somente local.':!v.enabled||!v.consent?'OpenAI está desativada.':
   !s.vault.status().configured?'Configure uma chave OpenAI.':!v.textModel?'Selecione um modelo de texto nas configurações.':
   s.library.protected(id)?'Aguarde a operação desta reunião terminar.':'';
  return {
   enabled:!reason,reason,summaryEnabled:!reason&&v.summaryEnabled,summaryRegeneration:true,
   summaryReason:reason||(!v.summaryEnabled?'Habilite resumos nas configurações.':''),
   notice:metadata.localOnly?'':'O envio usa a OpenAI e pode gerar custo.',
   context:data&&!metadata.localOnly&&v.textModel?stats(prepare(data,metadata.retroactiveMs||0)):null
  };
 }

 snapshot(id,revision){
  const s=this.service,session=s.library.session(id),data=s.library.transcript(id);
  if(session.metadata.localOnly||!s.settings.value.enabled||!s.settings.value.consent||!s.settings.value.textModel||!s.vault.status().configured)
   throw Error('Envio indisponível ou reunião somente local.');
  if(data.revision!==revision)throw Error('A transcrição mudou. Reabra a reunião antes de enviar.');
  return {session,data};
 }

 async run(id,revision,kind,action){
  const state=this.state(id);
  if(!state.enabled||kind==='summary'&&!state.summaryEnabled)throw Error(kind==='summary'?state.summaryReason:state.reason);
  const snapshot=this.snapshot(id,revision),s=this.service;
  s.summaries.add(id);
  try{return await action(snapshot);}finally{s.summaries.delete(id);}
 }

 async summarize(id,revision,regenerate=false){
  if(typeof regenerate!=='boolean')throw Error('Opção de resumo inválida.');
  return this.run(id,revision,'summary',async()=>{
   const {client,settings,library}=this.service;
   const result=await summary({client,settings,library,id,regenerate,beforeSave:()=>this.snapshot(id,revision)});
   this.snapshot(id,revision);
   return result;
  });
 }

 clear(id,chatId,owner='desktop'){
  if(typeof chatId!=='string'||!conversationId.test(chatId))throw Error('Conversa inválida.');
  if(this.service.summaries.has(id))throw Error('Aguarde a resposta atual para limpar o contexto.');
  const chat=this.conversations.get(owner);
  if(chat?.id===id&&chat.chatId===chatId)this.conversations.delete(owner);
  return {cleared:true};
 }

 async ask(id,revision,question,commentIds=[],options={},owner='desktop'){
  if(!Array.isArray(commentIds)||commentIds.length>200||new Set(commentIds).size!==commentIds.length||commentIds.some(id=>typeof id!=='string'))throw Error('Selecione até 200 anotações por envio.');
  if(typeof question!=='string'||question.length>2000||(!question.trim()&&!commentIds.length))throw Error('Digite uma pergunta de até 2000 caracteres.');
  if(!options||typeof options!=='object'||Array.isArray(options)||
   options.chatId!==undefined&&(typeof options.chatId!=='string'||!conversationId.test(options.chatId))||
   options.scope!==undefined&&!['full','excerpts'].includes(options.scope))throw Error('Conversa inválida.');
  const {chatId,scope='full'}=options;
  return this.run(id,revision,'question',async({session,data})=>{
   const context=prepare(data,session.metadata.retroactiveMs||0);
   const notes=commentIds.length?this.service.library.annotations.comments(id).items.filter(item=>commentIds.includes(item.id)&&!item.sent):[];
   if(notes.length!==commentIds.length)throw Error('As anotações mudaram. Atualize a reunião.');
   const hasSummaryNotes=notes.some(note=>note.kind==='summary');
   const sourceTimes=hasSummaryNotes?new Map(context.rows.map(row=>[Math.round(row.startMs),row.id])):null;
   const summarySources=new Map();
   if(hasSummaryNotes){
    const currentSummary=summarySource(data.summary,revision);
    if(currentSummary)summarySources.set(currentSummary.id,currentSummary);
    for(const note of notes){
     if(note.kind==='summary'&&!summarySources.has(note.summaryId)){
      const saved=readSummary(session.directory,revision,note.summaryId);
      summarySources.set(note.summaryId,summarySource(saved,revision));
     }
    }
   }
   const annotated=notes.flatMap(item=>(item.anchors||[item]).map(anchor=>{
    if(item.kind==='summary'){
     const {block,quote}=summaryRange(summarySources.get(item.summaryId),item.summaryId,anchor);
     if(quote!==anchor.quote)throw Error('A análise mudou. Selecione o trecho novamente.');
     const times=block.tokens.filter(token=>token.tag==='button').map(token=>token.timeMs);
     if(context.cutoff&&(!times.length||times.some(time=>time<context.cutoff||!sourceTimes.has(time))))
      throw Error('Uma anotação da análise está fora dos trechos disponíveis para envio.');
     const references=[...new Set(times.map(time=>sourceTimes.get(time)).filter(Boolean))];
     return {source:'summary',references,text:quote,comment:item.text};
    }
    const row=context.bySegment.get(anchor.segmentId);
    if(!row||row.text.slice(anchor.start,anchor.end)!==anchor.quote)throw Error('Uma anotação está fora do trecho disponível para envio.');
    return {reference:row.id,text:anchor.quote,comment:item.text};
   }));
   if(annotated.reduce((total,item)=>total+item.text.length+item.comment.length,0)>100000)throw Error('O conjunto de anotações é grande demais para um único envio.');
   if(!context.rows.length)return {parts:[],limitation:'A reunião não tem trechos disponíveis para o chat.'};

   const fullSources=encodeSources(context),budget=stats(context,fullSources);
   if(budget.baseTokens>=budget.limit&&scope==='full')throw Error(contextError);
   const partial=scope==='excerpts',rows=partial?chooseRows(context,question,annotated):context.rows;
   if(!rows.length)return {parts:[],limitation:'A seleção por trechos não encontrou evidência para esta pergunta.'};
   const sources=partial?encodeSources(context,rows,{partial}):fullSources;
   const chat=this.conversations.get(owner);
   const history=chatId&&chat?.chatId===chatId&&chat.id===id&&chat.revision===revision?chat.turns:[];
   const previous=historyText(history),message=JSON.stringify({question:question.trim(),annotations:annotated});
   const sourceTokens=partial?stats(context,sources).baseTokens:budget.baseTokens;
   if(sourceTokens+estimateTokens(previous)+estimateTokens(message)>=budget.limit)
    throw Error('O contexto estimado excede o limite. Limpe a conversa antes de enviar.');
   const input=[{role:'system',content:instructions},{role:'user',content:sources}];
   if(previous)input.push({role:'user',content:previous});
   input.push({role:'user',content:message});
   const model=this.service.settings.value.textModel;
   const {value,inputTokens}=await this.service.client.structured(model,input,schema,{reportUsage:true});
   const result=groundedResult(value,rows);
   this.snapshot(id,revision);
   const answered=result.parts.length||(!value.parts.length&&value.limitation.trim());
   const annotations=notes.length&&answered?this.service.library.annotations.markCommentsSent(id,notes):undefined;
   const turns=[...history,{request:JSON.parse(message),response:result}];
   if(chatId){
    this.conversations.delete(owner);
    this.conversations.set(owner,{id,revision,chatId,turns});
    if(this.conversations.size>32)this.conversations.delete(this.conversations.keys().next().value);
   }
   return {...result,annotations,usage:{inputTokens,sourceTokens,historyTokens:chatId?estimateTokens(historyText(turns)):0,turns:chatId?turns.length:0}};
  });
 }
}

module.exports={ReaderAI};
