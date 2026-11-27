// Presentation only: move existing controls without replacing nodes or their handlers.
const page=document.getElementById('settings-page');
if(new URLSearchParams(location.search).get('view')==='settings'&&page){
 const cards=[...page.querySelectorAll('.settings-grid > .settings-card')];
 const shell=document.createElement('div');shell.className='settings-shell';
 const sidebar=document.createElement('aside');sidebar.className='settings-sidebar';
 const caption=document.createElement('p');caption.className='settings-caption';caption.textContent='CONFIGURAÇÕES';
 const tabs=document.createElement('div');tabs.className='settings-tabs';tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Seções de configurações');tabs.setAttribute('aria-orientation','vertical');sidebar.append(caption,tabs);
 const content=document.createElement('div');content.className='settings-content';shell.append(sidebar,content);
 const sections=[['audio','Áudio'],['recording','Gravação','Buffer, identidade e avisos'],['images','Imagens','Janela e captura manual'],['openai','OpenAI'],['shortcuts','Acessibilidade']];
 const panels=new Map();
 const icons={audio:'◉',recording:'●',images:'▧',openai:'✦',shortcuts:'⌘'};
 for(const [id,label,description]of sections){
  const button=document.createElement('button');button.type='button';button.id='settings-tab-'+id;button.dataset.settingsTab=id;button.setAttribute('role','tab');button.setAttribute('aria-controls','settings-panel-'+id);const icon=document.createElement('span');icon.className='settings-nav-icon';icon.setAttribute('aria-hidden','true');icon.textContent=icons[id];const name=document.createElement('span');name.textContent=label;button.append(icon,name);tabs.append(button);
  const panel=document.createElement('section');panel.id='settings-panel-'+id;panel.className='settings-panel';panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);panel.tabIndex=0;
  const heading=document.createElement('div');heading.className='settings-panel-heading';const title=document.createElement('h1');title.textContent=label;heading.append(title);
  if(description){const hint=document.createElement('p');hint.textContent=description;heading.append(hint);}
  const body=document.createElement('div');body.className='settings-panel-body';body.tabIndex=0;body.setAttribute('aria-label','Opções de '+label);panel.append(heading,body);
  const actions=document.createElement('div');actions.className='settings-panel-actions';
  if(id!=='audio'&&id!=='shortcuts'){
   const saveNote=document.createElement('p');saveNote.className='settings-save-note';saveNote.textContent=id==='openai'?'Salve para aplicar as opções de modelos.':'Seleções são aplicadas ao alterar. Campos com Salvar precisam de confirmação.';actions.append(saveNote);panel.append(actions);
  }
  content.append(panel);panels.set(id,{button,panel,body,actions});
 }
 page.append(shell);
 const add=(id,node)=>panels.get(id).body.append(node);
 add('audio',cards[0]);add('recording',cards[1]);add('images',cards[2]);add('openai',document.getElementById('openai-usage'));add('openai',cards[3]);add('shortcuts',cards[4]);
 // These forms are recording preferences, not keyboard shortcuts.
 for(const id of ['user-name-form','speech-warning-form']){const form=document.getElementById(id);form.classList.add('settings-form-card');add('recording',form);}
 const cloudActions=panels.get('openai').actions;cloudActions.classList.add('openai-settings-actions');cloudActions.hidden=false;cloudActions.querySelector('.settings-save-note').remove();const cancel=document.createElement('button');cancel.id='openai-settings-cancel';cancel.type='button';cancel.textContent='Cancelar alterações';cancel.onclick=()=>document.dispatchEvent(new CustomEvent('memora:settings-cancel',{detail:{section:'openai'}}));const cloudSave=document.getElementById('openai-settings-save');cloudActions.append(document.getElementById('openai-settings-state'),cancel,cloudSave);
 for(const card of cards){const title=card.querySelector('h1');if(title){const h=document.createElement('h2');h.textContent=title.textContent;title.replaceWith(h);}}
 for(const id of ['audio','openai','shortcuts'])panels.get(id).body.querySelector('.settings-card > h2').classList.add('sr-only');
 // Empty legacy wrappers are removed only after every existing control has moved.
 page.replaceChildren(shell);
 let selected='audio';try{const saved=sessionStorage.getItem('memora-settings-section');if(panels.has(saved))selected=saved;}catch{}
 function select(id,focus=false){
  selected=id;for(const [key,{button,panel}]of panels){const active=key===id;button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;panel.hidden=!active;}
  shell.dataset.section=id;
  try{sessionStorage.setItem('memora-settings-section',id);}catch{}
  if(focus)panels.get(id).button.focus();
 }
 for(const [id,{button}]of panels){button.onclick=()=>select(id);button.onkeydown=e=>{const keys=sections.map(x=>x[0]);let index=keys.indexOf(id);if(e.key==='ArrowDown')index=(index+1)%keys.length;else if(e.key==='ArrowUp')index=(index+keys.length-1)%keys.length;else if(e.key==='Home')index=0;else if(e.key==='End')index=keys.length-1;else return;e.preventDefault();select(keys[index],true);};}
 select(selected);
}
