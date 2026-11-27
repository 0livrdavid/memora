export class RecentRecordings{
 constructor(){this.rows=[];this.id=null;}
 update(rows){const oldIndex=this.rows.findIndex(r=>r.id===this.id),followLatest=oldIndex<=0,seen=new Set();this.rows=(rows||[]).filter(r=>r&&typeof r.id==='string'&&!seen.has(r.id)&&(seen.add(r.id),true));this.id=followLatest?this.rows[0]?.id||null:this.rows.some(r=>r.id===this.id)?this.id:this.rows[Math.min(oldIndex,this.rows.length-1)]?.id||null;return this.view();}
 move(older){const view=this.view();this.id=this.rows[Math.max(0,Math.min(this.rows.length-1,view.index+(older?1:-1)))]?.id||null;return this.view();}
 view(){const index=this.rows.findIndex(r=>r.id===this.id);return {record:this.rows[index]||null,index,count:this.rows.length,isLatest:index===0,canOlder:index>=0&&index<this.rows.length-1,canNewer:index>0};}
}
