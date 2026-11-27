const preference = 'memora.reader.audioOutput';

export function mountReaderOutput({field, select, status, media, elements, onBlocked, getStorage}) {
  if (!media?.enumerateDevices || elements.some(audio => typeof audio.setSinkId !== 'function')) return;

  let storage, selected = '';
  try {
    storage = getStorage();
    selected = storage.getItem(preference) || '';
  } catch {}

  let ready = true, revision = 0, pending = Promise.resolve();
  const previousMute = new Map();
  const available = id => elements.every(audio => audio.sinkId === id);

  function block() {
    if (!ready) return;
    ready = false;
    for (const audio of elements) {
      previousMute.set(audio, audio.muted);
      audio.muted = true;
      audio.pause();
      audio.controls = false;
    }
    onBlocked();
  }

  function enable() {
    if (ready) return;
    for (const audio of elements) {
      audio.pause();
      audio.muted = previousMute.get(audio);
      audio.controls = true;
    }
    previousMute.clear();
    ready = true;
  }

  function option(value, label, disabled = false) {
    const node = select.ownerDocument.createElement('option');
    node.value = value;
    node.textContent = label;
    node.disabled = disabled;
    return node;
  }

  function refresh() {
    const ticket = ++revision, id = selected;
    if (id || !available('')) block();
    pending = pending.then(async () => {
      if (ticket !== revision) return;
      const devices = await media.enumerateDevices().catch(() => []);
      if (ticket !== revision) return;
      const outputs = devices.filter(device => device.kind === 'audiooutput');
      const defaultOutput = outputs.find(device => device.deviceId === 'default');
      const choices = outputs.filter(device => device.deviceId && device.deviceId !== 'default' && device.label);
      const output = choices.find(device => device.deviceId === id);
      select.replaceChildren(option('', 'Padrão do Mac'), ...choices.map(device => option(device.deviceId, device.label)));
      if (id && !output) select.append(option(id, 'Saída indisponível', true));
      select.value = id;

      if (id && !output) {
        status.textContent = 'Saída indisponível. Reconecte o fone ou escolha outra saída.';
        return;
      }
      if (output && (!output.groupId || !defaultOutput?.groupId || output.groupId === defaultOutput.groupId)) {
        status.textContent = 'Para ouvir em separado, mantenha outra saída como padrão do Mac.';
        return;
      }

      if (!available(id)) {
        // Keep both players silent until both have switched, including when one call fails.
        const results = await Promise.allSettled(elements.map(audio => audio.setSinkId(id)));
        if (ticket !== revision) return;
        if (results.some(result => result.status === 'rejected') || !available(id)) {
          status.textContent = 'Não foi possível selecionar a saída. Escolha outra ou reconecte o fone.';
          return;
        }
      }
      enable();
      status.textContent = '';
    });
    return pending;
  }

  field.hidden = false;
  select.onchange = () => {
    selected = select.value;
    try { storage?.setItem(preference, selected); } catch {}
    return refresh();
  };
  media.addEventListener('devicechange', refresh);
  void refresh();
  return { canPlay: () => ready };
}
