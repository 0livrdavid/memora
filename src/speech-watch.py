"""Local Silero ONNX speech evidence on copied PCM; never records or transcribes.
Uses the model bundled with the existing faster-whisper installation, no downloads.
"""
import os,socket,sys,json,base64
os.environ.update(HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',OMP_NUM_THREADS='1')
def blocked(*args,**kwargs):raise OSError('Offline speech detector')
socket.socket.connect=blocked;socket.create_connection=blocked
import numpy as np
from faster_whisper.vad import get_speech_timestamps,VadOptions
for line in sys.stdin:
 try:
  if len(line)>400000:raise ValueError('oversized PCM')
  event=json.loads(line);found={}
  for source,encoded in event['sources'].items():
   if source not in ['microphone','computer']:raise ValueError('invalid source')
   pcm=np.frombuffer(base64.b64decode(encoded,validate=True),dtype='<i2').astype(np.float32)/32768
   if len(pcm)>40000:raise ValueError('oversized source')
   found[source]=bool(get_speech_timestamps(pcm,VadOptions(threshold=.5,min_speech_duration_ms=80,min_silence_duration_ms=100,speech_pad_ms=0)))
  print(json.dumps({'elapsedMs':event['elapsedMs'],'speech':any(found.values()),'sources':found}),flush=True)
 except Exception:
  print(json.dumps({'error':'Detecção de fala indisponível; gravação continua.'}),flush=True)
