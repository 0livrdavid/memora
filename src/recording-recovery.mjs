// Keep a recording's PCM graph and timeline alive while individual sources change.
// The worklet emits zeroes for a disconnected input; reconnect never starts a session.
export class RecordingRecovery {
  constructor({open,dispose,changed=()=>{},failed=()=>{}}){this.open=open;this.dispose=dispose;this.changed=changed;this.failed=failed;this.entries=new Map();this.flights=new Map();this.closed=false;}
  set(key,entry){if(this.closed){this.dispose(entry);return;}this.entries.set(key,entry);}
  reconnect(key){
    if(this.closed)return Promise.resolve(false);
    if(this.flights.has(key))return this.flights.get(key);
    // Schedule the body so duplicate ended/devicechange callbacks share one flight.
    const flight=Promise.resolve().then(async()=>{
      if(this.closed)return false;
      const old=this.entries.get(key);this.entries.delete(key);
      if(old)await this.dispose(old);
      if(this.closed)return false;
      this.changed(key,'reconnecting');
      let next;
      try{
        next=await this.open(key);
        if(this.closed){await this.dispose(next);return false;}
        this.entries.set(key,next);this.changed(key,'ready',next);return true;
      }catch(error){if(next)await this.dispose(next);if(!this.closed)this.failed(key,error);return false;}
    }).finally(()=>{this.flights.delete(key);});
    this.flights.set(key,flight);return flight;
  }
  async close(){this.closed=true;await Promise.allSettled([...this.flights.values()]);for(const entry of this.entries.values())await this.dispose(entry);this.entries.clear();}
}
export async function boundedStream(open,{timeoutMs=10000}={}){
  let timer,expired=false;
  const pending=Promise.resolve().then(open);
  pending.then(stream=>{if(expired)stream.getTracks().forEach(t=>t.stop());},()=>{});
  try{return await Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(Error('A fonte de áudio não respondeu. Tentando novamente.'));},timeoutMs);})]);}finally{clearTimeout(timer);}
}
export function fallbackMicrophone(devices){
  const inputs=devices.filter(d=>d.kind==='audioinput'&&!/blackhole|sonora|memora|virtual|perssua|loopback/i.test(d.label));
  return inputs.find(d=>d.deviceId==='default')||inputs.find(d=>d.deviceId!=='communications')||null;
}
