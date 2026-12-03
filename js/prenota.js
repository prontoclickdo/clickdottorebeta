// Click Dottore - script della pagina prenota.html
import { supabase, api, esc, euro, data, quando, durata, ticketImporto, htmlCampiPaziente, leggiPaziente, erroriPaziente, messaggio, slotLiberi, selettoreSlot, seguiCambioUtente, sessioneValida } from '../app.js?v=11';
seguiCambioUtente();

const params = new URLSearchParams(location.search);
const medicoId = params.get('medico') || '';
// "Torna alla ricerca" riporta ai risultati da cui si è arrivati, con la ricerca già compilata:
// se si arriva direttamente dai risultati si torna indietro (stessa posizione nella pagina),
// altrimenti (per esempio dopo accesso o registrazione) si riapre l'ultima ricerca fatta nelle ultime 24 ore
(() => {
    let dalRisultati = false, ultima = '';
    try {
        const da = new URL(document.referrer);
        dalRisultati = da.origin === location.origin && /\/cerca(\.html)?$/.test(da.pathname);
        if (dalRisultati) ultima = da.pathname + da.search;
    } catch (_) { /* arrivo diretto */ }
    if (!ultima) { try { const r = JSON.parse(localStorage.getItem('cd_ultima_ricerca') || 'null'); if (r && Date.now() - r.il < 864e5) ultima = r.url || ''; } catch (_) { /* storage non disponibile */ } }
    if (!/^\/?cerca\.html(\?[^#]*)?$/.test(ultima)) return;
    document.querySelectorAll('[data-torna-ricerca]').forEach((a) => {
        a.href = ultima;
        a.addEventListener('click', (e) => {
            if (!document.getElementById('riepilogo').hidden) return;   // dal riepilogo si torna ai dati (vedi sotto)
            if (dalRisultati && history.length > 1) { e.preventDefault(); history.back(); }
        });
    });
})();
const $ = (id) => document.getElementById(id);
let hubs = [], hubScelto = null, luogoPaziente = null;
let medico, prestazioni = [], importoTicket = 1000, paziente = null, prestazioneId = null, slotScelto = null, richiesta = null;
const torna = `prenota.html?medico=${medicoId}`;

function testata(staff) {
    $('testata-destra').innerHTML = paziente || staff
        ? `<a href="${staff ? 'area.html' : 'area-paziente.html'}" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 text-slate-700 hover:border-skybrand-400 transition"><i class="fa-solid fa-user"></i><span class="hidden sm:inline">${staff ? 'Area riservata' : 'La mia area'}</span></a>`
        : `<a href="accedi.html?torna=${encodeURIComponent(torna)}" class="text-slate-600 hover:text-skybrand-600 transition">Accedi</a>
           <a href="registrati.html" class="px-3.5 py-2 bg-skybrand-500 hover:bg-skybrand-600 text-white font-semibold rounded-xl transition">Registrati</a>`;
}

const infoPrestazione = (p) => [
    `Durata ${durata(p.durata_minuti || 30)}`,
    p.prezzo_visita_cents != null ? `prezzo ${euro(p.prezzo_visita_cents)}` : '',
].filter(Boolean).join(' · ');

async function avvia() {
    if (!/^[0-9a-f-]{36}$/i.test(medicoId)) return nonTrovato();
    const sessione = await sessioneValida();
    const sess = { session: sessione };
    let staff = false;
    if (sess.session) {
        const { data: paz } = await supabase.from('pazienti').select('*').eq('id', sess.session.user.id).maybeSingle();
        paziente = paz || null;
        if (!paziente) {
            const { data: prof } = await supabase.from('profili').select('id').eq('id', sess.session.user.id).maybeSingle();
            staff = !!prof;
        }
    }
    testata(staff);
    const [{ data: m }, { data: pr }, q] = await Promise.all([
        supabase.from('medici_pubblici').select('*').eq('id', medicoId).maybeSingle(),
        supabase.from('prestazioni_pubbliche').select('*').eq('medico_id', medicoId).order('nome'),
        ticketImporto(),
    ]);
    if (!m || !pr || !pr.length) return nonTrovato();
    medico = m; prestazioni = pr; importoTicket = q;
    const prestazionePreferita = params.get('prestazione') || '';
    $('medico-nome').textContent = `${m?.genere === 'F' ? 'Dott.ssa' : m?.genere === 'A' && m?.titolo ? m.titolo : 'Dott.'} ${m.nome} ${m.cognome}`;
    $('medico-info').textContent = `${m.specializzazione} · ${m.citta}`;
    $('caricamento').hidden = true;
    $('contenuto').hidden = false;

    const nonPrenotabile = m.prenotabile === false;
    if (!paziente || nonPrenotabile) {
        // chi non ha fatto l'accesso vede tutte le prestazioni con i prezzi; per prenotare accede o si registra.
        // Medico con abbonamento sospeso: prestazioni visibili, prenotazioni bloccate per tutti.
        const tornaA = (pid) => `prenota.html?medico=${encodeURIComponent(medicoId)}${pid ? `&prestazione=${encodeURIComponent(pid)}` : ''}`;
        const ordinate = [...pr].sort((a, b) => (/visita/i.test(b.nome) - /visita/i.test(a.nome)) || a.nome.localeCompare(b.nome, 'it'));
        $('listino-nota').textContent = `Prezzi stabiliti dal medico, comprensivi del ticket di prenotazione.`;
        $('anteprima-prestazioni').innerHTML = ordinate.map((p) => `
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 py-3">
                <div class="min-w-0">
                    <div class="font-medium text-slate-900">${esc(p.nome)}</div>
                    <div class="text-xs text-slate-500">Durata ${esc(durata(p.durata_minuti || 30))}</div>
                </div>
                <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <span class="font-bold text-slate-900">${p.prezzo_visita_cents != null ? euro(p.prezzo_visita_cents) : '<span class="text-sm font-medium text-slate-500">Tariffa da concordare</span>'}</span>
                    ${staff || nonPrenotabile ? '' : `<a href="accedi.html?torna=${encodeURIComponent(tornaA(p.id))}" data-prenota-anonimo="${esc(tornaA(p.id))}" class="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-skybrand-500 hover:bg-skybrand-600 text-white transition">Prenota</a>`}
                </div>
            </div>`).join('');
        $('listino-pubblico').hidden = false;
        if (nonPrenotabile) {
            $('medico-info').insertAdjacentHTML('afterend', '<p class="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 bg-slate-100 border border-slate-200 rounded-lg px-3 py-1.5"><i class="fa-solid fa-lock mr-1.5"></i>Al momento non disponibile per prenotazioni</p>');
            return;
        }
        if (staff) { $('personale').hidden = false; return; }
        $('link-accedi').href = `accedi.html?torna=${encodeURIComponent(tornaA(prestazionePreferita))}`;
        $('link-registrati').href = `registrati.html?torna=${encodeURIComponent(tornaA(prestazionePreferita))}`;
        $('serve-account').hidden = false;
        // "Prenota" su una prestazione: porta al riquadro di accesso/registrazione, che poi riporta qui con la prestazione scelta
        $('anteprima-prestazioni').addEventListener('click', (e) => {
            const a = e.target.closest('[data-prenota-anonimo]');
            if (!a) return;
            e.preventDefault();
            const t = a.dataset.prenotaAnonimo;
            $('link-accedi').href = `accedi.html?torna=${encodeURIComponent(t)}`;
            $('link-registrati').href = `registrati.html?torna=${encodeURIComponent(t)}`;
            $('serve-account').scrollIntoView({ behavior: 'smooth', block: 'center' });
            $('serve-account').classList.add('ring-2', 'ring-skybrand-400');
            setTimeout(() => $('serve-account').classList.remove('ring-2', 'ring-skybrand-400'), 1600);
        });
        return;
    }

    $('prestazioni').innerHTML = pr.map((p) => `
        <label class="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 hover:border-skybrand-300 cursor-pointer transition">
            <input type="radio" name="prestazione_id" value="${esc(p.id)}" class="mt-1 w-4 h-4 shrink-0">
            <span class="min-w-0"><span class="block font-semibold text-slate-900">${esc(p.nome)}</span>
            ${p.descrizione ? `<span class="block text-xs text-slate-500 mt-0.5">${esc(p.descrizione)}</span>` : ''}
            <span class="block text-xs text-slate-500 mt-0.5">${esc(infoPrestazione(p))}</span></span>
        </label>`).join('');
    $('campi-paziente').innerHTML = htmlCampiPaziente({
        nome: paziente.nome, cognome: paziente.cognome, codice_fiscale: paziente.codice_fiscale,
        data_nascita: paziente.data_nascita, telefono: paziente.telefono, email: paziente.email,
    });
    $('modulo').hidden = false;
    avviaSceltaHub();
    const iniziale = params.get('prestazione') || (pr.length === 1 ? pr[0].id : '');
    const radio = [...document.querySelectorAll('input[name=prestazione_id]')].find((r) => r.value === iniziale);
    if (radio) { radio.checked = true; scegliPrestazione(iniziale); }
}

async function scegliPrestazione(id) {
    prestazioneId = id;
    slotScelto = null;
    $('slot').innerHTML = '<p class="text-sm text-slate-500"><i class="fa-solid fa-spinner fa-spin mr-2"></i>Carico gli orari liberi...</p>';
    try {
        const slots = await slotLiberi(id);
        if (prestazioneId !== id) return;
        selettoreSlot($('slot'), slots, (iso) => { slotScelto = iso; });
    } catch (err) {
        $('slot').innerHTML = `<p class="text-sm text-red-700">${esc(err.message)}</p>`;
    }
}


// ---------------- Hub di riferimento ----------------
// Il paziente sceglie sempre l'hub (anche se il medico fa a sua volta da hub, il suo studio è solo una delle opzioni),
// con il suggerimento dell'hub del suo comune o del più vicino.
const normalizza = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)/g, ' ').replace(/['’`´.-]+/g, ' ').replace(/\s+/g, ' ').trim();
const distanza = (a, b) => {
    const r = Math.PI / 180;
    const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
};
let comuni = null, caricamentoComuni = null, suggeriti = [];

function caricaComuni() {
    if (caricamentoComuni) return caricamentoComuni;
    caricamentoComuni = fetch('vendor/comuni/comuni.json?v=1')
        .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
        .then((dati) => {
            comuni = dati.map((c) => {
                const nome = String(c.nome || '').split('/')[0].trim();
                return { nome, sigla: c.sigla || '', provincia: c.provincia?.nome || '', norm: normalizza(nome) };
            });
            if (document.activeElement === $('comune-paziente')) suggerisciComuni($('comune-paziente').value);
        })
        .catch(() => { caricamentoComuni = null; });
    return caricamentoComuni;
}

async function geocodifica(nome, provincia) {
    try {
        const q = [nome, provincia, 'Italia'].filter(Boolean).join(', ');
        const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=it&accept-language=it&q=${encodeURIComponent(q)}`);
        const [p] = await r.json();
        return p ? { lat: Number(p.lat), lng: Number(p.lon) } : null;
    } catch (_) { return null; }
}

// ordine: stesso comune del paziente, poi i più vicini al paziente (o, se non lo conosciamo, al medico)
function ordinaHub() {
    const rif = luogoPaziente?.lat != null ? luogoPaziente : (medico?.lat != null ? { lat: medico.lat, lng: medico.lng } : null);
    const comune = normalizza(luogoPaziente?.nome || '');
    return [...hubs].map((h) => ({
        ...h,
        stesso: !!comune && normalizza(h.citta) === comune,
        km: rif && h.lat != null && h.lng != null ? distanza(rif, h) : null,
    })).sort((a, b) => (b.stesso - a.stesso) || ((a.km ?? 1e9) - (b.km ?? 1e9)) || a.nome.localeCompare(b.nome, 'it'));
}

function disegnaHub(suggerisci = true) {
    const el = $('hub-scelta');
    if (!hubs.length) {
        el.innerHTML = '<p class="text-sm text-slate-500">Al momento nessun hub può gestire prenotazioni online: riprova tra qualche giorno.</p>';
        return;
    }
    const ordinati = ordinaHub();
    // la scelta è del paziente (obbligatoria): nessun hub selezionato in automatico
    if (hubScelto && !ordinati.some((h) => h.id === hubScelto)) hubScelto = null;
    el.innerHTML = `
        <label class="block mb-3 relative"><span class="block text-xs font-semibold text-slate-600 mb-1">Il tuo comune (per suggerirti l'hub più comodo)</span>
            <input id="comune-paziente" type="text" autocomplete="off" value="${esc(luogoPaziente?.etichetta || '')}" placeholder="Es. Matera" class="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-skybrand-200 focus:border-skybrand-400">
            <div id="comuni-suggeriti" hidden class="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-y-auto"></div>
        </label>
        <div class="space-y-2">${ordinati.map((h, i) => `
            <label class="flex items-start gap-3 p-3.5 rounded-xl border ${h.id === hubScelto ? 'border-skybrand-400 bg-skybrand-50/50' : 'border-slate-200'} hover:border-skybrand-300 cursor-pointer transition">
                <input type="radio" name="hub_scelto" value="${esc(h.id)}" ${h.id === hubScelto ? 'checked' : ''} class="mt-1 w-4 h-4 shrink-0">
                <span class="min-w-0 flex-1"><span class="block font-semibold text-slate-900">${esc(h.nome)} <span class="ml-1 text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full">${h.tipo === 'medico' ? 'Medico+hub' : 'Hub'}</span>${h.id === medico.hub_proprio ? ' <span class="ml-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">Studio del medico che prenoti</span>' : ''}</span>
                <span class="block text-xs text-slate-500 mt-0.5">${esc([h.indirizzo, h.citta].filter(Boolean).join(', '))}${h.km != null ? ` · ${h.km < 1 ? 'meno di 1' : Math.round(h.km)} km` : ''}</span></span>
            </label>`).join('')}</div>`;
}

function suggerisciComuni(testo) {
    const box = $('comuni-suggeriti');
    const q = normalizza(testo);
    if (!q) { box.hidden = true; return; }   // le proposte compaiono solo dopo almeno una lettera
    if (!comuni) { caricaComuni(); return; }
    const inizio = comuni.filter((c) => c.norm.startsWith(q));
    const parola = comuni.filter((c) => !c.norm.startsWith(q) && c.norm.includes(' ' + q));
    suggeriti = [...inizio, ...parola].slice(0, 30);
    box.innerHTML = suggeriti.length ? suggeriti.map((c, i) => `
        <button type="button" data-comune="${i}" class="w-full text-left px-4 py-2 hover:bg-skybrand-50 text-sm text-slate-700">${esc(c.nome)} <span class="text-slate-400">(${esc(c.sigla)})</span></button>`).join('')
        : '<div class="px-4 py-3 text-sm text-slate-500">Nessun comune trovato</div>';
    box.hidden = false;
}

async function scegliComune(c) {
    $('comuni-suggeriti').hidden = true;
    const etichetta = `${c.nome} (${c.sigla})`;
    $('comune-paziente').value = etichetta;
    const pos = await geocodifica(c.nome, c.provincia);
    luogoPaziente = { nome: c.nome, etichetta, lat: pos?.lat ?? null, lng: pos?.lng ?? null };
    disegnaHub(true);
}

async function avviaSceltaHub() {
    const { data: elenco } = await supabase.from('hub_prenotabili').select('*').order('nome');
    hubs = (elenco || []).map((h) => ({ ...h, lat: h.lat != null ? Number(h.lat) : null, lng: h.lng != null ? Number(h.lng) : null }));
    // comune ricordato dall'ultima prenotazione del paziente
    if (paziente?.citta) {
        const nome = String(paziente.citta).replace(/\s*\([^)]*\)\s*$/, '').trim();
        const sigla = (String(paziente.citta).match(/\(([^)]+)\)\s*$/) || [])[1] || '';
        luogoPaziente = { nome, etichetta: paziente.citta, lat: null, lng: null };
        disegnaHub(true);
        const pos = await geocodifica(nome, sigla);
        if (pos) { luogoPaziente = { ...luogoPaziente, ...pos }; }
    }
    disegnaHub(true);
}

document.addEventListener('focusin', (e) => { if (e.target.id === 'comune-paziente') caricaComuni(); });
document.addEventListener('input', (e) => { if (e.target.id === 'comune-paziente') suggerisciComuni(e.target.value); });
document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-comune]');
    if (b) return scegliComune(suggeriti[Number(b.dataset.comune)]);
    if (!e.target.closest('#comune-paziente, #comuni-suggeriti') && $('comuni-suggeriti')) $('comuni-suggeriti').hidden = true;
});
document.addEventListener('keydown', (e) => {
    if (e.target.id === 'comune-paziente' && e.key === 'Enter') {
        e.preventDefault();
        if (suggeriti[0] && !$('comuni-suggeriti').hidden) scegliComune(suggeriti[0]);
    }
});
document.addEventListener('change', (e) => {
    if (e.target.name === 'hub_scelto') { hubScelto = e.target.value; disegnaHub(false); }
});

function nonTrovato() { $('caricamento').hidden = true; $('non-trovato').hidden = false; }

$('modulo').addEventListener('change', (e) => {
    if (e.target.name === 'prestazione_id') scegliPrestazione(e.target.value);
});

$('modulo').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const { paziente: dati, note } = leggiPaziente(form);
    const errori = [];
    if (!prestazioneId) errori.push('Scegli la prestazione');
    else if (!slotScelto) errori.push('Scegli giorno e ora della visita');
    errori.push(...erroriPaziente(dati));
    if (!hubScelto) errori.push(hubs.length ? 'Scegli l\'hub o il medico+hub che seguirà la tua prenotazione' : 'Al momento nessun hub può gestire prenotazioni online: riprova tra qualche giorno');
    if (!form.consenso_privacy.checked || !form.consenso_dati_sanitari.checked) errori.push('Per prenotare servono entrambi i consensi');
    if (errori.length) { $('errori-modulo').hidden = false; messaggio($('errori-modulo'), errori); return; }
    $('errori-modulo').hidden = true;

    const hubR = hubs.find((h) => h.id === hubScelto);
    if (hubs.length && !hubR) { $('errori-modulo').hidden = false; messaggio($('errori-modulo'), ['Scegli l\'hub di riferimento']); return; }
    richiesta = {
        prestazione_id: prestazioneId, inizio: slotScelto, paziente: dati, note, consenso_privacy: true, consenso_dati_sanitari: true, sito: form.sito.value,
        hub_id: hubScelto || undefined, citta_paziente: luogoPaziente?.etichetta || undefined,
    };
    const pr = prestazioni.find((p) => p.id === prestazioneId);
    const riga = (k, v) => `<div><dt class="text-xs text-slate-500">${k}</dt><dd class="font-medium text-slate-900 break-words">${esc(v)}</dd></div>`;
    $('riepilogo-dati').innerHTML = [
        riga('Medico', `${medico?.genere === 'F' ? 'Dott.ssa' : medico?.genere === 'A' && medico?.titolo ? medico.titolo : 'Dott.'} ${medico.nome} ${medico.cognome} · ${medico.specializzazione}`),
        riga('Prestazione', pr?.nome || ''),
        riga('Data e ora', quando(slotScelto)),
        riga('Durata', durata(pr?.durata_minuti || 30)),
        pr?.prezzo_visita_cents != null ? riga('Prezzo della prestazione', euro(pr.prezzo_visita_cents)) : riga('Prezzo della prestazione', 'Da concordare con il medico'),
        riga('Ticket prenotazione', euro(importoTicket)),
        riga('Differenza da pagare al medico alla visita', pr?.prezzo_visita_cents != null ? euro(Math.max(0, pr.prezzo_visita_cents - importoTicket)) : 'Da concordare con il medico'),
        hubR ? riga(hubR.tipo === 'medico' ? 'Medico+hub di riferimento' : 'Hub di riferimento', `${hubR.nome}${hubR.citta ? ` · ${hubR.citta}` : ''}`) : '',
        riga('Paziente', `${dati.nome} ${dati.cognome}`),
        riga('Codice fiscale', dati.codice_fiscale),
        riga('Data di nascita', data(dati.data_nascita)),
        riga('Telefono', dati.telefono),
        riga('Email', dati.email),
        note ? riga('Note', note) : '',
    ].join('');
    form.hidden = true;
    $('riepilogo').hidden = false;
    $('torna-ricerca-testo').textContent = 'Torna ai tuoi dati';
    // il riepilogo è un passo della cronologia: "indietro" del browser riporta al modulo compilato
    if (history.state?.passo !== 'riepilogo') history.pushState({ passo: 'riepilogo' }, '');
    messaggio($('errori-invio'), '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
});

// dal riepilogo si torna al modulo con tutti i dati e i consensi già inseriti
function tornaAlModulo() {
    if ($('riepilogo').hidden) return;
    $('riepilogo').hidden = true;
    $('modulo').hidden = false;
    $('torna-ricerca-testo').textContent = 'Torna alla ricerca';
    const consensi = $('modulo').consenso_privacy;
    (consensi?.closest('section') || $('modulo')).scrollIntoView({ behavior: 'smooth', block: 'start' });
}
const indietroDalRiepilogo = () => (history.state?.passo === 'riepilogo' ? history.back() : tornaAlModulo());
window.addEventListener('popstate', () => { if (history.state?.passo !== 'riepilogo') tornaAlModulo(); });
$('btn-modifica').addEventListener('click', indietroDalRiepilogo);
$('torna-ricerca').addEventListener('click', (e) => {
    if ($('riepilogo').hidden) return;
    e.preventDefault();
    indietroDalRiepilogo();
});

$('btn-invia').addEventListener('click', async () => {
    const btn = $('btn-invia');
    btn.disabled = true;
    $('btn-invia-testo').textContent = 'Invio in corso...';
    try {
        const r = await api('richiesta-online', { dati: richiesta, conAccesso: true });
        $('codice-inviato').textContent = r.codice;
        $('riepilogo').hidden = true;
        $('inviata').hidden = false;
        $('torna-ricerca-testo').textContent = 'Torna alla ricerca';
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
        $('errori-invio').hidden = false;
        messaggio($('errori-invio'), err.message);
        btn.disabled = false;
        $('btn-invia-testo').textContent = 'Invia la richiesta al medico';
        if (/orario/i.test(err.message) && prestazioneId) {
            // l'orario è stato preso da altri: torno alla scelta con gli orari aggiornati
            $('riepilogo').hidden = true; $('modulo').hidden = false;
            $('torna-ricerca-testo').textContent = 'Torna alla ricerca';
            $('errori-modulo').hidden = false; messaggio($('errori-modulo'), err.message);
            scegliPrestazione(prestazioneId);
        }
    }
});

avvia().catch(() => nonTrovato());

