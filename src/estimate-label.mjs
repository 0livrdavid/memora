export function estimateLabel(estimate){
 const {lowMs,highMs}=estimate||{};
 if(!estimate?.available||!Number.isFinite(lowMs)||!Number.isFinite(highMs)||lowMs<0||highMs<=0||highMs<lowMs)return 'Estimativa indisponível';
 // Presentation only: the estimator currently returns bounds, not a central value.
 const centralMs=lowMs+(highMs-lowMs)/2;
 return `Estimativa: ${Math.max(1,Math.round(centralMs/60000))} min`;
}
export function processingTimeLabel(processing,now=Date.now()){
 const estimate=estimateLabel(processing?.estimate);
 const elapsed=Number.isFinite(processing?.analysisStartedAt)&&processing.analysisStartedAt>0&&Number.isFinite(now)?Math.max(0,now-processing.analysisStartedAt):Number.isFinite(processing?.elapsedMs)&&processing.elapsedMs>=0?processing.elapsedMs:null;
 if(elapsed===null)return estimate;
 const seconds=Math.floor(elapsed/1000),minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60);
 const duration=hours?`${hours} h ${minutes%60} min ${seconds%60} s`:minutes?`${minutes} min ${seconds%60} s`:`${seconds} s`;
 const clock=`Tempo decorrido: ${duration}`;
 return estimate==='Estimativa indisponível'?clock:estimate+' · '+clock;
}
