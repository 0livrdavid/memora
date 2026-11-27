// Action availability follows the renderer's confirmed recording, not stale store events.
export function captureActions(current,images){
 const marker=Boolean(current?.id&&current.samples>0&&!current.stopping);
 const image=marker&&!images?.pending;
 const imageReason=!marker?'Disponível durante uma gravação confirmada.':!images?.selection?'Escolha uma janela antes de confirmar a captura.':images.pending?'Aguarde a captura de imagem atual.':'';
 return {marker,image,imageReason};
}
