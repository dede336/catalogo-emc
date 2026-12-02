(() => {
  const icons = document.querySelectorAll('[data-account-icon]');
  if (!icons.length) return;
  const paths = new Map([
    ['admin', '/assets/nav-user-admin.png'],
    ['emc', '/assets/nav-user-emc.png'],
    ['space', '/assets/nav-user-space.png'],
  ]);

  fetch('/api/session', {cache: 'no-store', credentials: 'same-origin'})
    .then(response => response.ok ? response.json() : null)
    .then(session => {
      const path = paths.get(session?.role);
      if (path) for (const icon of icons) if (icon.getAttribute('src') !== path) icon.src = path;
    })
    .catch(() => {});
})();
