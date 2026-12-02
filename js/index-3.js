// Click Dottore - script della pagina index.html (parte 3 di 6)
const state = { isAutoSelecting: false };

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function toggleMobileMenu(force) {
    const menu = document.getElementById('mobile-menu');
    const btn = document.getElementById('mobile-menu-btn');
    if (!menu || !btn) return;
    const open = typeof force === 'boolean' ? force : menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !open);
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Chiudi il menu' : 'Apri il menu');
    const icon = btn.querySelector('i');
    if (icon) icon.className = open ? 'fa-solid fa-xmark text-lg' : 'fa-solid fa-bars text-lg';
}


const RAW_SPECIALTIES = window.SPECIALIZZAZIONI || [];

// ogni specializzazione con i suoi sinonimi (nomi precedenti e parole d'uso comune, es. "cardiologo"), già normalizzati
const SINONIMI = window.SINONIMI_SPECIALIZZAZIONI || {};
const SPECIALTIES = RAW_SPECIALTIES.map((name) => ({ name, sinonimi: (SINONIMI[name] || []).map((v) => [v, normalizeText(v)]) }));
// specialisti (es. "Cardiologo"): voci a sé nei suggerimenti, collegate alla loro specializzazione
const SPECIALISTI = Object.entries(window.SPECIALISTI || {}).flatMap(([spec, elenco]) =>
    elenco.map((forme) => ({ spec, forme: forme.map((f) => [f, normalizeText(f)]) })));
// prestazioni del listino (senza doppioni), cercabili dalla stessa casella
const PRESTAZIONI = (() => {
    const viste = new Map();
    Object.values(window.CATALOGO_PRESTAZIONI || {}).forEach((voci) => voci.forEach(([nome]) => {
        const k = nome.toLowerCase();
        if (!viste.has(k)) viste.set(k, { name: nome, prestazione: true });
    }));
    return [...viste.values()];
})();

// ELENCO COMPLETO DEI CAPOLUOGHI E CITTÀ D'ITALIA CON RELATIVI CAP (121 CAPOLUOGHI)
const CITIES_WITH_CAP = [
    { name: "Agrigento", cap: "92100" },
    { name: "Alessandria", cap: "15121" },
    { name: "Ancona", cap: "60121" },
    { name: "Andria", cap: "76123" },
    { name: "Aosta", cap: "11100" },
    { name: "Arezzo", cap: "52100" },
    { name: "Ascoli Piceno", cap: "63100" },
    { name: "Asti", cap: "14100" },
    { name: "Avellino", cap: "83100" },
    { name: "Bari", cap: "70121" },
    { name: "Barletta", cap: "76121" },
    { name: "Belluno", cap: "32100" },
    { name: "Benevento", cap: "82100" },
    { name: "Bergamo", cap: "24121" },
    { name: "Biella", cap: "13900" },
    { name: "Bologna", cap: "40121" },
    { name: "Bolzano", cap: "39100" },
    { name: "Brescia", cap: "25121" },
    { name: "Brindisi", cap: "72100" },
    { name: "Cagliari", cap: "09121" },
    { name: "Caltanissetta", cap: "93100" },
    { name: "Campobasso", cap: "86100" },
    { name: "Carbonia", cap: "09013" },
    { name: "Caserta", cap: "81100" },
    { name: "Catania", cap: "95121" },
    { name: "Catanzaro", cap: "88100" },
    { name: "Cesena", cap: "47521" },
    { name: "Chieti", cap: "66100" },
    { name: "Como", cap: "22100" },
    { name: "Cosenza", cap: "87100" },
    { name: "Cremona", cap: "26100" },
    { name: "Crotone", cap: "88900" },
    { name: "Cuneo", cap: "12100" },
    { name: "Enna", cap: "94100" },
    { name: "Fermo", cap: "63821" },
    { name: "Ferrara", cap: "44121" },
    { name: "Firenze", cap: "50121" },
    { name: "Foggia", cap: "71121" },
    { name: "Forlì", cap: "47121" },
    { name: "Frosinone", cap: "03100" },
    { name: "Genova", cap: "16121" },
    { name: "Gorizia", cap: "34170" },
    { name: "Grosseto", cap: "58100" },
    { name: "Iglesias", cap: "09015" },
    { name: "Imperia", cap: "18100" },
    { name: "Isernia", cap: "86170" },
    { name: "L'Aquila", cap: "67100" },
    { name: "La Spezia", cap: "19121" },
    { name: "Latina", cap: "04100" },
    { name: "Lecce", cap: "73100" },
    { name: "Lecco", cap: "23900" },
    { name: "Livorno", cap: "57121" },
    { name: "Lodi", cap: "26900" },
    { name: "Lucca", cap: "55100" },
    { name: "Macerata", cap: "62100" },
    { name: "Mantova", cap: "46100" },
    { name: "Massa", cap: "54100" },
    { name: "Matera", cap: "75100" },
    { name: "Messina", cap: "98121" },
    { name: "Milano", cap: "20121" },
    { name: "Modena", cap: "41121" },
    { name: "Monza", cap: "20900" },
    { name: "Napoli", cap: "80121" },
    { name: "Novara", cap: "28100" },
    { name: "Nuoro", cap: "08100" },
    { name: "Oristano", cap: "09170" },
    { name: "Padova", cap: "35121" },
    { name: "Palermo", cap: "90121" },
    { name: "Parma", cap: "43121" },
    { name: "Pavia", cap: "27100" },
    { name: "Perugia", cap: "06121" },
    { name: "Pesaro", cap: "61121" },
    { name: "Pescara", cap: "65121" },
    { name: "Piacenza", cap: "29121" },
    { name: "Pisa", cap: "56121" },
    { name: "Pistoia", cap: "51100" },
    { name: "Pordenone", cap: "33170" },
    { name: "Potenza", cap: "85100" },
    { name: "Prato", cap: "59100" },
    { name: "Ragusa", cap: "97100" },
    { name: "Ravenna", cap: "48121" },
    { name: "Reggio Calabria", cap: "89121" },
    { name: "Reggio Emilia", cap: "42121" },
    { name: "Rieti", cap: "02100" },
    { name: "Rimini", cap: "47921" },
    { name: "Roma", cap: "00100" },
    { name: "Rovigo", cap: "45100" },
    { name: "Salerno", cap: "84121" },
    { name: "Sassari", cap: "07100" },
    { name: "Savona", cap: "17100" },
    { name: "Siena", cap: "53100" },
    { name: "Siracusa", cap: "96100" },
    { name: "Sondrio", cap: "23100" },
    { name: "Taranto", cap: "74121" },
    { name: "Teramo", cap: "64100" },
    { name: "Terni", cap: "05100" },
    { name: "Torino", cap: "10121" },
    { name: "Trani", cap: "76125" },
    { name: "Trapani", cap: "91100" },
    { name: "Trento", cap: "38121" },
    { name: "Treviso", cap: "31100" },
    { name: "Trieste", cap: "34121" },
    { name: "Udine", cap: "33100" },
    { name: "Urbino", cap: "61029" },
    { name: "Varese", cap: "21100" },
    { name: "Venezia", cap: "30121" },
    { name: "Verbania", cap: "28845" },
    { name: "Vercelli", cap: "13100" },
    { name: "Verona", cap: "37121" },
    { name: "Vibo Valentia", cap: "89900" },
    { name: "Vicenza", cap: "36100" },
    { name: "Viterbo", cap: "01100" }
];

function normalizeText(value) {
    return String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// ===== TUTTI I COMUNI D'ITALIA CON CAP =====
// L'elenco completo si carica al primo uso del campo "Città o CAP" (non pesa sulla prima visita).
// copia del database open "comuni-json" (matteocontrini/comuni-json) ospitata sul sito in vendor/comuni/
const COMUNI_SOURCES = [
    'vendor/comuni/comuni.json?v=1'
];


const comuniState = { status: 'idle', list: [], promise: null, failedAt: 0 };

// Normalizza per il confronto: minuscole, senza accenti, apostrofi/trattini come spazi
function normalizePlace(value) {
    return normalizeText(value).replace(/['’`´.-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Capoluoghi già presenti: il loro CAP "principale" resta quello che usi già (es. Milano 20121)
const capoluoghiCap = new Map(CITIES_WITH_CAP.map((c) => [normalizePlace(c.name), c.cap]));
const BUILTIN_PLACES = CITIES_WITH_CAP.map((c) => ({
    name: c.name, shortName: c.name, norm: normalizePlace(c.name),
    caps: [c.cap], mainCap: c.cap, sigla: '', population: 0
}));

function buildComuniIndex(raw) {
    if (!Array.isArray(raw)) throw new Error('Formato elenco comuni non valido');
    const list = [];
    raw.forEach((item) => {
        const name = String((item && (item.nome || item.name)) || '').trim();
        if (!name) return;
        const rawCaps = Array.isArray(item.cap) ? item.cap : [item.cap];
        const caps = rawCaps.map((c) => String(c || '').trim()).filter((c) => /^\d{5}$/.test(c));
        const shortName = name.split('/')[0].trim();   // "Bolzano/Bozen" -> "Bolzano"
        const norm = normalizePlace(name);
        const preferred = capoluoghiCap.get(normalizePlace(shortName));
        list.push({
            name, shortName, norm, caps,
            mainCap: caps.length ? (preferred && caps.includes(preferred) ? preferred : caps[0]) : '',
            sigla: String(item.sigla || '').toUpperCase(),
            population: Number(item.popolazione) || 0
        });
    });
    return list;
}

function loadComuni() {
    if (comuniState.promise) return comuniState.promise;
    if (comuniState.status === 'error' && Date.now() - comuniState.failedAt < 60000) return Promise.resolve([]);
    comuniState.status = 'loading';
    comuniState.promise = (async () => {
        let lastError = null;
        for (const url of COMUNI_SOURCES) {
            try {
                const response = await fetch(url);
                if (!response.ok) throw new Error('HTTP ' + response.status);
                const list = buildComuniIndex(await response.json());
                if (list.length < 1000) throw new Error('Elenco comuni incompleto');
                comuniState.list = list;
                comuniState.status = 'ready';
                return list;
            } catch (err) {
                lastError = err;
            }
        }
        // Elenco non raggiungibile: per ora restano i capoluoghi; nuovo tentativo dopo un minuto
        console.warn('Elenco dei comuni non disponibile: uso solo i capoluoghi.', lastError);
        comuniState.status = 'error';
        comuniState.failedAt = Date.now();
        comuniState.promise = null;
        return [];
    })().then((list) => {
        // se il menu è aperto mentre l'elenco arriva, lo aggiorna
        const input = document.getElementById('location-input');
        const auto = document.getElementById('location-autocomplete');
        if (input && auto && document.activeElement === input && !state.isAutoSelecting) renderLocationMatches(input.value);
        return list;
    });
    return comuniState.promise;
}

// Ricerca per nome o CAP. Ritorna al massimo 'limit' risultati ordinati per pertinenza e popolazione.
function searchPlaces(rawValue, limit = 50) {
    const q = normalizePlace(String(rawValue || '').replace(/\([^)]*\)/g, ' '));
    const source = comuniState.status === 'ready' ? comuniState.list : BUILTIN_PLACES;
    const byName = (a, b) => a.place.shortName.localeCompare(b.place.shortName, 'it', { sensitivity: 'base' }) || (a.place.sigla || '').localeCompare(b.place.sigla || '');
    if (!q) {
        return BUILTIN_PLACES.map((p) => ({ place: p, cap: p.mainCap, score: 0 })).sort(byName).slice(0, 10);
    }

    const found = [];
    if (/^\d+$/.test(q)) {
        // ricerca per CAP (anche parziale, es. "751"), in ordine di CAP
        for (const p of source) {
            const cap = p.caps.find((c) => c.startsWith(q));
            if (cap) found.push({ place: p, cap: p.mainCap.startsWith(q) ? p.mainCap : cap, score: 0 });
        }
        found.sort((a, b) => a.cap.localeCompare(b.cap) || byName(a, b));
    } else {
        // prima i comuni che iniziano con il testo digitato, poi quelli in cui inizia un'altra parola
        // del nome (es. "emilia" -> "Reggio Emilia"), ciascun gruppo in ordine alfabetico
        for (const p of source) {
            let score = -1;
            if (p.norm.startsWith(q)) score = 0;
            else if (p.norm.includes(' ' + q)) score = 1;
            if (score >= 0) found.push({ place: p, cap: p.mainCap, score });
        }
        found.sort((a, b) => a.score - b.score || byName(a, b));
    }
    return found.slice(0, limit);
}

function renderQuickSpecialties() {
    const container = document.getElementById('specialties-quick-container');
    if (!container) return;
    container.innerHTML = '';
    SPECIALTIES.forEach((specialty) => {
        const button = document.createElement('button');
        button.type = 'button';
        // griglia a colonne fisse: tutti i riquadri hanno la stessa larghezza, anche nell'ultima riga
        button.className = 'min-h-[2.75rem] flex items-center justify-center px-3 py-2 rounded-xl bg-slate-50 hover:bg-skybrand-50 hover:border-skybrand-300 border border-slate-200 transition-colors duration-200 group text-center';
        button.addEventListener('click', () => fillSpecialty(specialty.name));

        const label = document.createElement('span');
        label.className = 'text-[13px] font-semibold text-slate-700 group-hover:text-skybrand-700 leading-tight';
        label.textContent = specialty.name;

        button.append(label);
        container.appendChild(button);
    });
}

function renderSpecialtyMatches(value) {
    const container = document.getElementById('specialty-autocomplete');
    if (!container) return;
    // l'elenco si apre solo dopo aver digitato almeno una lettera
    if (!String(value || '').trim()) { container.classList.add('hidden'); container.innerHTML = ''; return; }
    const query = normalizeText(value);
    const byName = (a, b) => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' });
    let matches;
    if (!query) {
        matches = SPECIALTIES.slice().sort(byName).slice(0, 8);
    } else {
        // Prima le specializzazioni che iniziano con il testo digitato, in ordine alfabetico;
        // poi quelle in cui il testo è l'inizio di un'altra parola del nome (es. "pediatrica")
        const startsWith = [];
        const wordStart = [];
        const perSinonimo = [];
        SPECIALTIES.forEach((s) => {
            const name = normalizeText(s.name);
            if (name.startsWith(query)) startsWith.push(s);
            else if (name.split(/[\s(/,'’-]+/).some((w) => w.startsWith(query))) wordStart.push(s);
            else {
                // es. "cardiolog" trova anche "Malattie dell’apparato cardiovascolare", la specializzazione collegata
                const sin = s.sinonimi.find(([, n]) => n.startsWith(query) || n.split(/[\s(/,'’-]+/).some((w) => w.startsWith(query)))
                    || SPECIALISTI.some((v) => v.spec === s.name && v.forme.some(([, n]) => n.startsWith(query)));
                if (sin) perSinonimo.push(s);
            }
        });
        // specialisti: compare la forma digitata (es. "Cardiologa"), altrimenti la prima (es. "Cardiologo")
        SPECIALISTI.forEach((v) => {
            const inizio = v.forme.find(([, n]) => n.startsWith(query));
            const parola = !inizio && v.forme.find(([, n]) => n.split(/[\s(/,'’-]+/).some((w) => w.startsWith(query)));
            if (inizio) startsWith.push({ name: inizio[0] });
            else if (parola) wordStart.push({ name: parola[0] });
        });
        // poi le prestazioni, con lo stesso criterio
        const prestInizio = [];
        const prestParola = [];
        PRESTAZIONI.forEach((s) => {
            const name = normalizeText(s.name);
            if (name.startsWith(query)) prestInizio.push(s);
            else if (name.split(/[\s(/,'’-]+/).some((w) => w.startsWith(query))) prestParola.push(s);
        });
        matches = startsWith.sort(byName).concat(wordStart.sort(byName), perSinonimo.sort(byName), prestInizio.sort(byName), prestParola.sort(byName));
    }

    // medici trovati per nome, cognome o titolo: in cima all'elenco, aprono la pagina del medico
    const SM = window.SuggerimentiMedici;
    const medici = SM ? SM.trova(value).slice(0, 8) : [];
    if (SM && !SM.pronti()) SM.quandoPronti(() => {
        const input = document.getElementById('specialty-input');
        if (input && document.activeElement === input) renderSpecialtyMatches(input.value);
    });

    if (!matches.length && !medici.length) {
        container.classList.add('hidden');
        container.innerHTML = '';
        return;
    }

    container.innerHTML = '';
    medici.forEach((m) => {
        const row = document.createElement('a');
        row.href = SM.link(m);
        row.className = 'px-4 py-2 hover:bg-skybrand-50 text-sm text-slate-700 cursor-pointer flex items-center gap-2.5';
        const icona = document.createElement('i');
        icona.className = 'fa-solid fa-user-doctor text-skybrand-500 shrink-0';
        const testo = document.createElement('span');
        testo.className = 'flex-1 min-w-0';
        const nome = document.createElement('span');
        nome.className = 'block font-semibold text-slate-800 truncate';
        nome.textContent = m.etichetta;
        const dett = document.createElement('span');
        dett.className = 'block text-xs text-slate-500 truncate';
        dett.textContent = SM.dettagli(m);
        testo.append(nome, dett);
        const tag = document.createElement('span');
        tag.className = 'shrink-0 text-[11px] font-semibold text-slate-400';
        tag.textContent = 'Medico';
        row.append(icona, testo, tag);
        container.appendChild(row);
    });
    matches.slice(0, 40).forEach((specialty) => {
        const row = document.createElement('div');
        row.className = 'px-4 py-2 hover:bg-skybrand-50 text-sm text-slate-700 cursor-pointer flex items-center gap-2.5';
        row.addEventListener('click', () => selectAutocomplete('specialty-input', specialty.name, 'specialty-autocomplete'));

        const label = document.createElement('span');
        label.className = 'flex-1 min-w-0';
        label.textContent = specialty.name;

        row.append(label);
        if (specialty.prestazione) {
            const tag = document.createElement('span');
            tag.className = 'shrink-0 text-[11px] font-semibold text-slate-400';
            tag.textContent = 'Prestazione';
            row.append(tag);
        }
        container.appendChild(row);
    });
    container.classList.remove('hidden');
}

function renderLocationMatches(value) {
    const container = document.getElementById('location-autocomplete');
    if (!container) return;
    // l'elenco si apre solo dopo aver digitato almeno una lettera
    if (!String(value || '').trim()) { container.classList.add('hidden'); container.innerHTML = ''; return; }

    const query = String(value || '').trim();
    const matches = searchPlaces(query);
    container.innerHTML = '';

    const addNote = (text, iconClass) => {
        const note = document.createElement('div');
        note.className = 'px-4 py-2 text-xs text-slate-500 flex items-center gap-2 bg-slate-50';
        const icon = document.createElement('i');
        icon.className = iconClass;
        const label = document.createElement('span');
        label.textContent = text;
        note.append(icon, label);
        container.appendChild(note);
    };

    if (comuniState.status === 'loading') addNote('Carico l\'elenco di tutti i comuni...', 'fa-solid fa-spinner fa-spin');

    matches.forEach(({ place, cap }) => {
        const row = document.createElement('div');
        row.className = 'px-4 py-2 hover:bg-skybrand-50 text-sm text-slate-700 cursor-pointer flex items-center gap-2.5 justify-between';
        const displayText = cap ? `${place.shortName} (${cap})` : place.shortName;
        row.addEventListener('click', () => selectAutocomplete('location-input', displayText, 'location-autocomplete'));

        const left = document.createElement('div');
        left.className = 'flex items-center gap-2.5 min-w-0';

        const icon = document.createElement('i');
        icon.className = 'fa-solid fa-location-dot text-skybrand-500 text-xs w-4 text-center shrink-0';

        const label = document.createElement('span');
        label.className = 'font-medium text-slate-800 truncate';
        label.textContent = place.shortName;

        left.append(icon, label);
        if (place.sigla) {
            const prov = document.createElement('span');
            prov.className = 'text-xs text-slate-400 shrink-0';
            prov.textContent = place.sigla;
            left.appendChild(prov);
        }

        const capBadge = document.createElement('span');
        capBadge.className = 'text-xs text-slate-400 bg-slate-100 px-2 py-0.5 rounded-md font-mono shrink-0';
        const extra = place.caps.length > 1 ? ` +${place.caps.length - 1}` : '';
        capBadge.textContent = cap ? cap + extra : 'n.d.';
        if (place.caps.length > 1) capBadge.title = `${place.caps.length} CAP: ${place.caps.slice(0, 6).join(', ')}${place.caps.length > 6 ? '...' : ''}`;

        row.append(left, capBadge);
        container.appendChild(row);
    });

    if (!matches.length && query && comuniState.status !== 'loading') {
        addNote('Nessun comune trovato. Controlla il nome o il CAP.', 'fa-solid fa-magnifying-glass');
    }
    if (comuniState.status === 'error' && query) {
        addNote('Elenco completo dei comuni non raggiungibile: per ora sono disponibili solo i capoluoghi.', 'fa-solid fa-circle-info');
    }

    if (!container.children.length) {
        container.classList.add('hidden');
        return;
    }
    container.classList.remove('hidden');
}

function setupAutocomplete() {
    const specInput = document.getElementById('specialty-input');
    const specAuto = document.getElementById('specialty-autocomplete');
    const locInput = document.getElementById('location-input');
    const locAuto = document.getElementById('location-autocomplete');

    if (!specInput || !locInput || !specAuto || !locAuto) return;

    specInput.addEventListener('focus', () => { window.SuggerimentiMedici?.carica(); if (!state.isAutoSelecting) renderSpecialtyMatches(specInput.value); });
    specInput.addEventListener('input', () => { if (!state.isAutoSelecting) renderSpecialtyMatches(specInput.value); });
    locInput.addEventListener('focus', () => { loadComuni(); if (!state.isAutoSelecting) renderLocationMatches(locInput.value); });
    locInput.addEventListener('input', () => { loadComuni(); if (!state.isAutoSelecting) renderLocationMatches(locInput.value); });

    document.addEventListener('click', (event) => {
        const target = event.target;
        if (target instanceof Node && !specInput.contains(target) && !specAuto.contains(target)) specAuto.classList.add('hidden');
        if (target instanceof Node && !locInput.contains(target) && !locAuto.contains(target)) locAuto.classList.add('hidden');
    });
}

function selectAutocomplete(inputId, value, autoId) {
    const input = document.getElementById(inputId);
    const auto = document.getElementById(autoId);
    if (!input || !auto) return;
    input.value = value;
    auto.classList.add('hidden');
}

function fillSpecialty(value) {
    showHomeView();
    selectAutocomplete('specialty-input', value, 'specialty-autocomplete');
}

function fillCity(value) {
    showHomeView();
    selectAutocomplete('location-input', value, 'location-autocomplete');
}

function focusSearch(inputId) {
    showHomeView();
    const el = document.getElementById(inputId);
    if (!el) return;
    el.focus();
}

function showHomeView() {
    document.getElementById('results-view')?.classList.add('hidden');
    document.getElementById('home-view')?.classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showResultsView() {
    document.getElementById('home-view')?.classList.add('hidden');
    document.getElementById('results-view')?.classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function setupSearchForm() {
    const form = document.getElementById('search-form');
    if (!form) return;

    form.addEventListener('submit', (event) => {
        event.preventDefault();

        // i risultati si aprono in una pagina a sé, con la ricerca nell'indirizzo:
        // ricaricando, tornando indietro o condividendo il link la ricerca resta
        const specialty = document.getElementById('specialty-input')?.value.trim() || '';
        const dove = document.getElementById('location-input')?.value.trim() || '';
        const p = new URLSearchParams();
        if (specialty) p.set('q', specialty);
        if (dove) p.set('dove', dove);
        const url = `cerca.html${p.toString() ? `?${p}` : ''}`;
        try { localStorage.setItem('cd_ultima_ricerca', JSON.stringify({ url: '/' + url, il: Date.now() })); } catch (_) { /* storage non disponibile */ }
        window.location.href = url;
    });

    // tornando alla home (da "Torna alla Home", "Torna alla ricerca" o dal tasto indietro)
    // le caselle riportano l'ultima ricerca fatta nelle ultime 24 ore;
    // ricaricando la pagina (F5) invece le caselle si svuotano e la ricerca ricordata si cancella
    const tipoArrivo = performance.getEntriesByType('navigation')[0]?.type;
    // ricaricamento automatico dopo un aggiornamento del sito (vedi app.js): non è un F5 del visitatore
    let ricaricaAutomatica = false;
    try { ricaricaAutomatica = Date.now() - Number(sessionStorage.getItem(`cd_ricarica_${location.pathname}`) || 0) < 15000; } catch (_) { /* storage non disponibile */ }
    const ricarica = tipoArrivo === 'reload' && !ricaricaAutomatica;
    // le caselle si riempiono solo con "Torna alla Home" / "Torna alla ricerca" (che lasciano un segno per pochi secondi)
    // o con il tasto indietro; con il logo, il menu o qualsiasi altro link la pagina si apre con le caselle vuote
    let daRicerca = false;
    try {
        daRicerca = Date.now() - Number(sessionStorage.getItem('cd_ritorno_ricerca') || 0) < 15000;
        sessionStorage.removeItem('cd_ritorno_ricerca');
    } catch (_) { /* storage non disponibile */ }
    const tornando = tipoArrivo === 'back_forward';
    if (ricarica) {
        try { localStorage.removeItem('cd_ultima_ricerca'); } catch (_) { /* storage non disponibile */ }
    }
    if (ricarica || !(daRicerca || tornando || ricaricaAutomatica)) {
        ['specialty-input', 'location-input'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
    }
    const ripristina = (daCronologia = false) => {
        if (!daCronologia && (ricarica || !(daRicerca || tornando || ricaricaAutomatica))) return;
        let r = null;
        try { r = JSON.parse(localStorage.getItem('cd_ultima_ricerca') || 'null'); } catch (_) { /* storage non disponibile */ }
        if (!r || !r.url || Date.now() - r.il > 864e5) return;
        const par = new URLSearchParams(String(r.url).split('?')[1] || '');
        const campi = [['specialty-input', par.get('q')], ['location-input', par.get('dove')]];
        for (const [id, valore] of campi) {
            const el = document.getElementById(id);
            if (el && !el.value && valore) el.value = valore;
        }
    };
    ripristina();
    window.addEventListener('pageshow', (e) => { if (e.persisted) ripristina(true); });
}

window.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (!target.closest('header')) toggleMobileMenu(false);
    });
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        toggleMobileMenu(false);
    });
    window.matchMedia('(min-width: 1280px)').addEventListener('change', (e) => { if (e.matches) toggleMobileMenu(false); });

    setupAutocomplete();
    renderQuickSpecialties();
    setupSearchForm();

});


// pulsanti e collegamenti della pagina (al posto degli attributi onclick)
document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-mostra-home], [data-cerca]') : null;
    if (!el) return;
    e.preventDefault();
    if (el.hasAttribute('data-mostra-home')) showHomeView();
    else focusSearch(el.getAttribute('data-cerca'));
});
