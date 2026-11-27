import {timestamp} from './phrases.mjs';

export function mountReaderComments(document, api, current, changed, jump) {
  const $ = id => document.getElementById(id);
  const menu = $('reader-selection-menu'), editor = $('reader-comment-popover'), list = $('reader-comment-list');
  if (!menu || typeof menu.showPopover !== 'function') return {render(){},decorate(){},decorateSummary(){}};
  const text = $('reader-comment-text'), state = $('reader-comment-state'), save = $('reader-comment-save');
  const remove = $('reader-comment-remove'), counter = $('reader-comment-count');
  let selected, draft, pointer, saving = false;

  function show(popover, anchor) {
    popover.showPopover();
    const width = popover.offsetWidth, height = popover.offsetHeight;
    popover.style.left = Math.max(10, Math.min(anchor.left, window.innerWidth - width - 10)) + 'px';
    popover.style.top = Math.max(10, Math.min(anchor.bottom + 8, window.innerHeight - height - 10)) + 'px';
  }
  const selectable = '.transcript-text,.summary-annotation-text';
  const spanAt = node => (node?.nodeType === 1 ? node : node?.parentElement)?.closest(selectable);

  function chooseText() {
    if (document.querySelector('.inline-word-editor')) return;
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed || editor.matches(':popover-open')) return;
    const range = selection.getRangeAt(0), start = spanAt(range.startContainer), end = spanAt(range.endContainer);
    if (!start || !end || !range.toString().trim()) return;
    const summaryId=start.dataset.summaryId;
    if(summaryId!==end.dataset.summaryId)return;
    const anchor = range.getBoundingClientRect(), data = current();
    if (!data) return;
    selected = {quote:range.toString(), anchor, id:data.id, revision:data.revision};
    function offset(node, container, at) {
      const prefix = document.createRange();
      prefix.selectNodeContents(node);
      prefix.setEnd(container,at);
      return Number(node.dataset.textStart||0) + prefix.toString().length;
    }
    const spans=[...document.querySelectorAll(summaryId?'.summary-annotation-text':'.transcript-text')].filter(node=>range.intersectsNode(node));
    const ranges=[];
    for(const node of spans){
      const segmentId=node.dataset.segmentId, previous=ranges.at(-1);
      const base=Number(node.dataset.textStart||0);
      const from=node===start?offset(node,range.startContainer,range.startOffset):base;
      const to=node===end?offset(node,range.endContainer,range.endOffset):base+node.textContent.length;
      if(to<=from)continue;
      if(summaryId)ranges.push({blockId:Number(node.dataset.summaryBlock),start:from,end:to});
      else if(previous?.segmentId===segmentId)previous.end=to;
      else ranges.push({segmentId,start:from,end:to});
    }
    if(ranges.length&&ranges.length<=32)selected.change=summaryId?
      {type:'add',kind:'summary',summaryId,ranges}:{type:'add',ranges};
    const comment = $('reader-selection-comment');
    comment.disabled = !selected.change || !api.comment || api.readOnly === true || selected.quote.length > 2000;
    comment.title = selected.change ? '' : 'Selecione até 32 trechos para comentar';
    show(menu,anchor);
  }
  document.addEventListener('pointerdown', event => {
    pointer=event.target.closest?.(selectable)&&!event.target.closest('.reader-annotation')?
      {x:event.clientX,y:event.clientY}:null;
  });
  document.addEventListener('pointerup', event => {
    const origin=pointer;pointer=null;
    if(origin&&Math.hypot(event.clientX-origin.x,event.clientY-origin.y)>2)requestAnimationFrame(chooseText);
  });
  document.addEventListener('keyup', event => {
    if (event.shiftKey && event.key.startsWith('Arrow')) chooseText();
  });
  $('reader-selection-copy').onclick = async () => {
    if (!selected) return;
    try { await navigator.clipboard.writeText(selected.quote); }
    catch { document.execCommand('copy'); }
    menu.hidePopover();
  };
  function openEditor(item, anchor) {
    const data = current();
    if (!data || saving) return;
    draft = item;
    $('reader-comment-quote').textContent = item.quote;
    text.value = item.text || '';
    text.readOnly = Boolean(api.readOnly);
    save.hidden = Boolean(api.readOnly);
    remove.hidden = !item.annotationId || Boolean(api.readOnly);
    state.hidden = true;
    show(editor,anchor);
    text.focus();
  }
  $('reader-selection-comment').onclick = () => {
    if (!selected?.change || current()?.id !== selected.id) return;
    menu.hidePopover();
    openEditor(selected,selected.anchor);
    window.getSelection()?.removeAllRanges();
  };
  $('reader-comment-cancel').onclick = () => editor.hidePopover();

  async function submit(deleting) {
    if (!draft || saving || api.readOnly) return;
    const {id,revision,annotationId,change} = draft;
    if (current()?.id !== id) return;
    saving = save.disabled = remove.disabled = true;
    state.hidden = true;
    try {
      const payload = annotationId ? {type:deleting?'remove':'edit',id:annotationId,text:text.value} : {...change,text:text.value};
      const items = await api.comment(id,revision,payload);
      if (current()?.id === id) {
        editor.hidePopover();
        changed(items);
      }
    } catch (error) { state.textContent = error.message; state.hidden = false; }
    finally { saving = save.disabled = remove.disabled = false; }
  }
  editor.onsubmit = event => { event.preventDefault(); return submit(false); };
  remove.onclick = () => submit(true);
  function showItem(item, anchor) {
    const data = current();
    if (!data) return;
    openEditor({id:data.id,revision:data.revision,quote:item.quote,text:item.text,annotationId:item.id},anchor);
  }

  function decorateText(node, value, items, badgeTarget=node) {
    const boundaries = [...new Set([0,value.length,...items.flatMap(item => [item.from,item.to])])].sort((a,b)=>a-b);
    for (let i=1;i<boundaries.length;i++) {
      const a=boundaries[i-1],b=boundaries[i],part=value.slice(a,b);
      if (items.some(item=>item.from<=a&&item.to>=b)) {
        const mark=document.createElement('mark');mark.textContent=part;node.append(mark);
      } else node.append(document.createTextNode(part));
      for (const {item} of items.filter(item=>item.badgeAt===b)) {
        const badge=document.createElement('button');
        badge.type='button';badge.className='reader-annotation';
        badge.dataset.annotationId=item.id;badge.dataset.number=String(item.number);
        badge.title='Abrir anotação '+item.number;badge.setAttribute('aria-label',badge.title);
        badge.onclick=event=>{event.stopPropagation();showItem(item,badge.getBoundingClientRect());};
        badge.onkeydown=event=>event.stopPropagation();
        badgeTarget.append(badge);
      }
    }
  }

  function locate(item) {
    if(item.kind==='summary'){
      const analysis=$('openai-summary');
      if(analysis.hidden)return counter;
      analysis.open=true;
      const marker=analysis.querySelector('[data-annotation-id="'+item.id+'"]');
      (marker||analysis).scrollIntoView({block:'center'});
      return marker||analysis;
    }
    jump(item.timeMs,item.segmentId);
    return document.querySelector('[data-annotation-id="'+item.id+'"]')||counter;
  }

  return {
    render(data) {
      const pending = (data?.comments || []).filter(item => !item.sent);
      counter.hidden = pending.length === 0;
      counter.textContent = pending.length === 1 ? '1 anotação' : pending.length + ' anotações';
      list.replaceChildren();
      for (const item of pending) {
        const row = document.createElement('button');
        row.type = 'button';
        const heading = document.createElement('strong'), quote = document.createElement('span');
        heading.textContent = item.number + ' · ' + (item.kind==='summary'?'Análise':timestamp(item.timeMs));
        quote.textContent = item.quote;
        row.append(heading,quote);
        row.title = 'Ir ao trecho e abrir anotação ' + item.number;
        row.onclick = () => {
          list.hidePopover();
          showItem(item,locate(item).getBoundingClientRect());
        };
        list.append(row);
      }
    },
    decorate(node, phrase) {
      const start = phrase.textStart, value = phrase.text;
      const data = current(), source = data?.segments[phrase.segmentIndex];
      const items = (data?.comments || []).flatMap(item => {
        const anchors=item.anchors||[item];
        return anchors.flatMap((anchor,index)=>anchor.segmentId===phrase.segmentId&&anchor.start<start+value.length&&anchor.end>start&&
          source?.text.slice(anchor.start,anchor.end)===anchor.quote?
          [{item,from:Math.max(0,anchor.start-start),to:Math.min(value.length,anchor.end-start),badgeAt:index===anchors.length-1?anchor.end-start:-1}]:[]);
      });
      if (!items.length) return;
      node.replaceChildren();
      decorateText(node,value,items);
    },
    decorateSummary(node,block,summaryId) {
      node.classList.add('summary-annotation-text');
      node.dataset.summaryId=summaryId;
      node.dataset.summaryBlock=String(block.id);
      const ranges=(current()?.comments||[]).flatMap(item=>{
        if(item.kind!=='summary'||item.summaryId!==summaryId)return [];
        const anchors=item.anchors||[item];
        return anchors.flatMap((anchor,index)=>anchor.blockId===block.id&&block.text.slice(anchor.start,anchor.end)===anchor.quote?
          [{item,start:anchor.start,end:anchor.end,last:index===anchors.length-1}]:[]);
      });
      if(!ranges.length)return;
      return (target,token,offset)=>{
        const end=offset+token.text.length;
        const visible=ranges.filter(range=>range.start<end&&range.end>offset).map(range=>({
          item:range.item,from:Math.max(0,range.start-offset),to:Math.min(token.text.length,range.end-offset),
          badgeAt:range.last?range.end-offset:-1
        }));
        if(!visible.length)return false;
        decorateText(target,token.text,visible,token.tag==='button'?node:target);
        return true;
      };
    }
  };
}
