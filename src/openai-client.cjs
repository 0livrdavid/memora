const {FILE_MODELS,LIVE_MODELS,TEXT_MODELS}=require('./openai-settings.cjs');
// Never retain raw errors: fetch/cause messages may contain URLs, headers or content.
function transportFailure(error,{timedOut=false,cancelled=false}={}){
 const code=typeof error?.cause?.code==='string'?error.cause.code:typeof error?.code==='string'?error.code:'';
 const reason=timedOut?'timeout':cancelled?'cancelled':
  ['UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','ETIMEDOUT'].includes(code)?'timeout':
  ['ENOTFOUND','EAI_AGAIN'].includes(code)?'dns':
  ['CERT_HAS_EXPIRED','DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID','ERR_SSL_WRONG_VERSION_NUMBER'].includes(code)?'tls':
  ['ECONNREFUSED','ECONNRESET','ENETUNREACH','EHOSTUNREACH','UND_ERR_SOCKET'].includes(code)?'connection':'unknown';
 const descriptions={timeout:'O tempo limite da conexão OpenAI foi excedido.',cancelled:'O envio à OpenAI foi cancelado pelo aplicativo ou pela operação.',dns:'Não foi possível resolver o endereço da OpenAI.',tls:'Falha ao estabelecer a conexão segura com a OpenAI.',connection:'A conexão com a OpenAI foi interrompida ou recusada.',unknown:'Falha de transporte ao conectar à OpenAI; causa não identificada.'};
 const safe=new Error(descriptions[reason]+' Não haverá nova tentativa automática.');safe.code='OPENAI_TRANSPORT_'+reason.toUpperCase();return safe;
}
class OpenAIClient{
 constructor(vault,{fetchImpl=globalThis.fetch,onUsage=()=>{}}={}){this.vault=vault;this.fetch=fetchImpl;this.onUsage=onUsage;this.controllers=new Set();}
 abort(){for(const controller of this.controllers)controller.abort();}
 async request(route,{method='POST',body,signal,json=true}={}){
  if(!['/models','/audio/transcriptions','/responses'].includes(route))throw Error('Endpoint OpenAI não permitido.');
  let timedOut=false;const controller=new AbortController(),timer=setTimeout(()=>{timedOut=true;controller.abort();},120000),epoch=this.vault.epoch;this.controllers.add(controller);
  try{const key=this.vault.read();let response;try{response=await this.fetch('https://api.openai.com/v1'+route,{method,headers:{Authorization:'Bearer '+key,...(json&&body?{'Content-Type':'application/json'}:{})},body:json&&body?JSON.stringify(body):body,redirect:'error',signal:signal?AbortSignal.any([signal,controller.signal]):controller.signal});}catch(error){throw transportFailure(error,{timedOut,cancelled:signal?.aborted||controller.signal.aborted});}
   if(epoch!==this.vault.epoch)throw Error('A credencial foi removida ou alterada.');if(!response.ok)throw Error('OpenAI retornou HTTP '+Number(response.status)+'.');const text=await response.text();if(text.length>8*1024*1024)throw Error('Resposta OpenAI excedeu o limite local.');try{return JSON.parse(text);}catch{throw Error('Resposta OpenAI inválida.');}
  }finally{clearTimeout(timer);this.controllers.delete(controller);}
 }
 async test(){const data=await this.request('/models',{method:'GET'});const ids=Array.isArray(data.data)?data.data.map(m=>m.id):[];return {valid:true,availableModels:[...FILE_MODELS,...LIVE_MODELS,...TEXT_MODELS].filter(id=>id&&id!=='local'&&id!=='off'&&ids.includes(id))};}
 async transcribe(pcm,{model='gpt-transcribe',language='auto',signal,audioMs}={}){if(model!=='gpt-transcribe'||pcm.length>24000000)throw Error('Arquivo/modelo de transcrição incompatível.');const body=new FormData();body.append('file',new Blob([pcm],{type:'audio/wav'}),'recording.wav');body.append('model',model);if(language!=='auto')body.append('languages[]',language);const data=await this.request('/audio/transcriptions',{body,json:false,signal});this.onUsage({model,usage:data?.usage,audioMs});if(typeof data.text!=='string'||data.text.length>200000)throw Error('Texto OpenAI inválido.');return data.text;}
 async structured(model,input,schema,{signal,reportUsage=false}={}){if(!TEXT_MODELS.includes(model)||!model)throw Error('Modelo de texto incompatível.');const data=await this.request('/responses',{body:{model,store:false,input,text:{format:{type:'json_schema',name:'meeting_evidence',strict:true,schema}},max_output_tokens:6000},signal});this.onUsage({model,usage:data?.usage});if(data.status!=='completed')throw Error('Resposta de texto não concluída.');const content=(data.output||[]).flatMap(x=>x.content||[]);if(content.some(c=>c.type==='refusal'))throw Error('O modelo recusou a solicitação.');const text=content.filter(c=>c.type==='output_text').map(c=>c.text).join('');let value;try{value=JSON.parse(text);}catch{throw Error('Resposta estruturada inválida.');}const used=data.usage?.input_tokens;return reportUsage?{value,inputTokens:Number.isSafeInteger(used)&&used>=0?used:null}:value;}
}
module.exports={OpenAIClient,transportFailure};
