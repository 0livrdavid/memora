const path=require('node:path');const {CaptureBridge}=require('./native.cjs');
class WindowImages{
 constructor({bridge=new CaptureBridge({binary:path.join(__dirname,'../.local/sonora-images'),requestTimeout:120000}),store,images,notify=()=>{}}){Object.assign(this,{bridge,store,images,notify});this.selection=null;this.pending=false;this.feedback='';bridge.onExit=()=>{this.selection=null;this.feedback='A seleção da janela foi encerrada. Escolha novamente.';notify();};}
 info(){
  const selection=this.selection?{title:this.selection.title,app:this.selection.app}:null;
  const message=this.feedback||(selection?'Janela escolhida: '+selection.title:'Escolha uma janela. Nenhuma imagem é capturada automaticamente.');
  return {selection,pending:this.pending,message,feedback:this.feedback};
 }
 async choose(){if(this.pending)throw Error('Aguarde a ação de imagem atual.');this.pending=true;this.notify();try{const result=await this.bridge.request('choose');if(!result.cancelled){if(!result.token)throw Error('Seleção de janela inválida.');this.selection=result;this.feedback='';}return this.info();}catch(error){this.feedback=error.message;throw error;}finally{this.pending=false;this.notify();}}
 async capture(){if(this.pending)return {ignored:true};if(!this.store.active||!this.selection)throw Error('Inicie uma gravação e escolha uma janela antes de capturar.');const id=this.store.active.metadata.id,selection=this.selection,timeMs=this.store.active.metadata.samples/16,requestedAt=new Date().toISOString();this.pending=true;this.feedback='Capturando uma imagem da janela escolhida…';this.notify();try{const result=await this.bridge.request('capture',selection.token);if(result.token!==selection.token||this.selection!==selection)throw Error('A janela mudou. A imagem foi descartada.');const saved=this.images.add(id,{...result,png:Buffer.from(result.png,'base64'),timeMs,requestedAt,windowTitle:selection.title,windowApp:selection.app});this.feedback='Imagem salva · '+Math.floor(timeMs/1000)+' s da gravação.';return saved;}catch(error){this.feedback=error.message;throw error;}finally{this.pending=false;this.notify();}}
 close(){this.selection=null;return this.bridge.close();}
}
module.exports={WindowImages};
