// Click Dottore - script della pagina lavora-con-noi.html (parte 2 di 2)
import { api, messaggio } from '../app.js?v=11';
const $ = (id) => document.getElementById(id);
const f = $('modulo');
let tokenCaptcha = '';

// dopo 3 risposte sbagliate la verifica si sospende per 2 ore: il modulo resta bloccato fino allo sblocco
let timerSblocco = null;
function bloccaVerifica(bloccata) {
    f.captcha_risposta.disabled = bloccata;
    $('captcha-nuova').disabled = bloccata;
    $('invia').disabled = bloccata;
}
async function nuovaDomanda() {
    $('captcha-domanda').textContent = 'Caricamento...';
    f.captcha_risposta.value = '';
    tokenCaptcha = '';
    try {
        const c = await api('captcha', { metodo: 'GET' });
        if (c.bloccato) {
            bloccaVerifica(true);
            $('captcha-domanda').textContent = c.messaggio;
            clearTimeout(timerSblocco);
            const attesa = new Date(c.fino).getTime() - Date.now() + 2000;
            timerSblocco = setTimeout(nuovaDomanda, Math.min(Math.max(attesa, 5000), 2 * 60 * 60 * 1000 + 5000));
            return;
        }
        bloccaVerifica(false);
        tokenCaptcha = c.token;
        $('captcha-domanda').textContent = c.domanda;
    } catch (_) {
        $('captcha-domanda').textContent = 'Impossibile caricare la verifica: ricarica la pagina.';
    }
}

// campi diversi per medico e struttura
function aggiornaTipo() {
    const tipo = f.querySelector('input[name=tipo]:checked').value;
    const struttura = tipo === 'struttura';
    document.querySelectorAll('[data-solo="struttura"]').forEach((el) => { el.hidden = !struttura; });
    document.querySelectorAll('[data-solo="medico"]').forEach((el) => { el.hidden = struttura; });
    document.querySelector('[data-etichetta-nome]').textContent = struttura ? 'Nome del referente' : 'Nome';
    document.querySelector('[data-etichetta-cognome]').textContent = struttura ? 'Cognome del referente (facoltativo)' : 'Cognome';
}
f.addEventListener('change', (e) => { if (e.target.name === 'tipo') aggiornaTipo(); });
$('captcha-nuova').addEventListener('click', nuovaDomanda);

f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const g = (k) => String(f[k]?.value ?? '').trim();
    const tipo = f.querySelector('input[name=tipo]:checked').value;
    const dati = {
        tipo, nome: g('nome'), cognome: g('cognome'), struttura: g('struttura'), specializzazione: g('specializzazione'),
        citta: g('citta'), provincia: g('provincia'), indirizzo: g('indirizzo'), telefono: g('telefono'), email: g('email'),
        partita_iva: g('partita_iva'), messaggio: g('messaggio'), sito: f.sito.value,
        consenso_privacy: f.consenso_privacy.checked, captcha_token: tokenCaptcha, captcha_risposta: g('captcha_risposta'),
    };
    const errori = [];
    if (tipo === 'struttura' && !dati.struttura) errori.push('Indica il nome della struttura');
    if (!dati.nome) errori.push('Indica il nome');
    if (tipo !== 'struttura' && !dati.cognome) errori.push('Indica il cognome');
    if (tipo !== 'struttura' && !dati.specializzazione) errori.push('Indica la specializzazione');
    if (!dati.citta) errori.push('Indica la città');
    if (!/^[+0-9 ().-]{6,30}$/.test(dati.telefono)) errori.push('Indica un numero di telefono valido');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(dati.email)) errori.push('Indica un\'email valida');
    if (!dati.captcha_risposta) errori.push('Rispondi alla verifica di sicurezza');
    if (!dati.consenso_privacy) errori.push('Serve l\'accettazione dell\'informativa privacy');
    $('msg').hidden = false;
    if (errori.length) return messaggio($('msg'), errori);
    messaggio($('msg'), '');
    const btn = $('invia');
    btn.disabled = true;
    try {
        await api('candidatura', { dati });
        location.href = 'richiesta-inviata.html';
    } catch (err) {
        messaggio($('msg'), err.message);
        btn.disabled = false;
        nuovaDomanda();   // la domanda appena usata non vale più
    }
});

aggiornaTipo();
nuovaDomanda();

