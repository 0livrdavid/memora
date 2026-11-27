// User explicitly requests a camera action. Choosing a target never silently captures.
function imageRequest({active,selection,confirm,choose,capture}){let pending=false;return async()=>{const id=active();if(!id||pending)return {ignored:true};pending=true;try{if(!selection()){if(!await confirm())return {cancelled:true};if(active()!==id)return {cancelled:true};await choose();if(active()!==id||!selection())return {cancelled:true};}if(active()!==id)return {cancelled:true};return await capture();}finally{pending=false;}};}
module.exports={imageRequest};
