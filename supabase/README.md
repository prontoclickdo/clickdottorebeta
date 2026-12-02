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

Per provare le modifiche senza toccare i dati reali serve un secondo progetto Supabase (il piano gratuito ne consente due):

1. creare il progetto (regione UE) e ricostruire il database come descritto sopra;
2. impostare gli stessi segreti con le chiavi **di test** di Stripe;
3. pubblicare la funzione sul progetto di prova:
   `supabase functions deploy api --project-ref <ref-prova> --no-verify-jwt`;
4. in `app.js` le anteprime del ramo `prova` possono usare il progetto di prova (indirizzo e chiave pubblica da aggiungere),
   e il suo indirizzo va aggiunto a `connect-src` in `_headers`.
