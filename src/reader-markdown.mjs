import {timestamp} from './phrases.mjs';

export function summaryMarkdown(summary) {
  const lines = [];
  if (summary.coverage) lines.push(summary.coverage, '');
  for (const [key, heading] of [['decisions', 'Decisões'], ['actions', 'Ações'], ['pending', 'Pendências']]) {
    if (!summary[key]?.length) continue;
    lines.push('### ' + heading);
    for (const item of summary[key]) {
      const people = key === 'actions' ? ' · Responsável: ' + (item.owner || 'não informado') + ' · Prazo: ' + (item.due || 'não informado') : '';
      const links = (item.citations || []).filter(c => Number.isFinite(c.startMs) && c.startMs >= 0)
        .map(c => '[' + timestamp(c.startMs) + '](#t=' + Math.round(c.startMs) + ')');
      lines.push('- ' + (item.text + people).replace(/\s*\n\s*/g, ' ') + (links.length ? ' ' + links.join(' ') : ''));
    }
    lines.push('');
  }
  if (summary.missing?.length) lines.push('### Não informado', ...summary.missing.map(text => '- ' + text.replace(/\s*\n\s*/g, ' ')));
  return lines.join('\n');
}

function inlineTokens(text, timeLinks) {
    const tokens=[];
    let start = 0;
    for (const match of text.matchAll(/\[(\d{2,}:\d{2}:\d{2})\]\(#t=(\d+)\)|\*\*([^*\n]+)\*\*|`([^`\n]+)`|\*([^*\n]+)\*/g)) {
      if (match.index > start) tokens.push({text:text.slice(start,match.index)});
      tokens.push(match[1]&&!timeLinks?{text:match[1]}:{
        tag:match[1]?'button':match[3]?'strong':match[4]?'code':'em',
        text:match[1]||match[3]||match[4]||match[5],timeMs:match[1]?Number(match[2]):null
      });
      start = match.index + match[0].length;
    }
    if(start<text.length)tokens.push({text:text.slice(start)});
    return tokens;
}

export function markdownBlocks(markdown, {timeLinks=true,orderedLists=false}={}) {
  return markdown.split('\n').flatMap((line,id)=>{
    if(!line.trim())return [];
    const ordered=orderedLists&&/^\d+[.)]\s+/.exec(line);
    const prefix=/^(?:- |#{1,6}\s+)/.exec(line);
    const listTag=ordered?'ol':line.startsWith('- ')?'ul':null;
    const tag=listTag?'li':prefix?'h3':'p';
    const tokens=inlineTokens(line.slice((ordered||prefix)?.[0].length||0),timeLinks);
    return [{id,tag,listTag,tokens,text:tokens.map(token=>token.text).join('')}];
  });
}

export function summarySource(summary,revision) {
  if(!summary)return null;
  const markdown=typeof summary.markdown==='string'?summary.markdown:summaryMarkdown(summary);
  return {id:summary.fingerprint||revision,blocks:markdownBlocks(markdown),markdown};
}

export function summaryRange(source,summaryId,{blockId,start,end}) {
  const block=source&&source.id===summaryId&&source.blocks.find(item=>item.id===blockId);
  if(!block||!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>block.text.length)
    throw Error('Trecho da análise desatualizado. Selecione novamente.');
  return {block,quote:block.text.slice(start,end)};
}

export function renderMarkdown(document, target, markdown, seek, {timeLinks=true,orderedLists=false,blocks=markdownBlocks(markdown,{timeLinks,orderedLists}),decorate}={}) {
  target.replaceChildren();
  function inline(parent, block) {
    const addAnnotation=decorate?.(parent,block);
    let offset=0;
    for(const token of block.tokens){
      const node=token.tag?document.createElement(token.tag):parent;
      if(token.tag)parent.append(node);
      if(token.tag==='button'){
        node.type='button';node.className='reader-time-link';node.title='Ir para '+token.text;
        node.onclick=()=>seek(token.timeMs);
      }
      if(!addAnnotation?.(node,token,offset))node.append(document.createTextNode(token.text));
      offset+=token.text.length;
    }
  }
  let list;
  let previousId=-2;
  for (const block of blocks) {
    const node=document.createElement(block.tag);
    inline(node,block);
    if(block.tag==='li'){
      if(block.id!==previousId+1||list?.localName!==block.listTag){
        list=document.createElement(block.listTag);
        target.append(list);
      }
      list.append(node);
    } else {
      list = null;
      target.append(node);
    }
    previousId=block.id;
  }
}
