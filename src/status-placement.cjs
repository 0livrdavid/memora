const {validAnchor}=require('./status-item.cjs');
function anchorDisplay(anchor,displays=[]){if(!validAnchor(anchor))return null;return displays.find(d=>{const b=d.bounds;return b&&anchor.x>=b.x&&anchor.x+anchor.width<=b.x+b.width&&anchor.y>=b.y-1&&anchor.y+anchor.height<=b.y+80;})||null;}
function popoverBounds(anchor,size,display){const a=display.workArea,b=display.bounds,width=Math.min(Math.max(1,size.width),a.width-16),height=Math.min(Math.max(1,size.height),a.height-12);return {x:Math.round(Math.max(a.x,Math.min(anchor.x+anchor.width/2-width/2,a.x+a.width-width))),y:Math.round(Math.max(a.y,Math.min(anchor.y+anchor.height+6,a.y+a.height-height))),width:Math.round(width),height:Math.round(height)};}
module.exports={anchorDisplay,popoverBounds};
