(function () {
  try {
    var t = localStorage.getItem('sbum_theme_v1');
    if (t === 'starlight') t = 'dark';
    if (t !== 'dark' && t !== 'light') {
      t = 'dark';
    }
    if (t === 'dark') {
      document.documentElement.classList.add('dark');
      document.documentElement.style.colorScheme = 'dark';
    } else {
      document.documentElement.style.colorScheme = 'light';
    }
  } catch (e) {}
})();
