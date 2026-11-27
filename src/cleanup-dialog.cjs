function cleanupDialog(plan){
 const base={type:'warning',defaultId:0,cancelId:0,noLink:true};
 if(plan.removeMeeting)return {...base,title:'Excluir reunião completa',message:`Excluir permanentemente “${plan.sessions[0].title}” e remover do calendário?`,detail:'Remove todos os arquivos e subpastas desta reunião: áudios, transcrições, imagens, análises, backups internos, nomes e correções, etiquetas, marcadores e exportações dentro da pasta da reunião. Também apaga o registro do histórico/calendário. Outras reuniões, modelos e exportações fora dessa pasta são preservados. Não pode ser desfeito.',buttons:['Cancelar','Excluir reunião']};
 const audio=plan.audio!==false;
 const imagesOnly=plan.images&&!audio&&!plan.transcripts;
 const meeting=plan.scope==='meeting'?plan.sessions[0]?.title:null;
 const meetingContent=meeting&&!audio?(imagesOnly?'imagens':plan.transcripts&&!plan.images?'transcrição':null):null;
 const title=meetingContent?'Apagar somente '+meetingContent:'Confirmar limpeza do Memora';
 const message=meetingContent
  ? `Apagar permanentemente ${imagesOnly?'as':'a'} ${meetingContent} de “${meeting}”?`
  : imagesOnly
   ? `Excluir permanentemente ${plan.files.filter(f=>f.name.endsWith('.png')).length} imagem(ns) e seus metadados de ${plan.sessions.length} reunião(ões)?`
   : `Excluir permanentemente ${plan.files.length} arquivo(s) de ${plan.sessions.length} gravação(ões)?`;
 const types=[
  audio&&'áudio',
  plan.images&&'imagens (com seus metadados)',
  plan.transcripts&&'transcrições (incluindo candidatas, análises, backups internos, nomes e correções de falantes)'
 ].filter(Boolean);
 const removal=types.length===1&&audio?'Remove somente áudio.':`Remove ${new Intl.ListFormat('pt-BR').format(types)}.`;
 const preservation=meetingContent==='transcrição'?'O áudio e as imagens que estiverem salvos continuam vinculados à reunião.':plan.transcripts?'':audio?'Transcrições, nomes e correções permanecem.':'Áudio e transcrições permanecem.';
 const detail=[
  plan.scope==='meeting'?'Somente esta reunião.':`Até ${plan.date}, inclusive.`,
  `Reuniões: ${plan.sessions.map(s=>s.title).join(', ')}.`,
  removal,preservation,
  'Histórico/calendário, títulos, etiquetas, marcadores, modelos e exportações externas são preservados. Não pode ser desfeito.'
 ].filter(Boolean).join(' ');
 return {...base,title,message,detail,buttons:['Cancelar',meetingContent?'Apagar '+meetingContent:'Excluir arquivos']};
}
module.exports={cleanupDialog};
