// Click Dottore - script della pagina accedi.html
import { supabase, api, messaggio, sessioneValida } from '../app.js?v=10';
const $ = (id) => document.getElementById(id);

// dopo l'accesso torna alla prenotazione, se si arriva da lì
const torna = new URLSearchParams(location.search).get('torna') || '';
const destinazione = /^prenota\.html\?[\w=&%-]*$/.test(torna) ? torna : 'area.html';

if (await sessioneValida()) location.replace(destinazione);

$('link-recupero').addEventListener('click', () => { $('vista-accesso').hidden = true; $('vista-recupero').hidden = false; });
$('link-accesso').addEventListener('click', () => { $('vista-recupero').hidden = true; $('vista-accesso').hidden = false; });

$('form-accesso').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const btn = $('btn-accedi');
    btn.disabled = true; btn.textContent = 'Accesso in corso...';
    const { error } = await supabase.auth.signInWithPassword({ email: f.email.value.trim().toLowerCase(), password: f.password.value });
    if (error) {
        $('msg-accesso').hidden = false;
        messaggio($('msg-accesso'), /invalid/i.test(error.message) ? 'Email o password non corretti'
            : /confirm/i.test(error.message) ? "Prima conferma la tua email con il link che ti abbiamo inviato"
            : 'Accesso non riuscito, riprova tra poco');
        btn.disabled = false; btn.textContent = 'Accedi';
        return;
    }
    location.replace(destinazione);
});

$('form-recupero').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-recupero');
    btn.disabled = true;
    try {
        await api('recupero-password', { dati: { email: e.currentTarget.email.value.trim() } });
        $('msg-recupero').hidden = false;
        messaggio($('msg-recupero'), "Se l'email corrisponde a un account attivo, riceverai a breve il link per reimpostare la password. Controlla anche nella cartella spam.", 'ok');
    } catch (err) {
        $('msg-recupero').hidden = false;
        messaggio($('msg-recupero'), err.message);
        btn.disabled = false;
    }
});

