// Применяет тёмную тему до первой отрисовки, чтобы страница не мигала.
(function () {
  try {
    var stored = JSON.parse(localStorage.getItem('crm-ui') || '{}');
    var theme = (stored.state && stored.state.theme) || 'system';
    var dark =
      theme === 'dark' ||
      (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) {
    /* тема применится после загрузки приложения */
  }
})();
