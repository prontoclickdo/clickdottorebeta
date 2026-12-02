// Click Dottore - script della pagina hub.html
import { supabase, esc } from '../app.js?v=10';
const $ = (id) => document.getElementById(id);

// ---------------- Mappa ----------------
const ITALIA = [[35.4, 6.6], [47.1, 18.6]];
// la mappa resta sull'Italia: non si può spostare né allontanare oltre i confini
const mappa = L.map('mappa', {
    scrollWheelZoom: true, minZoom: 5, maxBounds: L.latLngBounds(ITALIA).pad(0.15), maxBoundsViscosity: 1,
}).fitBounds(ITALIA);
// la mappa resta invisibile finché la copertura dei paesi vicini non è pronta
const strato = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    opacity: 0,
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    bounds: L.latLngBounds(ITALIA).pad(0.15),   // le immagini della mappa si scaricano solo per l'area dell'Italia
}).addTo(mappa);
mappa.getContainer().style.background = getComputedStyle(document.body).backgroundColor;

// Tutto ciò che è fuori dall'Italia viene coperto con il colore di sfondo della pagina.
// Il contorno (file italia-contorno.txt) è ricavato dai confini dettagliati di Natural Earth (scala 1:10 milioni,
// isole minori comprese) e allargato in modo uniforme di 5,6 km: nessuna costa né località di confine viene coperta.
// Formato: un poligono per gruppo separato da ";", punti "lng,lat" in millesimi di grado, codificati come differenze.
const coloreSfondo = () => getComputedStyle(document.body).backgroundColor || '#f8fafc';
let maschera = null;
(async () => {
    try {
        const testo = await fetch('italia-contorno.txt?v=1').then((r) => { if (!r.ok) throw new Error(); return r.text(); });
        const contorni = testo.trim().split(';').map((poligono) => {
            let x = 0, y = 0;
            return poligono.trim().split(' ').map((coppia) => {
                const [dx, dy] = coppia.split(',').map(Number);
                x += dx; y += dy;
                return [y / 1000, x / 1000];   // [lat, lng]
            });
        });
        // la copertura viene disegnata su un'area molto più grande della vista (padding 3 = 3 volte per lato):
        // così, mentre si ingrandisce o si rimpicciolisce, i paesi vicini non compaiono nemmeno per un istante
        const disegno = L.svg({ padding: 3 });
        maschera = L.polygon([[[-89, -179], [-89, 179], [89, 179], [89, -179]], ...contorni], {
            renderer: disegno, stroke: false, fillColor: coloreSfondo(), fillOpacity: 1, interactive: false,
        }).addTo(mappa);
        L.polyline(contorni.map((c) => [...c, c[0]]), { renderer: disegno, color: '#2a71c8', weight: 1.5, opacity: 0.7, interactive: false }).addTo(mappa);
        strato.setOpacity(1);
        // se cambia il tema chiaro/scuro del dispositivo, la copertura segue il nuovo sfondo
        matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTimeout(() => {
            maschera?.setStyle({ fillColor: coloreSfondo() });
            mappa.getContainer().style.background = coloreSfondo();
        }, 50));
    } catch (_) { strato.setOpacity(1); /* senza la copertura la mappa resta comunque limitata all'Italia */ }
})();

const iconaHub = (attivo) => L.divIcon({ className: '', html: `<div class="hub-pin${attivo ? ' attivo' : ''}"><i class="fa-solid fa-building"></i></div>`, iconSize: [36, 36], iconAnchor: [18, 18], popupAnchor: [0, -18] });
const iconaLuogo = L.divIcon({ className: '', html: '<div class="luogo-pin"></div>', iconSize: [16, 16], iconAnchor: [8, 8] });

let hub = [];
const marcatori = new Map();
let luogoScelto = null, marcatoreLuogo = null;

const indicazioni = (h) => `https://www.google.com/maps/dir/?api=1&destination=${h.lat},${h.lng}`;
const popup = (h) => `<strong>${esc(h.nome)}</strong><br>${[h.indirizzo, h.citta].filter(Boolean).map(esc).join(', ')}`
    + (h.prenotabile === false ? `<br><span style="color:#64748b">&#128274; Al momento non disponibile per prenotazioni</span>` : '')
    + (h.telefono ? `<br><a href="tel:${esc(h.telefono)}">${esc(h.telefono)}</a>` : '')
    + `<br><a href="${indicazioni(h)}" target="_blank" rel="noopener">Indicazioni stradali</a>`;

function distanzaKm(a, b) {
    const R = 6371, rad = (x) => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
}

function disegnaElenco() {
    const el = $('elenco-hub');
    let righe = hub.map((h) => ({ h, km: luogoScelto ? distanzaKm(luogoScelto, h) : null }));
    if (luogoScelto) righe.sort((a, b) => a.km - b.km); else righe.sort((a, b) => (a.h.citta || '').localeCompare(b.h.citta || '', 'it') || a.h.nome.localeCompare(b.h.nome, 'it'));
    $('titolo-elenco').textContent = luogoScelto ? `Hub più vicini a ${luogoScelto.nome}` : 'Hub in Italia';
    if (!righe.length) {
        el.innerHTML = `<div class="bg-white border border-slate-200 rounded-2xl p-5 text-sm text-slate-600">
            <p class="font-semibold text-slate-900 mb-1">La rete degli hub è in costruzione</p>
            <p>Non ci sono ancora hub sulla mappa${luogoScelto ? ` vicino a ${esc(luogoScelto.nome)}` : ''}. Nel frattempo puoi <a href="/" class="text-skybrand-600 underline">prenotare online</a> in autonomia.</p></div>`;
        return;
    }
    el.innerHTML = righe.slice(0, 30).map(({ h, km }) => `
        <button type="button" data-hub="${h.id}" class="w-full text-left bg-white border border-slate-200 hover:border-skybrand-300 rounded-2xl p-4 transition">
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0"><div class="font-semibold text-slate-900">${esc(h.nome)}</div>
                <div class="text-xs text-slate-500">${[h.indirizzo, h.citta].filter(Boolean).map(esc).join(', ')}</div>
                ${h.telefono ? `<div class="text-xs text-slate-500 mt-0.5"><i class="fa-solid fa-phone mr-1"></i>${esc(h.telefono)}</div>` : ''}
                ${h.prenotabile === false ? `<div class="text-xs font-semibold text-slate-500 mt-1"><i class="fa-solid fa-lock mr-1.5"></i>Al momento non disponibile per prenotazioni</div>` : ''}</div>
                ${km != null ? `<span class="shrink-0 text-xs font-semibold text-skybrand-700 bg-skybrand-50 rounded-full px-2 py-0.5">${km < 10 ? km.toFixed(1) : Math.round(km)} km</span>` : ''}
            </div>
        </button>`).join('');
}

$('elenco-hub').addEventListener('click', (e) => {
    const b = e.target.closest('[data-hub]');
    if (!b) return;
    const h = hub.find((x) => x.id === b.dataset.hub);
    const m = marcatori.get(b.dataset.hub);
    if (!h || !m) return;
    mappa.flyTo([h.lat, h.lng], Math.max(mappa.getZoom(), 14), { duration: 0.8 });
    m.openPopup();
    if (window.innerWidth < 1024) $('mappa').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

async function caricaHub() {
    const { data } = await supabase.from('hub_pubblici').select('*');
    hub = (data || []).filter((h) => Number.isFinite(h.lat) && Number.isFinite(h.lng));
    hub.forEach((h) => {
        const m = L.marker([h.lat, h.lng], { icon: iconaHub(false), title: h.nome }).addTo(mappa).bindPopup(popup(h));
        marcatori.set(h.id, m);
    });
    if (hub.length) mappa.fitBounds(L.latLngBounds(hub.map((h) => [h.lat, h.lng])).pad(0.3), { maxZoom: 10 });
    if (hub.length < 2) mappa.fitBounds(ITALIA);
    disegnaElenco();
}

// ---------------- Ricerca di comuni, province e CAP ----------------
const normalizza = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/['’`´.-]+/g, ' ').replace(/\s+/g, ' ').trim();
let luoghi = null;   // comuni e province
let caricamento = null;

function caricaLuoghi() {
    if (caricamento) return caricamento;
    // caricamento silenzioso: nessun messaggio mentre arriva l'elenco
    caricamento = fetch('vendor/comuni/comuni.json?v=1')
        .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
        .then((dati) => {
            const province = new Map();
            const comuni = dati.map((c) => {
                const nome = String(c.nome || '').split('/')[0].trim();
                const provincia = c.provincia?.nome || '';
                if (provincia && !province.has(provincia)) province.set(provincia, { tipo: 'provincia', nome: provincia, sigla: c.sigla || '', norm: normalizza(provincia), caps: [] });
                const caps = (Array.isArray(c.cap) ? c.cap : [c.cap]).filter((x) => /^\d{5}$/.test(String(x)));
                return { tipo: 'comune', nome, sigla: c.sigla || '', provincia, regione: c.regione?.nome || '', norm: normalizza(nome), caps };
            });
            luoghi = [...comuni, ...province.values()];
            $('stato-elenco').hidden = true;
            if (document.activeElement === $('luogo')) suggerisci($('luogo').value);
        })
        .catch(() => {
            caricamento = null;
            $('stato-elenco').textContent = 'Non riesco a caricare l\'elenco dei comuni: controlla la connessione e riprova.';
        });
    return caricamento;
}

function cerca(testo) {
    const q = normalizza(testo.replace(/\([^)]*\)/g, ' ').replace(/^provincia di /i, ''));
    if (!q || !luoghi) return [];
    const perNome = (a, b) => a.nome.localeCompare(b.nome, 'it', { sensitivity: 'base' }) || (a.tipo === 'provincia') - (b.tipo === 'provincia');
    if (/^\d+$/.test(q)) {
        return luoghi.filter((l) => l.caps.some((c) => c.startsWith(q)))
            .map((l) => ({ ...l, cap: l.caps.find((c) => c.startsWith(q)) }))
            .sort((a, b) => a.cap.localeCompare(b.cap) || perNome(a, b)).slice(0, 50);
    }
    const inizio = [], parola = [];
    for (const l of luoghi) {
        if (l.norm.startsWith(q)) inizio.push(l);
        else if (l.norm.includes(' ' + q)) parola.push(l);
    }
    return [...inizio.sort(perNome), ...parola.sort(perNome)].slice(0, 50);
}

let risultati = [];
function suggerisci(testo) {
    const box = $('suggerimenti');
    if (!String(testo).trim()) { box.hidden = true; box.innerHTML = ''; return; }   // si apre solo dopo almeno una lettera
    if (!luoghi) { caricaLuoghi(); return; }
    risultati = cerca(testo);
    box.innerHTML = risultati.length ? risultati.map((l, i) => `
        <button type="button" data-i="${i}" class="w-full text-left px-4 py-2 hover:bg-skybrand-50 text-sm text-slate-700 flex items-center justify-between gap-3">
            <span>${l.tipo === 'provincia' ? `Provincia di ${esc(l.nome)}` : `${esc(l.nome)} <span class="text-slate-400">(${esc(l.sigla)})</span>`}</span>
            <span class="text-xs text-slate-400 shrink-0">${l.tipo === 'provincia' ? 'Provincia' : esc(l.cap || l.caps[0] || '')}</span>
        </button>`).join('')
        : '<div class="px-4 py-3 text-sm text-slate-500">Nessun comune o provincia trovato</div>';
    box.hidden = false;
}

async function scegli(l) {
    $('suggerimenti').hidden = true;
    $('luogo').value = l.tipo === 'provincia' ? `Provincia di ${l.nome}` : `${l.nome} (${l.sigla})`;
    const q = l.tipo === 'provincia' ? `Provincia di ${l.nome}, Italia` : `${l.nome}, ${l.provincia}, Italia`;
    try {
        // posizioni già cercate: riusate dalla memoria del browser (90 giorni), come chiede la politica d'uso di Nominatim
        let cache = {};
        try { cache = JSON.parse(localStorage.getItem('cd_posizioni') || '{}'); } catch (_) { /* memoria non disponibile */ }
        let p = cache[q] && Date.now() - cache[q].il < 90 * 864e5 ? cache[q] : null;
        if (!p) {
            const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=it&accept-language=it&q=${encodeURIComponent(q)}`);
            [p] = await r.json();
            if (p) {
                cache[q] = { lat: p.lat, lon: p.lon, il: Date.now() };
                const chiavi = Object.keys(cache);
                if (chiavi.length > 200) chiavi.slice(0, chiavi.length - 200).forEach((k) => delete cache[k]);
                try { localStorage.setItem('cd_posizioni', JSON.stringify(cache)); } catch (_) { /* memoria piena */ }
            }
        }
        if (!p) throw new Error();
        luogoScelto = { nome: l.tipo === 'provincia' ? `provincia di ${l.nome}` : l.nome, lat: Number(p.lat), lng: Number(p.lon) };
        if (marcatoreLuogo) marcatoreLuogo.remove();
        marcatoreLuogo = L.marker([luogoScelto.lat, luogoScelto.lng], { icon: iconaLuogo, title: l.nome, zIndexOffset: -100 }).addTo(mappa);
        mappa.flyTo([luogoScelto.lat, luogoScelto.lng], l.tipo === 'provincia' ? 9 : 12, { duration: 1 });
    } catch (_) {
        luogoScelto = null;
        $('stato-elenco').hidden = false;
        $('stato-elenco').textContent = 'Non riesco a trovare questo luogo sulla mappa, riprova tra poco.';
    }
    disegnaElenco();
}

$('luogo').addEventListener('focus', () => { caricaLuoghi(); });
$('luogo').addEventListener('input', (e) => suggerisci(e.target.value));
$('suggerimenti').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (b) scegli(risultati[Number(b.dataset.i)]);
});
$('luogo').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (risultati[0] && !$('suggerimenti').hidden) scegli(risultati[0]); }
    if (e.key === 'Escape') $('suggerimenti').hidden = true;
});
document.addEventListener('click', (e) => { if (!e.target.closest('#suggerimenti, #luogo')) $('suggerimenti').hidden = true; });

caricaHub();

