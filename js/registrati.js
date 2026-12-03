// Click Dottore - script della pagina registrati.html
import { supabase, api, erroriPaziente, messaggio } from '../app.js?v=11';
const $ = (id) => document.getElementById(id);

// se si arriva dalla pagina di un medico, dopo l'attivazione dell'account si torna alla prenotazione
const torna = new URLSearchParams(location.search).get('torna') || '';
if (/^prenota\.html\?[\w=&%-]*$/.test(torna)) {
    try { localStorage.setItem('cd_torna', torna); } catch (_) { /* memoria del browser non disponibile */ }
    document.querySelectorAll('a[href="accedi.html"]').forEach((l) => { l.href = `accedi.html?torna=${encodeURIComponent(torna)}`; });
}

const { data: s } = await supabase.auth.getSession();
if (s.session) location.replace(/^prenota\.html\?/.test(torna) ? torna : 'area-paziente.html');

const f = $('form-registrati');

// verifica di sicurezza: ogni domanda vale per un solo invio
let tokenCaptcha = '';
// dopo 3 risposte sbagliate la verifica si sospende per 2 ore: il modulo resta bloccato fino allo sblocco
let timerSblocco = null;
function bloccaVerifica(bloccata) {
    f.captcha_risposta.disabled = bloccata;
    $('captcha-nuova').disabled = bloccata;
    $('btn-registrati').disabled = bloccata;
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
$('captcha-nuova').addEventListener('click', nuovaDomanda);
nuovaDomanda();
// solo maggiorenni: data di nascita fino a 18 anni fa
const diciottoAnniFa = new Date(); diciottoAnniFa.setFullYear(diciottoAnniFa.getFullYear() - 18);
f.data_nascita.max = diciottoAnniFa.toISOString().slice(0, 10);

f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const g = (k) => String(f[k].value ?? '').trim();
    const dati = {
        nome: g('nome'), cognome: g('cognome'),
        codice_fiscale: g('codice_fiscale').toUpperCase().replace(/\s/g, ''),
        data_nascita: g('data_nascita'), telefono: g('telefono'), email: g('email').toLowerCase(),
        consenso_privacy: f.consenso_privacy.checked, sito: f.sito.value,
        captcha_token: tokenCaptcha, captcha_risposta: g('captcha_risposta'),
    };
    const errori = erroriPaziente(dati);
    if (dati.data_nascita && dati.data_nascita > f.data_nascita.max) errori.push("L'account può essere creato solo da persone maggiorenni: per un minore prenota dall'account di chi ne ha la responsabilità genitoriale");
    if (!dati.captcha_risposta) errori.push('Rispondi alla verifica di sicurezza');
    if (!dati.consenso_privacy) errori.push("Per registrarti devi accettare l'informativa privacy e i termini");
    $('msg').hidden = false;
    if (errori.length) return messaggio($('msg'), errori);
    messaggio($('msg'), '');
    const btn = $('btn-registrati');
    btn.disabled = true; btn.textContent = 'Invio in corso...';
    try {
        await api('registrati', { dati });
        $('email-inviata').textContent = dati.email;
        $('vista-form').hidden = true;
        $('vista-inviata').hidden = false;
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
        $('msg').hidden = false;
        messaggio($('msg'), err.message);
        btn.disabled = false; btn.textContent = 'Registrati';
        nuovaDomanda();   // la domanda appena usata non vale più
    }
});

