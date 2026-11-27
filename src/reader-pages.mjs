// Pagination is presentation-only. Stable original block indices drive edits/audio.
export function readerPages(blocks,limit=60){
 const pages=[];let page=[],used=0;
 for(const [index,original] of blocks.entries())for(let offset=0;offset<original.phrases.length;){
  if(used===limit){pages.push(page);page=[];used=0;}
  const phrases=original.phrases.slice(offset,offset+limit-used),block={...original,phrases,startMs:phrases[0].startMs,endMs:phrases.at(-1).endMs};
  page.push({index,original,block,offset});used+=phrases.length;offset+=phrases.length;
 }
 if(page.length)pages.push(page);return pages.length?pages:[[]];
}
export function pageForSegment(pages,id){return pages.findIndex(page=>page.some(entry=>entry.block.phrases.some(p=>p.segmentId===id)));}
export function searchSegments(segments,query){const needle=query.trim().toLocaleLowerCase('pt-BR');return needle?segments.filter(s=>s.text.toLocaleLowerCase('pt-BR').includes(needle)).map(s=>s.segmentId):[];}
