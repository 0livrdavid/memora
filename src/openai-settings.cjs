const fs=require('node:fs'),path=require('node:path');const {privateJSON}=require('./recordings.cjs');
const FILE_MODELS=['local','gpt-transcribe'],LIVE_MODELS=['off','gpt-live-transcribe'],TEXT_MODELS=['','gpt-6-luna','gpt-6.1-terra','gpt-6.2-sol','gpt-6.2-astra'];
const DEFAULT_TEMPLATE='Registre decisões, ações, responsáveis, prazos e pendências. Cite as falas que sustentam cada item. Use null quando responsável ou prazo não tiver sido informado; não invente decisões nem transforme hipóteses em compromissos.';
const defaults=()=>({enabled:false,consent:false,fileModel:'local',liveModel:'off',liveEnabled:false,textModel:'',diarization:'local',summaryEnabled:false,summaryTemplate:DEFAULT_TEMPLATE});
class OpenAISettings{
 constructor(file){this.file=file;this.value=defaults();try{this.value=this.validate(JSON.parse(fs.readFileSync(file,'utf8')));}catch{}}
 validate(update){const d=defaults();if(!update||Object.keys(update).some(k=>!Object.hasOwn(d,k)))throw Error('Configuração OpenAI inválida.');const v={...d,...update};if(!['enabled','consent','liveEnabled','summaryEnabled'].every(k=>typeof v[k]==='boolean')||!FILE_MODELS.includes(v.fileModel)||!LIVE_MODELS.includes(v.liveModel)||!TEXT_MODELS.includes(v.textModel)||!['local','off'].includes(v.diarization)||typeof v.summaryTemplate!=='string'||v.summaryTemplate.length>8000)throw Error('Modelo ou configuração OpenAI incompatível.');if(v.liveEnabled&&v.liveModel!=='gpt-live-transcribe')throw Error('Selecione gpt-live-transcribe para habilitar Realtime.');if(v.enabled&&!v.consent)throw Error('Confirme o envio à OpenAI e o custo potencial antes de habilitar.');return v;}
 update(update){const next=this.validate({...this.value,...update});fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});privateJSON(this.file,next);this.value=next;return this.info();}
 info(){return {...this.value,fileModels:FILE_MODELS,liveModels:LIVE_MODELS,textModels:TEXT_MODELS,liveImplemented:true};}
}
module.exports={OpenAISettings,FILE_MODELS,LIVE_MODELS,TEXT_MODELS,DEFAULT_TEMPLATE};
