// Run before the page draws (a plain <script> in the head, not deferred), so the library doesn't
// jump: remembered layout choices that app.js keeps in step afterwards. Not inline: the site's
// Content-Security-Policy allows only scripts from its own files.
(() => {
  const root = document.documentElement;
  // The sidebar's folders as icons.
  if (localStorage.getItem('snaffle:sidebar') === 'rail') root.classList.add('sidebar-rail');
  // The list's share of the width beside the reading pane, from its splitter, in hundredths (fr
  // factors under 1 would leave space unused once one side is at its minimum).
  const share = Number(localStorage.getItem('snaffle:list-share'));
  if (share > 0 && share < 1) {
    root.style.setProperty('--list-fr', `${Math.round(share * 1000) / 10}fr`);
    root.style.setProperty('--pane-fr', `${Math.round((1 - share) * 1000) / 10}fr`);
  }
})();
