const {spawn}=require('node:child_process');
const path=require('node:path');

const binary=path.join(__dirname,'../.local/memora-media-import');
const problems={
  2:'O Memora não conseguiu ler este formato de áudio ou vídeo.',
  3:'O arquivo não contém uma faixa de áudio utilizável.',
  4:'O áudio excede o tamanho máximo de uma reunião no Memora.',
  5:'Não foi possível salvar o áudio. Verifique o espaço disponível.'
};

function mediaImportDetails(day, { title = '', time = '' } = {}) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('Informe uma data válida.');
  const [year, month, date] = day.split('-').map(Number);
  const start = new Date(year, month - 1, date, 12);
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== date) throw Error('Informe uma data válida.');
  const hasStartTime = time !== '';
  if (hasStartTime) {
    if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('Informe um horário de início válido.');
    const [hour, minute] = time.split(':').map(Number);
    start.setHours(hour, minute);
    if (start.getHours() !== hour || start.getMinutes() !== minute) throw Error('Horário de início inválido para esta data.');
  }
  if (typeof title !== 'string' || title.trim().length > 160 || /[\x00-\x1f]/.test(title)) throw Error('Use um nome de até 160 caracteres.');
  return { start, title: title.trim().toWellFormed(), hasStartTime };
}

function decodeMedia(file, output, signal) {
  return new Promise((resolve,reject)=>{
    const child=spawn(binary,[file],{shell:false,stdio:['ignore',output,'ignore'],signal});
    child.once('error',error=>{
      if(error.code!=='ABORT_ERR')reject(Error('O conversor de mídia do Memora não está disponível.'));
    });
    child.once('close',code=>{
      if(signal.aborted)reject(Error('Importação interrompida.'));
      else if(code===0)resolve();
      else reject(Error(problems[code]||problems[2]));
    });
  });
}

module.exports={decodeMedia,mediaImportDetails};
