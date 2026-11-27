const { execFile, spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');
class CaptureBridge {
  constructor({spawnChild=spawn,closeTimeout=2500,binary=path.join(__dirname,'../.local/sonora-capture'),requestTimeout=20000}={}) { this.binary=binary;this.requestTimeout=requestTimeout;this.spawnChild=spawnChild;this.closeTimeout=closeTimeout;this.child=null;this.closing=null;this.serial=0;this.pending=new Map();this.onExit=()=>{}; }
  launch() {
    if(this.child)return;
    const child=this.spawnChild(this.binary,[],{stdio:['pipe','pipe','pipe']});
    this.child=child;
    child.stderr.on('data',chunk=>console.error('CoreAudio:',chunk.toString().slice(0,1000)));
    child.stdin.on('error',()=>{});
    createInterface({input:child.stdout}).on('line',line=>{
      try{const reply=JSON.parse(line),request=this.pending.get(reply.id);if(!request)return;clearTimeout(request.timer);this.pending.delete(reply.id);if(reply.error)request.reject(Error(reply.error));else request.resolve(reply.result);}catch(error){console.error('Resposta nativa inválida:',error.message);}
    });
    child.once('error',error=>{this.lastError=error;});
    child.once('close',()=>{
      if(this.child!==child)return;
      this.child=null;
      for(const request of this.pending.values()){clearTimeout(request.timer);request.reject(Error(this.lastError?.message||'A captura nativa foi encerrada.'));}
      this.pending.clear();this.lastError=null;
      if(!this.closing)this.onExit();
    });
  }
  async request(command,uid,identity,filter) {
    if(this.closing)await this.closing;
    this.launch();
    return new Promise((resolve,reject)=>{
      const id=++this.serial;
      const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('O macOS não respondeu à captura. Verifique a autorização de gravação de áudio.'));void this.close();},this.requestTimeout);
      this.pending.set(id,{resolve,reject,timer});
      this.child.stdin.write(JSON.stringify({id,command,uid,identity,filter})+'\n');
    });
  }
  async appCatalog() {
    // Icons are loaded in a separate process from the live Core Audio tap.
    const read = command => new Promise((resolve, reject) => {
      const child = execFile(this.binary, [command], { timeout: 10000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
        if (error) reject(Error('O macOS não respondeu à consulta de aplicativos.'));
        else resolve(stdout.trim());
      });
      child.stdin.on('error', () => {});
      child.stdin.end();
    });
    // Older helpers exit silently when stdin closes on an unknown CLI option.
    const output = await read('--app-picker') || await read('--apps');
    let reply;
    try { reply = JSON.parse(output); }
    catch { throw Error('Lista de aplicativos inválida.'); }
    if (!Array.isArray(reply?.result?.apps)) throw Error('Lista de aplicativos inválida.');
    return { apps: reply.result.apps };
  }
  close() {
    if(this.closing)return this.closing;
    const child=this.child;if(!child)return Promise.resolve();
    // Await cleanup/exit before allowing a new helper. The native lease also covers crashes.
    this.closing=new Promise(resolve=>{
      const timer=setTimeout(()=>{if(this.child===child)child.kill('SIGKILL');},this.closeTimeout);
      child.once('close',()=>{clearTimeout(timer);resolve();});
      child.kill('SIGTERM');
    }).finally(()=>{this.closing=null;});
    return this.closing;
  }
}
module.exports={CaptureBridge};
