const byId = id => document.getElementById(id);
const main = document.querySelector('main');
const heading = document.querySelector('.reader-heading');
const top = document.createElement('section');
top.className = 'reader-top';
top.setAttribute('aria-label', 'Reunião');
document.querySelector('.reader-identity').append(byId('reader-info'));
top.append(heading, ...['reader-limits-popover','reader-rename-form','reader-rename-state','reader-retranscribe-state'].map(byId));

const shell = document.createElement('div');
shell.className = 'reader-shell review-collapsed';
main.before(top,shell);
const rail = document.createElement('aside');
rail.className = 'reader-sidebar-rail reader-chat-rail';
rail.setAttribute('aria-label','Chat');
const chatToggle = byId('reader-chat-toggle'), chat = byId('reader-ai');
rail.append(chatToggle);
shell.append(rail,chat,main);

const dock = document.createElement('aside');
dock.className = 'reader-review';
dock.id = 'reader-review-dock';
dock.setAttribute('aria-label','Detalhes da reunião');
const bar = document.createElement('div');
bar.className = 'review-heading';
const title = document.createElement('h2');
title.textContent = 'Detalhes';
const collapse = document.createElement('button');
collapse.type = 'button'; collapse.className = 'reader-icon'; collapse.textContent = '×';
collapse.title = 'Recolher detalhes';
collapse.setAttribute('aria-label',collapse.title);
bar.append(title,collapse);

const tabs = document.createElement('div');
tabs.className = 'review-tabs';
tabs.setAttribute('role','tablist');
tabs.setAttribute('aria-label','Detalhes');
const panels = document.createElement('div');
panels.className = 'review-panels';
const images = document.createElement('div');
images.id = 'review-images';
const definitions = [['speakers','Falantes',byId('speaker-settings')],['moments','Momentos',byId('marker-settings')],['images','Imagens',images]];
const buttons = definitions.map(([id,label,node],index) => {
 const tab = document.createElement('button'), panel = document.createElement('div');
 tab.type = 'button'; tab.id = 'review-tab-'+id; tab.textContent = label;
 tab.setAttribute('role','tab');
 panel.id = 'review-panel-'+id; panel.setAttribute('role','tabpanel');
 panel.setAttribute('aria-labelledby',tab.id); tab.setAttribute('aria-controls',panel.id);
 panel.append(node); panels.append(panel); tabs.append(tab);
 tab.onclick = () => select(index);
 tab.onkeydown = event => {
  const next = {ArrowRight:(index+1)%buttons.length,ArrowLeft:(index+buttons.length-1)%buttons.length,Home:0,End:buttons.length-1}[event.key];
  if(next!==undefined){event.preventDefault();select(next);buttons[next].focus();}
 };
 return tab;
});
function select(index){
 for(const [i,tab] of buttons.entries()){
  const active = i===index, node = definitions[i][2];
  tab.setAttribute('aria-selected',String(active)); tab.tabIndex = active?0:-1;
  panels.children[i].hidden = !active;
  if(active&&node.tagName==='DETAILS')node.open = true;
 }
}
const detailsRail = byId('reader-details-rail'), detailsToggle = byId('reader-details');
dock.append(bar,tabs,panels); shell.append(detailsRail,dock);
select(0);
const compact = matchMedia('(max-width: 800px)');
let lastOpened = dock;
function detailsVisible(value,focus=false){
 if(value&&compact.matches)chatVisible(false);
 if(value)lastOpened=dock;
 dock.hidden=!value;
 detailsRail.hidden=value;
 shell.classList.toggle('review-collapsed',!value);
 detailsToggle.setAttribute('aria-expanded',String(value));
 if(focus)(value?collapse:detailsToggle).focus();
}
function chatVisible(value,focus=false){
 if(value&&compact.matches)detailsVisible(false);
 if(value)lastOpened=chat;
 chat.hidden=!value; rail.hidden=value;
 shell.classList.toggle('chat-open',value);
 chatToggle.setAttribute('aria-expanded',String(value));
 if(focus)(value?byId('reader-chat-close'):chatToggle).focus();
}
collapse.onclick=()=>detailsVisible(false,true);
detailsToggle.onclick=()=>detailsVisible(true,true);
chatToggle.onclick=()=>chatVisible(true,true);
byId('reader-chat-close').onclick=()=>chatVisible(false,true);
document.addEventListener('reader:skeleton',()=>{detailsVisible(false);chatVisible(false);});
document.addEventListener('reader:chat-open',()=>chatVisible(true,true));
detailsVisible(false);
compact.addEventListener('change',()=>{
 if(!compact.matches||chat.hidden||dock.hidden)return;
 if(lastOpened===chat)detailsVisible(false);
 else chatVisible(false);
});

const footer=document.createElement('footer');
footer.className='reader-footer';
footer.append(byId('playback'));shell.after(footer);

const maxSidebarWidth=560;
const sizeLimits=getComputedStyle(shell);
const centerMinimum=Number.parseInt(sizeLimits.getPropertyValue('--reader-center-min'),10);
function mountSidebarResize(panel,side,name,otherWidth,direction){
 const handle=document.createElement('div');
 handle.className='reader-sidebar-resize';
 handle.tabIndex=0;
 handle.title='Redimensionar '+name;
 handle.setAttribute('role','separator');
 handle.setAttribute('aria-label',handle.title);
 handle.setAttribute('aria-orientation','vertical');
 handle.setAttribute('aria-controls',panel.id);
 panel.prepend(handle);

 const property='--reader-'+side+'-size',key='memora-reader-'+side+'-width';
 const minimum=Number.parseInt(sizeLimits.getPropertyValue('--reader-'+side+'-min'),10);
 try{
  const saved=Number(localStorage.getItem(key));
  if(saved>=minimum&&saved<=maxSidebarWidth)shell.style.setProperty(property,`${saved}px`);
 }catch{}

 function bounds(){
  const available=compact.matches?shell.clientWidth*.85:shell.clientWidth-otherWidth()-centerMinimum;
  const max=Math.max(0,Math.min(maxSidebarWidth,Math.floor(available)));
  return {min:Math.min(minimum,max),max};
 }
 function accessibility(){
  if(panel.hidden)return;
  const {min,max}=bounds();
  handle.setAttribute('aria-valuemin',String(min));
  handle.setAttribute('aria-valuemax',String(max));
  handle.setAttribute('aria-valuenow',String(panel.offsetWidth));
  handle.setAttribute('aria-valuetext',panel.offsetWidth+' pixels');
 }
 function resize(value){
  const {min,max}=bounds();
  const next=Math.max(min,Math.min(max,Math.round(value)));
  if(next===panel.offsetWidth)return false;
  shell.style.setProperty(property,`${next}px`);
  accessibility();
  return true;
 }
 function save(){
  try{localStorage.setItem(key,String(panel.offsetWidth));}catch{}
 }

 let drag;
 handle.onpointerdown=event=>{
  if(!event.isPrimary||event.button!==0)return;
  handle.focus({preventScroll:true});
  handle.setPointerCapture(event.pointerId);
  drag={id:event.pointerId,x:event.clientX,width:panel.offsetWidth,previous:shell.style.getPropertyValue(property)};
  shell.classList.add('resizing-sidebar');
  handle.classList.add('is-dragging');
  event.preventDefault();
 };
 handle.onpointermove=event=>{
  if(event.pointerId===drag?.id)resize(drag.width+direction*(event.clientX-drag.x));
 };
 function endDrag(event,cancelled=false){
  if(event.pointerId!==drag?.id)return;
  if(cancelled||panel.offsetWidth===drag.width)shell.style.setProperty(property,drag.previous);
  else save();
  drag=null;
  shell.classList.remove('resizing-sidebar');
  handle.classList.remove('is-dragging');
  accessibility();
 }
 handle.onpointerup=endDrag;
 handle.onpointercancel=event=>endDrag(event,true);
 handle.onlostpointercapture=event=>endDrag(event,true);
 handle.onkeydown=event=>{
  const {min,max}=bounds();
  const width=panel.offsetWidth,step=event.shiftKey?40:10;
  const next={ArrowLeft:width-direction*step,ArrowRight:width+direction*step,Home:min,End:max}[event.key];
  if(next===undefined)return;
  event.preventDefault();
  if(resize(next))save();
 };

 return accessibility;
}
const chatWidth=mountSidebarResize(chat,'chat','chat',()=>dock.hidden?detailsRail.offsetWidth:dock.offsetWidth,1);
const detailsWidth=mountSidebarResize(dock,'details','detalhes',()=>chat.hidden?rail.offsetWidth:chat.offsetWidth,-1);
const resizeObserver=new ResizeObserver(()=>{chatWidth();detailsWidth();});
resizeObserver.observe(shell);resizeObserver.observe(chat);resizeObserver.observe(dock);
