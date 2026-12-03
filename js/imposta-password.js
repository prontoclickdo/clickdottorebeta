// Click Dottore - script della pagina imposta-password.html
import { supabase, messaggio } from '../app.js?v=11';
const $ = (id) => document.getElementById(id);
const mostra = (id) => ['attesa', 'vista-form', 'vista-errore'].forEach((v) => { $(v).hidden = v !== id; });

// Link ricevuto per email: ?token_hash=...&type=invite|recovery. Il codice monouso viene verificato solo
// quando si salva la password (i programmi che aprono in anticipo i link nelle email non lo consumano).
const parametri = new URLSearchParams(location.search);
let codice = parametri.get('token_hash');
const tipo = parametri.get('type');
const hash = new URLSearchParams(location.hash.slice(1));
let pronto = false;
const apri = (session) => {
    if (pronto || !session) return;
    pronto = true;
    $('per-utente').textContent = `Account: ${session.user.email}`;
    history.replaceState(null, '', location.pathname);
    mostra('vista-form');
};

if (codice && /^[A-Za-z0-9_-]{10,200}$/.test(codice) && ['invite', 'recovery'].includes(tipo)) {
    // l'indirizzo con il codice non resta nella cronologia del browser
    history.replaceState(null, '', location.pathname);
    $('per-utente').textContent = tipo === 'invite' ? "Attivazione dell'account" : 'Reimpostazione della password';
    pronto = true;
    mostra('vista-form');
} else if (hash.get('error') || codice) {
    codice = null;
    mostra('vista-errore');
} else if (hash.get('access_token') && hash.get('refresh_token')) {
    // link inviati prima dell'aggiornamento (token nell'indirizzo): ancora validi fino alla loro scadenza
    const { data, error } = await supabase.auth.setSession({ access_token: hash.get('access_token'), refresh_token: hash.get('refresh_token') });
    history.replaceState(null, '', location.pathname);
    if (error || !data.session) mostra('vista-errore'); else apri(data.session);
} else {
    // pagina aperta con una sessione già attiva (es. dopo aver verificato il codice e ricaricato)
    const { data } = await supabase.auth.getSession();
    if (data.session) apri(data.session); else mostra('vista-errore');
}

$('form-password').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    $('msg').hidden = false;
    if (f.password.value.length < 8) return messaggio($('msg'), 'La password deve avere almeno 8 caratteri');
    if (f.password.value !== f.conferma.value) return messaggio($('msg'), 'Le due password non coincidono');
    $('btn-salva').disabled = true;
    if (codice) {
        // verifica del codice monouso del link: crea la sessione con cui salvare la password
        const { error: errCodice } = await supabase.auth.verifyOtp({ token_hash: codice, type: tipo });
        if (errCodice) { mostra('vista-errore'); return; }
        codice = null;
    }
    const { error } = await supabase.auth.updateUser({ password: f.password.value });
    if (error) {
        messaggio($('msg'), /weak|short|pwned|leaked/i.test(error.message) ? 'Password troppo debole o già comparsa in fughe di dati: scegline un\'altra' : 'Salvataggio non riuscito, riprova');
        $('btn-salva').disabled = false;
        return;
    }
    // nuovo paziente arrivato dalla pagina di un medico: torna alla prenotazione
    let torna = '';
    try { torna = localStorage.getItem('cd_torna') || ''; localStorage.removeItem('cd_torna'); } catch (_) { /* niente */ }
    location.replace(/^prenota\.html\?[\w=&%-]*$/.test(torna) ? torna : 'area.html');
});

