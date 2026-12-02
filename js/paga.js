// Click Dottore - script della pagina paga.html
import { api, esc, quando, messaggio } from '../app.js?v=10';
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const token = params.get('t') || '';
const stampa = params.get('stampa') === '1';
const linkPagamento = `${location.origin}/paga.html?t=${token}`;

try {
    const b = await api('info-bollettino', { metodo: 'GET', query: { t: token } });
    $('codice').textContent = b.codice;
    const riga = (k, v) => `<div><dt class="text-xs text-slate-500">${k}</dt><dd class="font-medium text-slate-900">${esc(v)}</dd></div>`;
    $('dettagli').innerHTML = [
        riga('Paziente', b.paziente),
        riga('Prestazione', b.prestazione),
        riga('Medico', `${b.medico?.genere === 'F' ? 'Dott.ssa' : b.medico?.genere === 'A' && b.medico?.titolo ? b.medico.titolo : 'Dott.'} ${b.medico.nome} ${b.medico.cognome} · ${b.medico.specializzazione}`),
        riga('Data e ora', quando(b.visita_il)),
        b.hub ? riga('Prenotata presso', b.hub) : '',
        riga('Beneficiario', b.hub || 'Hub che gestisce la prenotazione'),
    ].join('');
    const stato = $('stato');
    if (b.pagata) {
        stato.className = 'rounded-xl border px-4 py-3 text-sm bg-emerald-50 border-emerald-200 text-emerald-800';
        stato.innerHTML = '<i class="fa-solid fa-circle-check mr-1.5"></i>Quota già pagata. Grazie!';
    } else if (b.pagabile) {
        $('btn-paga').hidden = false;
        $('btn-paga-testo').textContent = 'Paga con carta';
        $('btn-stampa').hidden = false;
        $('qr-box').hidden = !stampa;
        if (stampa) {
            const qr = qrcode(0, 'M');
            qr.addData(linkPagamento);
            qr.make();
            $('qr').innerHTML = qr.createSvgTag(4, 0);
            $('qr').querySelector('svg')?.setAttribute('style', 'width:100%;height:100%');
            $('link-breve').textContent = linkPagamento;
        }
    } else {
        stato.className = 'rounded-xl border px-4 py-3 text-sm bg-slate-50 border-slate-200 text-slate-700';
        stato.textContent = ['annullata', 'rimborsata', 'rifiutata', 'scaduta'].includes(b.stato)
            ? 'Questa prenotazione non è più attiva: non c\'è nulla da pagare.'
            : b.stato === 'confermata'
                ? `${b.hub || 'L\'hub'} non accetta il pagamento online${b.altri_metodi ? `: puoi pagare ${b.altri_metodi}` : ': contatta l\'hub per sapere come pagare'}.`
                : 'La prenotazione è in attesa della conferma del medico: potrai pagare dopo la conferma.';
    }
    $('attesa').hidden = true;
    $('bollettino').hidden = false;
    if (stampa && b.pagabile) setTimeout(() => window.print(), 600);
} catch (_) {
    $('attesa').hidden = true;
    $('errore').hidden = false;
}

$('btn-paga').addEventListener('click', async () => {
    const btn = $('btn-paga');
    btn.disabled = true;
    try {
        const { url } = await api('paga-bollettino', { dati: { t: token } });
        location.href = url;
    } catch (err) {
        $('msg').hidden = false;
        messaggio($('msg'), err.message);
        btn.disabled = false;
    }
});

