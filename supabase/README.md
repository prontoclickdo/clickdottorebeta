# Database e funzione server di Click Dottore

## Cartelle

| Cartella | Contenuto |
|---|---|
| `migrations/` | **Storico ufficiale** delle modifiche al database, in ordine di nome (data e ora all'inizio). |
| `dati/` | Dati di riferimento (elenco dei comuni con la provincia). |
| `functions/api/` | Funzione server `api` (Supabase Edge Function), pubblicata da GitHub Actions. |
| `storico/` | Vecchi file SQL applicati a mano fino al 2 dicembre 2026. Solo consultazione: lo stato reale è in `migrations/20261202000000_schema_di_partenza.sql`. |

Nessuno di questi file è scaricabile dal sito pubblico (vedi `functions/_middleware.js` e `_routes.json` nella radice).

## Come modificare il database

1. Crea un nuovo file in `migrations/` con nome `AAAAMMGGhhmmss_descrizione.sql` (es. `20261215093000_nuova_colonna.sql`).
2. Scrivilo in modo che si possa rieseguire senza danni (`if not exists`, `create or replace`, `drop ... if exists`).
3. Provalo prima sull'ambiente di prova (vedi sotto), poi eseguilo in produzione dall'editor SQL di Supabase.
4. Salvalo nel repository insieme alle modifiche al codice che lo usano.

Non modificare mai un file di migrazione già eseguito: per correggere, aggiungine uno nuovo.

## Ricreare il database da zero (ripristino o ambiente di prova)

Su un progetto Supabase vuoto, nell'editor SQL, nell'ordine:

1. `migrations/20261202000000_schema_di_partenza.sql`
2. `dati/comuni.sql`
3. tutte le migrazioni successive di `migrations/`, in ordine di nome
4. il codice segreto per le attività pianificate:
   `insert into public.chiavi_interne (nome, valore) values ('cron', encode(gen_random_bytes(32), 'hex'));`
5. nelle attività pianificate (`cron.job`) sostituire indirizzo e chiave pubblica con quelli del nuovo progetto

Il backup automatico del database è disponibile solo con il piano Pro di Supabase.

## Segreti della funzione `api` (Edge Functions > Secrets)

| Nome | Obbligatorio | A cosa serve |
|---|---|---|
| `STRIPE_SECRET_KEY` | sì | pagamenti e abbonamenti |
| `STRIPE_WEBHOOK_SECRET` | sì | firma degli eventi Stripe del conto Click Dottore (abbonamenti) |
| `STRIPE_WEBHOOK_SECRET_CONNECT` | consigliato | firma degli eventi dei conti collegati degli hub (ticket pagati, stato del conto) |
| `RESEND_API_KEY` | sì | invio delle email |
| `CAPTCHA_SECRET` | consigliato | chiave casuale lunga per captcha e impronte anti-abuso (altrimenti si usa la chiave segreta del progetto) |
| `EMAIL_FROM`, `EMAIL_FROM_ACCOUNT`, `EMAIL_REPLY_TO`, `SITE_URL` | no | mittenti e indirizzo del sito |

### Webhook di Stripe per i conti degli hub

In Stripe > Sviluppatori > Webhook aggiungere un secondo endpoint:

- URL: `https://awxrrjwzlqghkmsqgkpw.supabase.co/functions/v1/api/stripe-webhook`
- «Ascolta eventi su»: **Account collegati**
- Eventi: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `account.updated`

Copiare il «segreto di firma» dell'endpoint nel segreto `STRIPE_WEBHOOK_SECRET_CONNECT`.
Il controllo ogni 5 minuti (`verifica-pagamenti`) resta come rete di sicurezza.

## Pubblicazione

- **Sito**: Cloudflare Pages pubblica il ramo `main` a ogni invio; ogni altro ramo ottiene un indirizzo di anteprima
  (`<ramo>.clickdottorebeta.pages.dev`).
- **Funzione `api`**: GitHub Actions (`.github/workflows/verifica-e-pubblica.yml`) esegue i controlli e, se la funzione è
  cambiata, la pubblica. Il passaggio usa l'ambiente GitHub `produzione`: in *Settings > Environments > produzione* si può
  attivare **Required reviewers** per approvare a mano ogni pubblicazione.
- **Database**: le migrazioni si eseguono a mano (vedi sopra).

### Ambiente di prova

Progetto Supabase **clickdottore-prova** (`qlnviuxmqikbnbnwhyzq`, regione West EU), con dati e pagamenti di test.

- **Sito**: il ramo `prova` del repository viene pubblicato da Cloudflare Pages su
  `https://prova.clickdottorebeta.pages.dev`; su quell'indirizzo `app.js` e `suggerimenti-medici.js`
  usano automaticamente il progetto di prova.
- **Funzione `api`**: a ogni invio sul ramo `prova` GitHub Actions la pubblica sul progetto di prova
  (ambiente GitHub "prova", senza approvazione).
- **Segreti** (Edge Functions > Secrets del progetto di prova): gli stessi della produzione ma con le chiavi
  **di test** di Stripe (sandbox), i segreti dei webhook di test che puntano a
  `https://qlnviuxmqikbnbnwhyzq.supabase.co/functions/v1/api/stripe-webhook` e
  `SITE_URL = https://prova.clickdottorebeta.pages.dev`.
- **Database**: ogni nuova migrazione si esegue prima qui e poi in produzione.

Per provare una modifica: portarla sul ramo `prova` (`git push origin main:prova` oppure un merge),
controllarla su `prova.clickdottorebeta.pages.dev` e solo dopo pubblicarla su `main`.
