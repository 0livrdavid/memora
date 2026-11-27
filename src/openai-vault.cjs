const fs=require('node:fs'),path=require('node:path');
// The full key is encrypted on disk and stays in the main process.
class OpenAIVault{
 #suffixEpoch=-1;
 #suffix='';
 constructor(file,{safeStorage,platform=process.platform}={}){this.file=file;this.safeStorage=safeStorage;this.platform=platform;this.epoch=0;}
 available(){try{return this.platform==='darwin'&&this.safeStorage?.isEncryptionAvailable()===true;}catch{return false;}}
 status(){let configured=false;try{const s=fs.lstatSync(this.file);configured=s.isFile()&&s.size>0&&s.size<16384;}catch{}return {configured,protection:'macOS Keychain via Electron safeStorage'};}
 displaySuffix(){
  if(this.#suffixEpoch!==this.epoch){
   this.#suffixEpoch=this.epoch;
   this.#suffix='';
   try{
    const value=this.read();
    if(value.length>=16&&/^[\x21-\x7e]{4}$/.test(value.slice(-4)))this.#suffix=value.slice(-4);
   }catch{}
  }
  return this.#suffix;
 }
 save(value){if(typeof value!=='string'||value.length<16||value.length>1024||/[^\x21-\x7e]/.test(value))throw Error('Chave inválida.');if(!this.available())throw Error('Criptografia do macOS indisponível. A chave não foi salva.');let encrypted;try{encrypted=this.safeStorage.encryptString(value);}catch{throw Error('Não foi possível criptografar a chave.');}if(!Buffer.isBuffer(encrypted)||encrypted.length<1||encrypted.includes(Buffer.from(value)))throw Error('O armazenamento seguro não confirmou a criptografia.');fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});const temporary=this.file+'.new',fd=fs.openSync(temporary,'wx',0o600);try{fs.writeFileSync(fd,encrypted);fs.fsyncSync(fd);}finally{fs.closeSync(fd);encrypted.fill(0);}fs.renameSync(temporary,this.file);this.epoch++;this.#suffixEpoch=this.epoch;this.#suffix=value.slice(-4);return this.status();}
 read(){if(!this.status().configured||!this.available())throw Error('Chave protegida indisponível.');const fd=fs.openSync(this.file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{const s=fs.fstatSync(fd);if(s.size<1||s.size>16384)throw Error();const encrypted=Buffer.alloc(s.size);fs.readSync(fd,encrypted,0,s.size,0);try{return this.safeStorage.decryptString(encrypted);}finally{encrypted.fill(0);}}catch{throw Error('Não foi possível abrir a chave protegida.');}finally{fs.closeSync(fd);}}
 remove(){for(const file of [this.file,this.file+'.new'])try{fs.unlinkSync(file);}catch(error){if(error.code!=='ENOENT')throw Error('Não foi possível remover a chave.');}this.epoch++;this.#suffixEpoch=this.epoch;this.#suffix='';return this.status();}
}
module.exports={OpenAIVault};
