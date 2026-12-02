const box = document.getElementById('externalLinks');
browser.storage.sync.get({externalLinks: false}).then(s => {
  box.checked = s.externalLinks;
});
box.addEventListener('change', () => browser.storage.sync.set({externalLinks: box.checked}));
