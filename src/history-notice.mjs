const notices=[
 'Confira nomes por amostra. Diarização identifica grupos por fonte, não pessoas conhecidas. Simultaneidade, evidência de referência/eco e tempos aproximados são independentes. Nenhum nome é atribuído automaticamente.',
 'Nemotron v0.2.0 usa pós-processamento padrão; respostas curtas podem não ser detectadas.'
];
export function historyNotice(session){
 if(!session)return '';
 if(session.queuePosition)return `Na fila, posição ${session.queuePosition}. Começa após as análises anteriores. Mantenha o Memora aberto; ao encerrar, a fila é desfeita e os arquivos são preservados.`;
 if(session.status==='transcribing')return session.progress?.phase||'Análise em andamento.';
 if(!session.hasTranscript)return session.hasAudio?'Ainda não há transcrição. Você pode transcrever esta gravação.':'Sem transcrição e sem áudio disponível. Os metadados foram preservados.';
 if(!session.hasAudio)return 'Áudio removido. A transcrição continua disponível.';
 let warning=session.warning||'';for(const notice of notices)warning=warning.replaceAll(notice,'');
 return warning.trim()||session.error||'';
}
