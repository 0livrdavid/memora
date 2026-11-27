import {localDay} from './history-calendar.mjs';

const $=id=>document.getElementById(id);
const api=window.memora;
const number=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1});
const categories=['engine','audio','images','transcripts','other'];
const diskSegments=[...$('disk-bar').children];
const sampleInterval=3000;
const ramWindow=120000;
const points=[];
let firstSampleAt;
let measuring=false;
let cleanupPending=false;
let cleanupPlan=null;

function bytes(value) {
  const units=['B','KB','MB','GB','TB'];
  const unit=units.findIndex((_,index)=>value<1000**(index+1));
  const index=unit===-1?units.length-1:unit;
  return `${number.format(value/1000**index)} ${units[index]}`;
}

function message(id,text='',isError=false) {
  const element=$(id);
  element.textContent=text;
  element.toggleAttribute('data-error',isError);
}

function errorText(error) {
  return String(error?.message||error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
}

async function refreshDisk() {
  const button=$('disk-refresh');
  if(button.disabled)return;
  button.disabled=true;
  message('disk-state');
  try {
    const result=await api.storage();
    const total=categories.reduce((sum,key)=>sum+result.usage[key],0);
    $('disk-total').textContent=bytes(total);
    let start=0;
    categories.forEach((category,index)=>{
      const value=result.usage[category];
      $('disk-'+category).textContent=bytes(value);
      const width=total?100*value/total:0;
      diskSegments[index].setAttribute('x',start);
      diskSegments[index].setAttribute('width',width);
      start+=width;
    });
    $('storage-recoverable').textContent=result.total
      ? `Até ${bytes(result.recoverableBytes)} podem ser liberados no total.`
      : 'Nenhum arquivo elegível para limpeza.';
  } catch(error) {
    message('disk-state',`Falha ao atualizar o espaço em disco. ${errorText(error)}`,true);
    $('storage-recoverable').textContent='Atualize a medição de disco para ver o espaço recuperável.';
  } finally {
    button.disabled=false;
  }
}

function drawRam(now) {
  const highest=Math.max(0,...points.map(point=>point.ram??0));
  const idealTick=Math.max(highest/2,100e6);
  const magnitude=10**Math.floor(Math.log10(idealTick));
  const step=[1,2,2.5,5,10].find(value=>value*magnitude>=idealTick)*magnitude;
  const ceiling=2*step;
  $('ram-max').textContent=bytes(ceiling);
  $('ram-mid').textContent=bytes(step);
  const seconds=Math.min(120,Math.max(10,Math.ceil((now-firstSampleAt)/1000)));
  const windowMs=seconds*1000;
  const minutes=Math.floor(seconds/60);
  const remaining=seconds%60;
  const windowLabel=[minutes&&`${minutes} min`,remaining&&`${remaining} s`].filter(Boolean).join(' ');
  $('ram-start').textContent=windowLabel+' atrás';

  for(const [key,id] of [['ram','ram-total-line'],['modelRam','ram-models-line']]){
    let path='';
    let previous=null;
    for(const point of points){
      if(point[key]==null){
        previous=null;
        continue;
      }
      const x=100*(1-(now-point.at)/windowMs);
      const y=100*(1-point[key]/ceiling);
      path+=previous&&point.at-previous.at<=2*sampleInterval
        ? `L${x.toFixed(2)} ${y.toFixed(2)}`
        : `M${x.toFixed(2)} ${y.toFixed(2)}h-.001`;
      previous=point;
    }
    $(id).setAttribute('d',path);
  }
}

async function sampleRam() {
  if(document.hidden||measuring)return;
  measuring=true;
  let now;
  try {
    const sample=await api.memory();
    now=performance.now();
    points.push({at:now,ram:sample.ram,modelRam:sample.modelRam});
    $('ram-total').textContent=bytes(sample.ram);
    $('ram-caption').textContent=sample.partial?'em uso agora · medição parcial':'em uso agora';
    $('ram-total-label').textContent=bytes(sample.ram);
    $('ram-models-label').textContent=sample.modelRam==null?'Indisponível':bytes(sample.modelRam);
    message('ram-state');
  } catch {
    now=performance.now();
    points.push({at:now});
    $('ram-caption').textContent='última medição';
    message('ram-state','RAM indisponível no momento. Tentando novamente…');
  } finally {
    firstSampleAt??=now;
    while(points.length&&points[0].at<now-ramWindow)points.shift();
    drawRam(now);
    measuring=false;
  }
}

function clearPlan() {
  cleanupPlan=null;
  $('cleanup-review').hidden=true;
}

function cleanupControls() {
  for(const id of ['cleanup-date','cleanup-mode','cleanup-preview','cleanup-cancel']){
    $(id).disabled=cleanupPending;
  }
  $('cleanup-apply').disabled=cleanupPending||!cleanupPlan?.fileCount;
}

async function runCleanup(action) {
  if(cleanupPending)return;
  cleanupPending=true;
  cleanupControls();
  message('cleanup-state');
  try {
    await action();
  } catch(error) {
    message('cleanup-state',errorText(error),true);
  } finally {
    cleanupPending=false;
    cleanupControls();
  }
}

$('cleanup-date').value=localDay(new Date());
for(const id of ['cleanup-date','cleanup-mode']){
  $(id).onchange=()=>{
    clearPlan();
    message('cleanup-state');
  };
}
$('cleanup-form').onsubmit=event=>{
  event.preventDefault();
  void runCleanup(async()=>{
    clearPlan();
    const mode=$('cleanup-mode').value;
    const plan=await api.cleanupPreview({
      date:$('cleanup-date').value,
      audio:mode==='all'||mode==='audio'||mode==='audio-images',
      transcripts:mode==='all',
      images:mode==='all'||mode==='images'||mode==='audio-images'
    });
    cleanupPlan=plan;
    $('cleanup-summary').textContent=plan.fileCount
      ? `${plan.fileCount} arquivo(s) em ${plan.sessionCount} reunião(ões) · ${bytes(plan.bytes)} em arquivos${plan.images?` · ${plan.imageCount} imagem(ns)`:''}`
      : 'Nenhum arquivo corresponde aos filtros.';
    const skipped=[];
    if(plan.protectedCount)skipped.push(`${plan.protectedCount} sessão(ões) em uso preservada(s).`);
    if(plan.unwritableCount)skipped.push(`${plan.unwritableCount} arquivo(s) sem permissão de escrita.`);
    const types=[plan.audio&&'áudios',plan.images&&'imagens',plan.transcripts&&'transcrições'].filter(Boolean);
    const selectedTypes=new Intl.ListFormat('pt-BR').format(types);
    $('cleanup-detail').textContent=[
      plan.fileCount?`Excluir ${selectedTypes}. Estimativa de liberação: ${bytes(plan.recoverableBytes)}. ${plan.estimateNote}`:'',
      ...skipped
    ].filter(Boolean).join(' ');
    $('cleanup-review').hidden=false;
    if(plan.fileCount)message('cleanup-state','A exclusão exige confirmação na próxima etapa.');
  }).then(()=>{
    if(cleanupPlan)$('cleanup-cancel').focus();
    else $('cleanup-preview').focus();
  });
};
$('cleanup-cancel').onclick=()=>{
  clearPlan();
  message('cleanup-state');
  $('cleanup-preview').focus();
};
$('cleanup-apply').onclick=()=>{
  const plan=cleanupPlan;
  if(!plan?.fileCount)return;
  void runCleanup(async()=>{
    clearPlan();
    const result=await api.cleanupApply(plan.token);
    message('cleanup-state',result.cancelled
      ? 'Limpeza cancelada.'
      : `${result.files} arquivo(s) removido(s) · ${bytes(result.bytes)} em arquivos.`);
    if(!result.cancelled){
      document.querySelector('[data-view="reader"]').disabled=!result.readerAvailable;
      await refreshDisk();
    }
  }).then(()=>$('cleanup-preview').focus());
};

$('disk-refresh').onclick=()=>void refreshDisk();
$('window-close').onclick=()=>api.close();
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!cleanupPending){
    event.preventDefault();
    if(cleanupPlan)$('cleanup-cancel').click();
    else api.close();
  }
});
document.addEventListener('visibilitychange',()=>void sampleRam());
const ramTimer=setInterval(()=>void sampleRam(),sampleInterval);
window.addEventListener('beforeunload',()=>clearInterval(ramTimer));

await Promise.all([refreshDisk(),sampleRam()]);
window.workspaceReady=true;
