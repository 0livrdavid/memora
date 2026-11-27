const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const changed=()=>Error('Os arquivos ou permissões mudaram. Revise novamente; nada foi apagado.');
function identity(file){const s=fs.lstatSync(file),kind=s.isSymbolicLink()?'link':s.isDirectory()?'directory':s.isFile()?'file':'other';return {kind,ino:s.ino,dev:s.dev,mode:s.mode,mtimeMs:s.mtimeMs,size:s.size,nlink:s.nlink,blocks:s.blocks};}
function scan(directory){
 const root=identity(directory);if(root.kind!=='directory')throw changed();fs.accessSync(path.dirname(directory),fs.constants.W_OK|fs.constants.X_OK);const entries=[];
 const walk=(dir,prefix='')=>{fs.accessSync(dir,fs.constants.R_OK|fs.constants.W_OK|fs.constants.X_OK);for(const name of fs.readdirSync(dir).sort()){const relative=prefix?prefix+'/'+name:name,file=path.join(dir,name),entry={name:relative,...identity(file)};if(entry.dev!==root.dev)throw Error('A reunião contém outro volume. Nenhum arquivo foi apagado.');entries.push(entry);if(entry.kind==='directory')walk(file,relative);}};walk(directory);return {root,entries};
}
function parentsMatch(base,name,root,entries){const parts=name.split('/');parts.pop();let current=base;const actualRoot=identity(base);if(actualRoot.kind!=='directory'||actualRoot.ino!==root.ino||actualRoot.dev!==root.dev)throw Error('O diretório da reunião mudou.');let relative='';for(const part of parts){current=path.join(current,part);relative=relative?relative+'/'+part:part;const expected=entries.find(e=>e.name===relative),actual=identity(current);if(!expected||actual.kind!=='directory'||actual.ino!==expected.ino||actual.dev!==expected.dev)throw Error('O diretório da reunião mudou.');}}
class MeetingRemoval{
 constructor(library){this.library=library;}
 preview(id,title){const l=this.library,s=l.session(id);if(l.protected(id))throw Error('Esta reunião está em uso. Aguarde terminar.');const tree=scan(s.directory),files=tree.entries.filter(e=>e.kind!=='directory').map(e=>({id,...e,recoverableBytes:e.kind==='file'&&e.nlink===1?e.blocks*512:0})),token=randomUUID(),plan={token,scope:'meeting',removeMeeting:true,audio:true,transcripts:true,date:null,directory:s.directory,tree,files,sessions:[{id,title}],protectedCount:0,expiresAt:Date.now()+5*60*1000};for(const [key,p]of l.plans)if(p.expiresAt<Date.now())l.plans.delete(key);l.plans.set(token,plan);return {token,scope:plan.scope,removeMeeting:true,audio:true,transcripts:true,sessionCount:1,fileCount:files.length,bytes:files.reduce((n,e)=>n+(e.kind==='file'?e.size:0),0),recoverableBytes:files.reduce((n,e)=>n+e.recoverableBytes,0),sessions:plan.sessions,protectedCount:0,unwritableCount:0};}
 apply(plan){
  const l=this.library,id=plan.sessions[0].id,s=l.session(id);if(l.protected(id))throw Error('Esta reunião entrou em uso. Nada foi apagado.');if(plan.scope!=='meeting'||s.directory!==plan.directory||JSON.stringify(scan(s.directory))!==JSON.stringify(plan.tree))throw changed();
  const base=s.directory,metadata=structuredClone(s.metadata),entries=plan.tree.entries;let files=0,bytes=0;
  const unlink=entry=>{parentsMatch(base,entry.name,plan.tree.root,entries);const target=path.join(base,entry.name),current=identity(target);if(JSON.stringify(current)!==JSON.stringify(Object.fromEntries(Object.entries(entry).filter(([key])=>key!=='name'))))throw Error('Um arquivo mudou durante a exclusão.');fs.unlinkSync(target);files++;if(entry.kind==='file')bytes+=entry.size;};
  try{
   // Keep the record until the other reviewed entries have been removed. Never follow links.
   for(const entry of entries.filter(e=>e.kind!=='directory'&&e.name!=='session.json'))unlink(entry);
   for(const entry of entries.filter(e=>e.kind==='directory').sort((a,b)=>b.name.split('/').length-a.name.split('/').length||b.name.localeCompare(a.name))){parentsMatch(base,entry.name,plan.tree.root,entries);const target=path.join(base,entry.name),actual=identity(target);if(actual.kind!=='directory'||actual.ino!==entry.ino||actual.dev!==entry.dev)throw Error('Um diretório mudou durante a exclusão.');fs.rmdirSync(target);}
   const sessionFile=entries.find(e=>e.name==='session.json');if(sessionFile)unlink(sessionFile);fs.rmdirSync(base);
  }catch(error){
   // A failed removal stays discoverable for retry, even if the final directory removal failed.
   try{const root=identity(base),file=path.join(base,'session.json');let missing=false;try{fs.lstatSync(file);}catch(e){missing=e.code==='ENOENT';}if(root.kind==='directory'&&root.ino===plan.tree.root.ino&&root.dev===plan.tree.root.dev&&missing){const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(metadata,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}}catch{}
   const failure=Error('Não foi possível excluir toda a reunião. O registro foi mantido para tentar novamente; alguns arquivos podem já ter sido removidos.');failure.cause=error;throw failure;
  }
  l.store.sessions.delete(id);for(const [key,p]of l.plans)if(p.sessions.some(s=>s.id===id))l.plans.delete(key);
  return {removeMeeting:true,files,bytes,sessionCount:1,ids:[id],transcripts:true};
 }
}
module.exports={MeetingRemoval};
