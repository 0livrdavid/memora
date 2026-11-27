const api=window.memoraNavigation;
if(api){const state=await window.memora.info();for(const button of document.querySelectorAll('.main-tabs button')){const view=button.dataset.view;if(view===state.currentView)button.setAttribute('aria-current','page');const unavailable=api.readOnly&&['settings','storage'].includes(view);button.disabled=unavailable||view==='reader'&&(state.currentView==='history'||!state.readerAvailable);if(unavailable)button.title='Disponível no aplicativo do Mac';button.onclick=()=>{if(view!==state.currentView)api.open(view);};}}
window.mainNavigationReady=true;
