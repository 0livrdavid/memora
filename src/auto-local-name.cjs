// A configured channel default is a display name, never biometric confirmation.
function ambiguous(segment){
 if(typeof segment.speakerId!=='string'||!segment.speakerId||/(?:unknown|uncertain)/i.test(segment.speakerId)||segment.uncertain||segment.alternatives?.length>1)return true;
 const identity=segment.identity||{},origin=segment.origin||{},reference=origin.reference?.state;
 if(identity.uncertain||identity.acousticUncertainty||identity.sourceScoped===false||origin.echoRisk||['reference-dominant','reference-component'].includes(reference))return true;
 if(identity.version===2)return identity.evidence!=='channel-diarization'&&identity.evidence!=='user-confirmed';
 return Boolean(origin.energyAmbiguous||origin.confidence==='uncertain'||origin.overlap);
}
function applyLocalName(data,{userName='',rawSegments=[],names={},namesValid=true}={}){
 if(typeof userName!=='string'||!userName.trim()||userName.trim().length>100||/[\x00-\x1f]/.test(userName)||!namesValid)return data;
 const rawMic=rawSegments.filter(s=>s.source==='microphone'),mic=data.segments.filter(s=>s.source==='microphone');
 const rawClear=rawMic.filter(s=>!ambiguous(s)),clear=mic.filter(s=>!ambiguous(s));
 const rawIds=new Set(rawClear.map(s=>s.speakerId)),ids=new Set(clear.map(s=>s.speakerId));
 if(rawIds.size!==1||ids.size!==1)return data;
 const id=clear[0].speakerId;if(!rawIds.has(id)||data.segments.some(s=>s.source!=='microphone'&&s.speakerId===id)||rawSegments.some(s=>s.source!=='microphone'&&s.speakerId===id))return data;
 const speaker=data.speakers.find(s=>s.id===id);
 if(!speaker||speaker.manual||speaker.self||Object.hasOwn(names,id)||speaker.source&&speaker.source!=='microphone')return data;
 // Older results need explicit microphone group metadata or source-scoped v2 evidence.
 if(speaker.source!=='microphone'&&!rawClear.every(s=>s.identity?.version===2&&s.identity.sourceScoped===true))return data;
 speaker.name=userName.trim();speaker.autoNamed=true;speaker.nameOrigin='microphone-default';
 // Display-only resolution: keep source, IDs, uncertainty and identity untouched.
 // An ambiguous segment in the same group must not inherit its resolved name.
 for(const segment of mic.filter(s=>s.speakerId===id)){
  segment.speakerName=ambiguous(segment)?'Microfone · incerto':speaker.name;
  segment.nameOrigin=ambiguous(segment)?'uncertain':'microphone-default';
 }
 return data;
}
module.exports={applyLocalName,ambiguous};
