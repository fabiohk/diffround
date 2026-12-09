// Theme is UI-only: never reads or changes source, credentials, or feed state.
;(() => {
  const bar = document.querySelector('.worktop');
  if (!bar || !document.documentElement?.dataset || !document.createElement || !bar.append) return;
  const themes = ['system', 'light', 'dark'];
  const key = 'diffround.theme.v1';
  let choice = 'system';
  try {
    const saved = localStorage.getItem(key);
    if (themes.includes(saved)) choice = saved;
  } catch { /* available for this page even when storage is blocked */ }

  const root = document.documentElement;
  const select = document.createElement('select');
  const field = document.createElement('label');
  const caption = document.createElement('span');
  field.className = 'theme-picker';
  caption.textContent = 'Tema';
  field.append(caption, select);
  for (const [value, label] of [['system','Sistema'],['light','Claro'],['dark','Escuro']]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.append(option);
  }
  const apply = () => {
    root.dataset.diffTheme = choice;
    select.value = choice;
  };
  apply();
  select.addEventListener('change', () => {
    if (!themes.includes(select.value)) return;
    choice = select.value;
    apply();
    try { localStorage.setItem(key, choice); } catch {}
  });
  bar.append(field);
})();
