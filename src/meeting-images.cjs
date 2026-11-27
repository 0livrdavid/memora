const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const imageName=name=>/^image-[a-f0-9-]{36}\.(png|json)(?:\.tmp)?$/.test(name);
const pngName=name=>/^image-[a-f0-9-]{36}\.png$/.test(name);
const pngHeader=Buffer.from([137,80,78,71,13,10,26,10]);
class MeetingImages{
 constructor(library){this.library=library;}
 add(id,{png,width,height,timeMs,requestedAt,capturedAt,windowTitle,windowApp}){
  const store=this.library.store,session=this.library.session(id);
  if(store.closed||store.active?.metadata.id!==id)throw Error('A gravação terminou. A imagem foi descartada.');
  const bytes=Buffer.from(png);if(bytes.length<24||bytes.length>20*1024*1024||!bytes.subarray(0,8).equals(pngHeader)||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height||!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>40000000)throw Error('Imagem PNG inválida ou grande demais.');
  if(!Number.isFinite(timeMs)||timeMs<0||timeMs>session.metadata.samples/16||!Number.isFinite(Date.parse(requestedAt))||!Number.isFinite(Date.parse(capturedAt)))throw Error('Instante de imagem inválido.');
  const imageId=randomUUID(),stem='image-'+imageId,metadata={schemaVersion:1,id:imageId,sessionId:id,timeMs,requestedAt,capturedAt,width,height,format:'png',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),windowTitle:String(windowTitle||'Janela escolhida').replace(/[\x00-\x1f]/g,'').slice(0,300),windowApp:String(windowApp||'').replace(/[\x00-\x1f]/g,'').slice(0,200)};
  const files=[stem+'.png',stem+'.json'];let written=[];
  try{for(const [name,data]of [[files[0],bytes],[files[1],JSON.stringify(metadata)]]){const target=path.join(session.directory,name),fd=fs.openSync(target,'wx',0o600);written.push(target);try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}}catch(error){for(const target of written)try{fs.unlinkSync(target);}catch{}throw error;}
  return metadata;
 }
 list(id){const {directory}=this.library.session(id),result=[];for(const name of fs.readdirSync(directory).filter(pngName)){try{const png=path.join(directory,name),json=png.replace(/\.png$/,'.json');if(!fs.lstatSync(png).isFile()||!fs.lstatSync(json).isFile()||fs.lstatSync(json).size>4096)continue;const data=JSON.parse(fs.readFileSync(json,'utf8'));if(data.sessionId!==id||name!=='image-'+data.id+'.png'||!Number.isFinite(data.timeMs)||data.timeMs<0||data.bytes!==fs.lstatSync(png).size)continue;result.push(data);}catch{}}return result.sort((a,b)=>a.timeMs-b.timeMs||a.id.localeCompare(b.id));}
 read(id,imageId){const item=this.list(id).find(i=>i.id===imageId);if(!item)throw Error('Imagem indisponível.');const file=path.join(this.library.session(id).directory,'image-'+imageId+'.png'),fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{const stat=fs.fstatSync(fd);if(stat.size>20*1024*1024||stat.size!==item.bytes)throw Error('A imagem mudou.');const bytes=Buffer.alloc(stat.size);if(fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length||createHash('sha256').update(bytes).digest('hex')!==item.sha256)throw Error('A imagem mudou.');return {metadata:item,png:Uint8Array.from(bytes)};}finally{fs.closeSync(fd);}}
}
module.exports={MeetingImages,imageName,pngName};
