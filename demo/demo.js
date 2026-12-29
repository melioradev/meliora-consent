/* Demo page: the "On this page right now" panel (which stand-in tags run, the cookies they set, what Google's tags are told),
   the dark colors button, and the links that show the banner again. All the text is in the HTML. */
(() => {
  const html = document.documentElement;
  const live = document.getElementById('demo-live');
  if (!live) return;

  function signals() {
    const now = {};
    for (const entry of window.dataLayer || []) if (entry[0] === 'consent') Object.assign(now, entry[2]);
    delete now.wait_for_update;
    return Object.entries(now).map(([name, value]) => `${name}: ${value}`).join('\n');
  }
  function render() {
    const decided = Boolean(window.MelioraConsent?.get());
    const ran = window.__demoRan || [];
    const video = document.querySelector('iframe[data-consent]');
    for (const line of live.querySelectorAll('[data-when]')) line.hidden = (line.dataset.when === 'decided') !== decided;
    for (const state of live.querySelectorAll('[data-tag]')) {
      const on = state.dataset.tag === 'video' ? Boolean(video?.getAttribute('src')) : ran.includes(state.dataset.tag);
      state.classList.toggle('is-on', on);
      state.textContent = on ? state.dataset.on : state.dataset.off;
    }
    const cookies = document.cookie.split('; ').filter(Boolean).map(c => c.split('=')[0]);
    const list = document.getElementById('demo-cookies');
    list.textContent = cookies.length ? cookies.join(', ') : list.dataset.none;
    document.getElementById('demo-signals').textContent = signals();
  }
  document.addEventListener('meliora-consent', () => { setTimeout(render, 50); setTimeout(render, 400); });
  addEventListener('load', render);
  render();

  document.getElementById('demo-reset').addEventListener('click', () => window.MelioraConsent?.reset());

  // Another language, or the privacy signal: forget the choice first, so that the banner is there to see.
  for (const link of document.querySelectorAll('[data-fresh]')) {
    link.addEventListener('click', () => {
      try { localStorage.removeItem('meliora.consent'); localStorage.removeItem('demo.chat'); } catch { /* blocked */ }
      for (const name of ['_demo_ga', '_demo_ga_A1B2', '_demo_ads']) document.cookie = `${name}=; path=/; max-age=0`;
    });
    if (link.lang && link.lang === html.lang) link.setAttribute('aria-current', 'true');
  }

  const dark = document.getElementById('demo-dark');
  const system = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (html.dataset.theme ? html.dataset.theme === 'dark' : system.matches);
  const show = () => dark.setAttribute('aria-pressed', String(isDark()));
  dark.addEventListener('click', () => { html.dataset.theme = isDark() ? 'light' : 'dark'; show(); });
  system.addEventListener('change', show);
  show();
})();
