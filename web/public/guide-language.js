// Serve local, shareable editions. An explicit edition wins over the saved app language.
(() => {
  const url = new URL(location.href);
  const match = url.pathname.match(/\/(project-explainer|voting-workflow|demo-guide|technical-details)(?:\.(fr|ta))?\.html$/);
  if (!match) return;
  const page = match[1];
  const current = match[2] || 'en';
  const names = { en: 'English', fr: 'Français', ta: 'தமிழ்' };
  const labels = { en: 'Language', fr: 'Langue', ta: 'மொழி' };
  const valid = value => Object.hasOwn(names, value);
  let saved;
  try { saved = localStorage.getItem('av-locale'); } catch { /* Storage may be disabled. */ }
  const requested = url.searchParams.get('lang');
  const preferred = valid(requested) ? requested : match[2] || (valid(saved) ? saved : 'en');

  function edition(language) {
    const next = new URL(url);
    next.pathname = next.pathname.replace(match[0], '/' + page + (language === 'en' ? '' : '.' + language) + '.html');
    next.searchParams.set('lang', language);
    return next.href;
  }

  if (preferred !== current) {
    location.replace(edition(preferred));
    return;
  }
  const select = document.createElement('select');
  for (const [lang, name] of Object.entries(names)) {
    const option = new Option(name, lang, false, lang === current);
    option.lang = lang;
    select.add(option);
  }
  select.addEventListener('change', () => {
    try { localStorage.setItem('av-locale', select.value); } catch { /* The URL also records the choice. */ }
    location.assign(edition(select.value));
  });
  addEventListener('pageshow', () => { select.value = current; });
  const label = document.createElement('label');
  label.className = 'guide-language';
  label.append(labels[current], select);
  document.body.prepend(label);
  for (const link of document.querySelectorAll('a[href]')) {
    const target = new URL(link.href);
    if (target.origin !== url.origin || target.pathname === url.pathname) continue;
    if (/\/(project-explainer|demo-guide|voting-workflow|technical-details)(\.(fr|ta))?\.html$/.test(target.pathname)) {
      target.searchParams.set('lang', current);
      link.href = target.href;
    }
  }
})();
