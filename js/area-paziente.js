// Click Dottore - script della pagina area-paziente.html
import { supabase, api, esc, dataOra, quando, erroriPaziente, messaggio, seguiCambioUtente, sessioneValida } from '../app.js?v=11';
seguiCambioUtente();
const $ = (id) => document.getElementById(id);

// stati visti dal paziente
const STATI_PAZIENTE = {
    richiesta: ['In attesa della conferma del medico', 'bg-amber-50 text-amber-700'],
    da_pagare: ['Confermata dal medico: paga la quota', 'bg-skybrand-50 text-skybrand-700'],
    confermata: ['Visita confermata', 'bg-emerald-50 text-emerald-700'],
    completata: ['Visita svolta', 'bg-slate-100 text-slate-600'],
    rifiutata: ['Non accettata dal medico', 'bg-red-50 text-red-700'],
    annullata: ['Annullata', 'bg-red-50 text-red-700'],
    rimborsata: ['Annullata e rimborsata', 'bg-red-50 text-red-700'],
    scaduta: ['Scaduta', 'bg-slate-100 text-slate-500'],
};
const badge = (stato) => {
    const [t, c] = STATI_PAZIENTE[stato] || [stato, 'bg-slate-100 text-slate-600'];
    return `<span class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${c}">${esc(t)}</span>`;
};

// scelta del modo di pagamento: mostra il pannello corrispondente
document.addEventListener('change', (e) => {
    const r = e.target.closest('[data-modo]');
    if (!r) return;
    const box = r.closest('[data-pagamento]');
    box.querySelectorAll('[data-pannello]').forEach((p) => { p.hidden = p.dataset.pannello !== r.value; });
});

// Aggiornamento in tempo reale: quando il medico o l'hub confermano, rifiutano, spostano o registrano il pagamento,
// l'elenco "Le mie prenotazioni" si aggiorna da solo (il database invia solo le prenotazioni del paziente).
// Se il paziente sta compilando il pagamento o confermando un annullamento si aspetta che finisca.
let attesaAggiornamento = null;
const occupato = () => !!document.querySelector('#elenco [data-recesso]:checked, #elenco [data-confermato="1"], #elenco button:disabled');
function aggiornaElenco() {
    clearTimeout(attesaAggiornamento);
    attesaAggiornamento = setTimeout(async () => {
        if (occupato()) return aggiornaElenco();
        const aperti = [...document.querySelectorAll('#elenco [data-modo]:checked')].map((r) => [r.name, r.value]);
        try { await caricaPrenotazioni(); } catch (_) { /* si riprova al prossimo aggiornamento */ }
        // la scelta "online / di persona" già fatta resta selezionata
        for (const [nome, valore] of aperti) {
            const r = document.querySelector(`#elenco [name="${CSS.escape(nome)}"][value="${CSS.escape(valore)}"]`);
            if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
        }
    }, 600);
}
function ascoltaPrenotazioni(uid) {
    supabase.channel(`mie-prenotazioni-${uid}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'prenotazioni', filter: `paziente_id=eq.${uid}` }, aggiornaElenco)
        .subscribe();
    // rete di sicurezza se la connessione in tempo reale cade
    setInterval(aggiornaElenco, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) aggiornaElenco(); });
}

// pagamento e annullamento delle richieste
document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-paga], [data-annulla]');
    if (!b) return;
    const box = b.closest('article').querySelector('[data-msg]');
    if (b.dataset.annulla && b.dataset.confermato !== '1') {
        b.dataset.confermato = '1';
        b.textContent = b.dataset.inAttesa ? 'Clicca di nuovo per annullare: la richiesta verrà cancellata del tutto'
            : !b.dataset.pagata ? 'Clicca di nuovo per annullare'
            : b.dataset.rimborso ? 'Clicca di nuovo per annullare: la quota ti verrà rimborsata'
            : 'Meno di 48 ore alla visita: la quota NON sarà rimborsata. Clicca di nuovo per annullare comunque';
        return;
    }
    b.disabled = true;
    try {
        if (b.dataset.paga) {
            const presaAtto = b.closest('article').querySelector('[data-recesso]');
            if (presaAtto && !presaAtto.checked) {
                b.disabled = false;
                box.hidden = false;
                messaggio(box, 'Per pagare online spunta la casella sopra il pulsante: chiedi l\'esecuzione immediata del servizio di prenotazione.');
                return;
            }
            const { url } = await api('paga', { dati: { id: b.dataset.paga, rinuncia_recesso: true }, conAccesso: true });
            location.href = url;
            return;
        }
        await api('annulla-richiesta', { dati: { id: b.dataset.annulla, senza_rimborso: !b.dataset.rimborso }, conAccesso: true });
        await caricaPrenotazioni();
    } catch (err) {
        box.hidden = false;
        messaggio(box, err.message);
        b.disabled = false;
    }
});

document.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-esci]')) return;
    await supabase.auth.signOut({ scope: 'local' });
    location.replace('/');
});

const s = { session: await sessioneValida() };
if (!s.session) { location.replace('accedi.html'); await new Promise(() => {}); }
const uid = s.session?.user.id;

const { data: paz } = await supabase.from('pazienti').select('*').eq('id', uid).maybeSingle();
if (!paz) {
    // utenza del personale: va nell'area riservata
    const { data: prof } = await supabase.from('profili').select('id').eq('id', uid).maybeSingle();
    if (prof) { location.replace('area.html'); await new Promise(() => {}); }
    $('caricamento').hidden = true;
    $('non-paziente').hidden = false;
} else {
    $('testata-destra').innerHTML = `
        <span class="hidden sm:block font-semibold text-slate-800">${esc(paz.nome)} ${esc(paz.cognome)}</span>
        <button type="button" data-esci class="px-3 py-2 border border-slate-300 rounded-xl text-slate-700 hover:border-skybrand-400 transition"><i class="fa-solid fa-right-from-bracket"></i><span class="hidden sm:inline ml-1.5">Esci</span></button>`;
    $('saluto').textContent = `Ciao ${paz.nome}`;
    const f = $('form-dati');
    for (const k of ['nome', 'cognome', 'codice_fiscale', 'data_nascita', 'telefono', 'email']) f[k].value = paz[k] ?? '';
    f.data_nascita.max = new Date().toISOString().slice(0, 10);
    await caricaPrenotazioni();
    $('caricamento').hidden = true;
    $('app').hidden = false;
    ascoltaPrenotazioni(uid);

    // cancellazione dell'account (art. 17 GDPR)
    $('form-elimina').addEventListener('submit', async (e) => {
        e.preventDefault();
        const conferma = String(e.currentTarget.conferma.value ?? '').trim().toUpperCase();
        $('msg-elimina').hidden = false;
        if (conferma !== 'ELIMINA') return messaggio($('msg-elimina'), 'Per confermare scrivi ELIMINA nel campo');
        $('btn-elimina').disabled = true;
        try {
            await api('elimina-account', { dati: { conferma }, conAccesso: true });
            messaggio($('msg-elimina'), 'Account cancellato. Ti abbiamo inviato una email di conferma.', 'ok');
            setTimeout(async () => { await supabase.auth.signOut({ scope: 'local' }); location.replace('/'); }, 2500);
        } catch (err) {
            messaggio($('msg-elimina'), err.message);
            $('btn-elimina').disabled = false;
        }
    });

    f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const g = (k) => String(f[k].value ?? '').trim();
        const dati = {
            nome: g('nome'), cognome: g('cognome'),
            codice_fiscale: g('codice_fiscale').toUpperCase().replace(/\s/g, ''),
            data_nascita: g('data_nascita'), telefono: g('telefono'), email: paz.email,
        };
        $('msg-dati').hidden = false;
        const errori = erroriPaziente(dati);
        if (errori.length) return messaggio($('msg-dati'), errori);
        $('btn-salva').disabled = true;
        try {
            await api('aggiorna-profilo', { dati, conAccesso: true });
            messaggio($('msg-dati'), 'Dati salvati', 'ok');
            $('saluto').textContent = `Ciao ${dati.nome}`;
        } catch (err) {
            messaggio($('msg-dati'), err.message);
        }
        $('btn-salva').disabled = false;
    });
}

async function caricaPrenotazioni() {
    const { data: righe, error } = await supabase.from('prenotazioni')
        .select('id, codice, stato, creata_il, visita_il, scadenza, pagata_il, spostata_dalla_struttura, nota_medico, motivo_rifiuto, quota_cents, medico:medici(nome, cognome, genere, titolo, specializzazione, citta, indirizzo), prestazione:prestazioni(nome)')
        .eq('paziente_id', uid)
        .order('creata_il', { ascending: false });
    const el = $('elenco');
    if (error) { el.innerHTML = `<div class="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-red-700">Impossibile caricare le prenotazioni, ricarica la pagina.</div>`; return; }
    if (!righe.length) {
        el.innerHTML = `<div class="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
            Non hai ancora richieste di prenotazione. <a href="/" class="text-skybrand-600 font-medium hover:text-skybrand-700">Cerca uno specialista</a></div>`;
        return;
    }
    // per i ticket da pagare: dove pagare di persona e se l'hub accetta il pagamento online
    const hubPagamento = new Map();
    await Promise.all(righe.filter((p) => p.stato === 'da_pagare' && !p.pagata_il).map(async (p) => {
        const { data } = await supabase.rpc('hub_per_pagamento', { p_prenotazione: p.id });
        hubPagamento.set(p.id, data?.[0] || null);
    }));
    el.innerHTML = righe.map((p) => {
        const m = p.medico;
        const dove = m?.indirizzo ? ` · ${esc(m.indirizzo)}, ${esc(m.citta)}` : '';
        const visita = p.visita_il
            ? `<p class="mt-3 text-sm ${p.stato === 'confermata' ? 'text-emerald-800 bg-emerald-50 border-emerald-200' : 'text-slate-700 bg-slate-50 border-slate-200'} border rounded-xl px-3.5 py-2.5"><i class="fa-regular fa-calendar${p.stato === 'confermata' ? '-check' : ''} mr-1.5"></i><strong>${esc(quando(p.visita_il))}</strong>${p.stato === 'confermata' ? dove : ''}</p>` : '';
        const hubP = hubPagamento.get(p.id);
        // solo le modalità accettate dall'hub (online solo se il suo conto Stripe è pronto)
        const online = !!hubP?.pagamento_online;
        const NOMI_PRESENZA = { pos: 'con carta o bancomat (POS)', contanti: 'in contanti', bonifico: 'con bonifico istantaneo' };
        const presenza = (hubP?.metodi_pagamento || ['pos', 'contanti']).filter((m) => NOMI_PRESENZA[m]).map((m) => NOMI_PRESENZA[m]);
        const elencoPresenza = presenza.length <= 1 ? (presenza[0] || '') : `${presenza.slice(0, -1).join(', ')} oppure ${presenza[presenza.length - 1]}`;
        const titoloPresenza = presenza.length === 1 && presenza[0].includes('bonifico') ? 'Bonifico istantaneo all\'hub' : 'Di persona presso l\'hub';
        const luogoHub = hubP ? [hubP.indirizzo, hubP.citta].filter(Boolean).join(', ') : '';
        const opzione = (valore, titolo, testo, attiva, scelta) => `
            <label class="flex items-start gap-3 p-3 rounded-xl border ${attiva ? 'border-slate-200 bg-white cursor-pointer hover:border-skybrand-300' : 'border-slate-200 bg-white opacity-60 cursor-not-allowed'} transition">
                <input type="radio" name="modo-${p.id}" value="${valore}" data-modo ${scelta ? 'checked' : ''} ${attiva ? '' : 'disabled'} class="mt-1 w-4 h-4 shrink-0">
                <span class="min-w-0"><span class="block text-sm font-semibold text-slate-900">${titolo}</span><span class="block text-xs text-slate-500 mt-0.5">${testo}</span></span>
            </label>`;
        const paga = p.stato === 'da_pagare' && !p.pagata_il ? `
            <div data-pagamento class="mt-3 rounded-xl border border-skybrand-200 bg-skybrand-50 p-3.5 space-y-3">
                <p class="text-sm text-slate-700">Il medico ha confermato. Paga il ticket di prenotazione entro <strong>${esc(quando(p.scadenza))}</strong>, altrimenti l'orario torna libero.</p>
                <div class="text-xs font-semibold text-slate-600 uppercase tracking-wider">Scegli una modalità di pagamento</div>
                ${!online && !presenza.length ? `<p class="text-sm text-slate-700">Contatta ${esc(hubP?.nome || 'l\'hub')} per sapere come pagare${hubP?.telefono ? ` (tel. ${esc(hubP.telefono)})` : ''}.</p>` : `
                <div class="grid grid-cols-1 ${online && presenza.length ? 'sm:grid-cols-2' : ''} gap-2">
                    ${online ? opzione('online', '<i class="fa-solid fa-credit-card mr-1.5 text-skybrand-600"></i>Online con carta', 'Pagamento sicuro con Stripe: la prenotazione si conferma subito.', true, true) : ''}
                    ${presenza.length ? opzione('presenza', `<i class="fa-solid fa-store mr-1.5 text-skybrand-600"></i>${titoloPresenza}`, `${elencoPresenza.charAt(0).toUpperCase() + elencoPresenza.slice(1)}${hubP ? ` presso ${esc(hubP.nome)}` : ' presso l\'hub'}.`, true, !online) : ''}
                </div>`}
                <div data-pannello="online" ${online ? '' : 'hidden'} class="space-y-3">
                    <label class="flex items-start gap-2.5 text-xs text-slate-600"><input type="checkbox" data-recesso class="mt-0.5 w-4 h-4 shrink-0">
                        <span>Chiedo che il servizio di prenotazione sia eseguito subito e prendo atto che, con il pagamento e la conferma della prenotazione, il servizio è interamente prestato e perdo il diritto di recesso (art. 59, comma 1, lettera a, del Codice del consumo). Restano valide le regole di annullamento e rimborso dei <a href="termini.html#rimborsi" target="_blank" class="text-skybrand-600 underline">termini del servizio</a>.</span></label>
                    <button type="button" data-paga="${p.id}" class="px-4 py-2.5 bg-skybrand-500 hover:bg-skybrand-600 text-white text-sm font-semibold rounded-xl transition disabled:opacity-60"><i class="fa-solid fa-lock mr-1"></i> Paga il ticket con carta</button>
                </div>
                <div data-pannello="presenza" ${online || !presenza.length ? 'hidden' : ''} class="rounded-xl border border-slate-200 bg-white p-3.5 text-sm text-slate-700 space-y-1.5">
                    <p class="font-semibold text-slate-900"><i class="fa-solid fa-location-dot mr-1.5 text-skybrand-600"></i>${esc(hubP?.nome || 'Hub di riferimento')}</p>
                    ${luogoHub ? `<p>${esc(luogoHub)}</p>` : ''}
                    ${hubP?.telefono ? `<p><i class="fa-solid fa-phone mr-1.5 text-slate-400"></i><a href="tel:${esc(hubP.telefono.replace(/\s+/g, ''))}" class="text-skybrand-600 hover:text-skybrand-700">${esc(hubP.telefono)}</a></p>` : ''}
                    <p class="text-xs text-slate-500">Vai all'hub entro <strong>${esc(quando(p.scadenza))}</strong> e comunica il codice <span class="font-mono font-semibold text-slate-700">${esc(p.codice || '-')}</span>: paghi ${esc(elencoPresenza)} e l'hub registra il pagamento. La prenotazione diventa definitiva appena il pagamento è registrato e ricevi l'email di conferma.</p>
                </div>
            </div>` : '';
        const attesa = p.stato === 'richiesta' ? `<p class="mt-2 text-xs text-slate-500">Il medico deve rispondere entro ${esc(quando(p.scadenza))}. Ti avviseremo via email.</p>` : '';
        const rifiuto = p.motivo_rifiuto ? `<p class="mt-2 text-sm text-slate-600"><span class="text-slate-400">Motivo:</span> ${esc(p.motivo_rifiuto)}</p>` : '';
        const nota = p.nota_medico ? `<p class="mt-2 text-sm text-slate-600"><span class="text-slate-400">Nota:</span> ${esc(p.nota_medico)}</p>` : '';
        const futura = p.visita_il && new Date(p.visita_il).getTime() > Date.now();
        const conRimborso = p.spostata_dalla_struttura || (p.visita_il && new Date(p.visita_il).getTime() - Date.now() >= 48 * 3600 * 1000);
        const annullabile = futura && (['richiesta', 'da_pagare'].includes(p.stato) || p.stato === 'confermata');
        const annulla = annullabile
            ? `<button type="button" data-annulla="${p.id}" data-in-attesa="${p.stato === 'richiesta' && !p.pagata_il ? '1' : ''}" data-pagata="${p.pagata_il ? '1' : ''}" data-rimborso="${conRimborso ? '1' : ''}" class="mt-3 text-sm text-red-700 hover:text-red-800 font-medium">${p.stato === 'confermata' ? 'Annulla la prenotazione' : 'Annulla la richiesta'}</button>` : '';
        const politica = p.stato === 'confermata' && p.pagata_il && futura
            ? `<p class="mt-2 text-xs text-slate-500">${p.spostata_dalla_struttura ? 'La visita è stata spostata dal medico o dall\'hub: se il nuovo orario non ti va bene e annulli, la quota ti viene rimborsata per intero.' : conRimborso ? `Se annulli entro ${esc(quando(new Date(new Date(p.visita_il).getTime() - 48 * 3600 * 1000).toISOString()))} la quota ti viene rimborsata.` : 'Mancano meno di 48 ore alla visita: in caso di annullamento la quota non è rimborsabile.'}</p>` : '';
        return `
        <article class="bg-white border border-slate-200 rounded-2xl p-5">
            <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div class="min-w-0">
                    <h3 class="font-bold text-slate-900">${esc(p.prestazione?.nome || 'Prestazione')}</h3>
                    <p class="text-sm text-slate-500">${m ? `${m?.genere === 'F' ? 'Dott.ssa' : m?.genere === 'A' && m?.titolo ? m.titolo : 'Dott.'} ${esc(m.nome)} ${esc(m.cognome)} · ${esc(m.specializzazione)} · ${esc(m.citta)}` : ''}</p>
                </div>
                <div class="shrink-0">${badge(p.stato)}</div>
            </div>
            ${visita}${paga}${attesa}${rifiuto}${nota}${politica}
            <div data-msg hidden class="mt-3"></div>
            <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="mt-3 text-xs text-slate-500">Codice <span class="font-mono font-semibold text-slate-700">${esc(p.codice || '-')}</span> · richiesta del ${esc(dataOra(p.creata_il))}${p.pagata_il ? ' · ticket pagato' : ''}</p>
                ${annulla}
            </div>
        </article>`;
    }).join('');
}

