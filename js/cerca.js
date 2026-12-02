// Click Dottore - script della pagina cerca.html
import { supabase, esc } from '../app.js?v=10';
import '../ricerca.js?v=17';
const $ = (id) => document.getElementById(id);

// ---------------- ricerca indicata nell'indirizzo: sopravvive a ricarica, "indietro" e condivisione ----------------
const params = new URLSearchParams(location.search);
const q = (params.get('q') || '').trim();
const dove = (params.get('dove') || '').trim();
$('q').value = q;
$('dove').value = dove;
$('hai-cercato').textContent = [q, dove].filter(Boolean).join(' • ') || 'tutti i medici';
document.title = `${q || dove ? [q, dove].filter(Boolean).join(' a ') : 'Tutti i medici'} – Click Dottore`;
window.cercaMedici(q, dove);
// ricordata per il "Torna alla ricerca" della prenotazione, anche dopo accesso o registrazione (vale 24 ore)
try { localStorage.setItem('cd_ultima_ricerca', JSON.stringify({ url: location.pathname + location.search, il: Date.now() })); } catch (_) { /* storage non disponibile */ }

$('form-cerca').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = new URLSearchParams();
    if ($('q').value.trim()) p.set('q', $('q').value.trim());
    if ($('dove').value.trim()) p.set('dove', $('dove').value.trim());
    location.href = `cerca.html${p.toString() ? `?${p}` : ''}`;
});

// ---------------- area personale o accesso ----------------
const { data: sessione } = await supabase.auth.getSession();
if (sessione.session) {
    const { data: prof } = await supabase.from('profili').select('ruolo').eq('id', sessione.session.user.id).maybeSingle();
    $('link-area').href = prof ? 'area.html' : 'area-paziente.html';
    $('link-area').querySelector('span').textContent = prof ? 'Area riservata' : 'La mia area';
}

// ---------------- suggerimenti (si aprono dopo almeno una lettera) ----------------
const norm = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’`´.-]+/g, ' ').replace(/\s+/g, ' ').trim();
const perNome = (a, b) => a.nome.localeCompare(b.nome, 'it', { sensitivity: 'base' });
const voci = [
    ...(window.SPECIALIZZAZIONI || []).map((nome) => ({ nome, tipo: '', sinonimi: [...((window.SINONIMI_SPECIALIZZAZIONI || {})[nome] || []), ...((window.SPECIALISTI || {})[nome] || []).flat()].map((x) => [x, norm(x)]) })),
    ...(() => {
        const m = new Map();
        Object.values(window.CATALOGO_PRESTAZIONI || {}).forEach((l) => l.forEach(([nome]) => { if (!m.has(nome.toLowerCase())) m.set(nome.toLowerCase(), { nome, tipo: 'Prestazione' }); }));
        return [...m.values()];
    })(),
].map((v) => ({ ...v, norm: norm(v.nome) }));

let comuni = null, caricamento = null;
function caricaComuni() {
    if (caricamento) return caricamento;
    caricamento = fetch('vendor/comuni/comuni.json?v=1')
        .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
        .then((dati) => {
            comuni = dati.map((c) => {
                const nome = String(c.nome || '').split('/')[0].trim();
                const caps = (Array.isArray(c.cap) ? c.cap : [c.cap]).filter((x) => /^\d{5}$/.test(String(x)));
                return { nome, sigla: c.sigla || '', norm: norm(nome), caps };
            });
            if (document.activeElement === $('dove')) suggerisci('dove');
        })
        .catch(() => { caricamento = null; });
    return caricamento;
}

let proposte = { q: [], dove: [] };
function suggerisci(campo) {
    const box = $(`sug-${campo}`);
    const testo = $(campo).value;
    const t = norm(testo);
    if (!t) { box.hidden = true; return; }
    let elenco = [];
    if (campo === 'q') {
        const inizio = voci.filter((v) => v.norm.startsWith(t));
        const parola = voci.filter((v) => !v.norm.startsWith(t) && v.norm.split(/[\s(/,]+/).some((w) => w.startsWith(t)));
        // specializzazioni trovate con un sinonimo (es. "cardiologo" -> "Malattie dell’apparato cardiovascolare")
        const giaTrovate = new Set([...inizio, ...parola]);
        const perSinonimo = voci.filter((v) => v.sinonimi && !giaTrovate.has(v)).map((v) => {
            const sin = v.sinonimi.find(([, n]) => n.startsWith(t) || n.split(/[\s(/,]+/).some((w) => w.startsWith(t)));
            return sin ? { ...v, via: sin[0] } : null;
        }).filter(Boolean);
        // specialisti (es. "Cardiologo"): voci a sé, con la forma digitata (es. "Cardiologa")
        const specialisti = Object.values(window.SPECIALISTI || {}).flat().map((forme) => {
            const f = forme.find((x) => norm(x).startsWith(t)) || forme.find((x) => norm(x).split(/[\s(/,]+/).some((w) => w.startsWith(t)));
            return f ? { nome: f, tipo: '', inizio: norm(f).startsWith(t) } : null;
        }).filter(Boolean);
        inizio.push(...specialisti.filter((v) => v.inizio));
        parola.push(...specialisti.filter((v) => !v.inizio));
        const SM = window.SuggerimentiMedici;
        if (SM && !SM.pronti()) SM.quandoPronti(() => { if (document.activeElement === $('q')) suggerisci('q'); });
        const medici = SM ? SM.trova(testo).slice(0, 8).map((m) => ({
            link: SM.link(m), tag: 'Medico',
            testo: `<i class="fa-solid fa-user-doctor text-skybrand-500 mr-2"></i><span class="font-semibold text-slate-800">${esc(m.etichetta)}</span><span class="block text-xs text-slate-500 ml-6">${esc(SM.dettagli(m))}</span>`,
        })) : [];
        elenco = [...medici, ...[...inizio.filter((v) => !v.tipo).sort(perNome), ...parola.filter((v) => !v.tipo).sort(perNome), ...perSinonimo.sort(perNome), ...inizio.filter((v) => v.tipo).sort(perNome), ...parola.filter((v) => v.tipo).sort(perNome)].slice(0, 40).map((v) => ({ valore: v.nome, testo: esc(v.nome), tag: v.tipo }))];
    } else {
        if (!comuni) { caricaComuni(); return; }
        if (/^\d+$/.test(t)) {
            elenco = comuni.filter((c) => c.caps.some((x) => x.startsWith(t))).slice(0, 30)
                .map((c) => ({ valore: `${c.nome} (${c.sigla})`, testo: `${esc(c.nome)} <span class="text-slate-400">(${esc(c.sigla)})</span>`, tag: c.caps.find((x) => x.startsWith(t)) }));
        } else {
            const inizio = comuni.filter((c) => c.norm.startsWith(t)).sort(perNome);
            const parola = comuni.filter((c) => !c.norm.startsWith(t) && c.norm.includes(' ' + t)).sort(perNome);
            elenco = [...inizio, ...parola].slice(0, 30)
                .map((c) => ({ valore: `${c.nome} (${c.sigla})`, testo: `${esc(c.nome)} <span class="text-slate-400">(${esc(c.sigla)})</span>`, tag: c.caps[0] || '' }));
        }
    }
    proposte[campo] = elenco;
    box.innerHTML = elenco.length ? elenco.map((v, i) => `
        <button type="button" data-campo="${campo}" data-i="${i}" class="w-full text-left px-4 py-2 hover:bg-skybrand-50 text-sm text-slate-700 flex items-center justify-between gap-3">
            <span class="min-w-0">${v.testo}</span>${v.tag ? `<span class="shrink-0 text-[11px] font-semibold text-slate-400">${esc(v.tag)}</span>` : ''}
        </button>`).join('') : '<div class="px-4 py-3 text-sm text-slate-500">Nessun risultato</div>';
    box.hidden = false;
}

['q', 'dove'].forEach((campo) => {
    $(campo).addEventListener('input', () => suggerisci(campo));
    $(campo).addEventListener('focus', () => { if (campo === 'dove') caricaComuni(); else window.SuggerimentiMedici?.carica(); });
    $(campo).addEventListener('keydown', (e) => {
        if (e.key === 'Escape') $(`sug-${campo}`).hidden = true;
    });
});
document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-campo]');
    if (b) {
        const campo = b.dataset.campo;
        const scelta = proposte[campo][Number(b.dataset.i)];
        if (scelta.link) { location.href = scelta.link; return; }
        $(campo).value = proposte[campo][Number(b.dataset.i)].valore;
        $(`sug-${campo}`).hidden = true;
        return;
    }
    if (!e.target.closest('#q, #dove, #sug-q, #sug-dove')) { $('sug-q').hidden = true; $('sug-dove').hidden = true; }
});

