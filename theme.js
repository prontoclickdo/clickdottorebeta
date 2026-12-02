/*
 * Click Dottore - Tema chiaro / scuro
 *
 * Il tema segue SOLO le impostazioni del dispositivo di chi visita il sito
 * (prefers-color-scheme: macOS, Windows, iOS, Android, ecc.):
 * - modalità scura attiva sul dispositivo  -> sito scuro
 * - modalità scura non attiva              -> sito chiaro
 * Se l'utente cambia l'impostazione mentre è sul sito, il tema si aggiorna da solo.
 * Non c'è nessun pulsante per cambiarlo a mano.
 *
 * Va caricato nell'<head>, senza defer, per evitare il lampo di sfondo chiaro.
 */
(function () {
    'use strict';

    var root = document.documentElement;
    var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

    // Rimuove la scelta manuale salvata dalla versione precedente del sito (pulsante luna/sole)
    try { localStorage.removeItem('pcd-theme'); } catch (e) { /* storage non disponibile */ }

    function current() { return mq && mq.matches ? 'dark' : 'light'; }

    function apply() {
        var theme = current();
        root.classList.toggle('dark', theme === 'dark');
        root.style.colorScheme = theme;
        var meta = document.querySelector('meta[name="theme-color"]');
        if (!meta) {
            meta = document.createElement('meta');
            meta.name = 'theme-color';
            document.head.appendChild(meta);
        }
        meta.content = theme === 'dark' ? '#0b1220' : '#ffffff';
    }

    function applyWithoutTransitions() {
        // disattiva le transizioni, applica il tema, forza il ricalcolo e le riattiva al frame successivo
        root.classList.add('theme-switching');
        apply();
        void root.offsetHeight;
        requestAnimationFrame(function () {
            requestAnimationFrame(function () { root.classList.remove('theme-switching'); });
        });
    }

    apply();

    if (mq) {
        if (mq.addEventListener) mq.addEventListener('change', applyWithoutTransitions);
        else if (mq.addListener) mq.addListener(applyWithoutTransitions);
    }

    window.PCDTheme = { get: current };
})();

/*
 * Posizione nella pagina dopo F5 o "indietro".
 * Molte pagine costruiscono parte del contenuto dopo il caricamento (risultati, elenchi, area personale):
 * il browser disegnerebbe per un attimo la parte alta prima di tornare dove si era, oppure resterebbe in alto.
 * Qui la posizione viene ricordata quando si lascia la pagina; ricaricando o tornando indietro la pagina resta
 * nascosta finché il contenuto non è abbastanza lungo da riportarla esattamente dov'era (al massimo 1,5 secondi),
 * poi compare direttamente in quel punto. Aprendo la pagina da un link si parte sempre dall'alto.
 */
(function () {
    'use strict';
    var root = document.documentElement;
    var chiave = 'cd_scroll_' + location.pathname + location.search;
    try {
        if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
        addEventListener('pagehide', function () {
            try { sessionStorage.setItem(chiave, String(Math.round(window.scrollY))); } catch (e) { /* memoria piena */ }
        });
        var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
        var arrivo = nav ? nav.type : '';
        var y = Number(sessionStorage.getItem(chiave) || 0);
        if (!(arrivo === 'reload' || arrivo === 'back_forward') || !(y > 0) || location.hash) return;

        var stile = document.createElement('style');
        stile.textContent = 'html.ripristino body{visibility:hidden}';
        document.head.appendChild(stile);
        root.classList.add('ripristino');
        var inizio = Date.now();
        var fatto = false;
        var mostra = function () {
            if (fatto) return;
            fatto = true;
            var massimo = Math.max(0, root.scrollHeight - window.innerHeight);
            window.scrollTo({ top: Math.min(y, massimo), behavior: 'instant' });
            root.classList.remove('ripristino');
        };
        var prova = function () {
            if (fatto) return;
            var pronta = document.readyState !== 'loading' && root.scrollHeight - window.innerHeight >= y;
            if (pronta || Date.now() - inizio > 1500) mostra();
            else requestAnimationFrame(prova);
        };
        requestAnimationFrame(prova);
        setTimeout(mostra, 1600);   // in ogni caso la pagina compare
    } catch (e) {
        root.classList.remove('ripristino');
    }
})();

// Pulsanti "Stampa" (attributo data-stampa): sostituiscono i vecchi onclick="window.print()",
// non ammessi dalla Content Security Policy del sito
document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-stampa]') : null;
    if (b) { e.preventDefault(); window.print(); }
});

// Altri comportamenti comuni a tutte le pagine (al posto degli attributi onclick):
//   data-ricarica         ricarica la pagina
//   data-ritorno-ricerca  ricorda che si torna alla ricerca (per ripristinare risultati e posizione)
document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-ricarica], [data-ritorno-ricerca]') : null;
    if (!el) return;
    if (el.hasAttribute('data-ricarica')) { e.preventDefault(); location.reload(); return; }
    try { sessionStorage.setItem('cd_ritorno_ricerca', String(Date.now())); } catch (err) { /* memoria non disponibile */ }
});
