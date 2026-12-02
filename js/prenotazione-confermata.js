// Click Dottore - script della pagina prenotazione-confermata.html
import { api, esc, euro, quando } from '../app.js?v=10';
const $ = (id) => document.getElementById(id);
const sessionId = new URLSearchParams(location.search).get('session_id') || '';

function mostra(id) { ['attesa', 'confermata', 'problema'].forEach((s) => { $(s).hidden = s !== id; }); }

async function controlla(tentativo = 1) {
    try {
        const r = await api('stato-prenotazione', { metodo: 'GET', query: { session_id: sessionId } });
        if (r.stato === 'rimborsata') {
            $('problema-testo').textContent = "Il pagamento è arrivato dopo la scadenza e nel frattempo l'orario è stato prenotato da un altro paziente: la quota ti è stata rimborsata automaticamente.";
            return mostra('problema');
        }
        if (r.pagata) {
            $('codice').textContent = r.codice;
            const riga = (k, v) => `<div><dt class="text-xs text-slate-500">${k}</dt><dd class="font-medium text-slate-900">${esc(v)}</dd></div>`;
            $('dettagli').innerHTML = [
                riga('Medico', `${r.medico?.genere === 'F' ? 'Dott.ssa' : r.medico?.genere === 'A' && r.medico?.titolo ? r.medico.titolo : 'Dott.'} ${r.medico?.nome ?? ''} ${r.medico?.cognome ?? ''}`),
                riga('Specializzazione', r.medico?.specializzazione ?? ''),
                riga('Prestazione', r.prestazione ?? ''),
                riga('Data e ora', quando(r.visita_il)),
                riga('Dove', r.medico?.indirizzo ? `${r.medico.indirizzo}, ${r.medico.citta}` : (r.medico?.citta ?? '')),
                riga('Quota pagata', euro(r.quota_cents)),
            ].join('');
            if (r.canale === 'hub') { $('link-dopo').href = '/'; $('link-dopo').textContent = 'Torna alla Home'; }
            return mostra('confermata');
        }
        if (tentativo < 10) return setTimeout(() => controlla(tentativo + 1), 2000);
        mostra('problema');
    } catch (err) {
        if (tentativo < 4) return setTimeout(() => controlla(tentativo + 1), 2500);
        $('problema-testo').textContent = err.message;
        mostra('problema');
    }
}

if (!sessionId) { $('problema-testo').textContent = 'Link non valido.'; mostra('problema'); } else controlla();

