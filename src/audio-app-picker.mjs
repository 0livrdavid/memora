const searchKey = text => text.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{Diacritic}/gu, '');

export function createAudioAppPicker(save) {
  const toggle = document.getElementById('audio-app-toggle');
  const placeholder = document.getElementById('audio-app-placeholder');
  const chips = document.getElementById('audio-app-chips');
  const menu = document.getElementById('audio-app-menu');
  const search = document.getElementById('audio-app-search');
  const options = document.getElementById('system-audio-apps');
  const empty = document.getElementById('audio-app-empty');
  let catalog, selected = new Set(), entries = [];
  let disabled = true;

  const isOpen = () => menu.matches(':popover-open');
  const close = () => {
    if (!isOpen()) return false;
    menu.hidePopover();
    return true;
  };

  async function change(app, include, control) {
    if (disabled) return;
    const next = new Set(selected);
    if (include) next.add(app.id);
    else next.delete(app.id);
    const hadFocus = document.activeElement === control;
    const saved = await save([...next]);

    // Restore focus after the preference update renders a new row or removes a chip.
    if (!saved && control.type === 'checkbox') control.checked = selected.has(app.id);
    if (!hadFocus || document.activeElement !== document.body || disabled) return;
    if (isOpen() && control.type === 'checkbox') {
      const row = [...options.querySelectorAll('input')].find(box => box.value === app.id);
      (row || search).focus();
    } else {
      toggle.focus({ preventScroll: true });
    }
  }

  function renderOptions() {
    const query = searchKey(search.value.trim());
    const visible = entries.filter(app => !query || searchKey(app.name).includes(query));
    const scrollTop = options.scrollTop;
    const focused = options.contains(document.activeElement) ? document.activeElement.value : '';
    options.replaceChildren(...visible.map(app => {
      const row = document.createElement('label');
      row.className = 'audio-app-option';
      const icon = document.createElement('span');
      icon.className = 'audio-app-icon';
      icon.setAttribute('aria-hidden', 'true');
      if (app.icon) {
        const image = document.createElement('img');
        image.alt = '';
        image.width = image.height = 20;
        image.loading = 'lazy';
        image.src = 'data:image/png;base64,' + app.icon;
        image.onerror = () => image.remove();
        icon.append(image);
      }
      const name = document.createElement('span');
      name.textContent = app.name;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = app.id;
      box.checked = selected.has(app.id);
      box.disabled = disabled;
      box.onchange = () => void change(app, box.checked, box);
      row.append(icon, name, box);
      return row;
    }));
    options.scrollTop = scrollTop;
    empty.hidden = visible.length > 0;
    if (focused) {
      const replacement = [...options.querySelectorAll('input:enabled')].find(box => box.value === focused);
      (replacement || search).focus();
    }
  }

  function render(apps, ids) {
    const catalogChanged = catalog !== apps;
    if (!catalogChanged && ids.length === selected.size && ids.every(id => selected.has(id))) return;
    catalog = apps;
    selected = new Set(ids);
    const known = new Map(apps.map(app => [app.id, app]));
    const chosen = ids.map(id => known.get(id) || { id, name: id, running: false });
    for (const app of chosen) known.set(app.id, app);
    entries = [...known.values()].sort((a, b) => Number(selected.has(b.id)) - Number(selected.has(a.id)) ||
      Number(b.running) - Number(a.running) || a.name.localeCompare(b.name, 'pt-BR'));

    placeholder.hidden = chosen.length > 0;
    toggle.setAttribute('aria-label', chosen.length ? 'Aplicativos escolhidos: ' + chosen.map(app => app.name).join(', ') : 'Escolher aplicativos');
    chips.replaceChildren(...chosen.map(app => {
      const chip = document.createElement('span');
      chip.className = 'audio-app-chip';
      const name = document.createElement('span');
      name.textContent = name.title = app.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remover ' + app.name);
      remove.disabled = disabled;
      remove.onclick = () => void change(app, false, remove);
      chip.append(name, remove);
      return chip;
    }));
    if (isOpen()) {
      if (catalogChanged) renderOptions();
      else for (const box of options.querySelectorAll('input')) box.checked = selected.has(box.value);
    }
  }

  function setDisabled(blocked) {
    if (blocked === disabled) return;
    disabled = blocked;
    toggle.disabled = blocked;
    for (const control of chips.querySelectorAll('button')) control.disabled = blocked;
    for (const control of options.querySelectorAll('input')) control.disabled = blocked;
  }

  menu.addEventListener('beforetoggle', event => {
    const opening = event.newState === 'open';
    toggle.setAttribute('aria-expanded', String(opening));
    if (opening) {
      toggle.scrollIntoView({ block: 'nearest' });
      search.value = '';
      options.scrollTop = 0;
      renderOptions();
    }
  });
  search.oninput = () => {
    options.scrollTop = 0;
    renderOptions();
  };
  search.onkeydown = event => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    options.querySelector('input:enabled')?.focus();
  };
  toggle.onkeydown = event => {
    if (event.key !== 'ArrowDown' || isOpen()) return;
    event.preventDefault();
    toggle.click();
  };
  window.addEventListener('resize', () => {
    if (isOpen()) toggle.scrollIntoView({ block: 'nearest' });
  });

  return { render, setDisabled, close };
}
