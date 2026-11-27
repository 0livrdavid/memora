import {timestamp} from './phrases.mjs';

export function mountReaderImages(document, api) {
  const $ = id => document.getElementById(id);
  const gallery = $('review-images'), modal = $('reader-image-modal');
  if (!gallery || !modal) return () => {};
  let generation = 0, identity, observer;
  const urls = new Map();

  function reset() {
    generation++;
    observer?.disconnect();
    if (modal.open) modal.close();
    $('reader-image-full').removeAttribute('src');
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
    gallery.replaceChildren();
  }
  $('reader-image-close').onclick = () => modal.close();
  modal.onclick = event => { if (event.target === modal) modal.close(); };
  modal.addEventListener('close', () => $('reader-image-full').removeAttribute('src'));
  window.addEventListener('pagehide', () => { reset(); identity = null; });
  window.addEventListener('pageshow', event => { if (event.persisted) identity = null; });

  return data => {
    const images = data.images || [];
    const key = data.id + ':' + images.map(image => image.id).join(',');
    if (identity === key) return;
    identity = key;
    reset();
    if (!images.length) {
      const empty = document.createElement('p');
      empty.className = 'timing-note';
      empty.textContent = 'Nenhuma imagem salva.';
      gallery.append(empty);
      return;
    }
    const ticket = generation;
    const inflight = new Map();
    async function urlFor(image) {
      if (urls.has(image.id)) return urls.get(image.id);
      if (inflight.has(image.id)) return inflight.get(image.id);
      const load = (async () => {
        const result = await api.image(image.id);
        if (ticket !== generation) return null;
        const url = URL.createObjectURL(new Blob([result.png], {type:'image/png'}));
        urls.set(image.id, url);
        return url;
      })().finally(() => inflight.delete(image.id));
      inflight.set(image.id, load);
      return load;
    }
    observer = new IntersectionObserver(async entries => {
      if (ticket !== generation) return;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const tile = entry.target;
        observer?.unobserve(tile);
        const image = images.find(item => item.id === tile.dataset.image);
        try { const url = await urlFor(image); if (url) tile.querySelector('img').src = url; }
        catch { if (ticket === generation) tile.classList.add('image-unavailable'); }
      }
    }, {rootMargin:'80px'});

    for (const image of images) {
      const time = timestamp(image.timeMs), description = image.windowTitle || image.windowApp || 'Captura da reunião';
      const tile = document.createElement('button'), thumb = document.createElement('img'), label = document.createElement('time');
      tile.type = 'button'; tile.dataset.image = image.id;
      tile.title = description + ' · ' + time;
      tile.setAttribute('aria-label', 'Abrir imagem de ' + time + ' · ' + description);
      thumb.alt = ''; label.textContent = time;
      tile.append(thumb, label); gallery.append(tile); observer.observe(tile);
      tile.onclick = async () => {
        $('reader-image-caption').textContent = description + ' · ' + time;
        $('reader-image-full').alt = description;
        if (!modal.open) modal.showModal();
        const pendingCaption = $('reader-image-caption').textContent;
        try {
          const url = await urlFor(image);
          if (url && modal.open && $('reader-image-caption').textContent === pendingCaption) $('reader-image-full').src = url;
        } catch { if (ticket === generation && modal.open) $('reader-image-caption').textContent = 'Imagem indisponível'; }
      };
    }
  };
}
