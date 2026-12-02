// Click Dottore - script della pagina index.html (parte 6 di 6)
// Menu dell'intestazione: si nasconde scorrendo verso il basso e ricompare appena si risale (e sempre in cima).
// L'intestazione è fissa e lo spazio sotto non cambia altezza: aprendo o chiudendo il menu la pagina non si sposta,
// quindi ogni movimento di scorrimento è dell'utente e viene letto subito, anche durante la transizione.
(function () {
    var SOGLIA = 8, INIZIO = 120;
    var nascosto = false, ultimaY = 0;
    function posizione() { return Math.max(0, window.scrollY || document.documentElement.scrollTop || 0); }
    function imposta(valore) { if (valore !== nascosto) { nascosto = valore; document.body.classList.toggle('menu-nascosto', valore); } }
    function aggiorna() {
        var y = posizione();
        if (y <= 10) { imposta(false); ultimaY = y; return; }   // in cima: sempre visibile
        var delta = y - ultimaY;
        if (Math.abs(delta) < SOGLIA) return;                 // movimenti minimi: nessun cambio
        if (delta > 0 && y > INIZIO) imposta(true);
        else if (delta < 0) imposta(false);
        ultimaY = y;
    }
    // lettura diretta a ogni evento di scorrimento (il browser li emette al massimo una volta per fotogramma)
    window.addEventListener('scroll', aggiorna, { passive: true });
    ultimaY = posizione();
    if (ultimaY > INIZIO) imposta(true);
})();

