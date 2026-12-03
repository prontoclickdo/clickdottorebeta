// Click Dottore - script della pagina index.html (parte 1 di 6)
// link di invito o recupero password inviati da Supabase: li porto alla pagina per scegliere la password
if (/(^|&)type=(invite|recovery)(&|$)/.test(location.hash.slice(1))) location.replace('imposta-password.html' + location.hash);
// indirizzo pulito: clickdottore.it/ invece di clickdottore.it/index.html
else if (/\/index\.html$/.test(location.pathname)) history.replaceState(null, '', location.pathname.replace(/index\.html$/, '') + location.search + location.hash);
// chi ha già fatto l'accesso vede subito "La mia area" (niente lampo di Accedi / Registrati ricaricando la pagina);
// la verifica vera della sessione arriva subito dopo dallo script in fondo alla pagina
try { if (localStorage.getItem(location.hostname === 'prova.clickdottorebeta.pages.dev' ? 'sb-qlnviuxmqikbnbnwhyzq-auth-token' : 'sb-awxrrjwzlqghkmsqgkpw-auth-token')) document.documentElement.classList.add('con-accesso'); } catch (_) { /* memoria non disponibile */ }
// la posizione nella pagina dopo F5 o "indietro" è gestita da theme.js (uguale in tutte le pagine)

