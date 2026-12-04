'use strict';

(() => {
  const storageKey = 'pedagoclick-prototype-appearance';
  const systemColors = window.matchMedia('(prefers-color-scheme: dark)');
  let preference = 'light';

  try {
    const saved = localStorage.getItem(storageKey);
    if (['light', 'dark', 'system'].includes(saved)) preference = saved;
  } catch {
    // The local preview can still switch themes if browser storage is unavailable.
  }

  function applyTheme() {
    const dark = preference === 'dark' || (preference === 'system' && systemColors.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }

  function updateBrowserColor() {
    document.querySelector('meta[name="theme-color"]').content =
      getComputedStyle(document.documentElement).getPropertyValue('--navigation').trim();
  }

  applyTheme();
  document.addEventListener('DOMContentLoaded', () => {
    const appearance = document.getElementById('appearance');
    appearance.value = preference;
    updateBrowserColor();

    appearance.addEventListener('change', () => {
      preference = appearance.value;
      applyTheme();
      updateBrowserColor();
      try {
        localStorage.setItem(storageKey, preference);
      } catch {
        // Keep the selection active for this page.
      }
    });

    systemColors.addEventListener('change', () => {
      if (preference !== 'system') return;
      applyTheme();
      updateBrowserColor();
    });
  });
})();
