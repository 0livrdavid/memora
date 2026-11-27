// Bounded PCM16 memory only. No device, storage, IPC, or transcription APIs.
export class RetroBuffer {
 constructor({rate=16000,seconds=120,tailSeconds=30}={}){if(!Number.isInteger(rate)||rate<1||!Number.isInteger(seconds)||seconds<=0||seconds>300)throw Error('Duração do buffer inválida.');this.rate=rate;this.limit=rate*seconds;this.tailLimit=rate*tailSeconds;this.entries=[];this.frames=0;this.tail=[];this.tailFrames=0;this.frozen=null;}
 push(channels){
  const keys=Object.keys(channels),frames=channels[keys[0]]?.byteLength/2;
  if(!keys.length||!Number.isInteger(frames)||frames<1||keys.some(k=>!(channels[k] instanceof Uint8Array)||channels[k].byteLength!==frames*2))throw Error('Bloco retroativo inválido.');
  const entry={frames,channels};
  if(this.frozen){if(this.tailFrames+frames>this.tailLimit)throw Error('Preparação demorou demais. O trecho retroativo foi descartado.');this.tail.push(entry);this.tailFrames+=frames;return;}
  this.entries.push(entry);this.frames+=frames;
  this.trim();
 }
 trim(){while(this.frames>this.limit){const first=this.entries[0],drop=Math.min(first.frames,this.frames-this.limit);if(drop===first.frames){this.entries.shift();this.wipe([first]);}else{first.channels=Object.fromEntries(Object.entries(first.channels).map(([k,v])=>{const next=v.slice(drop*2);v.fill(0);return [k,next];}));first.frames-=drop;}this.frames-=drop;}
 }
 resize(seconds){if(!Number.isInteger(seconds)||seconds<=0||seconds>300)throw Error('Duração do buffer inválida.');if(this.frozen)throw Error('Aguarde a preparação terminar.');this.limit=this.rate*seconds;this.trim();}
 freeze(includeHistory){if(this.frozen)throw Error('Transição já em andamento.');this.frozen=includeHistory?this.entries.splice(0):[];if(!includeHistory)this.wipe(this.entries.splice(0));const frames=includeHistory?this.frames:0;this.frames=0;return frames;}
 take(){if(!this.frozen)throw Error('Transição não preparada.');const entries=[...this.frozen,...this.tail];this.frozen=null;this.tail=[];this.tailFrames=0;return entries;}
 wipe(entries){for(const entry of entries)for(const value of Object.values(entry.channels))value.fill(0);}
 clear(){this.wipe([...this.entries,...(this.frozen||[]),...this.tail]);this.entries=[];this.frames=0;this.frozen=null;this.tail=[];this.tailFrames=0;}
 get availableMs(){return this.frames/this.rate*1000;}
}
