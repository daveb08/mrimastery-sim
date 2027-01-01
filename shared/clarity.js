// Microsoft Clarity (heatmaps and session recordings) for project zvir9mnfmg.
// Every page's footer says so, with a link to Microsoft's privacy statement.
// Automated browsers (navigator.webdriver: headless test runs) skip it, so test visits are not recorded.
// The owner's own browsers opt out: visiting any page with ?notrack=1 sets a flag in this browser
// (localStorage, this site only) and Clarity never loads here again; ?notrack=0 clears it.
(function () {
  var clarityOff = false;
  try {
    var nt = new URLSearchParams(location.search).get('notrack');
    if (nt === '1') localStorage.setItem('clarity-off', '1');
    else if (nt === '0') localStorage.removeItem('clarity-off');
    clarityOff = localStorage.getItem('clarity-off') === '1';
    if (nt === '1' || nt === '0') console.info(clarityOff ? 'Clarity is off in this browser.' : 'Clarity is on in this browser.');
  } catch (e) { /* storage blocked: leave Clarity as it is */ }
  if (!navigator.webdriver && !clarityOff) (function (c, l, a, r, i, t, y) {
    c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
    t = l.createElement(r); t.async = 1; t.src = 'https://www.clarity.ms/tag/' + i;
    y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
  })(window, document, 'clarity', 'script', 'zvir9mnfmg');
})();
