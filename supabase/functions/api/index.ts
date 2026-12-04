// =====================================================================
// Click Dottore - funzione server "api" (Supabase Edge Function)
//
// Percorsi:
//   POST /api/richiesta-online        il paziente registrato chiede uno slot libero al medico
//   POST /api/paga                    il paziente paga la quota dopo la conferma del medico (Stripe)
//   POST /api/annulla-richiesta       il paziente annulla (se non ancora confermata, la richiesta si cancella del tutto)
//   GET  /api/info-bollettino         dati del bollettino dell'hub (pagina paga.html)
//   POST /api/paga-bollettino         pagamento online del bollettino dell'hub
//   GET  /api/stato-prenotazione      esito del pagamento (pagina di conferma)
//   POST /api/stripe-webhook          notifiche di Stripe
//   POST /api/prenota-hub             richiesta o prenotazione confermata da un hub
//   POST /api/aggiorna-prenotazione   conferma, rifiuto, annullamento, incasso, bollettino...
//   POST /api/medico                  orari, chiusure, prestazioni e tariffe del medico
//   POST /api/admin                   hub, medici, utenze, impostazioni, conti con gli hub
//   POST /api/recupero-password       link per reimpostare la password
//   POST /api/registrati              registrazione del paziente (email di conferma)
//   POST /api/aggiorna-profilo        il paziente aggiorna i propri dati
//   POST /api/elimina-account         il paziente cancella il proprio account
//   GET  /api/captcha                 domanda di verifica (monouso, max 3 errori poi 2 ore di attesa) per registrazione e Lavora con noi
//   POST /api/candidatura             richiesta di adesione di un medico o di un hub
//   POST /api/promemoria              promemoria al paziente il giorno prima della visita (chiamato ogni ora da pg_cron;
//                                     richiede l'intestazione x-cron-secret, vedi supabase/storico/segreto-cron.sql)
//   POST /api/stato-abbonamento       stato dell'abbonamento mensile del medico o dell'hub
//   POST /api/collega-stripe          l'hub collega o completa il proprio conto Stripe (Stripe Connect)
//   POST /api/stato-stripe-hub        stato del conto Stripe collegato dell'hub
//   POST /api/metodi-pagamento-hub    modalità di pagamento del ticket accettate dall'hub
//   POST /api/verifica-pagamenti      controlla con Stripe i ticket pagati sui conti degli hub (ogni 5 minuti da pg_cron;
//                                     richiede l'intestazione x-cron-secret)
//   POST /api/abbonati                avvia l'abbonamento mensile (Stripe Checkout)
//   POST /api/portale-abbonamento     metodo di pagamento, fatture e disdetta (portale clienti Stripe)
//   POST /api/cambia-piano            passaggio a un altro piano
//
// Segreti richiesti (Edge Functions > Secrets):
//   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, RESEND_API_KEY
// Consigliati: STRIPE_WEBHOOK_SECRET_CONNECT (webhook dei conti collegati degli hub),
//   CAPTCHA_SECRET (chiave per captcha e impronte; altrimenti si usa la chiave segreta del progetto)
// Facoltativi: EMAIL_FROM, EMAIL_REPLY_TO, SITE_URL
// Limiti anti-abuso: tabella public.limiti_richieste e funzione public.consuma_limite
//   (supabase/migrations/20261202200000_sicurezza_prima_apertura.sql)
// =====================================================================

import { createClient } from "npm:@supabase/supabase-js@2";

const SITE = (Deno.env.get("SITE_URL") ?? "https://www.clickdottore.it").replace(/\/$/, "");
// il sito risponde su www.clickdottore.it; clickdottore.it reindirizza lì
const ALLOWED_ORIGINS = [SITE, "https://www.clickdottore.it", "https://clickdottore.it"];
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") ?? "Click Dottore <prenotazioni@clickdottore.it>";
// mittente delle email per scegliere o reimpostare la password (inviti, attivazione account, recupero)
const EMAIL_FROM_ACCOUNT = Deno.env.get("EMAIL_FROM_ACCOUNT") ?? "Click Dottore <noreply@clickdottore.it>";
const EMAIL_REPLY_TO = Deno.env.get("EMAIL_REPLY_TO") ?? "";

function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys && typeof keys.default === "string") return keys.default;
  } catch (_) { /* uso la chiave legacy */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

const db = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

// ---------------------------------------------------------------------
// Utilità generali
// ---------------------------------------------------------------------
class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : SITE,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8" },
  });
}

function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function euro(cents: number): string {
  return (cents / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
}

function dataOra(iso: string): string {
  return new Date(iso).toLocaleString("it-IT", {
    timeZone: "Europe/Rome", weekday: "long", day: "numeric", month: "long",
    year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function testo(v: unknown, campo: string, max = 120, obbligatorio = true): string {
  const s = String(v ?? "").trim();
  if (obbligatorio && !s) throw new HttpError(400, `Campo mancante: ${campo}`);
  if (s.length > max) throw new HttpError(400, `Campo troppo lungo: ${campo}`);
  return s;
}

function uuid(v: unknown, campo: string): string {
  const s = String(v ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(s)) throw new HttpError(400, `Valore non valido: ${campo}`);
  return s;
}

type Paziente = {
  nome: string; cognome: string; codice_fiscale: string; data_nascita: string;
  telefono: string; email: string;
};

// almeno 18 anni compiuti alla data di oggi (ora italiana)
function maggiorenne(nascita: string): boolean {
  const [a, m, g] = nascita.split("-").map(Number);
  const oggi = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Rome" }));
  const compiuti = oggi.getFullYear() - a - ((oggi.getMonth() + 1 < m || (oggi.getMonth() + 1 === m && oggi.getDate() < g)) ? 1 : 0);
  return compiuti >= 18;
}

function validaPaziente(p: Record<string, unknown> | undefined): Paziente {
  if (!p || typeof p !== "object") throw new HttpError(400, "Dati del paziente mancanti");
  const nome = testo(p.nome, "nome", 60);
  const cognome = testo(p.cognome, "cognome", 60);
  const cf = testo(p.codice_fiscale, "codice fiscale", 16).toUpperCase().replace(/\s/g, "");
  if (!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(cf)) {
    throw new HttpError(400, "Codice fiscale non valido");
  }
  const nascita = testo(p.data_nascita, "data di nascita", 10);
  const d = new Date(nascita + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nascita) || isNaN(d.getTime()) || d > new Date() || d.getUTCFullYear() < 1900) {
    throw new HttpError(400, "Data di nascita non valida");
  }
  const telefono = testo(p.telefono, "telefono", 20).replace(/[\s.-]/g, "");
  if (!/^\+?[0-9]{6,15}$/.test(telefono)) throw new HttpError(400, "Numero di telefono non valido");
  const email = testo(p.email, "email", 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, "Email non valida");
  return { nome, cognome, codice_fiscale: cf, data_nascita: nascita, telefono, email };
}

// Ticket di prenotazione: importo fisso (impostazione ticket_cents, 10 €), uguale per ogni prestazione
// qualunque sia la tariffa del medico. L'importo è salvato nella prenotazione al momento della richiesta.
async function ticketCents(): Promise<number> {
  const { data } = await db.from("impostazioni").select("valore").eq("chiave", "ticket_cents").maybeSingle();
  const n = parseInt(data?.valore ?? "1000", 10);
  return Number.isFinite(n) && n >= 50 ? n : 1000;
}
async function ticketPrestazione(_prestazione_id: string): Promise<number> {
  return await ticketCents();
}

async function registra(utente: string | null, azione: string, prenotazione_id: string | null, dettagli: unknown = null) {
  await db.from("registro").insert({ utente, azione, prenotazione_id, dettagli });
}

// ---------------------------------------------------------------------
// Limiti anti-abuso
// ---------------------------------------------------------------------
// Chiave segreta per impronte (IP, email) e captcha: CAPTCHA_SECRET se impostata, altrimenti la chiave
// segreta del progetto. Senza nessuna delle due le funzioni che ne dipendono si rifiutano di partire.
function chiaveInterna(): string {
  return Deno.env.get("CAPTCHA_SECRET") || secretKey();
}

async function hmacHex(testoDaFirmare: string, prefisso: string): Promise<string> {
  const segreto = chiaveInterna();
  if (!segreto) throw new HttpError(503, "Servizio non configurato correttamente, riprova più tardi");
  const chiave = await crypto.subtle.importKey("raw", new TextEncoder().encode(`${prefisso}:${segreto}`),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", chiave, new TextEncoder().encode(testoDaFirmare));
  return Array.from(new Uint8Array(firma)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// confronto a tempo costante di due stringhe
function ugualiSicuro(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Indirizzo IP di chi chiama (null se non disponibile): non viene mai salvato in chiaro, solo come impronta
function ipCliente(req: Request): string | null {
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-real-ip") ??
    (req.headers.get("x-forwarded-for") ?? "").split(",")[0];
  const pulito = String(ip ?? "").trim();
  return pulito && pulito.length <= 64 ? pulito : null;
}

const impronta = async (valore: string) => (await hmacHex(valore.toLowerCase(), "impronta")).slice(0, 32);

// Conta una richiesta: false se il limite della finestra è superato. Se il database non ha ancora
// il limitatore (migrazione non eseguita) o non risponde, la richiesta passa (e lo si segnala nei log).
async function entroLimite(chiave: string, max: number, secondi: number): Promise<boolean> {
  const { data, error } = await db.rpc("consuma_limite", { p_chiave: chiave, p_max: max, p_secondi: secondi });
  if (error) { console.warn("Limitatore non disponibile", error.message); return true; }
  return data !== false;
}

// Limite per indirizzo IP di chi chiama (se l'IP non è noto si applicano solo gli altri limiti)
async function limitePerIp(req: Request, nome: string, max: number, secondi: number, messaggio: string) {
  const ip = ipCliente(req);
  if (!ip) return;
  if (!(await entroLimite(`${nome}:ip:${await impronta(ip)}`, max, secondi))) throw new HttpError(429, messaggio);
}

const TROPPE_RICHIESTE = "Troppe richieste in poco tempo: riprova tra qualche minuto";

// ---------------------------------------------------------------------
// Utente autenticato (personale)
// ---------------------------------------------------------------------
type Profilo = {
  id: string; ruolo: "admin" | "operatore" | "medico" | "medico_hub"; nome: string; email: string;
  hub_id: string | null; medico_id: string | null; attivo: boolean;
};

// Medici e hub devono avere un abbonamento valido (o essere esenti); l'amministratore no.
// Con richiediAbbonamento = false si usa solo per i percorsi degli abbonamenti stessi.
async function utente(req: Request, richiediAbbonamento = true): Promise<Profilo> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Accesso richiesto");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) throw new HttpError(401, "Sessione non valida, accedi di nuovo");
  const { data: profilo } = await db.from("profili").select("*").eq("id", data.user.id).maybeSingle();
  if (!profilo || !profilo.attivo) throw new HttpError(403, "Utenza non abilitata");
  if (richiediAbbonamento && profilo.ruolo !== "admin") {
    const { data: ok } = await db.rpc("profilo_abilitato", { p_id: profilo.id });
    if (ok !== true) throw new HttpError(402, "Abbonamento non attivo: attivalo o rinnovalo dall'area riservata");
  }
  return profilo as Profilo;
}

// Chiamate automatiche (pg_cron): valide solo con il codice segreto salvato in public.chiavi_interne,
// che il database invia nell'intestazione x-cron-secret. Senza codice la richiesta è rifiutata.
let codiceCron: string | null = null;
async function soloCron(req: Request) {
  const ricevuto = req.headers.get("x-cron-secret") ?? "";
  if (!codiceCron) {
    const { data } = await db.from("chiavi_interne").select("valore").eq("nome", "cron").maybeSingle();
    codiceCron = data?.valore ?? null;
  }
  const atteso = codiceCron ?? "";
  // confronto a tempo costante
  let diverso = atteso.length === 0 || ricevuto.length !== atteso.length ? 1 : 0;
  for (let i = 0; i < atteso.length; i++) diverso |= atteso.charCodeAt(i) ^ (ricevuto.charCodeAt(i) || 0);
  if (diverso) throw new HttpError(401, "Non autorizzato");
}

// Paziente registrato: restituisce l'id se il token appartiene a un account paziente, altrimenti null
async function pazienteDaToken(req: Request): Promise<string | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token || token.startsWith("sb_")) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: paz } = await db.from("pazienti").select("id").eq("id", data.user.id).maybeSingle();
  return paz?.id ?? null;
}

// Come pazienteDaToken, ma con un errore chiaro: se nel browser è entrata un'utenza di medico,
// hub o amministratore (per esempio in un'altra scheda) lo si dice invece di chiedere di registrarsi
async function pazienteObbligatorio(req: Request, messaggio: string): Promise<string> {
  const id = await pazienteDaToken(req);
  if (id) return id;
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (token && !token.startsWith("sb_")) {
    const { data } = await db.auth.getUser(token);
    if (data?.user) {
      const { data: prof } = await db.from("profili").select("id").eq("id", data.user.id).maybeSingle();
      if (prof) {
        throw new HttpError(403, "In questo browser è entrata un'utenza di medico, hub o amministratore (anche da un'altra scheda). Per continuare esci e accedi di nuovo con il tuo account paziente.");
      }
    }
  }
  throw new HttpError(401, messaggio);
}

// ---------------------------------------------------------------------
// Stripe (API REST, senza librerie)
// ---------------------------------------------------------------------
function appiattisci(obj: unknown, prefisso: string, out: URLSearchParams) {
  if (obj === undefined || obj === null) return;
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => appiattisci(v, `${prefisso}[${i}]`, out));
  } else if (typeof obj === "object") {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      appiattisci(v, prefisso ? `${prefisso}[${k}]` : k, out);
    }
  } else {
    out.append(prefisso, String(obj));
  }
}

// account: conto Stripe collegato di un hub (Stripe Connect) su cui eseguire la chiamata
// idempotenza: con la stessa chiave Stripe esegue l'operazione una sola volta (es. un rimborso chiesto due volte)
async function stripe(metodo: "GET" | "POST", percorso: string, params?: Record<string, unknown>, account?: string | null, idempotenza?: string) {
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) throw new HttpError(503, "Pagamenti non ancora configurati");
  const body = new URLSearchParams();
  if (params) appiattisci(params, "", body);
  const url = `https://api.stripe.com/v1/${percorso}` + (metodo === "GET" && params ? `?${body}` : "");
  const r = await fetch(url, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded",
      ...(account ? { "Stripe-Account": account } : {}),
      ...(idempotenza && metodo === "POST" ? { "Idempotency-Key": idempotenza } : {}),
    },
    body: metodo === "POST" ? body : undefined,
  });
  const dati = await r.json();
  if (!r.ok) {
    console.error("Errore Stripe", dati?.error);
    const e = new HttpError(502, "Errore del servizio di pagamento");
    (e as HttpError & { dettaglio?: string }).dettaglio = dati?.error?.message;
    throw e;
  }
  return dati;
}

// Due endpoint possono usare questo percorso, ciascuno con il proprio segreto:
//   STRIPE_WEBHOOK_SECRET          eventi del conto Click Dottore (abbonamenti)
//   STRIPE_WEBHOOK_SECRET_CONNECT  eventi dei conti collegati degli hub (pagamenti dei ticket, stato del conto)
async function firmaStripeValida(raw: string, header: string | null): Promise<boolean> {
  const segreti = [Deno.env.get("STRIPE_WEBHOOK_SECRET"), Deno.env.get("STRIPE_WEBHOOK_SECRET_CONNECT")]
    .filter((s): s is string => !!s);
  if (!segreti.length || !header) return false;
  const parti = Object.fromEntries(
    header.split(",").map((p) => p.split("=")).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]),
  );
  const firme = header.split(",").map((p) => p.trim()).filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  const t = parti["t"];
  if (!t || !firme.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  for (const secret of segreti) {
    const chiave = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    const sig = await crypto.subtle.sign("HMAC", chiave, new TextEncoder().encode(`${t}.${raw}`));
    const atteso = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
    if (firme.some((f) => ugualiSicuro(f, atteso))) return true;
  }
  return false;
}

// ---------------------------------------------------------------------
// Email (Resend)
// ---------------------------------------------------------------------
async function inviaEmail(a: string, oggetto: string, html: string, mittente = EMAIL_FROM, rispondiA: string | null = null) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) { console.warn("RESEND_API_KEY mancante: email non inviata a", a); return; }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: mittente, to: [a], subject: oggetto, html,
      ...(rispondiA ? { reply_to: rispondiA } : EMAIL_REPLY_TO ? { reply_to: EMAIL_REPLY_TO } : {}),
    }),
  });
  if (!r.ok) console.error("Errore invio email", r.status, await r.text());
}

function layoutEmail(titolo: string, corpo: string): string {
  return `<!doctype html><html lang="it"><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0">
<tr><td style="padding:24px 28px 8px"><img src="${SITE}/logo.png" alt="Click Dottore" height="40" style="height:40px"></td></tr>
<tr><td style="padding:8px 28px 4px"><h1 style="font-size:20px;margin:0 0 12px">${esc(titolo)}</h1></td></tr>
<tr><td style="padding:0 28px 24px;font-size:15px;line-height:1.55">${corpo}</td></tr>
</table>
<p style="font-size:12px;color:#64748b;margin:16px 0 0">Click Dottore · Sportello medico sanitario · <a href="${SITE}" style="color:#64748b">clickdottore.it</a></p>
</td></tr></table></body></html>`;
}

// codice della prenotazione (es. HB-MT-001-2026-7F3K9Q): unico dalla richiesta al pagamento; la nota sul codice sostituito
// resta solo per le vecchie prenotazioni che avevano un codice provvisorio diverso
function boxCodice(codice: string, provvisorio?: string | null): string {
  const nota = provvisorio && provvisorio !== codice
    ? `<br><span style="font-size:12px;color:#64748b">Sostituisce il codice provvisorio ${esc(provvisorio)}</span>` : "";
  return `<div style="margin:16px 0;padding:14px 18px;border-radius:12px;background:#eff5fc;border:1px solid #b9d1f0;font-size:13px;color:#334155">Codice prenotazione<br><span style="font-size:22px;font-weight:bold;letter-spacing:1px;color:#31579c;font-family:'Courier New',monospace">${esc(codice)}</span>${nota}</div>`;
}

async function caricaPrenotazione(id: string) {
  const { data, error } = await db.from("prenotazioni")
    .select("*, medico:medici(*), prestazione:prestazioni(*), hub:hub(*)")
    .eq("id", id).single();
  if (error || !data) throw new HttpError(404, "Prenotazione non trovata");
  return data;
}


// ---------------------------------------------------------------------
// Impostazioni, orari e controlli comuni
// ---------------------------------------------------------------------
const ORA = 60 * 60 * 1000;
const GIORNO_ROMA = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" });
const minimo = (...d: Date[]) => new Date(Math.min(...d.map((x) => x.getTime())));

async function impostazione(chiave: string, predefinito = ""): Promise<string> {
  const { data } = await db.from("impostazioni").select("valore").eq("chiave", chiave).maybeSingle();
  return data?.valore ?? predefinito;
}

// Hub di riferimento di un medico: quello della stessa città, altrimenti il più vicino.
// Sono aderenti gli hub attivi, con abbonamento valido e conto Stripe pronto a ricevere i ticket.
const normCitta = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
// Sigla della provincia di un comune (elenco ufficiale dei comuni ospitato sul sito)
let elencoComuni: { nome: string; sigla: string }[] | null = null;
async function siglaProvinciaDiCitta(citta: string): Promise<string> {
  if (!elencoComuni) {
    const r = await fetch(`${SITE}/vendor/comuni/comuni.json?v=1`);
    if (!r.ok) throw new HttpError(503, "Elenco dei comuni non disponibile, riprova tra poco");
    elencoComuni = ((await r.json()) as R[]).map((c) => ({ nome: normCitta(c.nome), sigla: String(c.sigla).toUpperCase() }));
  }
  const sigle = new Set(elencoComuni.map((c) => c.sigla));
  const indicata = citta.match(/\(\s*([A-Za-z]{2})\s*\)/)?.[1]?.toUpperCase();
  if (indicata) {
    if (!sigle.has(indicata)) throw new HttpError(400, `La sigla di provincia «${indicata}» non esiste`);
    return indicata;
  }
  const trovate = [...new Set(elencoComuni.filter((c) => c.nome === normCitta(citta)).map((c) => c.sigla))];
  if (!trovate.length) throw new HttpError(400, "Comune non trovato: scrivi la città come nell'elenco ufficiale, es. Matera (MT)");
  if (trovate.length > 1) throw new HttpError(400, `Ci sono più comuni con questo nome (${trovate.join(", ")}): indica la provincia, es. ${citta} (${trovate[0]})`);
  return trovate[0];
}

// Codice dell'hub: HB-<provincia>-<numero> per le strutture, MHB-<provincia>-<numero> per i medici che fanno da hub
// (numero progressivo per tipo e provincia, es. HB-MT-001)
async function nuovoCodiceHub(tipo: string, citta: string): Promise<string> {
  const prefisso = `${tipo === "medico" ? "MHB" : "HB"}-${await siglaProvinciaDiCitta(citta)}-`;
  const { data } = await db.from("hub").select("codice").like("codice", `${prefisso}%`);
  const usati = (data ?? []).map((h: R) => parseInt(String(h.codice).slice(prefisso.length), 10)).filter(Number.isFinite);
  return `${prefisso}${String(Math.max(0, ...usati) + 1).padStart(3, "0")}`;
}

function distanzaKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
// deno-lint-ignore no-explicit-any
type R = any;
// Hub che possono gestire prenotazioni online: attivi, con abbonamento valido e Stripe pronto
async function hubIdonei(): Promise<R[]> {
  const [{ data: elenco }, { data: abb }] = await Promise.all([
    // hub di prova (colonna prova): prenotabili anche senza Stripe, il ticket si paga presso l'hub
    db.from("hub").select("*").eq("attivo", true).or("prova.eq.true,and(stripe_pronto.eq.true,stripe_account_id.not.is.null)").order("creato_il"),
    db.from("abbonamenti").select("hub_id, stato").not("hub_id", "is", null),
  ]);
  const validi = new Set((abb ?? []).filter((a: R) => STATI_VALIDI.includes(a.stato)).map((a: R) => a.hub_id));
  return (elenco ?? []).filter((h: R) => validi.has(h.id));
}

// Hub di riferimento quando il paziente non ne sceglie uno: quello della città del medico o il più vicino
async function hubDiRiferimento(medico_id: string): Promise<R | null> {
  const { data: m } = await db.from("medici").select("id, citta, lat, lng").eq("id", medico_id).maybeSingle();
  if (!m) return null;
  const candidati = await hubIdonei();
  if (!candidati.length) return null;
  const citta = normCitta(m.citta);
  const stessa = candidati.find((h: R) => citta && normCitta(h.citta) === citta);
  if (stessa) return stessa;
  let pos = m.lat != null && m.lng != null ? { lat: Number(m.lat), lng: Number(m.lng) } : null;
  if (!pos) {
    pos = await geolocalizza(null, m.citta);
    if (pos) await db.from("medici").update(pos).eq("id", m.id);
  }
  const conCoordinate = candidati.filter((h: R) => h.lat != null && h.lng != null);
  if (!pos || !conCoordinate.length) return candidati[0];
  const punto = pos;
  return conCoordinate.reduce((meglio: R, h: R) =>
    distanzaKm(punto, { lat: h.lat, lng: h.lng }) < distanzaKm(punto, { lat: meglio.lat, lng: meglio.lng }) ? h : meglio);
}

// Modalità di pagamento del ticket scelte dall'hub (area riservata, scheda Incassi).
// "online" vale solo se il conto Stripe dell'hub è pronto a incassare.
const METODI_HUB = ["online", "pos", "contanti", "bonifico"] as const;
const NOMI_METODI: Record<string, string> = {
  online: "online con carta dalla tua area personale",
  pos: "con carta o bancomat (POS) presso l'hub",
  contanti: "in contanti presso l'hub",
  bonifico: "con bonifico istantaneo all'hub",
};
function metodiHub(h: R | null | undefined): string[] {
  const scelti: string[] = Array.isArray(h?.metodi_pagamento) && h.metodi_pagamento.length ? h.metodi_pagamento : ["online", "pos", "contanti"];
  const onlinePronto = !!(h?.stripe_pronto && h?.stripe_account_id);
  return METODI_HUB.filter((m) => scelti.includes(m) && (m !== "online" || onlinePronto));
}
function elencoMetodi(metodi: string[]): string {
  const voci = metodi.map((m) => NOMI_METODI[m]);
  return voci.length <= 1 ? (voci[0] ?? "") : `${voci.slice(0, -1).join(", ")} oppure ${voci[voci.length - 1]}`;
}

function tokenCasuale(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}

function consensi(body: Record<string, unknown>) {
  if (body.consenso_privacy !== true || body.consenso_dati_sanitari !== true) {
    throw new HttpError(400, "Servono i consensi al trattamento dei dati");
  }
}

// Lo slot richiesto deve essere uno di quelli liberi del medico
async function verificaSlot(prestazione_id: string, inizioIso: unknown) {
  const inizio = new Date(String(inizioIso ?? ""));
  if (isNaN(inizio.getTime())) throw new HttpError(400, "Scegli giorno e orario della visita");
  await db.rpc("scadi_prenotazioni");
  const { data: pr } = await db.from("prestazioni")
    .select("id, attivo, medico:medici(id, attivo)")
    .eq("id", prestazione_id).maybeSingle();
  // deno-lint-ignore no-explicit-any
  const m = (pr as any)?.medico;
  if (!pr || !pr.attivo || !m?.attivo) throw new HttpError(400, "Medico o prestazione non disponibili");
  const { data: slot, error } = await db.rpc("slot_liberi", {
    p_prestazione: prestazione_id, p_dal: GIORNO_ROMA.format(inizio), p_giorni: 1,
  });
  if (error) { console.error(error); throw new HttpError(500, "Impossibile verificare gli orari"); }
  // deno-lint-ignore no-explicit-any
  const s = (slot ?? []).find((x: any) => new Date(x.inizio).getTime() === inizio.getTime());
  if (!s) throw new HttpError(409, "L'orario scelto non è più disponibile, scegline un altro");
  return { medico_id: m.id as string, inizio: new Date(s.inizio), fine: new Date(s.fine) };
}

// deno-lint-ignore no-explicit-any
function erroreInserimento(error: any): never {
  if (error?.code === "23P01") throw new HttpError(409, "L'orario scelto è appena stato occupato, scegline un altro");
  console.error(error);
  throw new HttpError(500, "Impossibile registrare la prenotazione");
}

// Il medico deve confermare entro 48 ore dal ricevimento della richiesta (e comunque entro un'ora prima della visita)
const scadenzaRisposta = (inizio: Date) => minimo(new Date(Date.now() + 48 * ORA), new Date(inizio.getTime() - ORA));

// ---------------------------------------------------------------------
// Ore lavorative secondo il calendario italiano (ora di Roma)
// Non lavorativi: sabato, domenica, festività nazionali (Capodanno, Epifania, Pasqua, Lunedì dell'Angelo,
// 25 aprile, 1° maggio, 2 giugno, Ferragosto, San Francesco - 4 ottobre, dalla legge 151/2025 -, Ognissanti,
// Immacolata, Natale, Santo Stefano) e, per scelta del servizio, San Silvestro (31 dicembre)
// ---------------------------------------------------------------------
const FESTIVI_FISSI = new Set(["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "10-04", "11-01", "12-08", "12-25", "12-26", "12-31"]);
const giornoRoma = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });

// Pasqua (calendario gregoriano, algoritmo di Meeus/Jones/Butcher): restituisce "MM-GG"
function pasqua(anno: number): string {
  const a = anno % 19, b = Math.floor(anno / 100), c = anno % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mese = Math.floor((h + l - 7 * m + 114) / 31), giorno = ((h + l - 7 * m + 114) % 31) + 1;
  return `${String(mese).padStart(2, "0")}-${String(giorno).padStart(2, "0")}`;
}
function giornoDopo(mmgg: string, anno: number): string {
  const [m, g] = mmgg.split("-").map(Number);
  const d = new Date(Date.UTC(anno, m - 1, g + 1));
  return `${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
const cacheLavorativo = new Map<string, boolean>();
function lavorativo(t: Date): boolean {
  const p = Object.fromEntries(giornoRoma.formatToParts(t).map((x) => [x.type, x.value]));
  const chiave = `${p.year}-${p.month}-${p.day}`;
  const noto = cacheLavorativo.get(chiave);
  if (noto !== undefined) return noto;
  const anno = Number(p.year), mmgg = `${p.month}-${p.day}`, pq = pasqua(anno);
  const esito = !["Sat", "Sun"].includes(p.weekday) && !FESTIVI_FISSI.has(mmgg) && mmgg !== pq && mmgg !== giornoDopo(pq, anno);
  cacheLavorativo.set(chiave, esito);
  return esito;
}
// Aggiunge ore contando solo il tempo dei giorni lavorativi (a passi di un minuto)
function aggiungiOreLavorative(inizio: Date, ore: number): Date {
  let t = inizio.getTime(), resto = ore * 60;
  for (let giri = 0; resto > 0 && giri < 60 * 24 * 30; giri++) {
    if (lavorativo(new Date(t))) resto--;
    t += 60 * 1000;
  }
  return new Date(t);
}

// Politica di rimborso: se il paziente ci ripensa, il ticket si rimborsa solo con almeno 48 ore di preavviso
const PREAVVISO_RIMBORSO = 48 * ORA;
// rimborso: con almeno 48 ore di preavviso oppure, sempre, se la visita è stata spostata dal medico o dall'hub
const rimborsabile = (p: R) => !!p.spostata_dalla_struttura || (!!p.visita_il && new Date(p.visita_il).getTime() - Date.now() >= PREAVVISO_RIMBORSO);
const TESTO_POLITICA = "Puoi annullare dalla tua area personale: il ticket viene rimborsato solo se annulli almeno 48 ore prima della visita, altrimenti non è rimborsabile.";

// ---------------------------------------------------------------------
// Email legate alle prenotazioni (nelle email al medico nessun dato del paziente)
// ---------------------------------------------------------------------
// deno-lint-ignore no-explicit-any
type Pren = any;
// titolo del medico: "Dott.ssa" (femminile), il titolo scelto ("Altro"), altrimenti "Dott."
// deno-lint-ignore no-explicit-any
const titoloMedico = (m: any) => m?.genere === "F" ? "Dott.ssa" : m?.genere === "A" && m?.titolo ? m.titolo : "Dott.";
const nomeMedico = (p: Pren) => `${titoloMedico(p.medico)} ${p.medico.nome} ${p.medico.cognome}`;

// genere, titolo e dicitura scelti dal medico (solo lettere, spazi, punti, apostrofi, trattini e asterischi)
const TESTO_TITOLO = /^[\p{L} .'*-]{1,15}$/u;
const TESTO_DICITURA = /^[\p{L} .'*-]{1,30}$/u;
function datiGenere(body: Record<string, unknown>) {
  const genere = ["M", "F", "A"].includes(String(body.genere)) ? String(body.genere) : null;
  if (genere !== "A") return { genere, titolo: null, dicitura_specializzazione: null };
  const titolo = String(body.titolo ?? "").trim();
  const dicitura = String(body.dicitura_specializzazione ?? "").trim();
  if (!TESTO_TITOLO.test(titolo)) throw new HttpError(400, "Indica il titolo con cui vuoi essere identificato/a (max 15 caratteri, solo lettere e punteggiatura semplice)");
  if (dicitura && !TESTO_DICITURA.test(dicitura)) throw new HttpError(400, "Dicitura della specializzazione non valida (max 30 caratteri, solo lettere e punteggiatura semplice)");
  return { genere, titolo, dicitura_specializzazione: dicitura || null };
}
const cella = (k: string, v: string) =>
  `<tr><td style="color:#64748b;padding-right:12px;vertical-align:top">${k}</td><td>${v}</td></tr>`;

function tabellaVisita(p: Pren, extra = ""): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.7;margin:8px 0 12px">
    ${cella("Medico", `<strong>${esc(nomeMedico(p))}</strong> · ${esc(p.medico.specializzazione)}`)}
    ${cella("Prestazione", esc(p.prestazione.nome))}
    ${cella("Data e ora", `<strong>${esc(dataOra(p.visita_il))}</strong>`)}
    ${p.medico.indirizzo ? cella("Indirizzo", `${esc(p.medico.indirizzo)}, ${esc(p.medico.citta)}`) : cella("Città", esc(p.medico.citta))}
    ${extra}
  </table>`;
}

async function avvisaMedicoRichiesta(p: Pren) {
  const chi = p.canale === "hub" ? `${esc(p.hub?.nome ?? "una struttura")} chiede` : "un paziente chiede";
  await inviaEmail(p.medico.email, `Richiesta di prenotazione: ${p.prestazione.nome}, ${dataOra(p.visita_il)}`,
    layoutEmail("Un paziente vuole prenotare una visita", `
      <p>Gentile ${esc(nomeMedico(p))},<br>${chi} di prenotare la prestazione <strong>${esc(p.prestazione.nome)}</strong>
      per <strong>${esc(dataOra(p.visita_il))}</strong>.</p>
      ${boxCodice(p.codice, p.codice_richiesta)}
      <p>Accedi alla tua area riservata per vedere i dati del paziente e <strong>confermare o rifiutare</strong> la richiesta
      entro 48 ore dal ricevimento${p.scadenza ? `, cioè entro <strong>${esc(dataOra(p.scadenza))}</strong>` : ""}.
      Se non rispondi entro questo termine la richiesta scade e l'orario torna libero.</p>
      ${pulsanteEmail(`${SITE}/area.html`, "Conferma o rifiuta")}`));
}

// L'hub di riferimento riceve le richieste online dei medici della sua zona (senza dati del paziente nell'email)
async function avvisaHubRichiesta(p: Pren) {
  if (!p.hub?.email) return;
  await inviaEmail(p.hub.email, `Nuova richiesta online ${p.codice}: ${nomeMedico(p)}`, layoutEmail("Nuova richiesta per un medico della tua zona", `
    <p>È arrivata una richiesta online per <strong>${esc(nomeMedico(p))}</strong> (${esc(p.medico.citta)}):
    <strong>${esc(p.prestazione.nome)}</strong> il <strong>${esc(dataOra(p.visita_il))}</strong>.</p>
    ${boxCodice(p.codice, p.codice_richiesta)}
    <p>Come hub di riferimento incassi il ticket di ${euro(p.quota_cents)} quando il paziente paga. Dall'area riservata puoi vedere i dati
    del paziente e, sentito il medico, confermare la richiesta, spostare la data o annullarla.</p>
    ${pulsanteEmail(`${SITE}/area.html`, "Apri l'area riservata")}`));
}

async function avvisaSpostamento(p: Pren, vecchia: string, opzioni: { medico: boolean; hub: boolean }) {
  const righe = cella("Prima era", esc(dataOra(vecchia)));
  await inviaEmail(p.paziente_email, `Visita spostata ${p.codice}: ${dataOra(p.visita_il)}`, layoutEmail("La data della tua visita è cambiata", `
    <p>Gentile ${esc(p.paziente_nome)} ${esc(p.paziente_cognome)},<br>${esc(nomeMedico(p))} ha spostato la tua ${p.stato === "richiesta" ? "richiesta" : "visita"}
    al <strong>${esc(dataOra(p.visita_il))}</strong>.</p>
    ${boxCodice(p.codice, p.codice_richiesta)}
    ${tabellaVisita(p, righe)}
    <p>Se il nuovo orario non ti va bene puoi annullare dalla tua area personale${p.canale === "hub" ? ` o rivolgendoti a ${esc(p.hub?.nome ?? "la struttura")}` : ""}:
    poiché lo spostamento non dipende da te, <strong>il ticket eventualmente pagato ti viene rimborsato per intero</strong>, qualunque sia il preavviso.</p>
    ${p.canale === "online" ? pulsanteEmail(`${SITE}/area-paziente.html`, "Vai alla tua area") : ""}`));
  const avviso = layoutEmail("Visita spostata", `
    <p>La ${p.stato === "richiesta" ? "richiesta" : "visita"} per <strong>${esc(p.prestazione.nome)}</strong> con ${esc(nomeMedico(p))}
    è stata spostata dal ${esc(dataOra(vecchia))} al <strong>${esc(dataOra(p.visita_il))}</strong>.</p>
    ${boxCodice(p.codice, p.codice_richiesta)}${pulsanteEmail(`${SITE}/area.html`, "Apri l'area riservata")}`);
  if (opzioni.medico) await inviaEmail(p.medico.email, `Visita spostata ${p.codice}`, avviso);
  if (opzioni.hub && p.hub?.email) await inviaEmail(p.hub.email, `Visita spostata ${p.codice}`, avviso);
}

async function avvisaPazienteRichiesta(p: Pren) {
  await inviaEmail(p.paziente_email, `Richiesta inviata ${p.codice}`, layoutEmail("Richiesta di prenotazione inviata", `
    <p>Gentile ${esc(p.paziente_nome)} ${esc(p.paziente_cognome)},<br>abbiamo inoltrato la tua richiesta al medico.</p>
    ${boxCodice(p.codice, p.codice_richiesta)}
    ${tabellaVisita(p, p.hub ? cella("Hub", `${esc(p.hub.nome)}${p.hub.citta ? `, ${esc(p.hub.citta)}` : ""}`) : "")}
    <p>Non devi pagare nulla adesso. Riceverai un'email appena il medico conferma: da quel momento avrai 24 ore lavorative (sabato, domenica e festivi esclusi) per pagare
    la quota di prenotazione di ${euro(p.quota_cents)} dalla tua area personale.</p>
    ${pulsanteEmail(`${SITE}/area-paziente.html`, "Vai alla tua area")}`));
}

async function avvisaPazienteDaPagare(p: Pren) {
  await inviaEmail(p.paziente_email, `Il medico ha confermato: completa la prenotazione ${p.codice}`,
    layoutEmail("Il medico ha confermato la tua richiesta", `
      <p>Gentile ${esc(p.paziente_nome)} ${esc(p.paziente_cognome)},<br>${esc(nomeMedico(p))} ha confermato la disponibilità per la tua visita.</p>
      ${boxCodice(p.codice, p.codice_richiesta)}
      ${tabellaVisita(p)}
      <p>Per confermare definitivamente la prenotazione paga la quota di <strong>${euro(p.quota_cents)}</strong>
      entro <strong>${esc(dataOra(p.scadenza))}</strong>. Se non paghi entro questo termine l'orario torna disponibile per altri pazienti.</p>
      ${p.hub ? `<p>${metodiHub(p.hub).length ? `Puoi pagare ${esc(elencoMetodi(metodiHub(p.hub)))}.` : "Contatta l'hub per sapere come pagare."} Hub di riferimento: <strong>${esc(p.hub.nome)}</strong>${p.hub.indirizzo || p.hub.citta ? ` (${esc([p.hub.indirizzo, p.hub.citta].filter(Boolean).join(", "))})` : ""}${p.hub.telefono ? `, tel. ${esc(p.hub.telefono)}` : ""}.${metodiHub(p.hub).some((m) => m !== "online") ? ` Per pagare all'hub comunica il codice della prenotazione.` : ""}</p>` : ""}
      <p style="color:#64748b;font-size:13px">${esc(TESTO_POLITICA)}</p>
      ${pulsanteEmail(`${SITE}/area-paziente.html`, metodiHub(p.hub).includes("online") ? `Paga ${euro(p.quota_cents)} e conferma` : "Vai alla tua area")}`));
}

async function avvisaRifiuto(p: Pren) {
  const motivo = p.motivo_rifiuto ? `<p>Motivo: ${esc(p.motivo_rifiuto)}</p>` : "";
  if (p.canale === "online") {
    await inviaEmail(p.paziente_email, `Richiesta non accettata ${p.codice}`, layoutEmail("Il medico non può accettare la richiesta", `
      <p>Gentile ${esc(p.paziente_nome)} ${esc(p.paziente_cognome)},<br>${esc(nomeMedico(p))} non può accettare la richiesta per ${esc(dataOra(p.visita_il))}.</p>
      ${motivo}
      <p>Non ti è stato addebitato nulla. Puoi scegliere un altro orario o un altro medico.</p>
      ${pulsanteEmail(`${SITE}/`, "Cerca un altro orario")}`));
  } else if (p.hub?.email) {
    await inviaEmail(p.hub.email, `Richiesta rifiutata ${p.codice}`, layoutEmail("Richiesta rifiutata dal medico", `
      <p>${esc(nomeMedico(p))} ha rifiutato la richiesta per <strong>${esc(p.prestazione.nome)}</strong> del ${esc(dataOra(p.visita_il))}.
      I dati del paziente sono nella tua area riservata.</p>${boxCodice(p.codice, p.codice_richiesta)}${motivo}
      ${pulsanteEmail(`${SITE}/area.html`, "Apri l'area riservata")}`));
  }
}

// Visita confermata: ricevuta al paziente, avviso al medico e all'hub quando serve
async function avvisaVisitaConfermata(p: Pren, opzioni: { medico?: boolean; hub?: boolean } = {}) {
  const quota = p.canale === "online"
    ? cella("Quota di prenotazione", `${euro(p.quota_cents)} pagata`)
    : cella("Quota di prenotazione", p.pagata_il ? `${euro(p.quota_cents)} pagata` : `${euro(p.quota_cents)}, da pagare presso ${esc(p.hub?.nome ?? "la struttura")}${metodiHub(p.hub).includes("online") ? " o con il bollettino online" : ""}`);
  await inviaEmail(p.paziente_email, `Visita confermata ${p.codice}`, layoutEmail("La tua visita è confermata", `
    <p>Gentile ${esc(p.paziente_nome)} ${esc(p.paziente_cognome)},<br>la tua visita è confermata${p.canale === "hub" ? ` (prenotata presso ${esc(p.hub?.nome ?? "la struttura")})` : ""}.</p>
    ${boxCodice(p.codice, p.codice_richiesta)}
    ${tabellaVisita(p, quota)}
    <p>Conserva il codice: ti servirà per qualsiasi comunicazione. Se non puoi presentarti, avvisa il prima possibile.</p>
    ${p.recesso_rinuncia_il ? `<p style="color:#64748b;font-size:13px">Prima del pagamento hai chiesto l'esecuzione immediata del servizio di prenotazione e hai preso atto che, con la conferma, il servizio è interamente prestato e il diritto di recesso non è più esercitabile (art. 59, comma 1, lettera a, del Codice del consumo). Restano valide le regole di annullamento e rimborso.</p>` : ""}
    <p style="color:#64748b;font-size:13px">${p.canale === "online" ? esc(TESTO_POLITICA) : `Il ticket viene rimborsato solo se annulli almeno 48 ore prima della visita, rivolgendoti a ${esc(p.hub?.nome ?? "la struttura")}; altrimenti non è rimborsabile.`}</p>`));
  if (opzioni.medico) {
    await inviaEmail(p.medico.email, `Visita confermata ${p.codice}: ${dataOra(p.visita_il)}`, layoutEmail("Visita confermata", `
      <p>Gentile ${esc(nomeMedico(p))},<br>è confermata la visita per <strong>${esc(p.prestazione.nome)}</strong>
      il <strong>${esc(dataOra(p.visita_il))}</strong>${p.canale === "hub" ? `, registrata da ${esc(p.hub?.nome ?? "una struttura")} dopo averla concordata con te` : ""}${
        !p.pagata_il ? "" : ["pos", "contanti", "bonifico", "altro"].includes(p.metodo_pagamento)
          ? `: il ticket è stato pagato presso ${esc(p.hub?.nome ?? "l'hub")}`
          : ": il paziente ha pagato il ticket di prenotazione"}.</p>
      ${boxCodice(p.codice, p.codice_richiesta)}
      <p>I dati del paziente sono nella tua area riservata.</p>
      ${pulsanteEmail(`${SITE}/area.html`, "Apri l'area riservata")}`));
  }
  if (opzioni.hub && p.hub?.email) {
    await inviaEmail(p.hub.email, `Il medico ha confermato ${p.codice}`, layoutEmail("Visita confermata dal medico", `
      <p>${esc(nomeMedico(p))} ha confermato la visita per <strong>${esc(p.prestazione.nome)}</strong>
      il <strong>${esc(dataOra(p.visita_il))}</strong>. I dati del paziente sono nella tua area riservata.</p>
      ${boxCodice(p.codice, p.codice_richiesta)}
      <p>Dall'area riservata puoi registrare l'incasso della quota o stampare il bollettino da pagare online.</p>
      ${pulsanteEmail(`${SITE}/area.html`, "Apri l'area riservata")}`));
  }
}

// ---------------------------------------------------------------------
// Pagamenti Stripe
// ---------------------------------------------------------------------
// Il ticket si paga direttamente sul conto Stripe dell'hub (Stripe Connect, addebito diretto):
// l'hub lo incassa per intero e ne sostiene le commissioni; Click Dottore non trattiene nulla.
async function creaCheckout(p: Pren, cancelUrl: string): Promise<string> {
  if (!Deno.env.get("STRIPE_SECRET_KEY")) throw new HttpError(503, "I pagamenti online non sono ancora attivi, riprova più tardi");
  const conto = p.hub?.stripe_pronto && p.hub?.stripe_account_id ? p.hub.stripe_account_id as string : null;
  if (!conto || !metodiHub(p.hub).includes("online")) {
    const altri = metodiHub(p.hub).filter((m) => m !== "online");
    throw new HttpError(409, `${p.hub?.nome ?? "L'hub di riferimento"} non accetta il pagamento online${altri.length ? `: puoi pagare ${elencoMetodi(altri)}` : ": contatta l'hub"}`);
  }
  const sessione = await stripe("POST", "checkout/sessions", {
    mode: "payment",
    locale: "it",
    customer_email: p.paziente_email,
    client_reference_id: p.id,
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    success_url: `${SITE}/prenotazione-confermata.html?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "eur",
        unit_amount: p.quota_cents,
        product_data: {
          name: `Ticket di prenotazione ${p.codice}`,
          description: `${p.prestazione.nome} - ${nomeMedico(p)} - ${dataOra(p.visita_il)}`,
        },
      },
    }],
    metadata: { prenotazione_id: p.id },
    payment_intent_data: { metadata: { prenotazione_id: p.id }, description: `Ticket Click Dottore ${p.codice}` },
  }, conto);
  await db.from("prenotazioni").update({
    stripe_session_id: sessione.id, stripe_account_id: conto, aggiornata_il: new Date().toISOString(),
  }).eq("id", p.id);
  return sessione.url;
}

async function confermaPagamento(prenotazioneId: string, sessionId: string, paymentIntent: string | null) {
  const { data, error } = await db.rpc("conferma_pagamento", {
    p_prenotazione: prenotazioneId, p_session_id: sessionId, p_payment_intent: paymentIntent,
  });
  if (error) { console.error(error); throw new HttpError(500, "Errore nella conferma del pagamento"); }
  const r = Array.isArray(data) ? data[0] : data;
  if (r && !r.r_appena_pagata && paymentIntent) {
    // il ticket risultava già pagato in altro modo (es. in contanti presso l'hub): restituisco il doppio pagamento
    const { data: gia } = await db.from("prenotazioni").select("id, stripe_payment_intent, stripe_account_id").eq("id", r.r_id).maybeSingle();
    if (gia && gia.stripe_payment_intent !== paymentIntent) {
      const { data: fatto } = await db.from("registro").select("id").eq("azione", "rimborso_doppio").eq("prenotazione_id", gia.id)
        .contains("dettagli", { payment_intent: paymentIntent }).maybeSingle();
      if (!fatto) {
        try {
          await stripe("POST", "refunds", { payment_intent: paymentIntent, metadata: { prenotazione_id: gia.id } }, gia.stripe_account_id,
            `rimborso-${gia.id}-${paymentIntent}`);
          await registra(null, "rimborso_doppio", gia.id, { payment_intent: paymentIntent });
        } catch (e) { console.error("Rimborso del doppio pagamento non riuscito", e); }
      }
    }
  }
  if (!r?.r_appena_pagata) return r;
  try {
    const p = await caricaPrenotazione(r.r_id);
    if (p.canale === "online" && p.stato !== "confermata") {
      // pagata dopo la scadenza e orario non più libero: rimborso automatico
      if (paymentIntent) {
        await stripe("POST", "refunds", { payment_intent: paymentIntent, metadata: { prenotazione_id: p.id } }, p.stripe_account_id,
          `rimborso-${p.id}-${paymentIntent}`);
      }
      await db.from("prenotazioni").update({ stato: "rimborsata", aggiornata_il: new Date().toISOString() }).eq("id", p.id);
      await inviaEmail(p.paziente_email, `Pagamento rimborsato ${p.codice}`, layoutEmail("Pagamento rimborsato", `
        <p>Gentile ${esc(p.paziente_nome)} ${esc(p.paziente_cognome)},<br>il pagamento è arrivato dopo la scadenza e nel frattempo l'orario
        è stato prenotato da un altro paziente. Ti abbiamo rimborsato la quota di ${euro(p.quota_cents)}: la vedrai sulla carta entro alcuni giorni lavorativi.</p>
        ${pulsanteEmail(`${SITE}/`, "Scegli un altro orario")}`));
    } else if (p.canale === "online") {
      await avvisaVisitaConfermata(p, { medico: true });
      if (p.hub?.email) {
        await inviaEmail(p.hub.email, `Ticket incassato ${p.codice}`, layoutEmail("Ticket incassato", `
          <p>Il paziente ha pagato il ticket di <strong>${euro(p.quota_cents)}</strong> per la visita con ${esc(nomeMedico(p))}
          del ${esc(dataOra(p.visita_il))}: l'importo è sul tuo conto Stripe.</p>${boxCodice(p.codice, p.codice_richiesta)}`));
      }
    } else {
      await inviaEmail(p.paziente_email, `Quota pagata ${p.codice}`, layoutEmail("Quota di prenotazione pagata", `
        <p>Gentile ${esc(p.paziente_nome)} ${esc(p.paziente_cognome)},<br>abbiamo ricevuto il pagamento della quota di ${euro(p.quota_cents)}.</p>
        ${boxCodice(p.codice, p.codice_richiesta)}${tabellaVisita(p)}`));
      if (p.hub?.email) {
        await inviaEmail(p.hub.email, `Bollettino pagato ${p.codice}`, layoutEmail("Bollettino pagato online", `
          <p>Il paziente ha pagato online la quota di ${euro(p.quota_cents)} per la visita con ${esc(nomeMedico(p))} del ${esc(dataOra(p.visita_il))}. I suoi dati sono nella tua area riservata.</p>
          ${boxCodice(p.codice, p.codice_richiesta)}<p>L'importo è stato accreditato sul tuo conto Stripe.</p>`));
      }
    }
  } catch (e) { console.error("Avvisi dopo il pagamento non inviati", e); }
  return r;
}

async function statoPrenotazione(req: Request) {
  await limitePerIp(req, "stato-prenotazione", 60, 600, TROPPE_RICHIESTE);
  const sessionId = new URL(req.url).searchParams.get("session_id") ?? "";
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) throw new HttpError(400, "Sessione non valida");
  const campi = "id, codice, stato, canale, quota_cents, pagata_il, visita_il, stripe_account_id, medico:medici(nome, cognome, genere, titolo, specializzazione, citta, indirizzo), prestazione:prestazioni(nome)";
  let { data: p } = await db.from("prenotazioni").select(campi).eq("stripe_session_id", sessionId).maybeSingle();
  if (!p || !p.pagata_il) {
    // il pagamento potrebbe non essere ancora registrato: controllo direttamente con Stripe (sul conto dell'hub)
    const s = await stripe("GET", `checkout/sessions/${sessionId}`, undefined, p?.stripe_account_id ?? null);
    const pid = s.metadata?.prenotazione_id ?? s.client_reference_id;
    if (pid && s.payment_status === "paid") await confermaPagamento(pid, sessionId, s.payment_intent ?? null);
    if (pid) ({ data: p } = await db.from("prenotazioni").select(campi).eq("id", pid).maybeSingle());
  }
  if (!p) throw new HttpError(404, "Prenotazione non trovata");
  return json(req, {
    pagata: !!p.pagata_il, stato: p.stato, canale: p.canale, codice: p.codice, quota_cents: p.quota_cents, visita_il: p.visita_il,
    // deno-lint-ignore no-explicit-any
    medico: (p as any).medico, prestazione: (p as any).prestazione?.nome,
  });
}

// Rete di sicurezza per i pagamenti sui conti degli hub: di norma arrivano subito dal webhook dei conti
// collegati (STRIPE_WEBHOOK_SECRET_CONNECT); ogni 5 minuti pg_cron chiama comunque questo percorso, che
// controlla con Stripe le sessioni di pagamento ancora aperte, a gruppi, dalla meno recente
async function verificaPagamenti(req: Request) {
  await soloCron(req);
  const da = new Date(Date.now() - 7 * 24 * ORA).toISOString();
  const PER_GIRO = 200;
  const { data: righe } = await db.from("prenotazioni").select("id, stripe_session_id, stripe_account_id")
    .is("pagata_il", null).not("stripe_session_id", "is", null).not("stripe_account_id", "is", null)
    .gte("aggiornata_il", da).order("aggiornata_il", { ascending: true }).limit(PER_GIRO);
  let confermati = 0, chiuse = 0;
  const inizio = Date.now();
  for (const r of righe ?? []) {
    if (Date.now() - inizio > 100_000) break;   // il resto al prossimo giro
    try {
      const s = await stripe("GET", `checkout/sessions/${r.stripe_session_id}`, undefined, r.stripe_account_id);
      if (s.payment_status === "paid") {
        await confermaPagamento(r.id, s.id, s.payment_intent ?? null);
        confermati++;
      } else if (s.status === "expired") {
        // sessione scaduta senza pagamento: non serve più controllarla (aggiornata_il resta com'era)
        await db.from("prenotazioni").update({ stripe_session_id: null }).eq("id", r.id).eq("stripe_session_id", s.id).is("pagata_il", null);
        chiuse++;
      }
    } catch (e) { console.error("Verifica pagamento non riuscita", r.id, e); }
  }
  if ((righe?.length ?? 0) >= PER_GIRO) console.warn("Verifica pagamenti: più di", PER_GIRO, "sessioni aperte, si continua al prossimo giro");
  return json(req, { controllate: righe?.length ?? 0, confermati, chiuse });
}

// Evento di un conto collegato (hub): il pagamento vale solo se è avvenuto sul conto dell'hub
// che gestisce quella prenotazione, per l'importo del ticket
async function pagamentoSuContoHub(evento: R) {
  const s = evento.data?.object ?? {};
  const pid = s.metadata?.prenotazione_id ?? s.client_reference_id;
  if (!pid || !/^[0-9a-f-]{36}$/i.test(String(pid))) return;
  const { data: p } = await db.from("prenotazioni").select("id, quota_cents, stripe_account_id, hub:hub(stripe_account_id)").eq("id", pid).maybeSingle();
  if (!p) return;
  // deno-lint-ignore no-explicit-any
  const contoAtteso = p.stripe_account_id ?? (p as any).hub?.stripe_account_id ?? null;
  if (!contoAtteso || contoAtteso !== evento.account || s.amount_total !== p.quota_cents || String(s.currency).toLowerCase() !== "eur") {
    console.warn("Pagamento su conto collegato non riconosciuto", { prenotazione: pid, conto: evento.account, sessione: s.id });
    return;
  }
  await confermaPagamento(p.id, s.id, s.payment_intent ?? null);
}

async function stripeWebhook(req: Request) {
  const raw = await req.text();
  if (!(await firmaStripeValida(raw, req.headers.get("Stripe-Signature")))) {
    return new Response("firma non valida", { status: 400 });
  }
  const evento = JSON.parse(raw);
  const s = evento.data?.object ?? {};
  if (evento.account) {
    // eventi dei conti collegati degli hub
    if (evento.type === "account.updated" && s.id === evento.account) {
      await db.from("hub").update({ stripe_pronto: !!s.charges_enabled }).eq("stripe_account_id", evento.account);
    } else if (s.object === "checkout.session" && s.mode === "payment" &&
        ((evento.type === "checkout.session.completed" && s.payment_status === "paid") || evento.type === "checkout.session.async_payment_succeeded")) {
      await pagamentoSuContoHub(evento);
    }
    return new Response("ok", { status: 200 });
  }
  if (String(evento.type).startsWith("customer.subscription.")) {
    // rileggo l'abbonamento da Stripe: gli eventi possono arrivare in ordine diverso
    await sincronizzaAbbonamento(s.id ? await stripe("GET", `subscriptions/${s.id}`) : s);
    return new Response("ok", { status: 200 });
  }
  if (s.object === "checkout.session" && s.mode === "subscription") {
    if (evento.type === "checkout.session.completed" && s.subscription) {
      await sincronizzaAbbonamento(await stripe("GET", `subscriptions/${s.subscription}`));
    }
    return new Response("ok", { status: 200 });
  }
  const pid = s.metadata?.prenotazione_id ?? s.client_reference_id;
  if (pid && ((evento.type === "checkout.session.completed" && s.payment_status === "paid") ||
      evento.type === "checkout.session.async_payment_succeeded")) {
    await confermaPagamento(pid, s.id, s.payment_intent ?? null);
  }
  return new Response("ok", { status: 200 });
}

// ---------------------------------------------------------------------
// Paziente registrato: richiesta, pagamento, annullamento
// ---------------------------------------------------------------------
async function richiestaOnline(req: Request) {
  const paziente_id = await pazienteObbligatorio(req, "Per prenotare accedi al tuo account o registrati");
  const body = await req.json().catch(() => ({}));
  if (body.sito) throw new HttpError(400, "Richiesta non valida");   // campo trappola anti-bot
  const prestazione_id = uuid(body.prestazione_id, "prestazione");
  const paziente = validaPaziente(body.paziente);
  consensi(body);
  const note = testo(body.note, "note", 500, false) || null;

  // limiti anti-abuso: nessuno deve poter tenere occupati in massa gli orari dei medici
  await limitePerIp(req, "richiesta-online", 10, 3600, "Troppe richieste di prenotazione da questa connessione: riprova tra un'ora");
  if (!(await entroLimite(`richiesta-online:paziente:${paziente_id}`, 15, 86400))) {
    throw new HttpError(429, "Hai inviato troppe richieste oggi: riprova domani o contatta l'assistenza");
  }
  const { count } = await db.from("prenotazioni").select("id", { count: "exact", head: true })
    .eq("paziente_id", paziente_id).in("stato", ["richiesta", "da_pagare"]);
  if ((count ?? 0) >= 5) throw new HttpError(429, "Hai già 5 richieste in attesa: aspetta la risposta dei medici o annullane qualcuna");
  const { count: perCf } = await db.from("prenotazioni").select("id", { count: "exact", head: true })
    .eq("paziente_codice_fiscale", paziente.codice_fiscale).in("stato", ["richiesta", "da_pagare"]);
  if ((perCf ?? 0) >= 5) throw new HttpError(429, "Ci sono già 5 richieste in attesa per questo codice fiscale: aspetta la risposta dei medici o annullane qualcuna");

  const slot = await verificaSlot(prestazione_id, body.inizio);
  const { count: stessoMedico } = await db.from("prenotazioni").select("id", { count: "exact", head: true })
    .eq("paziente_id", paziente_id).eq("medico_id", slot.medico_id).in("stato", ["richiesta", "da_pagare"]);
  if ((stessoMedico ?? 0) >= 2) {
    throw new HttpError(429, "Hai già 2 richieste in attesa con questo medico: aspetta la sua risposta o annullane una prima di chiedere un altro orario");
  }
  const quota = await ticketPrestazione(prestazione_id);
  // hub che gestisce la richiesta e incassa il ticket (obbligatorio: il codice della prenotazione comincia con il suo):
  // sempre quello scelto dal paziente, anche se il medico prenotato fa a sua volta da hub
  const idonei = await hubIdonei();
  if (!idonei.length) {
    throw new HttpError(503, "Le prenotazioni online non sono ancora attive: nessun hub ha completato l'adesione. Riprova tra qualche giorno.");
  }
  if (!body.hub_id) throw new HttpError(400, "Scegli l'hub o il medico+hub che seguirà la tua prenotazione");
  const scelto = uuid(body.hub_id, "hub");
  const hub = idonei.find((h) => h.id === scelto);
  if (!hub) throw new HttpError(409, "L'hub scelto non può più gestire prenotazioni online: scegline un altro");
  const cittaPaziente = testo(body.citta_paziente, "comune", 80, false);
  if (cittaPaziente) await db.from("pazienti").update({ citta: cittaPaziente }).eq("id", paziente_id);
  // il codice della prenotazione comincia con quello dell'hub che la prende in carico (es. HB-MT-001-2026-7K3P9Q)
  const { data: codice, error: errCodice } = await db.rpc("genera_codice", { p_canale: "online", p_hub_codice: hub.codice });
  if (errCodice || !codice) throw new HttpError(500, "Impossibile generare il codice");

  const { data: pren, error } = await db.from("prenotazioni").insert({
    codice, canale: "online", paziente_id, medico_id: slot.medico_id, prestazione_id,
    paziente_nome: paziente.nome, paziente_cognome: paziente.cognome,
    paziente_codice_fiscale: paziente.codice_fiscale, paziente_data_nascita: paziente.data_nascita,
    paziente_telefono: paziente.telefono, paziente_email: paziente.email, note,
    consenso_privacy: true, consenso_dati_sanitari: true, quota_cents: quota, quota_hub_cents: quota, hub_id: hub.id,
    stato: "richiesta", visita_il: slot.inizio.toISOString(), visita_fine: slot.fine.toISOString(),
    scadenza: scadenzaRisposta(slot.inizio).toISOString(),
  }).select("id, codice").single();
  if (error || !pren) erroreInserimento(error);

  await registra(paziente_id, "richiesta_online", pren.id);
  try {
    const p = await caricaPrenotazione(pren.id);
    await avvisaMedicoRichiesta(p);
    await avvisaHubRichiesta(p);
    await avvisaPazienteRichiesta(p);
  } catch (e) { console.error("Avvisi non inviati", e); }
  return json(req, { id: pren.id, codice: pren.codice });
}

async function paga(req: Request) {
  const paziente_id = await pazienteObbligatorio(req, "Accedi di nuovo per pagare");
  const body = await req.json().catch(() => ({}));
  const id = uuid(body.id, "prenotazione");
  await db.rpc("scadi_prenotazioni");
  if (!(await entroLimite(`paga:paziente:${paziente_id}`, 20, 3600))) throw new HttpError(429, TROPPE_RICHIESTE);
  const p = await caricaPrenotazione(id);
  if (p.paziente_id !== paziente_id) throw new HttpError(404, "Prenotazione non trovata");
  if (p.pagata_il) throw new HttpError(409, "La quota è già stata pagata");
  if (p.stato === "scaduta") throw new HttpError(409, "Il tempo per pagare è scaduto e l'orario è tornato libero: invia una nuova richiesta");
  if (p.stato !== "da_pagare") throw new HttpError(409, "Questa prenotazione non è in attesa di pagamento");
  // contratto a distanza: prima di pagare il paziente chiede l'esecuzione immediata e prende atto della perdita del recesso (art. 59, c. 1, lett. a, Codice del consumo)
  if (body.rinuncia_recesso !== true) throw new HttpError(400, "Per pagare conferma la richiesta di esecuzione immediata del servizio di prenotazione");
  await db.from("prenotazioni").update({ recesso_rinuncia_il: new Date().toISOString() }).eq("id", id);
  if (!p.hub_id) {
    // richieste inviate prima dell'introduzione degli hub di riferimento: si assegnano ora
    const hub = await hubDiRiferimento(p.medico_id);
    if (hub) {
      await db.from("prenotazioni").update({ hub_id: hub.id, quota_hub_cents: p.quota_cents }).eq("id", p.id);
      p.hub_id = hub.id; p.hub = hub;
    }
  }
  const url = await creaCheckout(p, `${SITE}/area-paziente.html`);
  // l'orario resta riservato mentre il paziente completa il pagamento
  const tieni = new Date(Date.now() + 35 * 60 * 1000);
  if (!p.scadenza || new Date(p.scadenza) < tieni) {
    await db.from("prenotazioni").update({ scadenza: tieni.toISOString() }).eq("id", id).eq("stato", "da_pagare");
  }
  return json(req, { url });
}

// Annulla applicando la politica di rimborso.
//   causa "paziente": ripensamento del paziente -> rimborso solo con almeno 48 ore di preavviso
//   causa "struttura": il medico o la struttura non possono erogare la visita -> rimborso
type EsitoRimborso = "nessun_pagamento" | "stripe" | "hub" | "trattenuta";
const MODIFICATA_NEL_FRATTEMPO = "Nel frattempo la prenotazione è stata modificata da un'altra persona: ricarica la pagina e controlla il suo stato";
async function eseguiAnnullamento(p: Pren, causa: "paziente" | "struttura", motivo: string | null, utenteId: string | null): Promise<EsitoRimborso> {
  let esito: EsitoRimborso;
  if (!p.pagata_il) esito = "nessun_pagamento";
  else if (causa === "paziente" && !rimborsabile(p)) esito = "trattenuta";
  else if (p.stripe_payment_intent && (p.stripe_account_id || p.incassata_da === "click_dottore")) esito = "stripe";
  else esito = "hub";
  if (esito === "stripe") {
    // pagamento sul conto dell'hub: il rimborso parte da lì. La chiave di idempotenza impedisce un doppio
    // rimborso se due persone annullano nello stesso momento (Stripe esegue la seconda richiesta come la prima)
    await stripe("POST", "refunds", { payment_intent: p.stripe_payment_intent, metadata: { prenotazione_id: p.id } }, p.stripe_account_id,
      `rimborso-${p.id}-${p.stripe_payment_intent}`);
  }
  // aggiornamento solo se nel frattempo nessun altro ha cambiato lo stato della prenotazione
  const { data: fatta, error } = await db.from("prenotazioni").update({
    stato: esito === "stripe" ? "rimborsata" : "annullata", scadenza: null,
    quota_trattenuta: esito === "trattenuta", nota_medico: motivo ?? p.nota_medico, aggiornata_il: new Date().toISOString(),
  }).eq("id", p.id).eq("stato", p.stato).select("id").maybeSingle();
  if (error) { console.error(error); throw new HttpError(500, "Annullamento non riuscito"); }
  if (!fatta) throw new HttpError(409, MODIFICATA_NEL_FRATTEMPO);
  await registra(utenteId, "annulla", p.id, { causa, esito });
  return esito;
}

function testoRimborso(p: Pren, esito: EsitoRimborso): string {
  switch (esito) {
    case "nessun_pagamento": return "Non ti è stato addebitato nulla.";
    case "stripe": return `La quota di ${euro(p.quota_cents)} ti verrà rimborsata sulla carta usata per il pagamento entro alcuni giorni lavorativi.`;
    case "hub": return `Per il rimborso della quota di ${euro(p.quota_cents)} rivolgiti a ${esc(p.hub?.nome ?? "la struttura")} presso cui hai prenotato.`;
    default: return `L'annullamento è avvenuto a meno di 48 ore dalla visita: come previsto dalle condizioni di prenotazione, la quota di ${euro(p.quota_cents)} non è rimborsabile.`;
  }
}

async function avvisaAnnullamento(p: Pren, esito: EsitoRimborso, motivo: string | null, opzioni: { paziente: boolean; medico: boolean; hub?: boolean; daPaziente?: boolean }) {
  if (opzioni.paziente) {
    await inviaEmail(p.paziente_email, `Prenotazione annullata ${p.codice}`, layoutEmail("La tua prenotazione è stata annullata", `
      <p>Gentile ${esc(p.paziente_nome)} ${esc(p.paziente_cognome)},<br>la prenotazione per <strong>${esc(p.prestazione.nome)}</strong>
      con ${esc(nomeMedico(p))} del ${esc(dataOra(p.visita_il))} è stata annullata${opzioni.daPaziente ? " su tua richiesta" : ""}.</p>
      ${boxCodice(p.codice, p.codice_richiesta)}${motivo ? `<p>Motivo: ${esc(motivo)}</p>` : ""}<p>${testoRimborso(p, esito)}</p>`));
  }
  if (opzioni.medico) {
    await inviaEmail(p.medico.email, `Prenotazione annullata ${p.codice}`, layoutEmail("Prenotazione annullata", `
      <p>Gentile ${esc(nomeMedico(p))},<br>la ${p.stato === "richiesta" ? "richiesta" : "prenotazione"} per <strong>${esc(p.prestazione.nome)}</strong> del ${esc(dataOra(p.visita_il))}
      è stata annullata${opzioni.daPaziente ? " dal paziente" : p.canale === "hub" ? ` da ${esc(p.hub?.nome ?? "l'hub")}` : ""}. L'orario è di nuovo disponibile.</p>${boxCodice(p.codice, p.codice_richiesta)}`));
  }
  if (opzioni.hub && p.hub?.email) {
    await inviaEmail(p.hub.email, `Prenotazione annullata ${p.codice}`, layoutEmail("Prenotazione annullata", `
      <p>La ${p.stato === "richiesta" ? "richiesta" : "prenotazione"} per <strong>${esc(p.prestazione.nome)}</strong> con ${esc(nomeMedico(p))}
      del ${esc(dataOra(p.visita_il))} è stata annullata${opzioni.daPaziente ? " dal paziente" : ""}.</p>${boxCodice(p.codice, p.codice_richiesta)}
      <p>${esito === "stripe" ? `Il ticket di ${euro(p.quota_cents)} è stato rimborsato automaticamente dal tuo conto Stripe.` : esito === "trattenuta" ? "Annullata a meno di 48 ore dalla visita: il ticket non è rimborsabile." : esito === "hub" ? "Se avevi incassato il ticket allo sportello, restituiscilo al paziente e segnalo come rimborsato." : "Il ticket non era stato pagato."}</p>`));
  }
}

// Il paziente annulla dalla sua area (richiesta, quota da pagare o visita confermata)
async function annullaRichiestaPaziente(req: Request) {
  const paziente_id = await pazienteObbligatorio(req, "Accedi di nuovo per annullare");
  const body = await req.json().catch(() => ({}));
  const id = uuid(body.id, "prenotazione");
  const p = await caricaPrenotazione(id);
  if (p.paziente_id !== paziente_id) throw new HttpError(404, "Prenotazione non trovata");
  if (!["richiesta", "da_pagare", "confermata"].includes(p.stato)) throw new HttpError(409, "Questa prenotazione è già chiusa");
  if (p.visita_il && new Date(p.visita_il).getTime() < Date.now()) throw new HttpError(409, "La visita è già passata");
  // richiesta non ancora confermata da medico o hub: si cancella del tutto (sparisce anche dall'area del paziente
  // e il suo codice non vale più); medico e hub vengono avvisati che la richiesta è stata ritirata
  if (p.stato === "richiesta" && !p.pagata_il) {
    const { data: tolte, error } = await db.from("prenotazioni").delete().eq("id", p.id).eq("stato", "richiesta").is("pagata_il", null).select("id");
    if (error) throw new HttpError(500, "Impossibile annullare la richiesta, riprova");
    if (!tolte?.length) throw new HttpError(409, "Nel frattempo la richiesta è stata gestita dal medico o dall'hub: ricarica la pagina");
    await registra(paziente_id, "richiesta_ritirata_cancellata", null, { codice: p.codice, medico_id: p.medico_id, hub_id: p.hub_id });
    await avvisaAnnullamento(p, "nessun_pagamento", null, { paziente: false, medico: true, hub: true, daPaziente: true });
    return json(req, { ok: true, esito: "nessun_pagamento", cancellata: true });
  }
  if (p.pagata_il && !rimborsabile(p) && body.senza_rimborso !== true) {
    throw new HttpError(409, "Mancano meno di 48 ore alla visita: annullando, la quota non sarà rimborsata. Conferma per procedere.");
  }
  const esito = await eseguiAnnullamento(p, "paziente", null, paziente_id);
  await avvisaAnnullamento(p, esito, null, { paziente: !!p.pagata_il, medico: true, hub: true, daPaziente: true });
  return json(req, { ok: true, esito });
}

// ---------------------------------------------------------------------
// Bollettino dell'hub pagabile online (pagina pubblica paga.html)
// ---------------------------------------------------------------------
async function prenotazioneDaToken(token: string) {
  if (!/^[a-f0-9]{48}$/.test(token)) throw new HttpError(404, "Bollettino non trovato");
  const { data } = await db.from("prenotazioni").select("id").eq("token_pagamento", token).maybeSingle();
  if (!data) throw new HttpError(404, "Bollettino non trovato");
  return await caricaPrenotazione(data.id);
}

async function infoBollettino(req: Request) {
  await limitePerIp(req, "info-bollettino", 60, 600, TROPPE_RICHIESTE);
  const p = await prenotazioneDaToken(new URL(req.url).searchParams.get("t") ?? "");
  return json(req, {
    codice: p.codice, stato: p.stato, pagata: !!p.pagata_il, quota_cents: p.quota_cents, visita_il: p.visita_il,
    paziente: `${p.paziente_nome} ${String(p.paziente_cognome).charAt(0)}.`,
    medico: { nome: p.medico.nome, cognome: p.medico.cognome, genere: p.medico.genere ?? null, titolo: p.medico.titolo ?? null, specializzazione: p.medico.specializzazione, citta: p.medico.citta },
    prestazione: p.prestazione.nome, hub: p.hub?.nome ?? null,
    pagabile: p.stato === "confermata" && !p.pagata_il && metodiHub(p.hub).includes("online"),
    altri_metodi: elencoMetodi(metodiHub(p.hub).filter((m) => m !== "online")),
  });
}

async function pagaBollettino(req: Request) {
  const body = await req.json().catch(() => ({}));
  await limitePerIp(req, "paga-bollettino", 10, 600, TROPPE_RICHIESTE);
  const token = String(body.t ?? "");
  const p = await prenotazioneDaToken(token);
  if (p.pagata_il) throw new HttpError(409, "La quota è già stata pagata");
  if (p.stato !== "confermata") throw new HttpError(409, "Questa prenotazione non è pagabile online");
  return json(req, { url: await creaCheckout(p, `${SITE}/paga.html?t=${token}`) });
}

// ---------------------------------------------------------------------
// Prenotazione dell'hub
// ---------------------------------------------------------------------
async function prenotaHub(req: Request) {
  const io = await utente(req);
  const body = await req.json().catch(() => ({}));
  let hubId = io.hub_id;
  if (io.ruolo === "admin" && body.hub_id) hubId = uuid(body.hub_id, "hub");
  if (!hubId) throw new HttpError(403, "La tua utenza non è collegata a un hub");
  const { data: hub } = await db.from("hub").select("*").eq("id", hubId).maybeSingle();
  if (!hub || !hub.attivo) throw new HttpError(403, "Hub non attivo");

  const prestazione_id = uuid(body.prestazione_id, "prestazione");
  const paziente = validaPaziente(body.paziente);
  consensi(body);
  const note = testo(body.note, "note", 500, false) || null;
  const giaConfermata = body.gia_confermata === true;
  const slot = await verificaSlot(prestazione_id, body.inizio);

  const quota = await ticketPrestazione(prestazione_id);
  const quotaHub = quota;   // il ticket spetta per intero all'hub
  const { data: codice, error: errCodice } = await db.rpc("genera_codice", { p_canale: "hub", p_hub_codice: hub.codice });
  if (errCodice || !codice) throw new HttpError(500, "Impossibile generare il codice");
  const ora = new Date().toISOString();

  const { data: pren, error } = await db.from("prenotazioni").insert({
    codice, canale: "hub", hub_id: hub.id, creata_da: io.id, medico_id: slot.medico_id, prestazione_id,
    paziente_nome: paziente.nome, paziente_cognome: paziente.cognome,
    paziente_codice_fiscale: paziente.codice_fiscale, paziente_data_nascita: paziente.data_nascita,
    paziente_telefono: paziente.telefono, paziente_email: paziente.email, note,
    consenso_privacy: true, consenso_dati_sanitari: true,
    quota_cents: quota, quota_hub_cents: quotaHub, token_pagamento: tokenCasuale(),
    stato: giaConfermata ? "confermata" : "richiesta",
    confermata_il: giaConfermata ? ora : null,
    visita_il: slot.inizio.toISOString(), visita_fine: slot.fine.toISOString(),
    scadenza: giaConfermata ? null : scadenzaRisposta(slot.inizio).toISOString(),
  }).select("id, codice, stato").single();
  if (error || !pren) erroreInserimento(error);

  await registra(io.id, giaConfermata ? "prenotazione_hub_confermata" : "richiesta_hub", pren.id);
  try {
    const p = await caricaPrenotazione(pren.id);
    if (giaConfermata) await avvisaVisitaConfermata(p, { medico: true });
    else await avvisaMedicoRichiesta(p);
  } catch (e) { console.error("Avvisi non inviati", e); }
  return json(req, { id: pren.id, codice: pren.codice, stato: pren.stato });
}

// ---------------------------------------------------------------------
// Azioni su una prenotazione (medico, hub, amministratore)
// ---------------------------------------------------------------------
async function aggiornaPrenotazione(req: Request) {
  const io = await utente(req);
  const body = await req.json().catch(() => ({}));
  const id = uuid(body.id, "prenotazione");
  const azione = String(body.azione ?? "");
  await db.rpc("scadi_prenotazioni");
  const p = await caricaPrenotazione(id);

  const eAdmin = io.ruolo === "admin";
  const eMedico = io.medico_id !== null && io.medico_id === p.medico_id;
  const eHub = ["operatore", "medico_hub"].includes(io.ruolo) && io.hub_id !== null && io.hub_id === p.hub_id;
  if (!eAdmin && !eMedico && !eHub) throw new HttpError(403, "Non puoi modificare questa prenotazione");

  const ora = new Date().toISOString();
  // l'aggiornamento riesce solo se stato e pagamento sono ancora quelli appena letti: se due persone agiscono
  // insieme (es. il medico conferma mentre l'hub rifiuta, o l'hub registra l'incasso mentre il paziente paga online)
  // la seconda azione viene respinta invece di sovrascrivere la prima
  const condizionato = (q: R) => (p.pagata_il ? q.eq("stato", p.stato) : q.eq("stato", p.stato).is("pagata_il", null));
  const aggiorna = async (campi: Record<string, unknown>) => {
    const { data, error } = await condizionato(db.from("prenotazioni").update({ ...campi, aggiornata_il: ora }).eq("id", id))
      .select("*").maybeSingle();
    if (error) { console.error(error); throw new HttpError(500, "Aggiornamento non riuscito"); }
    if (!data) throw new HttpError(409, MODIFICATA_NEL_FRATTEMPO);
    await registra(io.id, azione, id, campi);
    return { ...p, ...data };
  };

  switch (azione) {
    case "conferma": {
      if (p.stato === "scaduta") throw new HttpError(409, "La richiesta è scaduta e l'orario è tornato libero");
      if (p.stato !== "richiesta") throw new HttpError(409, "La richiesta non è in attesa di conferma");
      if (p.canale === "online" && !(p.quota_cents > 0)) {
        // prestazione senza tariffa: nessun ticket da pagare, la visita è subito confermata
        const agg = await aggiorna({ stato: "confermata", confermata_il: ora, scadenza: null });
        await avvisaVisitaConfermata(agg, { medico: !eMedico });
      } else if (p.canale === "online") {
        // 24 ore lavorative: sabato, domenica e festivi non contano (e comunque entro l'orario della visita)
        const scadenza = minimo(aggiungiOreLavorative(new Date(), 24), new Date(p.visita_il));
        const agg = await aggiorna({ stato: "da_pagare", confermata_il: ora, scadenza: scadenza.toISOString() });
        await avvisaPazienteDaPagare(agg);
      } else {
        const agg = await aggiorna({ stato: "confermata", confermata_il: ora, scadenza: null });
        await avvisaVisitaConfermata(agg, { hub: !eHub, medico: !eMedico });
      }
      break;
    }
    case "rifiuta": {
      if (p.stato !== "richiesta") throw new HttpError(409, "La richiesta non è in attesa di conferma");
      const motivo = testo(body.nota, "motivo", 500, false) || null;
      const agg = await aggiorna({ stato: "rifiutata", motivo_rifiuto: motivo, scadenza: null });
      await avvisaRifiuto(agg);
      break;
    }
    case "sposta": {
      if (!["richiesta", "da_pagare", "confermata"].includes(p.stato)) throw new HttpError(409, "Si possono spostare solo le prenotazioni attive");
      if (p.visita_il && new Date(p.visita_il).getTime() < Date.now()) throw new HttpError(409, "La visita è già passata");
      const slot = await verificaSlot(p.prestazione_id, body.inizio);
      // spostata dal medico o dall'hub: se il paziente non accetta il nuovo orario e annulla, il ticket gli è rimborsato per intero
      const campi: Record<string, unknown> = { visita_il: slot.inizio.toISOString(), visita_fine: slot.fine.toISOString(), spostata_dalla_struttura: true };
      if (p.stato === "richiesta" && p.scadenza) campi.scadenza = minimo(new Date(p.scadenza), new Date(slot.inizio.getTime() - ORA)).toISOString();
      if (p.stato === "da_pagare" && p.scadenza) campi.scadenza = minimo(new Date(p.scadenza), slot.inizio).toISOString();
      const { data, error } = await db.from("prenotazioni").update({ ...campi, aggiornata_il: ora })
        .eq("id", id).eq("stato", p.stato).select("*").maybeSingle();
      if (error) erroreInserimento(error);
      if (!data) throw new HttpError(409, MODIFICATA_NEL_FRATTEMPO);
      await registra(io.id, "sposta", id, { da: p.visita_il, a: campi.visita_il });
      try {
        await avvisaSpostamento({ ...p, ...data }, p.visita_il, { medico: !eMedico, hub: !eHub && !!p.hub });
      } catch (e) { console.error("Avvisi non inviati", e); }
      break;
    }
    case "completa": {
      if (!eAdmin && !eMedico) throw new HttpError(403, "Solo il medico può chiudere la visita");
      if (p.stato !== "confermata") throw new HttpError(409, "Solo le visite confermate si possono segnare come svolte");
      await aggiorna({ stato: "completata" });
      break;
    }
    case "annulla": {
      if (!["richiesta", "da_pagare", "confermata"].includes(p.stato)) throw new HttpError(409, "La prenotazione è già chiusa");
      const motivo = testo(body.nota, "motivo", 500, false) || null;
      // "paziente" = ripensamento del paziente (rimborso solo con 48 ore di preavviso); altrimenti la visita salta per il medico o la struttura
      const causa = body.causa === "paziente" ? "paziente" : "struttura";
      const esito = await eseguiAnnullamento(p, causa, motivo, io.id);
      await avvisaAnnullamento(p, esito, motivo, {
        paziente: p.canale === "online" || p.stato === "confermata", medico: !eMedico, hub: !eHub, daPaziente: causa === "paziente",
      });
      return json(req, { ok: true, esito });
    }
    case "registra_incasso": {
      // l'hub (o il medico che fa da hub) incassa il ticket in presenza, in contanti o con il proprio POS
      if (!eAdmin && !eHub) throw new HttpError(403, "Solo l'hub registra l'incasso del ticket");
      if (p.pagata_il) throw new HttpError(409, "Il ticket risulta già pagato");
      const online = p.canale === "online";
      if (online && p.stato !== "da_pagare") {
        throw new HttpError(409, p.stato === "richiesta" ? "Il ticket si incassa dopo la conferma della richiesta" : "Stato non compatibile con l'incasso");
      }
      if (!online && !["richiesta", "confermata"].includes(p.stato)) throw new HttpError(409, "Stato non compatibile con l'incasso");
      const metodo = String(body.metodo_pagamento ?? "");
      if (!["pos", "contanti", "bonifico", "altro"].includes(metodo)) throw new HttpError(400, "Indica come è stato pagato il ticket");
      // se il paziente aveva aperto il pagamento online, lo chiudo per evitare un doppio addebito
      if (p.stripe_session_id && p.stripe_account_id) {
        try { await stripe("POST", `checkout/sessions/${p.stripe_session_id}/expire`, {}, p.stripe_account_id); } catch (_) { /* già chiusa */ }
      }
      const agg = await aggiorna({
        pagata_il: ora, incassata_da: "hub", metodo_pagamento: metodo,
        ...(online ? { stato: "confermata", scadenza: null } : {}),
      });
      // visita confermata: email al paziente e al medico (che la vede confermata anche nella sua area)
      if (agg.stato === "confermata") {
        try { await avvisaVisitaConfermata(agg, { medico: !eMedico }); } catch (e) { console.error("Avvisi non inviati", e); }
      }
      break;
    }
    case "bollettino": {
      if (!eAdmin && !eHub) throw new HttpError(403, "Solo l'hub stampa il bollettino");
      if (p.canale !== "hub") throw new HttpError(400, "Il bollettino è solo per le prenotazioni degli hub");
      if (p.pagata_il) throw new HttpError(409, "La quota risulta già pagata");
      if (p.stato !== "confermata") throw new HttpError(409, "Il bollettino si stampa dopo la conferma del medico");
      let token = p.token_pagamento;
      if (!token) {
        token = tokenCasuale();
        await db.from("prenotazioni").update({ token_pagamento: token }).eq("id", id);
      }
      await registra(io.id, "bollettino", id);
      return json(req, { url: `${SITE}/paga.html?t=${token}` });
    }
    case "segna_rimborsata": {
      if (p.canale !== "hub" || p.stripe_payment_intent) throw new HttpError(400, "I rimborsi dei pagamenti online sono automatici");
      if (!eAdmin && !eHub) throw new HttpError(403, "Solo l'hub può segnare il rimborso");
      if (p.stato !== "annullata" || p.incassata_da !== "hub") throw new HttpError(409, "Non c'è una quota incassata da rimborsare");
      if (p.quota_trattenuta) throw new HttpError(409, "Annullata a meno di 48 ore dalla visita su richiesta del paziente: la quota non è rimborsabile");
      await aggiorna({ stato: "rimborsata" });
      break;
    }
    default:
      throw new HttpError(400, "Azione non riconosciuta");
  }
  return json(req, { ok: true });
}

// ---------------------------------------------------------------------
// Il medico gestisce orari, chiusure, prestazioni e tariffe
// ---------------------------------------------------------------------
const ORARIO = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

async function gestioneMedico(req: Request) {
  const io = await utente(req);
  const body = await req.json().catch(() => ({}));
  let medicoId = io.medico_id;
  if (io.ruolo === "admin" && body.medico_id) medicoId = uuid(body.medico_id, "medico");
  if (!medicoId) throw new HttpError(403, "La tua utenza non è collegata a un medico");
  const azione = String(body.azione ?? "");

  switch (azione) {
    case "salva_disponibilita": {
      const fasce = Array.isArray(body.fasce) ? body.fasce : [];
      if (fasce.length > 40) throw new HttpError(400, "Troppe fasce orarie");
      // deno-lint-ignore no-explicit-any
      const righe = fasce.map((f: any) => {
        const giorno = Number(f?.giorno);
        const inizio = String(f?.inizio ?? ""), fine = String(f?.fine ?? "");
        if (!Number.isInteger(giorno) || giorno < 1 || giorno > 7) throw new HttpError(400, "Giorno non valido");
        if (!ORARIO.test(inizio) || !ORARIO.test(fine)) throw new HttpError(400, "Orario non valido (usa il formato 09:30)");
        if (fine <= inizio) throw new HttpError(400, `Fascia ${inizio}-${fine}: l'orario di fine deve essere dopo l'inizio`);
        return { medico_id: medicoId, giorno_settimana: giorno, ora_inizio: inizio, ora_fine: fine };
      });
      for (const a of righe) {
        for (const b of righe) {
          if (a !== b && a.giorno_settimana === b.giorno_settimana && a.ora_inizio < b.ora_fine && b.ora_inizio < a.ora_fine) {
            throw new HttpError(400, "Due fasce dello stesso giorno si sovrappongono");
          }
        }
      }
      await db.from("disponibilita").delete().eq("medico_id", medicoId);
      if (righe.length) {
        const { error } = await db.from("disponibilita").insert(righe);
        if (error) { console.error(error); throw new HttpError(500, "Salvataggio non riuscito"); }
      }
      await registra(io.id, "salva_disponibilita", null, { medico_id: medicoId, fasce: righe.length });
      return json(req, { ok: true });
    }
    case "aggiungi_chiusura": {
      const dal = String(body.dal ?? ""), al = String(body.al ?? body.dal ?? "");
      if (!DATA.test(dal) || !DATA.test(al) || al < dal) throw new HttpError(400, "Date di chiusura non valide");
      const { error } = await db.from("chiusure").insert({
        medico_id: medicoId, dal, al, motivo: testo(body.motivo, "motivo", 120, false) || null,
      });
      if (error) throw new HttpError(500, "Salvataggio non riuscito");
      return json(req, { ok: true });
    }
    case "elimina_chiusura": {
      await db.from("chiusure").delete().eq("id", uuid(body.id, "chiusura")).eq("medico_id", medicoId);
      return json(req, { ok: true });
    }
    case "salva_prestazione": {
      const durata = Math.round(Number(body.durata_minuti));
      if (!Number.isFinite(durata) || durata < 5 || durata > 480) throw new HttpError(400, "Durata non valida (da 5 a 480 minuti)");
      let prezzo: number | null = null;
      if (body.prezzo_euro !== undefined && body.prezzo_euro !== null && String(body.prezzo_euro).trim() !== "") {
        prezzo = Math.round(Number(String(body.prezzo_euro).replace(",", ".")) * 100);
        if (!Number.isFinite(prezzo) || prezzo < 0 || prezzo > 10000000) throw new HttpError(400, "Tariffa non valida");
        const minimo = await ticketCents();
        if (prezzo < minimo) throw new HttpError(400, `La tariffa comprende il ticket di prenotazione: non può essere inferiore a ${euro(minimo)}`);
      }
      const riga = {
        nome: testo(body.nome, "nome della prestazione", 120),
        descrizione: testo(body.descrizione, "descrizione", 300, false) || null,
        prezzo_visita_cents: prezzo, durata_minuti: durata, attivo: body.attivo !== false,
      };
      if (body.id) {
        const { data, error } = await db.from("prestazioni").update(riga)
          .eq("id", uuid(body.id, "prestazione")).eq("medico_id", medicoId).select("id").maybeSingle();
        if (error || !data) throw new HttpError(404, "Prestazione non trovata");
      } else {
        const { error } = await db.from("prestazioni").insert({ ...riga, medico_id: medicoId });
        if (error) throw new HttpError(500, "Salvataggio non riuscito");
      }
      await registra(io.id, "salva_prestazione", null, { medico_id: medicoId, nome: riga.nome });
      return json(req, { ok: true });
    }
    case "salva_listino": {
      // il medico sceglie dal listino della specializzazione le prestazioni che offre, con tariffa e durata
      const voci = Array.isArray(body.voci) ? body.voci : [];
      if (!voci.length || voci.length > 100) throw new HttpError(400, "Listino non valido");
      const { data: esistenti } = await db.from("prestazioni").select("id, nome, attivo").eq("medico_id", medicoId);
      const perNome = new Map<string, R>((esistenti ?? []).map((p: R) => [String(p.nome).trim().toLowerCase(), p]));
      // prima controllo tutto, poi salvo: niente listini salvati a metà
      const minimo = await ticketCents();
      const righe = voci.map((v: R) => {
        const nome = testo(v?.nome, "nome della prestazione", 120);
        const offerta = v?.offerta === true;
        if (!offerta) return { nome, offerta };
        const durata = Math.round(Number(v.durata_minuti));
        if (!Number.isFinite(durata) || durata < 5 || durata > 480) throw new HttpError(400, `Durata non valida per «${nome}» (da 5 a 480 minuti)`);
        const grezzo = String(v.prezzo_euro ?? "").replace(",", ".").trim();
        if (!grezzo) throw new HttpError(400, `Indica la tariffa di «${nome}»`);
        const prezzo = Math.round(Number(grezzo) * 100);
        if (!Number.isFinite(prezzo) || prezzo < 0 || prezzo > 10000000) throw new HttpError(400, `Tariffa non valida per «${nome}»`);
        if (prezzo < minimo) throw new HttpError(400, `La tariffa di «${nome}» comprende il ticket di prenotazione: non può essere inferiore a ${euro(minimo)}`);
        return { nome, offerta, prezzo, durata };
      });
      let attivate = 0;
      for (const r of righe) {
        const es = perNome.get(r.nome.toLowerCase());
        if (!r.offerta) {
          // tolta dal listino: non è più prenotabile, ma resta per le prenotazioni già fatte
          if (es?.attivo) await db.from("prestazioni").update({ attivo: false }).eq("id", es.id).eq("medico_id", medicoId);
          continue;
        }
        attivate++;
        const campi = { prezzo_visita_cents: r.prezzo, durata_minuti: r.durata, attivo: true };
        const { error } = es
          ? await db.from("prestazioni").update(campi).eq("id", es.id).eq("medico_id", medicoId)
          : await db.from("prestazioni").insert({ ...campi, nome: r.nome, medico_id: medicoId });
        if (error) throw new HttpError(500, `Salvataggio non riuscito per «${r.nome}»`);
      }
      await registra(io.id, "salva_listino", null, { medico_id: medicoId, offerte: attivate });
      return json(req, { ok: true, offerte: attivate });
    }
    case "salva_profilo": {
      const { error } = await db.from("medici").update({
        ...(body.genere !== undefined ? datiGenere(body) : {}),
        ...(body.provincia !== undefined ? { provincia: siglaProvincia(body.provincia) } : {}),
        indirizzo: testo(body.indirizzo, "indirizzo", 160, false) || null,
        telefono: testo(body.telefono, "telefono", 30, false) || null,
      }).eq("id", medicoId);
      if (error) throw new HttpError(500, "Salvataggio non riuscito");
      return json(req, { ok: true });
    }
    default:
      throw new HttpError(400, "Azione non riconosciuta");
  }
}


// sigla della provincia dello studio (due lettere maiuscole, es. BA)
function siglaProvincia(v: unknown): string {
  const p = String(v ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(p)) throw new HttpError(400, "Scegli la provincia dello studio");
  return p;
}

// Link per scegliere la password: porta direttamente alla pagina del sito con un codice monouso
// (token_hash), che viene verificato solo quando la persona salva la password. Così i programmi che
// aprono in anticipo i link nelle email (antivirus, anteprime) non possono consumarlo, e nessun
// token di accesso compare mai nell'indirizzo della pagina.
function linkPassword(hashedToken: string, tipo: "invite" | "recovery"): string {
  return `${SITE}/imposta-password.html?token_hash=${encodeURIComponent(hashedToken)}&type=${tipo}`;
}

async function linkAccesso(tipo: "invite" | "recovery", email: string, dati?: Record<string, unknown>) {
  const { data, error } = await db.auth.admin.generateLink({
    type: tipo, email, options: { redirectTo: `${SITE}/imposta-password.html`, ...(dati ? { data: dati } : {}) },
  });
  if (error || !data?.properties?.hashed_token) {
    console.error(error);
    if (tipo === "invite" && error && /already|registered|exists/i.test(error.message)) {
      throw new HttpError(409, "Impossibile creare l'utenza: l'email è già registrata");
    }
    throw new HttpError(tipo === "invite" ? 409 : 500,
      tipo === "invite" ? "Impossibile creare l'utenza (l'email è già registrata?)" : "Impossibile generare il link");
  }
  return { link: linkPassword(data.properties.hashed_token, tipo), userId: data.user?.id };
}


// Posizione sulla mappa di un hub a partire da indirizzo e città (OpenStreetMap Nominatim).
// Se l'indirizzo non si trova, usa il centro della città. Restituisce null se non trova nulla.
async function geolocalizza(indirizzo: string | null, citta: string | null): Promise<{ lat: number; lng: number } | null> {
  const tentativi = [[indirizzo, citta].filter(Boolean).join(", "), citta].filter((q, i, a) => q && a.indexOf(q) === i) as string[];
  for (const q of tentativi) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=it&q=${encodeURIComponent(q + ", Italia")}`;
      const r = await fetch(url, { headers: { "User-Agent": "ClickDottore/1.0 (prenotazioni@clickdottore.it)", "Accept-Language": "it" } });
      if (!r.ok) continue;
      const [primo] = await r.json();
      if (primo?.lat && primo?.lon) return { lat: Number(primo.lat), lng: Number(primo.lon) };
    } catch (e) { console.error("Geolocalizzazione non riuscita", e); }
  }
  return null;
}

// Coordinate scritte a mano dall'amministratore, es. "40.6664, 16.6043"
function coordinateManuali(valore: unknown): { lat: number; lng: number } | null {
  const m = String(valore ?? "").trim().match(/^(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  if (lat < 35 || lat > 48 || lng < 6 || lng > 19) throw new HttpError(400, "Le coordinate devono essere in Italia (es. 40.6664, 16.6043)");
  return { lat, lng };
}

async function admin(req: Request) {
  const io = await utente(req);
  if (io.ruolo !== "admin") throw new HttpError(403, "Solo l'amministratore");
  const body = await req.json().catch(() => ({}));
  const azione = String(body.azione ?? "");

  switch (azione) {
    case "crea_hub": {
      const tipo = body.tipo === "medico" ? "medico" : "struttura";
      const citta = testo(body.citta, "città", 80);
      const riga = {
        tipo,
        nome: testo(body.nome, "nome", 120),
        codice: await nuovoCodiceHub(tipo, citta),
        citta: citta.replace(/\(\s*[A-Za-z]{2}\s*\)/, "").trim(),
        indirizzo: testo(body.indirizzo, "indirizzo", 160, false) || null,
        email: testo(body.email, "email", 120, false) || null,
        telefono: testo(body.telefono, "telefono", 30, false) || null,
      };
      const pos = coordinateManuali(body.coordinate) ?? await geolocalizza(riga.indirizzo, riga.citta);
      const { data, error } = await db.from("hub").insert({ ...riga, lat: pos?.lat ?? null, lng: pos?.lng ?? null }).select().single();
      if (error) throw new HttpError(409, error.code === "23505" ? "Codice hub appena assegnato a un altro hub: riprova" : "Impossibile creare l'hub");
      await registra(io.id, "crea_hub", null, { id: data.id });
      return json(req, data);
    }
    case "aggiorna_hub": {
      const id = uuid(body.id, "hub");
      const riga = {
        nome: testo(body.nome, "nome", 120),
        citta: testo(body.citta, "città", 80, false) || null,
        indirizzo: testo(body.indirizzo, "indirizzo", 160, false) || null,
        email: testo(body.email, "email", 120, false) || null,
        telefono: testo(body.telefono, "telefono", 30, false) || null,
      };
      // se l'indirizzo non si trova sulla mappa si tengono le coordinate già salvate (l'hub non sparisce dalla mappa)
      const pos = coordinateManuali(body.coordinate) ?? await geolocalizza(riga.indirizzo, riga.citta);
      const { data, error } = await db.from("hub").update({ ...riga, ...(pos ? { lat: pos.lat, lng: pos.lng } : {}) })
        .eq("id", id).select().single();
      if (error || !data) throw new HttpError(404, "Hub non trovato");
      await registra(io.id, "aggiorna_hub", null, { id, posizione: !!pos });
      return json(req, data);
    }
    case "stato_candidatura": {
      const stato = String(body.stato ?? "");
      if (!["nuova", "in_valutazione", "accettata", "rifiutata"].includes(stato)) throw new HttpError(400, "Stato non valido");
      const { error } = await db.from("candidature").update({ stato }).eq("id", uuid(body.id, "candidatura"));
      if (error) throw new HttpError(500, "Aggiornamento non riuscito");
      return json(req, { ok: true });
    }
    case "crea_medico": {
      const riga: R = {
        nome: testo(body.nome, "nome", 60), cognome: testo(body.cognome, "cognome", 60),
        specializzazione: testo(body.specializzazione, "specializzazione", 120),
        ...datiGenere(body),
        citta: testo(body.citta, "città", 80), indirizzo: testo(body.indirizzo, "indirizzo", 160, false) || null,
        email: testo(body.email, "email", 120).toLowerCase(), telefono: testo(body.telefono, "telefono", 30, false) || null,
      };
      const { data, error } = await db.from("medici").insert(riga).select().single();
      if (error) throw new HttpError(500, "Impossibile creare il medico");
      const prestazioni = Array.isArray(body.prestazioni) ? body.prestazioni : [];
      for (const pr of prestazioni) {
        const nome = testo(pr?.nome, "prestazione", 120, false);
        if (nome) await db.from("prestazioni").insert({ medico_id: data.id, nome, descrizione: testo(pr?.descrizione, "descrizione", 300, false) || null });
      }
      await registra(io.id, "crea_medico", null, { id: data.id });
      return json(req, data);
    }
    case "crea_prestazione": {
      const { data, error } = await db.from("prestazioni").insert({
        medico_id: uuid(body.medico_id, "medico"), nome: testo(body.nome, "nome", 120),
        descrizione: testo(body.descrizione, "descrizione", 300, false) || null,
      }).select().single();
      if (error) throw new HttpError(500, "Impossibile creare la prestazione");
      return json(req, data);
    }
    case "imposta_attivo": {
      const tabella = String(body.tabella ?? "");
      if (!["hub", "medici", "prestazioni", "profili"].includes(tabella)) throw new HttpError(400, "Tabella non valida");
      const id = uuid(body.id, "id");
      if (tabella === "profili" && id === io.id) throw new HttpError(400, "Non puoi disattivare la tua utenza");
      const { error } = await db.from(tabella).update({ attivo: body.attivo === true }).eq("id", id);
      if (error) throw new HttpError(500, "Aggiornamento non riuscito");
      await registra(io.id, "imposta_attivo", null, { tabella, id, attivo: body.attivo === true });
      return json(req, { ok: true });
    }
    case "invita_utente": {
      const email = testo(body.email, "email", 120).toLowerCase();
      const nome = testo(body.nome, "nome", 120);
      const ruolo = String(body.ruolo ?? "");
      if (!["admin", "operatore", "medico", "medico_hub"].includes(ruolo)) throw new HttpError(400, "Ruolo non valido");
      // ogni ruolo ha solo i collegamenti che gli spettano: il medico puro non ha un hub
      const hub_id = ["operatore", "medico_hub"].includes(ruolo) && body.hub_id ? uuid(body.hub_id, "hub") : null;
      const medico_id = ["medico", "medico_hub"].includes(ruolo) && body.medico_id ? uuid(body.medico_id, "medico") : null;
      if (["operatore", "medico_hub"].includes(ruolo) && !hub_id) throw new HttpError(400, "Scegli l'hub collegato all'utenza");
      if (["medico", "medico_hub"].includes(ruolo) && !medico_id) throw new HttpError(400, "Scegli il medico collegato all'utenza");

      const { link, userId } = await linkAccesso("invite", email);
      const { error } = await db.from("profili").insert({ id: userId, ruolo, nome, email, hub_id, medico_id });
      if (error) {
        console.error(error);
        if (userId) await db.auth.admin.deleteUser(userId);
        throw new HttpError(500, "Impossibile creare il profilo");
      }
      await inviaEmail(email, "Il tuo accesso a Click Dottore", layoutEmail("Benvenuto in Click Dottore", `
        <p>Ciao ${esc(nome)},<br>è stata creata per te un'utenza ${ruolo === "admin" ? "di amministratore" : ruolo === "medico" ? "medico" : ruolo === "medico_hub" ? "di medico e hub" : "di hub"} su Click Dottore.</p>
        <p>Per attivarla scegli la tua password con il pulsante qui sotto. Il link vale per 24 ore.</p>
        <p><a href="${esc(link)}" style="display:inline-block;background:#2a71c8;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:bold">Scegli la password</a></p>`), EMAIL_FROM_ACCOUNT);
      await registra(io.id, "invita_utente", null, { email, ruolo });
      return json(req, { ok: true });
    }
    case "imposta_impostazioni": {
      if (body.ticket_euro !== undefined) {
        const cents = Math.round(Number(String(body.ticket_euro).replace(",", ".")) * 100);
        if (!Number.isFinite(cents) || cents < 50 || cents > 10000) throw new HttpError(400, "Importo del ticket non valido (da 0,50 € a 100 €)");
        await db.from("impostazioni").upsert({ chiave: "ticket_cents", valore: String(cents) });
      }
      if (body.quota_cents !== undefined) {
        const cents = Math.round(Number(body.quota_cents));
        if (!Number.isFinite(cents) || cents < 50 || cents > 10000) throw new HttpError(400, "Quota non valida (da 0,50 € a 100 €)");
        await db.from("impostazioni").upsert({ chiave: "quota_cents", valore: String(cents) });
      }
      if (body.email_candidature !== undefined) {
        const e = String(body.email_candidature ?? "").trim().toLowerCase();
        if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw new HttpError(400, "Email per le candidature non valida");
        await db.from("impostazioni").upsert({ chiave: "email_candidature", valore: e });
      }
      for (const piano of PIANI) {
        const v = body[`abbonamento_${piano}_cents`];
        if (v === undefined) continue;
        const cents = Math.round(Number(v));
        if (!Number.isFinite(cents) || cents < 100 || cents > 100000) throw new HttpError(400, `Prezzo del piano ${NOMI_PIANI[piano]} non valido (da 1 € a 1.000 €)`);
        await db.from("impostazioni").upsert({ chiave: `abbonamento_${piano}_cents`, valore: String(cents) });
      }
      await registra(io.id, "imposta_impostazioni", null, body);
      return json(req, { ok: true });
    }
    case "imposta_quota": {
      const cents = Math.round(Number(body.quota_cents));
      if (!Number.isFinite(cents) || cents < 50 || cents > 10000) throw new HttpError(400, "Quota non valida (da 0,50 € a 100 €)");
      await db.from("impostazioni").upsert({ chiave: "quota_cents", valore: String(cents) });
      await registra(io.id, "imposta_quota", null, { cents });
      return json(req, { ok: true });
    }
    default:
      throw new HttpError(400, "Azione non riconosciuta");
  }
}

async function recuperoPassword(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  const rispostaNeutra = json(req, { ok: true });   // non rivela se l'email esiste
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return rispostaNeutra;
  // limiti anti-abuso: 10 richieste all'ora per connessione, 300 all'ora in totale (oltre alle 3 per account)
  await limitePerIp(req, "recupero-password", 10, 3600, "Troppe richieste da questa connessione, riprova tra un'ora");
  if (!(await entroLimite("recupero-password:totale", 300, 3600))) {
    throw new HttpError(429, "Troppe richieste in questo momento, riprova tra qualche minuto");
  }
  let { data: prof } = await db.from("profili").select("id, nome, attivo").eq("email", email).maybeSingle();
  if (!prof) {
    const { data: paz } = await db.from("pazienti").select("id, nome").eq("email", email).maybeSingle();
    if (paz) prof = { ...paz, attivo: true };
  }
  if (!prof || !prof.attivo) return rispostaNeutra;

  const unOraFa = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await db.from("registro").select("id", { count: "exact", head: true })
    .eq("azione", "recupero_password").eq("utente", prof.id).gte("quando", unOraFa);
  if ((count ?? 0) >= 3) return rispostaNeutra;

  const { link } = await linkAccesso("recovery", email);
  await inviaEmail(email, "Reimposta la tua password di Click Dottore", layoutEmail("Reimposta la password", `
    <p>Ciao ${esc(prof.nome)},<br>abbiamo ricevuto una richiesta di reimpostare la password della tua utenza.</p>
    <p><a href="${esc(link)}" style="display:inline-block;background:#2a71c8;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:bold">Scegli una nuova password</a></p>
    <p style="color:#64748b;font-size:13px">Se non sei stato tu, ignora questa email: la password resta quella di prima.</p>`), EMAIL_FROM_ACCOUNT);
  await registra(prof.id, "recupero_password", null);
  return rispostaNeutra;
}

// ---------------------------------------------------------------------
// Account dei pazienti
// ---------------------------------------------------------------------
const pulsanteEmail = (link: string, testo: string) =>
  `<p><a href="${esc(link)}" style="display:inline-block;background:#2a71c8;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:bold">${esc(testo)}</a></p>`;

async function emailGiaRegistrato(email: string) {
  await inviaEmail(email, "Hai già un account Click Dottore", layoutEmail("Hai già un account", `
    <p>Qualcuno (probabilmente tu) ha provato a registrarsi su Click Dottore con questo indirizzo email, ma esiste già un account collegato.</p>
    <p>Puoi accedere con la tua password. Se non la ricordi, dalla pagina di accesso scegli "Password dimenticata?".</p>
    ${pulsanteEmail(`${SITE}/accedi.html`, "Vai all'accesso")}
    <p style="color:#64748b;font-size:13px">Se non sei stato tu, ignora questa email: il tuo account non è stato modificato.</p>`));
}

async function registrati(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (body.sito) throw new HttpError(400, "Richiesta non valida");   // campo trappola anti-bot
  const dati = validaPaziente(body);
  if (!maggiorenne(dati.data_nascita)) {
    throw new HttpError(400, "L'account può essere creato solo da persone maggiorenni: per un minore prenota dall'account di chi ne ha la responsabilità genitoriale");
  }
  if (body.consenso_privacy !== true) throw new HttpError(400, "Serve l'accettazione dell'informativa privacy e dei termini");
  const email = dati.email;
  const rispostaNeutra = json(req, { ok: true });   // non rivela se l'email è già registrata

  // limiti anti-abuso: 5 registrazioni all'ora per connessione, 3 per email, 300 all'ora in totale
  await limitePerIp(req, "registrazione", 5, 3600, "Troppe registrazioni da questa connessione, riprova tra un'ora");
  // verifica anti-robot (domanda in lettere, monouso)
  await verificaCaptcha(req, body.captcha_token, body.captcha_risposta);
  const unOraFa = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const emailImpronta = await impronta(email);   // nel registro solo l'impronta, mai l'email in chiaro
  const { count: perEmail } = await db.from("registro").select("id", { count: "exact", head: true })
    .eq("azione", "registrazione").eq("dettagli->>email_impronta", emailImpronta).gte("quando", unOraFa);
  if ((perEmail ?? 0) >= 3) throw new HttpError(429, "Troppi tentativi con questa email, riprova tra un'ora");
  const { count: totali } = await db.from("registro").select("id", { count: "exact", head: true })
    .eq("azione", "registrazione").gte("quando", unOraFa);
  if ((totali ?? 0) >= 300) throw new HttpError(429, "Troppe registrazioni in questo momento, riprova più tardi");
  await registra(null, "registrazione", null, { email_impronta: emailImpronta });

  // email già usata dal personale o da un paziente con account attivo
  const { data: staff } = await db.from("profili").select("id").eq("email", email).maybeSingle();
  if (staff) { await emailGiaRegistrato(email); return rispostaNeutra; }
  const { data: esistente } = await db.from("pazienti").select("id").eq("email", email).maybeSingle();

  let link: string;
  let userId: string;
  if (esistente) {
    const { data: u } = await db.auth.admin.getUserById(esistente.id);
    if (u?.user?.email_confirmed_at) { await emailGiaRegistrato(email); return rispostaNeutra; }
    // account mai confermato: rimando un nuovo link (la password si sceglie solo dal link)
    ({ link } = await linkAccesso("recovery", email));
    userId = esistente.id;
  } else {
    // la password si sceglie dopo aver aperto il link ricevuto per email:
    // così nessuno può creare l'account di un altro con una password che conosce
    const { data: gen, error } = await db.auth.admin.generateLink({
      type: "invite", email,
      options: { redirectTo: `${SITE}/imposta-password.html`, data: { tipo: "paziente" } },
    });
    if (error || !gen?.properties?.hashed_token || !gen.user) {
      if (error && /already|registered|exists/i.test(error.message)) { await emailGiaRegistrato(email); return rispostaNeutra; }
      console.error("Registrazione non riuscita", error);
      throw new HttpError(500, "Registrazione non riuscita, riprova tra poco");
    }
    link = linkPassword(gen.properties.hashed_token, "invite");
    userId = gen.user.id;
  }

  const ora = new Date().toISOString();
  const { error: errPaz } = await db.from("pazienti").upsert({
    id: userId, nome: dati.nome, cognome: dati.cognome, codice_fiscale: dati.codice_fiscale,
    data_nascita: dati.data_nascita, telefono: dati.telefono, email,
    consenso_privacy_il: ora, aggiornato_il: ora,
  });
  if (errPaz) {
    console.error(errPaz);
    if (!esistente) await db.auth.admin.deleteUser(userId);
    throw new HttpError(500, "Registrazione non riuscita, riprova tra poco");
  }

  await inviaEmail(email, "Attiva il tuo account Click Dottore", layoutEmail("Attiva il tuo account", `
    <p>Ciao ${esc(dati.nome)},<br>grazie per esserti registrato su Click Dottore.</p>
    <p>Per attivare l'account conferma il tuo indirizzo email e scegli la password con il pulsante qui sotto. Il link vale 24 ore e si può usare una sola volta.</p>
    ${pulsanteEmail(link, "Conferma e scegli la password")}
    <p>Dopo l'attivazione potrai prenotare le visite con i tuoi dati già compilati e ritrovare tutte le tue prenotazioni nella tua area personale.</p>
    <p style="color:#64748b;font-size:13px">Se non hai chiesto tu la registrazione, ignora questa email: l'account non verrà attivato.</p>`), EMAIL_FROM_ACCOUNT);
  return rispostaNeutra;
}

// Promemoria il giorno prima della visita. Chiamato ogni ora da pg_cron: la funzione del database
// "prenotazioni_da_ricordare" segna e restituisce una sola volta le visite confermate di domani (dalle 9 in poi).
async function promemoria(req: Request) {
  await soloCron(req);
  const { data: righe, error } = await db.rpc("prenotazioni_da_ricordare");
  if (error) { console.error(error); throw new HttpError(500, "Promemoria non disponibili"); }
  let inviati = 0;
  for (const r of righe ?? []) {
    try {
      const p = await caricaPrenotazione(r.id);
      const daPagare = p.canale === "hub" && !p.pagata_il
        ? `<p>La quota di prenotazione di ${euro(p.quota_cents)} risulta ancora da pagare: puoi saldarla presso ${esc(p.hub?.nome ?? "la struttura")}${p.token_pagamento && metodiHub(p.hub).includes("online") ? ` oppure <a href="${SITE}/paga.html?t=${p.token_pagamento}" style="color:#2a71c8">online con il bollettino</a>` : ""}.</p>`
        : "";
      await inviaEmail(p.paziente_email, `Promemoria: domani la tua visita ${p.codice}`, layoutEmail("Domani hai una visita", `
        <p>Gentile ${esc(p.paziente_nome)} ${esc(p.paziente_cognome)},<br>ti ricordiamo l'appuntamento di domani.</p>
        ${boxCodice(p.codice, p.codice_richiesta)}
        ${tabellaVisita(p)}
        ${daPagare}
        <p>Ti consigliamo di arrivare qualche minuto prima e di portare con te un documento, la tessera sanitaria ed eventuali esami precedenti.</p>
        <p style="color:#64748b;font-size:13px">Se non puoi presentarti avvisa il medico il prima possibile. Mancando meno di 48 ore alla visita, in caso di annullamento la quota di prenotazione non è rimborsabile.</p>`));
      inviati++;
    } catch (e) { console.error("Promemoria non inviato", r.id, e); }
  }
  return json(req, { inviati });
}

// ---------------------------------------------------------------------
// "Lavora con noi": captcha e richieste di adesione di medici e hub
// ---------------------------------------------------------------------
// Il captcha è una piccola operazione scritta in lettere; la risposta non viene salvata da nessuna parte:
// il server firma (HMAC, con una chiave segreta) scadenza e risposta corretta e al momento dell'invio
// ricontrolla la firma. Ogni domanda vale per un solo tentativo: dopo un invio (giusto o sbagliato)
// serve una domanda nuova, così la risposta non si può indovinare provando più volte. In più ogni connessione
// ha al massimo 3 risposte sbagliate: alla terza la verifica si sospende per 2 ore (tabella captcha_tentativi).
const NUMERI = ["zero", "uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove", "dieci", "undici", "dodici"];
const IN_LETTERE = [...NUMERI, "tredici", "quattordici", "quindici", "sedici", "diciassette", "diciotto", "diciannove", "venti"];
const firmaCaptcha = (testoDaFirmare: string) => hmacHex(testoDaFirmare, "captcha");
const casualeFino = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0] % n;

// Tentativi: al massimo 3 risposte sbagliate per connessione, poi la verifica si sospende per 2 ore
const CAPTCHA_MAX_ERRORI = 3;
const CAPTCHA_BLOCCO_SECONDI = 2 * 60 * 60;

const oraItaliana = (quando: string) =>
  new Date(quando).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });
const messaggioBloccoCaptcha = (fino: string) =>
  `Hai sbagliato la verifica di sicurezza ${CAPTCHA_MAX_ERRORI} volte: potrai riprovare dalle ore ${oraItaliana(fino)}`;

// impronta della connessione per il conteggio dei tentativi (null se l'IP non è noto)
async function chiaveTentativiCaptcha(req: Request): Promise<string | null> {
  const ip = ipCliente(req);
  return ip ? `captcha:ip:${await impronta(ip)}` : null;
}

// fino a quando la connessione è sospesa (null se non lo è o se il database non ha ancora la migrazione)
async function captchaBloccatoFino(chiave: string | null): Promise<string | null> {
  if (!chiave) return null;
  const { data, error } = await db.rpc("captcha_bloccato", { p_chiave: chiave });
  if (error) { console.warn("Limite tentativi captcha non disponibile", error.message); return null; }
  return data ? String(data) : null;
}

async function captcha(req: Request) {
  await limitePerIp(req, "captcha", 30, 600, TROPPE_RICHIESTE);
  const fino = await captchaBloccatoFino(await chiaveTentativiCaptcha(req));
  if (fino) return json(req, { bloccato: true, fino, messaggio: messaggioBloccoCaptcha(fino) });
  let domanda: string, risultato: number;
  const tipo = casualeFino(3);
  if (tipo === 0) {
    const a = 2 + casualeFino(9), b = 1 + casualeFino(9);
    domanda = `Quanto fa ${NUMERI[a]} più ${NUMERI[b]}?`; risultato = a + b;
  } else if (tipo === 1) {
    const a = 6 + casualeFino(7), b = 1 + casualeFino(5);
    domanda = `Quanto fa ${NUMERI[a]} meno ${NUMERI[b]}?`; risultato = a - b;
  } else {
    const a = 2 + casualeFino(9);
    domanda = `Qual è il doppio di ${NUMERI[a]}?`; risultato = a * 2;
  }
  const scadenza = Date.now() + 15 * 60 * 1000;
  const casuale = tokenCasuale().slice(0, 24);
  const firma = await firmaCaptcha(`${scadenza}.${casuale}.${risultato}`);
  return json(req, { domanda, token: `${scadenza}.${casuale}.${firma}` });
}

async function verificaCaptcha(req: Request, token: unknown, risposta: unknown) {
  const chiaveTentativi = await chiaveTentativiCaptcha(req);
  const bloccatoFino = await captchaBloccatoFino(chiaveTentativi);
  if (bloccatoFino) throw new HttpError(429, messaggioBloccoCaptcha(bloccatoFino));
  const [scadenza, casuale, firma] = String(token ?? "").split(".");
  const numero = String(risposta ?? "").trim().toLowerCase();
  const valore = /^\d{1,2}$/.test(numero) ? Number(numero) : IN_LETTERE.indexOf(numero);   // -1 se la parola non è un numero
  if (!scadenza || !casuale || !firma || !/^[a-f0-9]{24}$/.test(casuale) || Number(scadenza) < Date.now()) {
    throw new HttpError(400, "La verifica è scaduta: rispondi alla nuova domanda");
  }
  // un solo tentativo per domanda
  if (!(await entroLimite(`captcha:${casuale}`, 1, 1800))) throw new HttpError(400, "La verifica è già stata usata: rispondi alla nuova domanda");
  if (!Number.isFinite(valore) || valore < 0 || !ugualiSicuro(await firmaCaptcha(`${scadenza}.${casuale}.${valore}`), firma)) {
    if (chiaveTentativi) {
      const { data, error } = await db.rpc("captcha_errore",
        { p_chiave: chiaveTentativi, p_max: CAPTCHA_MAX_ERRORI, p_secondi: CAPTCHA_BLOCCO_SECONDI });
      if (error) console.warn("Limite tentativi captcha non disponibile", error.message);
      else if (data?.bloccato_fino) throw new HttpError(429, messaggioBloccoCaptcha(String(data.bloccato_fino)));
      else if (typeof data?.rimasti === "number") {
        const r = data.rimasti;
        throw new HttpError(400, `Risposta alla verifica non corretta: ${r === 1 ? "ti resta 1 tentativo" : `ti restano ${r} tentativi`}, rispondi alla nuova domanda`);
      }
    }
    throw new HttpError(400, "Risposta alla verifica non corretta: rispondi alla nuova domanda");
  }
  if (chiaveTentativi) {
    const { error } = await db.rpc("captcha_superato", { p_chiave: chiaveTentativi });
    if (error) console.warn("Limite tentativi captcha non disponibile", error.message);
  }
}

async function candidatura(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (body.sito) throw new HttpError(400, "Richiesta non valida");   // campo trappola anti-bot
  await limitePerIp(req, "candidatura", 5, 3600, "Troppe richieste da questa connessione, riprova tra un'ora");
  await verificaCaptcha(req, body.captcha_token, body.captcha_risposta);
  const tipo = String(body.tipo ?? "");
  if (!["medico", "struttura", "medico_hub"].includes(tipo)) throw new HttpError(400, "Indica se sei un medico o una struttura");
  if (body.consenso_privacy !== true) throw new HttpError(400, "Serve l'accettazione dell'informativa privacy");
  const email = testo(body.email, "email", 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, "Email non valida");
  const telefono = testo(body.telefono, "telefono", 30);
  if (!/^[+0-9 ().-]{6,30}$/.test(telefono)) throw new HttpError(400, "Telefono non valido");
  const riga = {
    tipo, email, telefono,
    nome: testo(body.nome, "nome", 80),
    cognome: testo(body.cognome, "cognome", 80, tipo !== "struttura") || null,
    struttura: testo(body.struttura, "nome della struttura", 160, tipo === "struttura") || null,
    specializzazione: testo(body.specializzazione, "specializzazione", 120, tipo !== "struttura") || null,
    citta: testo(body.citta, "città", 80),
    provincia: testo(body.provincia, "provincia", 40, false) || null,
    indirizzo: testo(body.indirizzo, "indirizzo", 160, false) || null,
    partita_iva: testo(body.partita_iva, "partita IVA", 20, false) || null,
    messaggio: testo(body.messaggio, "messaggio", 2000, false) || null,
    consenso_privacy_il: new Date().toISOString(),
  };

  // limiti anti-abuso: 3 richieste al giorno per email, 30 all'ora in totale
  const unGiornoFa = new Date(Date.now() - 24 * ORA).toISOString(), unOraFa = new Date(Date.now() - ORA).toISOString();
  const { count: perEmail } = await db.from("candidature").select("id", { count: "exact", head: true }).eq("email", email).gte("creata_il", unGiornoFa);
  if ((perEmail ?? 0) >= 3) throw new HttpError(429, "Hai già inviato diverse richieste oggi: ti ricontatteremo al più presto");
  const { count: totali } = await db.from("candidature").select("id", { count: "exact", head: true }).gte("creata_il", unOraFa);
  if ((totali ?? 0) >= 30) throw new HttpError(429, "Troppe richieste in questo momento, riprova più tardi");

  const { data: salvata, error } = await db.from("candidature").insert(riga).select("id").single();
  if (error || !salvata) { console.error(error); throw new HttpError(500, "Invio non riuscito, riprova tra poco"); }

  const tipi: Record<string, string> = { medico: "Medico", struttura: "Struttura (hub)", medico_hub: "Medico che vuole fare da hub" };
  const chi = tipo === "struttura" ? riga.struttura! : `${riga.nome} ${riga.cognome ?? ""}`.trim();
  try {
    const destinatario = (await impostazione("email_candidature", "")).trim();
    if (destinatario) {
      const r = (k: string, v: string | null) => v ? cella(k, esc(v)) : "";
      await inviaEmail(destinatario, `Nuova richiesta di adesione: ${chi} (${riga.citta})`, layoutEmail("Nuova richiesta da Lavora con noi", `
        <table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.7">
          ${r("Tipo", tipi[tipo])}${r("Struttura", riga.struttura)}${r("Nome", riga.nome)}${r("Cognome", riga.cognome)}
          ${r("Specializzazione", riga.specializzazione)}${r("Città", riga.citta)}${r("Provincia", riga.provincia)}${r("Indirizzo", riga.indirizzo)}
          ${r("Telefono", riga.telefono)}${r("Email", riga.email)}${r("Partita IVA", riga.partita_iva)}
        </table>
        ${riga.messaggio ? `<p style="white-space:pre-wrap;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px">${esc(riga.messaggio)}</p>` : ""}
        <p style="color:#64748b;font-size:13px">Rispondendo a questa email scrivi direttamente a ${esc(riga.email)}. La richiesta è salvata anche nell'area riservata, scheda Candidature.</p>`),
        EMAIL_FROM_ACCOUNT, riga.email);
    }
    await inviaEmail(email, "Abbiamo ricevuto la tua richiesta di adesione", layoutEmail("Grazie per il tuo interesse", `
      <p>Gentile ${esc(chi)},<br>abbiamo ricevuto la tua richiesta per collaborare con Click Dottore.</p>
      <p>Verrai ricontattato da un nostro operatore entro 24 ore lavorative all'indirizzo email o al numero di telefono che hai indicato.</p>`), EMAIL_FROM_ACCOUNT);
  } catch (e) { console.error("Avvisi della candidatura non inviati", e); }
  return json(req, { ok: true });
}

async function aggiornaProfilo(req: Request) {
  const id = await pazienteObbligatorio(req, "Accedi di nuovo per modificare i tuoi dati");
  const body = await req.json().catch(() => ({}));
  const { data: attuale } = await db.from("pazienti").select("email").eq("id", id).single();
  const dati = validaPaziente({ ...body, email: attuale!.email });   // l'email non si cambia da qui
  // l'account è di una persona maggiorenne (come alla registrazione): i minori si prenotano da qui
  if (!maggiorenne(dati.data_nascita)) {
    throw new HttpError(400, "L'account deve restare intestato a una persona maggiorenne: per un minore inserisci i suoi dati al momento della prenotazione");
  }
  const { error } = await db.from("pazienti").update({
    nome: dati.nome, cognome: dati.cognome, codice_fiscale: dati.codice_fiscale,
    data_nascita: dati.data_nascita, telefono: dati.telefono, aggiornato_il: new Date().toISOString(),
  }).eq("id", id);
  if (error) { console.error(error); throw new HttpError(500, "Salvataggio non riuscito"); }
  await registra(id, "aggiorna_profilo", null);
  return json(req, { ok: true });
}

// Il paziente cancella il proprio account (art. 17 GDPR). Prima deve chiudere le prenotazioni ancora
// in corso; quelle passate restano nell'archivio di medico e hub con i dati della visita, che diventano
// anonimi 24 mesi dopo la visita come previsto dall'informativa.
async function eliminaAccount(req: Request) {
  const id = await pazienteObbligatorio(req, "Accedi di nuovo per cancellare l'account");
  const body = await req.json().catch(() => ({}));
  if (body.conferma !== "ELIMINA") throw new HttpError(400, "Per confermare scrivi ELIMINA nel campo indicato");
  if (!(await entroLimite(`elimina-account:${id}`, 5, 3600))) throw new HttpError(429, TROPPE_RICHIESTE);
  const { count } = await db.from("prenotazioni").select("id", { count: "exact", head: true })
    .eq("paziente_id", id).in("stato", ["richiesta", "da_pagare", "confermata"]).gte("visita_il", new Date().toISOString());
  if ((count ?? 0) > 0) {
    throw new HttpError(409, "Hai ancora prenotazioni in corso: annullale (o attendi la data della visita) prima di cancellare l'account");
  }
  const { data: paz } = await db.from("pazienti").select("nome, email").eq("id", id).single();
  // l'utenza di accesso si cancella insieme ai dati dell'account (pazienti è collegata con ON DELETE CASCADE)
  const { error } = await db.auth.admin.deleteUser(id);
  if (error) { console.error(error); throw new HttpError(500, "Cancellazione non riuscita, riprova o scrivi all'assistenza"); }
  await registra(null, "account_eliminato", null, { paziente: id });
  if (paz?.email) {
    try {
      await inviaEmail(paz.email, "Il tuo account Click Dottore è stato cancellato", layoutEmail("Account cancellato", `
        <p>Ciao ${esc(paz.nome)},<br>come richiesto abbiamo cancellato il tuo account Click Dottore e i dati del tuo profilo.</p>
        <p>Le prenotazioni già concluse restano nell'archivio del medico e della struttura che le hanno gestite, solo per gli obblighi
        di legge, e diventano anonime 24 mesi dopo la visita come indicato nell'informativa privacy.</p>
        <p style="color:#64748b;font-size:13px">Se non hai chiesto tu la cancellazione, rispondi a questa email.</p>`), EMAIL_FROM_ACCOUNT);
    } catch (e) { console.error("Email di conferma non inviata", e); }
  }
  return json(req, { ok: true });
}


// ---------------------------------------------------------------------
// Abbonamenti mensili di medici e hub (Stripe Billing)
// ---------------------------------------------------------------------
const PIANI = ["starter", "plus", "premium"] as const;
type Piano = typeof PIANI[number];
const NOMI_PIANI: Record<Piano, string> = { starter: "Starter", plus: "Plus", premium: "Premium" };
const PREZZI_PREDEFINITI: Record<Piano, number> = { starter: 1990, plus: 3990, premium: 5990 };
const STATI_VALIDI = ["active", "trialing"];
const STATI_IN_SOSPESO = ["past_due", "unpaid"];   // pagamento non riuscito: si regolarizza dal portale

type Soggetto = { hub_id: string | null; medico_id: string | null };
// deno-lint-ignore no-explicit-any
type Riga = any;

function soggetto(io: Profilo): Soggetto {
  if (io.ruolo === "medico" && io.medico_id) return { hub_id: null, medico_id: io.medico_id };
  // operatore e medico che fa da hub: l'abbonamento è quello dell'hub
  if ((io.ruolo === "operatore" || io.ruolo === "medico_hub") && io.hub_id) return { hub_id: io.hub_id, medico_id: null };
  throw new HttpError(400, "Questa utenza non richiede un abbonamento");
}

async function abbonamentoDi(s: Soggetto): Promise<Riga | null> {
  const q = db.from("abbonamenti").select("*");
  const { data } = await (s.medico_id ? q.eq("medico_id", s.medico_id) : q.eq("hub_id", s.hub_id!)).maybeSingle();
  return data;
}

function piano(v: unknown): Piano {
  const p = String(v ?? "") as Piano;
  if (!PIANI.includes(p)) throw new HttpError(400, "Piano non valido");
  return p;
}

async function prezziPiani(): Promise<Record<Piano, number>> {
  const { data } = await db.from("impostazioni").select("chiave, valore").like("chiave", "abbonamento_%_cents");
  const out = { ...PREZZI_PREDEFINITI };
  for (const r of data ?? []) {
    const p = /^abbonamento_(\w+)_cents$/.exec(r.chiave)?.[1] as Piano;
    const n = parseInt(r.valore, 10);
    if (PIANI.includes(p) && Number.isFinite(n) && n >= 100) out[p] = n;
  }
  return out;
}

// Prezzo mensile in Stripe per il piano, creato al primo uso. Se l'amministratore cambia
// il prezzo nasce un nuovo prezzo Stripe: i nuovi abbonamenti lo usano, quelli in corso
// mantengono il prezzo con cui sono stati sottoscritti.
async function prezzoStripe(p: Piano): Promise<string> {
  const cents = (await prezziPiani())[p];
  const lookup = `cd_${p}_${cents}`;
  const trovati = await stripe("GET", "prices", { lookup_keys: [lookup], active: "true", limit: 1 });
  if (trovati.data?.[0]?.id) return trovati.data[0].id;
  const prodotto = `cd_piano_${p}`;
  try {
    await stripe("GET", `products/${prodotto}`);
  } catch (_) {
    await stripe("POST", "products", {
      id: prodotto, name: `Click Dottore ${NOMI_PIANI[p]}`, metadata: { piano: p },
      description: `Abbonamento mensile all'area riservata di Click Dottore - piano ${NOMI_PIANI[p]}`,
    });
  }
  const nuovo = await stripe("POST", "prices", {
    product: prodotto, currency: "eur", unit_amount: cents, recurring: { interval: "month" },
    lookup_key: lookup, metadata: { piano: p }, tax_behavior: "inclusive",
  });
  return nuovo.id;
}

async function nomeSoggetto(s: Soggetto): Promise<string> {
  if (s.medico_id) {
    const { data } = await db.from("medici").select("nome, cognome, genere, titolo").eq("id", s.medico_id).maybeSingle();
    return data ? `${titoloMedico(data)} ${data.nome} ${data.cognome}` : "Medico";
  }
  const { data } = await db.from("hub").select("nome").eq("id", s.hub_id!).maybeSingle();
  return data?.nome ?? "Hub";
}

async function clienteStripe(io: Profilo, s: Soggetto, ab: Riga | null): Promise<string> {
  if (ab?.stripe_customer_id) return ab.stripe_customer_id;
  const c = await stripe("POST", "customers", {
    email: io.email, name: await nomeSoggetto(s), preferred_locales: ["it"],
    metadata: { hub_id: s.hub_id ?? "", medico_id: s.medico_id ?? "" },
  });
  const colonna = s.medico_id ? "medico_id" : "hub_id";
  const { error } = await db.from("abbonamenti").upsert(
    { [colonna]: s.medico_id ?? s.hub_id, stripe_customer_id: c.id, aggiornato_il: new Date().toISOString() },
    { onConflict: colonna },
  );
  if (error) throw new HttpError(500, "Impossibile preparare l'abbonamento");
  return c.id;
}

// Copia nel database lo stato di un abbonamento Stripe (dal webhook o dopo il pagamento)
async function sincronizzaAbbonamento(sub: Riga) {
  if (!sub?.id || sub.object !== "subscription") return;
  const meta = sub.metadata ?? {};
  const voce = sub.items?.data?.[0];
  const daLookup = /^cd_(starter|plus|premium)_/.exec(voce?.price?.lookup_key ?? "")?.[1];
  const p = daLookup ?? voce?.price?.metadata?.piano ?? meta.piano ?? null;
  const fine = sub.current_period_end ?? voce?.current_period_end ?? null;
  const cliente = typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null;
  const dati = {
    piano: PIANI.includes(p) ? p : null,
    stato: String(sub.status ?? "nessuno"),
    stripe_subscription_id: sub.id,
    stripe_customer_id: cliente,
    periodo_fine: fine ? new Date(fine * 1000).toISOString() : null,
    disdetta_a_fine_periodo: !!sub.cancel_at_period_end || !!sub.cancel_at,
    aggiornato_il: new Date().toISOString(),
  };
  let ab: Riga | null = (await db.from("abbonamenti").select("*").eq("stripe_subscription_id", sub.id).maybeSingle()).data;
  if (!ab && cliente) ab = (await db.from("abbonamenti").select("*").eq("stripe_customer_id", cliente).maybeSingle()).data;
  if (!ab && (meta.medico_id || meta.hub_id)) {
    ab = await abbonamentoDi({ hub_id: meta.hub_id || null, medico_id: meta.medico_id || null });
  }
  if (ab) {
    // un evento di un vecchio abbonamento non deve sovrascrivere quello nuovo già attivo
    if (ab.stripe_subscription_id && ab.stripe_subscription_id !== sub.id &&
        STATI_VALIDI.includes(ab.stato) && !STATI_VALIDI.includes(dati.stato)) return;
    await db.from("abbonamenti").update(dati).eq("id", ab.id);
  } else if (meta.medico_id || meta.hub_id) {
    await db.from("abbonamenti").insert({ ...dati, medico_id: meta.medico_id || null, hub_id: meta.medico_id ? null : meta.hub_id });
  } else {
    console.warn("Abbonamento Stripe senza riferimenti a medico o hub", sub.id);
  }
}

async function statoAbbonamento(req: Request) {
  const io = await utente(req, false);
  const prezzi = await prezziPiani();
  if (io.ruolo === "admin") return json(req, { admin: true, valido: true, prezzi });
  const s = soggetto(io);
  const body = await req.json().catch(() => ({}));
  let ab = await abbonamentoDi(s);
  // ritorno dal pagamento: aggiorno subito senza attendere il webhook
  const sessionId = String(body.session_id ?? "");
  if (/^cs_[A-Za-z0-9_]+$/.test(sessionId) && ab?.stripe_customer_id) {
    try {
      const sess = await stripe("GET", `checkout/sessions/${sessionId}`);
      if (sess.customer === ab.stripe_customer_id && sess.subscription) {
        await sincronizzaAbbonamento(await stripe("GET", `subscriptions/${sess.subscription}`));
        ab = await abbonamentoDi(s);
      }
    } catch (e) { console.error("Sincronizzazione abbonamento", e); }
  }
  let fattura: string | null = null;
  if (ab?.stripe_subscription_id && STATI_IN_SOSPESO.includes(ab.stato)) {
    try {
      const sub = await stripe("GET", `subscriptions/${ab.stripe_subscription_id}`, { expand: ["latest_invoice"] });
      if (sub.latest_invoice?.status === "open") fattura = sub.latest_invoice.hosted_invoice_url ?? null;
    } catch (_) { /* il portale resta comunque disponibile */ }
  }
  return json(req, {
    admin: false,
    nome: await nomeSoggetto(s),
    tipo: s.medico_id ? "medico" : "hub",
    // nessuna esenzione: l'accesso richiede sempre un abbonamento Stripe attivo
    valido: !!ab && STATI_VALIDI.includes(ab.stato),
    piano: ab?.piano ?? null,
    stato: ab?.stato ?? "nessuno",
    periodo_fine: ab?.periodo_fine ?? null,
    disdetta: !!ab?.disdetta_a_fine_periodo,
    in_sospeso: !!ab && STATI_IN_SOSPESO.includes(ab.stato),
    gestibile: !!ab?.stripe_customer_id,
    fattura,
    prezzi,
  });
}

async function abbonati(req: Request) {
  const io = await utente(req, false);
  const s = soggetto(io);
  const body = await req.json().catch(() => ({}));
  const p = piano(body.piano);
  const ab = await abbonamentoDi(s);
  if (ab && STATI_VALIDI.includes(ab.stato)) throw new HttpError(409, "Il tuo abbonamento è già attivo");
  if (ab && STATI_IN_SOSPESO.includes(ab.stato)) {
    throw new HttpError(409, "C'è un pagamento in sospeso: regolarizzalo da «Gestisci pagamento»");
  }
  const customer = await clienteStripe(io, s, ab);
  const price = await prezzoStripe(p);
  const meta = { hub_id: s.hub_id ?? "", medico_id: s.medico_id ?? "", piano: p };
  const sess = await stripe("POST", "checkout/sessions", {
    mode: "subscription",
    customer,
    line_items: [{ price, quantity: 1 }],
    locale: "it",
    success_url: `${SITE}/area.html?abbonamento=ok&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${SITE}/area.html?abbonamento=annullato`,
    metadata: meta,
    subscription_data: { metadata: meta, description: `Click Dottore ${NOMI_PIANI[p]}` },
    billing_address_collection: "required",
    customer_update: { name: "auto", address: "auto" },
    tax_id_collection: { enabled: "true" },
    allow_promotion_codes: "true",
  });
  await registra(io.id, "abbonati", null, { piano: p });
  return json(req, { url: sess.url });
}

async function configurazionePortale(): Promise<string> {
  const salvata = await impostazione("stripe_portale_config");
  if (salvata) return salvata;
  const c = await stripe("POST", "billing_portal/configurations", {
    business_profile: {
      headline: "Click Dottore - gestione dell'abbonamento",
      privacy_policy_url: `${SITE}/privacy.html`,
      terms_of_service_url: `${SITE}/termini.html`,
    },
    features: {
      payment_method_update: { enabled: "true" },
      invoice_history: { enabled: "true" },
      customer_update: { enabled: "true", allowed_updates: ["email", "address", "name", "tax_id"] },
      subscription_cancel: { enabled: "true", mode: "at_period_end" },
    },
    default_return_url: `${SITE}/area.html`,
  });
  await db.from("impostazioni").upsert({ chiave: "stripe_portale_config", valore: c.id });
  return c.id;
}

async function portaleAbbonamento(req: Request) {
  const io = await utente(req, false);
  const ab = await abbonamentoDi(soggetto(io));
  if (!ab?.stripe_customer_id) throw new HttpError(409, "Non c'è ancora un abbonamento da gestire");
  const sess = await stripe("POST", "billing_portal/sessions", {
    customer: ab.stripe_customer_id,
    configuration: await configurazionePortale(),
    return_url: `${SITE}/area.html?abbonamento=portale`,
    locale: "it",
  });
  return json(req, { url: sess.url });
}

async function cambiaPiano(req: Request) {
  const io = await utente(req, false);
  const s = soggetto(io);
  const body = await req.json().catch(() => ({}));
  const p = piano(body.piano);
  const ab = await abbonamentoDi(s);
  if (!ab?.stripe_subscription_id || !STATI_VALIDI.includes(ab.stato)) {
    throw new HttpError(409, "Serve un abbonamento attivo per cambiare piano");
  }
  if (ab.piano === p && !ab.disdetta_a_fine_periodo) throw new HttpError(409, "È già il tuo piano");
  const sub = await stripe("GET", `subscriptions/${ab.stripe_subscription_id}`);
  const voce = sub.items?.data?.[0];
  if (!voce) throw new HttpError(500, "Abbonamento non leggibile");
  const price = await prezzoStripe(p);
  // la differenza viene addebitata (o accreditata) subito, in proporzione ai giorni restanti
  const aggiornato = await stripe("POST", `subscriptions/${sub.id}`, {
    items: [{ id: voce.id, price }],
    proration_behavior: "always_invoice",
    payment_behavior: "error_if_incomplete",
    cancel_at_period_end: "false",
    metadata: { ...(sub.metadata ?? {}), piano: p },
    description: `Click Dottore ${NOMI_PIANI[p]}`,
  });
  await sincronizzaAbbonamento(aggiornato);
  await registra(io.id, "cambia_piano", null, { da: ab.piano, a: p });
  return json(req, { ok: true });
}

// ---------------------------------------------------------------------
// Conto Stripe dell'hub (Stripe Connect): l'hub riceve i ticket direttamente
// ---------------------------------------------------------------------
// deno-lint-ignore no-explicit-any
async function hubDellUtente(io: Profilo, body: Record<string, unknown>): Promise<any> {
  // solo l'utenza dell'hub (o del medico che fa anche da hub) collega il conto e incassa i ticket
  if (!["operatore", "medico_hub", "admin"].includes(io.ruolo)) {
    throw new HttpError(403, "Solo l'utenza dell'hub può collegare il conto Stripe e incassare i ticket");
  }
  let hubId = io.ruolo === "admin" ? null : io.hub_id;
  if (io.ruolo === "admin" && body.hub_id) hubId = uuid(body.hub_id, "hub");
  if (!hubId) throw new HttpError(403, "Solo l'utenza dell'hub può collegare il conto Stripe e incassare i ticket");
  const { data: hub } = await db.from("hub").select("*").eq("id", hubId).maybeSingle();
  if (!hub) throw new HttpError(404, "Hub non trovato");
  return hub;
}

// L'hub (o l'amministratore per un hub) sceglie le modalità di pagamento del ticket che accetta
async function metodiPagamentoHub(req: Request) {
  const io = await utente(req);
  const body = await req.json().catch(() => ({}));
  const hub = await hubDellUtente(io, body);
  const scelti = (Array.isArray(body.metodi) ? body.metodi : []).map(String);
  const metodi = METODI_HUB.filter((m) => scelti.includes(m));
  if (!metodi.length) throw new HttpError(400, "Scegli almeno una modalità di pagamento");
  const { error } = await db.from("hub").update({ metodi_pagamento: metodi }).eq("id", hub.id);
  if (error) { console.error(error); throw new HttpError(500, "Salvataggio non riuscito"); }
  await registra(io.id, "metodi_pagamento_hub", null, { hub_id: hub.id, metodi });
  return json(req, { ok: true, metodi, attivi: metodiHub({ ...hub, metodi_pagamento: metodi }) });
}

// API v2 di Stripe (JSON). Serve per creare i conti collegati degli hub: per le nuove integrazioni Connect
// Stripe non consente più POST /v1/accounts. I conti creati così funzionano con tutte le altre chiamate v1
// (Checkout sul conto dell'hub, rimborsi, GET /v1/accounts) e inviano ancora gli eventi v1 account.updated.
const STRIPE_VERSIONE_V2 = "2026-11-18.endive";
async function stripeV2(percorso: string, corpo: Record<string, unknown>) {
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) throw new HttpError(503, "Pagamenti non ancora configurati");
  const r = await fetch(`https://api.stripe.com/v2/${percorso}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Stripe-Version": STRIPE_VERSIONE_V2 },
    body: JSON.stringify(corpo),
  });
  const dati = await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error("Errore Stripe (v2)", dati?.error);
    throw new HttpError(502, dati?.error?.message ? `Stripe: ${dati.error.message}` : "Errore del servizio di pagamento");
  }
  return dati;
}

async function stripeConDettaglio(...a: Parameters<typeof stripe>) {
  try { return await stripe(...a); } catch (e) {
    const d = (e as HttpError & { dettaglio?: string }).dettaglio;
    throw d ? new HttpError(502, `Stripe: ${d}`) : e;
  }
}

async function collegaStripe(req: Request) {
  const io = await utente(req);
  const body = await req.json().catch(() => ({}));
  const hub = await hubDellUtente(io, body);
  let conto: string | null = hub.stripe_account_id;
  if (!conto) {
    // conto Stripe completo intestato all'hub (dashboard Stripe completa): è l'hub a incassare come esercente
    // (configurazione "merchant", pagamenti con carta), a gestire i rimborsi e a pagare le commissioni a Stripe;
    // Stripe raccoglie i dati dell'hub e copre le eventuali perdite
    const acc = await stripeV2("core/accounts", {
      display_name: hub.nome,
      contact_email: hub.email || io.email,
      identity: { country: "IT" },
      dashboard: "full",
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
      defaults: { responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
      metadata: { hub_id: hub.id, hub_codice: hub.codice },
    });
    conto = acc.id as string;
    await db.from("hub").update({ stripe_account_id: conto, stripe_pronto: false }).eq("id", hub.id);
    await registra(io.id, "collega_stripe", null, { hub_id: hub.id, conto });
  }
  const link = await stripeV2("core/account_links", {
    account: conto,
    use_case: {
      type: "account_onboarding",
      account_onboarding: {
        configurations: ["merchant"],
        refresh_url: `${SITE}/area.html?stripe=riprova`, return_url: `${SITE}/area.html?stripe=fatto`,
      },
    },
  });
  return json(req, { url: link.url });
}

async function statoStripeHub(req: Request) {
  const io = await utente(req);
  const body = await req.json().catch(() => ({}));
  const hub = await hubDellUtente(io, body);
  if (!hub.stripe_account_id) return json(req, { collegato: false, pronto: false });
  const acc = await stripeConDettaglio("GET", `accounts/${hub.stripe_account_id}`);
  const pronto = !!acc.charges_enabled;
  if (pronto !== hub.stripe_pronto) await db.from("hub").update({ stripe_pronto: pronto }).eq("id", hub.id);
  return json(req, {
    collegato: true, pronto,
    dati_inviati: !!acc.details_submitted,
    accrediti_attivi: !!acc.payouts_enabled,
    da_completare: (acc.requirements?.currently_due ?? []).length,
  });
}

// ---------------------------------------------------------------------
// Smistamento delle richieste
// ---------------------------------------------------------------------
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const percorso = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  try {
    if (percorso === "stripe-webhook" && req.method === "POST") return await stripeWebhook(req);
    if (percorso === "stato-prenotazione" && req.method === "GET") return await statoPrenotazione(req);
    if (percorso === "info-bollettino" && req.method === "GET") return await infoBollettino(req);
    if (percorso === "captcha" && req.method === "GET") return await captcha(req);
    if (req.method !== "POST") throw new HttpError(405, "Metodo non consentito");
    switch (percorso) {
      case "richiesta-online": return await richiestaOnline(req);
      case "paga": return await paga(req);
      case "annulla-richiesta": return await annullaRichiestaPaziente(req);
      case "paga-bollettino": return await pagaBollettino(req);
      case "prenota-hub": return await prenotaHub(req);
      case "aggiorna-prenotazione": return await aggiornaPrenotazione(req);
      case "medico": return await gestioneMedico(req);
      case "admin": return await admin(req);
      case "recupero-password": return await recuperoPassword(req);
      case "registrati": return await registrati(req);
      case "aggiorna-profilo": return await aggiornaProfilo(req);
      case "elimina-account": return await eliminaAccount(req);
      case "promemoria": return await promemoria(req);
      case "candidatura": return await candidatura(req);
      case "stato-abbonamento": return await statoAbbonamento(req);
      case "collega-stripe": return await collegaStripe(req);
      case "stato-stripe-hub": return await statoStripeHub(req);
      case "metodi-pagamento-hub": return await metodiPagamentoHub(req);
      case "verifica-pagamenti": return await verificaPagamenti(req);
      case "abbonati": return await abbonati(req);
      case "portale-abbonamento": return await portaleAbbonamento(req);
      case "cambia-piano": return await cambiaPiano(req);
      default: throw new HttpError(404, "Percorso sconosciuto");
    }
  } catch (e) {
    if (e instanceof HttpError) return json(req, { errore: e.message }, e.status);
    console.error(e);
    return json(req, { errore: "Errore imprevisto, riprova" }, 500);
  }
});
