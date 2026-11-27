(() => {
  const code = location.hash.slice(1);
  if (!code) return;
  history.replaceState(null, '', location.pathname);
  const status = document.getElementById('status');
  status.textContent = 'Conectando ao Memora…';
  void (async () => {
    try {
      const response = await fetch('/web/connect', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code })
      });
      if (!response.ok) throw Error((await response.json()).error);
      localStorage.setItem('memora-web-proof', (await response.json()).proof);
      location.replace('/');
    } catch (error) { status.textContent = error.message; }
  })();
})();
