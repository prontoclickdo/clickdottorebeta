-- =====================================================================
-- Click Dottore - schema di partenza del database (stato reale al 2 dicembre 2026)
--
-- Ricavato in sola lettura dal database di produzione (progetto awxrrjwzlqghkmsqgkpw) e riordinato
-- perché si possa eseguire su un progetto Supabase vuoto (es. ambiente di prova o ripristino).
-- Sostituisce, come riferimento, i vecchi file SQL ora in supabase/storico/ (applicati a mano nel tempo).
--
-- Per ricreare il database da zero, nell'ordine:
--   1) questo file
--   2) supabase/dati/comuni.sql            (elenco dei comuni con la provincia)
--   3) le migrazioni successive di supabase/migrations/ in ordine di nome
--   4) i valori segreti (non salvati qui): chiave per pg_cron in public.chiavi_interne (nome = 'cron')
--      e i segreti della funzione api (vedi supabase/README.md)
-- =====================================================================

set check_function_bodies = off;   -- le funzioni si richiamano tra loro: i controlli si fanno all'uso

-- ---------------------------------------------------------------------
-- Estensioni
-- ---------------------------------------------------------------------
create extension if not exists btree_gist with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema public;
create extension if not exists pg_stat_statements with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists supabase_vault with schema vault;
create extension if not exists "uuid-ossp" with schema extensions;

-- ---------------------------------------------------------------------
-- Tabelle
-- ---------------------------------------------------------------------
create sequence if not exists public.registro_id_seq;

-- hub
create table public.hub (
  id uuid default gen_random_uuid() not null,
  tipo text not null,
  nome text not null,
  codice text not null,
  citta text,
  indirizzo text,
  email text,
  telefono text,
  attivo boolean default true not null,
  creato_il timestamp with time zone default now() not null,
  lat double precision,
  lng double precision,
  stripe_account_id text,
  stripe_pronto boolean default false not null,
  prova boolean default false not null,
  metodi_pagamento text[] default ARRAY['online'::text, 'pos'::text, 'contanti'::text] not null,
  constraint hub_codice_key UNIQUE (codice),
  constraint hub_stripe_account_id_key UNIQUE (stripe_account_id),
  constraint hub_pkey PRIMARY KEY (id),
  constraint hub_codice_check CHECK ((codice ~ '^(HB|MHB)-[A-Z]{2}-[0-9]{3,}$'::text)),
  constraint hub_lat_check CHECK (((lat >= ('-90'::integer)::double precision) AND (lat <= (90)::double precision))),
  constraint hub_lng_check CHECK (((lng >= ('-180'::integer)::double precision) AND (lng <= (180)::double precision))),
  constraint hub_metodi_pagamento_check CHECK (((cardinality(metodi_pagamento) >= 1) AND (metodi_pagamento <@ ARRAY['online'::text, 'pos'::text, 'contanti'::text, 'bonifico'::text]))),
  constraint hub_tipo_check CHECK ((tipo = ANY (ARRAY['struttura'::text, 'medico'::text])))
);

-- medici
create table public.medici (
  id uuid default gen_random_uuid() not null,
  nome text not null,
  cognome text not null,
  specializzazione text not null,
  citta text not null,
  indirizzo text,
  email text not null,
  telefono text,
  attivo boolean default true not null,
  creato_il timestamp with time zone default now() not null,
  lat double precision,
  lng double precision,
  genere text,
  titolo text,
  dicitura_specializzazione text,
  provincia text,
  constraint medici_pkey PRIMARY KEY (id),
  constraint medici_dicitura_specializzazione_check CHECK (((dicitura_specializzazione IS NULL) OR (dicitura_specializzazione ~ '^[[:alpha:] .''*-]{1,30}$'::text))),
  constraint medici_genere_check CHECK ((genere = ANY (ARRAY['M'::text, 'F'::text, 'A'::text]))),
  constraint medici_provincia_check CHECK (((provincia IS NULL) OR (provincia ~ '^[A-Z]{2}$'::text))),
  constraint medici_titolo_check CHECK (((titolo IS NULL) OR (titolo ~ '^[[:alpha:] .''*-]{1,15}$'::text)))
);

-- prestazioni
create table public.prestazioni (
  id uuid default gen_random_uuid() not null,
  medico_id uuid not null,
  nome text not null,
  descrizione text,
  prezzo_visita_cents integer,
  attivo boolean default true not null,
  creato_il timestamp with time zone default now() not null,
  durata_minuti integer default 30 not null,
  constraint prestazioni_pkey PRIMARY KEY (id),
  constraint prestazioni_medico_id_fkey FOREIGN KEY (medico_id) REFERENCES medici(id) ON DELETE CASCADE,
  constraint prestazioni_durata_minuti_check CHECK (((durata_minuti >= 5) AND (durata_minuti <= 480))),
  constraint prestazioni_prezzo_visita_cents_check CHECK (((prezzo_visita_cents IS NULL) OR (prezzo_visita_cents >= 0)))
);

-- profili
create table public.profili (
  id uuid not null,
  ruolo text not null,
  nome text not null,
  email text not null,
  hub_id uuid,
  medico_id uuid,
  attivo boolean default true not null,
  creato_il timestamp with time zone default now() not null,
  constraint profili_pkey PRIMARY KEY (id),
  constraint profili_hub_id_fkey FOREIGN KEY (hub_id) REFERENCES hub(id),
  constraint profili_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint profili_medico_id_fkey FOREIGN KEY (medico_id) REFERENCES medici(id),
  constraint profili_check CHECK (((ruolo <> 'operatore'::text) OR (hub_id IS NOT NULL))),
  constraint profili_check1 CHECK (((ruolo <> 'medico'::text) OR (medico_id IS NOT NULL))),
  constraint profili_medico_hub_completo CHECK (((ruolo <> 'medico_hub'::text) OR ((hub_id IS NOT NULL) AND (medico_id IS NOT NULL)))),
  constraint profili_medico_senza_hub CHECK (((ruolo <> 'medico'::text) OR (hub_id IS NULL))),
  constraint profili_ruolo_check CHECK ((ruolo = ANY (ARRAY['admin'::text, 'operatore'::text, 'medico'::text, 'medico_hub'::text])))
);

-- pazienti
create table public.pazienti (
  id uuid not null,
  nome text not null,
  cognome text not null,
  codice_fiscale text not null,
  data_nascita date not null,
  telefono text not null,
  email text not null,
  consenso_privacy_il timestamp with time zone not null,
  creato_il timestamp with time zone default now() not null,
  aggiornato_il timestamp with time zone default now() not null,
  citta text,
  constraint pazienti_pkey PRIMARY KEY (id),
  constraint pazienti_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- prenotazioni
create table public.prenotazioni (
  id uuid default gen_random_uuid() not null,
  codice text,
  canale text not null,
  hub_id uuid,
  creata_da uuid,
  medico_id uuid not null,
  prestazione_id uuid not null,
  paziente_nome text not null,
  paziente_cognome text not null,
  paziente_codice_fiscale text not null,
  paziente_data_nascita date not null,
  paziente_telefono text not null,
  paziente_email text not null,
  note text,
  consenso_privacy boolean not null,
  consenso_dati_sanitari boolean not null,
  quota_cents integer not null,
  incassata_da text,
  metodo_pagamento text,
  stato text default 'richiesta'::text not null,
  stripe_session_id text,
  stripe_payment_intent text,
  pagata_il timestamp with time zone,
  visita_il timestamp with time zone,
  nota_medico text,
  creata_il timestamp with time zone default now() not null,
  aggiornata_il timestamp with time zone default now() not null,
  paziente_id uuid,
  visita_fine timestamp with time zone,
  scadenza timestamp with time zone,
  confermata_il timestamp with time zone,
  motivo_rifiuto text,
  token_pagamento text,
  quota_hub_cents integer default 0 not null,
  quota_trattenuta boolean default false not null,
  promemoria_inviato_il timestamp with time zone,
  stripe_account_id text,
  codice_richiesta text,
  spostata_dalla_struttura boolean default false not null,
  recesso_rinuncia_il timestamp with time zone,
  constraint prenotazioni_no_sovrapposizioni EXCLUDE USING gist (medico_id WITH =, tstzrange(visita_il, visita_fine) WITH &&) WHERE (((stato = ANY (ARRAY['richiesta'::text, 'da_pagare'::text, 'confermata'::text])) AND (visita_il IS NOT NULL) AND (visita_fine IS NOT NULL))),
  constraint prenotazioni_codice_key UNIQUE (codice),
  constraint prenotazioni_stripe_session_id_key UNIQUE (stripe_session_id),
  constraint prenotazioni_token_pagamento_key UNIQUE (token_pagamento),
  constraint prenotazioni_pkey PRIMARY KEY (id),
  constraint prenotazioni_creata_da_fkey FOREIGN KEY (creata_da) REFERENCES profili(id),
  constraint prenotazioni_hub_id_fkey FOREIGN KEY (hub_id) REFERENCES hub(id),
  constraint prenotazioni_medico_id_fkey FOREIGN KEY (medico_id) REFERENCES medici(id),
  constraint prenotazioni_paziente_id_fkey FOREIGN KEY (paziente_id) REFERENCES pazienti(id) ON DELETE SET NULL,
  constraint prenotazioni_prestazione_id_fkey FOREIGN KEY (prestazione_id) REFERENCES prestazioni(id),
  constraint prenotazioni_canale_check CHECK ((canale = ANY (ARRAY['online'::text, 'hub'::text]))),
  constraint prenotazioni_check CHECK (((canale <> 'hub'::text) OR (hub_id IS NOT NULL))),
  constraint prenotazioni_check1 CHECK ((consenso_privacy AND consenso_dati_sanitari)),
  constraint prenotazioni_incassata_da_check CHECK ((incassata_da = ANY (ARRAY['click_dottore'::text, 'hub'::text]))),
  constraint prenotazioni_quota_cents_check CHECK ((quota_cents >= 0)),
  constraint prenotazioni_quota_hub_cents_check CHECK ((quota_hub_cents >= 0)),
  constraint prenotazioni_stato_check CHECK ((stato = ANY (ARRAY['richiesta'::text, 'rifiutata'::text, 'da_pagare'::text, 'confermata'::text, 'completata'::text, 'annullata'::text, 'rimborsata'::text, 'scaduta'::text])))
);

-- abbonamenti
create table public.abbonamenti (
  id uuid default gen_random_uuid() not null,
  hub_id uuid,
  medico_id uuid,
  piano text,
  stato text default 'nessuno'::text not null,
  stripe_customer_id text,
  stripe_subscription_id text,
  periodo_fine timestamp with time zone,
  disdetta_a_fine_periodo boolean default false not null,
  aggiornato_il timestamp with time zone default now() not null,
  non_attivo_dal timestamp with time zone,
  constraint abbonamenti_hub_id_key UNIQUE (hub_id),
  constraint abbonamenti_medico_id_key UNIQUE (medico_id),
  constraint abbonamenti_stripe_customer_id_key UNIQUE (stripe_customer_id),
  constraint abbonamenti_stripe_subscription_id_key UNIQUE (stripe_subscription_id),
  constraint abbonamenti_pkey PRIMARY KEY (id),
  constraint abbonamenti_hub_id_fkey FOREIGN KEY (hub_id) REFERENCES hub(id) ON DELETE CASCADE,
  constraint abbonamenti_medico_id_fkey FOREIGN KEY (medico_id) REFERENCES medici(id) ON DELETE CASCADE,
  constraint abbonamenti_check CHECK (((hub_id IS NULL) <> (medico_id IS NULL))),
  constraint abbonamenti_piano_check CHECK ((piano = ANY (ARRAY['starter'::text, 'plus'::text, 'premium'::text])))
);

-- candidature
create table public.candidature (
  id uuid default gen_random_uuid() not null,
  tipo text not null,
  nome text not null,
  cognome text,
  struttura text,
  specializzazione text,
  citta text not null,
  provincia text,
  indirizzo text,
  telefono text not null,
  email text not null,
  partita_iva text,
  messaggio text,
  consenso_privacy_il timestamp with time zone not null,
  stato text default 'nuova'::text not null,
  creata_il timestamp with time zone default now() not null,
  constraint candidature_pkey PRIMARY KEY (id),
  constraint candidature_stato_check CHECK ((stato = ANY (ARRAY['nuova'::text, 'in_valutazione'::text, 'accettata'::text, 'rifiutata'::text]))),
  constraint candidature_tipo_check CHECK ((tipo = ANY (ARRAY['medico'::text, 'struttura'::text, 'medico_hub'::text])))
);

-- chiavi_interne
create table public.chiavi_interne (
  nome text not null,
  valore text not null,
  constraint chiavi_interne_pkey PRIMARY KEY (nome)
);

-- chiusure
create table public.chiusure (
  id uuid default gen_random_uuid() not null,
  medico_id uuid not null,
  dal date not null,
  al date not null,
  motivo text,
  constraint chiusure_pkey PRIMARY KEY (id),
  constraint chiusure_medico_id_fkey FOREIGN KEY (medico_id) REFERENCES medici(id) ON DELETE CASCADE,
  constraint chiusure_check CHECK ((al >= dal))
);

-- comuni
create table public.comuni (
  nome text not null,
  provincia text not null
);

-- disponibilita
create table public.disponibilita (
  id uuid default gen_random_uuid() not null,
  medico_id uuid not null,
  giorno_settimana smallint not null,
  ora_inizio time without time zone not null,
  ora_fine time without time zone not null,
  constraint disponibilita_pkey PRIMARY KEY (id),
  constraint disponibilita_medico_id_fkey FOREIGN KEY (medico_id) REFERENCES medici(id) ON DELETE CASCADE,
  constraint disponibilita_check CHECK ((ora_fine > ora_inizio)),
  constraint disponibilita_giorno_settimana_check CHECK (((giorno_settimana >= 1) AND (giorno_settimana <= 7)))
);

-- impostazioni
create table public.impostazioni (
  chiave text not null,
  valore text not null,
  constraint impostazioni_pkey PRIMARY KEY (chiave)
);

-- registro
create table public.registro (
  id bigint default nextval('registro_id_seq'::regclass) not null,
  quando timestamp with time zone default now() not null,
  utente uuid,
  azione text not null,
  prenotazione_id uuid,
  dettagli jsonb,
  constraint registro_pkey PRIMARY KEY (id)
);
alter sequence public.registro_id_seq owned by public.registro.id;

-- ---------------------------------------------------------------------
-- Funzioni
-- ---------------------------------------------------------------------

-- abbonamento_valido(p_hub uuid, p_medico uuid)
CREATE OR REPLACE FUNCTION public.abbonamento_valido(p_hub uuid, p_medico uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.abbonamenti a
     where ((p_hub is not null and a.hub_id = p_hub) or (p_medico is not null and a.medico_id = p_medico))
       and a.stato in ('active', 'trialing')
  ) or (p_medico is not null and exists (
    select 1 from public.profili pr
      join public.abbonamenti a on a.hub_id = pr.hub_id
     where pr.ruolo = 'medico_hub' and pr.attivo and pr.medico_id = p_medico
       and a.stato in ('active', 'trialing')
  ))
$function$
;

-- abbonamento_visibile(p_hub uuid, p_medico uuid)
CREATE OR REPLACE FUNCTION public.abbonamento_visibile(p_hub uuid, p_medico uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.abbonamento_valido(p_hub, p_medico)
  or exists (
    select 1 from public.abbonamenti a
     where ((p_hub is not null and a.hub_id = p_hub) or (p_medico is not null and a.medico_id = p_medico))
       and a.non_attivo_dal > now() - interval '15 days'
  ) or (p_medico is not null and exists (
    select 1 from public.profili pr
      join public.abbonamenti a on a.hub_id = pr.hub_id
     where pr.ruolo = 'medico_hub' and pr.attivo and pr.medico_id = p_medico
       and a.non_attivo_dal > now() - interval '15 days'
  ))
$function$
;

-- conferma_pagamento(p_prenotazione uuid, p_session_id text, p_pa
CREATE OR REPLACE FUNCTION public.conferma_pagamento(p_prenotazione uuid, p_session_id text, p_payment_intent text)
 RETURNS TABLE(r_id uuid, r_codice text, r_appena_pagata boolean, r_stato text)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  p public.prenotazioni;
begin
  select * into p from public.prenotazioni where id = p_prenotazione for update;
  if not found then return; end if;
  if p.pagata_il is not null then
    return query select p.id, p.codice, false, p.stato;
    return;
  end if;
  update public.prenotazioni
     set pagata_il = now(),
         stripe_session_id = p_session_id,
         stripe_payment_intent = p_payment_intent,
         incassata_da = case when p.stripe_account_id is not null then 'hub' else 'click_dottore' end,
         metodo_pagamento = case when p.canale = 'hub' then 'bollettino' else 'stripe' end,
         stato = case when p.stato = 'da_pagare' then 'confermata' else p.stato end,
         scadenza = case when p.stato = 'da_pagare' then null else p.scadenza end,
         aggiornata_il = now()
   where id = p.id
  returning * into p;
  -- pagata dopo la scadenza: se l'orario è ancora libero la visita viene confermata lo stesso
  if p.canale = 'online' and p.stato = 'scaduta' then
    begin
      update public.prenotazioni set stato = 'confermata', scadenza = null where id = p.id returning * into p;
    exception when exclusion_violation then
      null;   -- orario occupato: la funzione server rimborsa la quota
    end;
  end if;
  insert into public.registro (azione, prenotazione_id, dettagli)
  values ('pagamento_stripe', p.id, jsonb_build_object('session', p_session_id, 'conto', p.stripe_account_id));
  return query select p.id, p.codice, true, p.stato;
end;
$function$
;

-- genera_codice(p_canale text, p_hub_codice text)
CREATE OR REPLACE FUNCTION public.genera_codice(p_canale text, p_hub_codice text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  alfabeto constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  parte text;
  anno text := to_char(now() at time zone 'Europe/Rome', 'YYYY');
  risultato text;
  i int;
begin
  if p_hub_codice is null or p_hub_codice !~ '^(HB|MHB)-[A-Z]{2}-[0-9]{3,}$' then
    raise exception 'Codice hub mancante o non valido: ogni prenotazione deve avere un hub';
  end if;
  loop
    parte := '';
    for i in 1..6 loop
      parte := parte || substr(alfabeto, 1 + (get_byte(gen_random_bytes(1), 0) % 32), 1);
    end loop;
    risultato := p_hub_codice || '-' || anno || '-' || parte;
    exit when not exists (select 1 from public.prenotazioni where codice = risultato);
  end loop;
  return risultato;
end;
$function$
;

-- hub_per_pagamento(p_prenotazione uuid)
CREATE OR REPLACE FUNCTION public.hub_per_pagamento(p_prenotazione uuid)
 RETURNS TABLE(nome text, indirizzo text, citta text, telefono text, pagamento_online boolean, metodi_pagamento text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select h.nome, h.indirizzo, h.citta, h.telefono,
         coalesce(h.stripe_pronto, false) and h.stripe_account_id is not null and 'online' = any(h.metodi_pagamento),
         h.metodi_pagamento
    from public.prenotazioni p
    join public.hub h on h.id = p.hub_id
   where p.id = p_prenotazione
     and p.paziente_id = auth.uid()
$function$
;

-- medico_provincia()
CREATE OR REPLACE FUNCTION public.medico_provincia()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'INSERT' then
    if new.provincia is null then new.provincia := public.provincia_comune(new.citta); end if;
  elsif new.citta is distinct from old.citta and new.provincia is not distinct from old.provincia then
    new.provincia := coalesce(public.provincia_comune(new.citta), new.provincia);
  elsif new.provincia is null then
    new.provincia := public.provincia_comune(new.citta);
  end if;
  return new;
end;
$function$
;

-- mio_hub()
CREATE OR REPLACE FUNCTION public.mio_hub()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select hub_id from public.profili where id = auth.uid() and attivo and public.profilo_abilitato(id)
$function$
;

-- mio_medico()
CREATE OR REPLACE FUNCTION public.mio_medico()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select medico_id from public.profili where id = auth.uid() and attivo and public.profilo_abilitato(id)
$function$
;

-- mio_ruolo()
CREATE OR REPLACE FUNCTION public.mio_ruolo()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select ruolo from public.profili where id = auth.uid() and attivo and public.profilo_abilitato(id)
$function$
;

-- norm_comune(t text)
CREATE OR REPLACE FUNCTION public.norm_comune(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select translate(lower(btrim(replace(coalesce(t, ''), '’', ''''))), 'àáâèéêìíîòóôùúû', 'aaaeeeiiiooouuu')
$function$
;

-- prenotazioni_da_ricordare()
CREATE OR REPLACE FUNCTION public.prenotazioni_da_ricordare()
 RETURNS TABLE(id uuid)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  update public.prenotazioni p
     set promemoria_inviato_il = now()
   where p.stato = 'confermata'
     and p.promemoria_inviato_il is null
     and p.visita_il is not null
     and (p.visita_il at time zone 'Europe/Rome')::date = (now() at time zone 'Europe/Rome')::date + 1
     and extract(hour from now() at time zone 'Europe/Rome') >= 9
  returning p.id;
$function$
;

-- profilo_abilitato(p_id uuid)
CREATE OR REPLACE FUNCTION public.profilo_abilitato(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((
    select case when p.ruolo = 'admin' then true
                when p.ruolo = 'medico' then public.abbonamento_valido(null, p.medico_id)
                else public.abbonamento_valido(p.hub_id, null) end
      from public.profili p
     where p.id = p_id and p.attivo
  ), false)
$function$
;

-- provincia_comune(p text)
CREATE OR REPLACE FUNCTION public.provincia_comune(p text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select provincia from public.comuni where public.norm_comune(nome) = public.norm_comune(p) order by provincia limit 1
$function$
;

-- pulizia_dati()
CREATE OR REPLACE FUNCTION public.pulizia_dati()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  n_richieste int; n_anonime int; n_registro int; n_candidature int;
begin
  -- richieste mai concluse
  delete from public.prenotazioni
   where pagata_il is null
     and stato in ('rifiutata', 'scaduta', 'annullata')
     and aggiornata_il < now() - interval '12 months';
  get diagnostics n_richieste = row_count;

  -- prenotazioni concluse: restano solo i dati non personali (date, medico, prestazione, importi)
  update public.prenotazioni
     set paziente_nome = 'Anonimo', paziente_cognome = 'Anonimo', paziente_codice_fiscale = 'ANONIMO',
         paziente_data_nascita = date '1900-01-01', paziente_telefono = '-', paziente_email = 'anonimo@invalid',
         paziente_id = null, note = null, nota_medico = null, motivo_rifiuto = null, token_pagamento = null
   where paziente_email <> 'anonimo@invalid'
     and stato not in ('richiesta', 'da_pagare', 'confermata')
     and coalesce(visita_il, aggiornata_il) < now() - interval '24 months';
  get diagnostics n_anonime = row_count;

  delete from public.registro where quando < now() - interval '12 months';
  get diagnostics n_registro = row_count;

  delete from public.candidature where stato <> 'accettata' and creata_il < now() - interval '24 months';
  get diagnostics n_candidature = row_count;

  return jsonb_build_object('richieste_cancellate', n_richieste, 'prenotazioni_anonimizzate', n_anonime,
                            'registro_cancellato', n_registro, 'candidature_cancellate', n_candidature);
end;
$function$
;

-- scadi_prenotazioni()
CREATE OR REPLACE FUNCTION public.scadi_prenotazioni()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with s as (
    update public.prenotazioni set stato = 'scaduta', aggiornata_il = now()
     where stato in ('richiesta', 'da_pagare') and scadenza is not null and scadenza < now()
    returning 1)
  select count(*)::int from s;
$function$
;

-- segna_non_attivo()
CREATE OR REPLACE FUNCTION public.segna_non_attivo()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.stato in ('active', 'trialing') then
    new.non_attivo_dal := null;
  elsif new.non_attivo_dal is null and tg_op = 'UPDATE' and old.stato in ('active', 'trialing') then
    new.non_attivo_dal := now();
  end if;
  return new;
end;
$function$
;

-- slot_liberi(p_prestazione uuid, p_dal date, p_giorni integer)
CREATE OR REPLACE FUNCTION public.slot_liberi(p_prestazione uuid, p_dal date, p_giorni integer DEFAULT 14)
 RETURNS TABLE(inizio timestamp with time zone, fine timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with pr as (
    select p.medico_id, make_interval(mins => p.durata_minuti) as durata
      from public.prestazioni p join public.medici m on m.id = p.medico_id
     where p.id = p_prestazione and p.attivo and m.attivo and public.abbonamento_valido(null, m.id)
  ),
  giorni as (
    select g::date as giorno
      from generate_series(greatest(p_dal, (now() at time zone 'Europe/Rome')::date),
                           p_dal + least(greatest(p_giorni, 1), 60) - 1, interval '1 day') g
  ),
  candidati as (
    select (s at time zone 'Europe/Rome') as inizio,
           ((s + pr.durata) at time zone 'Europe/Rome') as fine,
           pr.medico_id
      from giorni
      join pr on true
      join public.disponibilita d
        on d.medico_id = pr.medico_id and d.giorno_settimana = extract(isodow from giorni.giorno)
      cross join lateral generate_series(giorni.giorno + d.ora_inizio,
                                         giorni.giorno + d.ora_fine - pr.durata,
                                         pr.durata) s
     where not exists (select 1 from public.chiusure c
                        where c.medico_id = pr.medico_id and giorni.giorno between c.dal and c.al)
  )
  select distinct c.inizio, c.fine
    from candidati c
   where c.inizio > now() + interval '2 hours'
     and not exists (
       select 1 from public.prenotazioni b
        where b.medico_id = c.medico_id
          and b.stato in ('richiesta', 'da_pagare', 'confermata')
          and (b.scadenza is null or b.scadenza > now())
          and b.visita_il is not null and b.visita_fine is not null
          and tstzrange(b.visita_il, b.visita_fine) && tstzrange(c.inizio, c.fine))
   order by 1;
$function$
;

-- ---------------------------------------------------------------------
-- Indici (dopo le funzioni: comuni_norm_idx usa norm_comune)
-- ---------------------------------------------------------------------
CREATE INDEX candidature_creata_il_idx ON public.candidature USING btree (creata_il DESC);
CREATE INDEX chiusure_medico_id_idx ON public.chiusure USING btree (medico_id);
CREATE INDEX comuni_norm_idx ON public.comuni USING btree (norm_comune(nome));
CREATE INDEX disponibilita_medico_id_idx ON public.disponibilita USING btree (medico_id);
CREATE UNIQUE INDEX pazienti_email_unica ON public.pazienti USING btree (lower(email));
CREATE INDEX prenotazioni_hub_id_creata_il_idx ON public.prenotazioni USING btree (hub_id, creata_il DESC);
CREATE INDEX prenotazioni_medico_id_creata_il_idx ON public.prenotazioni USING btree (medico_id, creata_il DESC);
CREATE INDEX prenotazioni_paziente_id_creata_il_idx ON public.prenotazioni USING btree (paziente_id, creata_il DESC);
CREATE INDEX prenotazioni_stato_scadenza_idx ON public.prenotazioni USING btree (stato, scadenza);
CREATE INDEX prestazioni_medico_id_idx ON public.prestazioni USING btree (medico_id);

-- ---------------------------------------------------------------------
-- Viste pubbliche (lette dal sito senza accesso)
-- ---------------------------------------------------------------------

-- hub_prenotabili
create or replace view public.hub_prenotabili as
 SELECT id,
    nome,
    tipo,
    citta,
    indirizzo,
    lat,
    lng
   FROM hub h
  WHERE attivo AND (prova OR stripe_pronto AND stripe_account_id IS NOT NULL) AND abbonamento_valido(id, NULL::uuid);

-- hub_pubblici
create or replace view public.hub_pubblici as
 SELECT id,
    nome,
    tipo,
    citta,
    indirizzo,
    telefono,
    lat,
    lng,
    abbonamento_valido(id, NULL::uuid) AS prenotabile
   FROM hub h
  WHERE attivo AND lat IS NOT NULL AND lng IS NOT NULL AND abbonamento_visibile(id, NULL::uuid);

-- medici_pubblici
create or replace view public.medici_pubblici as
 SELECT id,
    nome,
    cognome,
    specializzazione,
    citta,
    lat,
    lng,
    ( SELECT pr.hub_id
           FROM profili pr
             JOIN hub_prenotabili hp ON hp.id = pr.hub_id
          WHERE pr.ruolo = 'medico_hub'::text AND pr.attivo AND pr.medico_id = m.id
         LIMIT 1) AS hub_proprio,
    genere,
    titolo,
    dicitura_specializzazione,
    abbonamento_valido(NULL::uuid, id) AS prenotabile
   FROM medici m
  WHERE attivo AND abbonamento_visibile(NULL::uuid, id);

-- prestazioni_pubbliche
create or replace view public.prestazioni_pubbliche as
 SELECT p.id,
    p.medico_id,
    p.nome,
    p.descrizione,
    p.prezzo_visita_cents,
    p.durata_minuti
   FROM prestazioni p
     JOIN medici m ON m.id = p.medico_id
  WHERE p.attivo AND m.attivo AND abbonamento_visibile(NULL::uuid, m.id);

-- ---------------------------------------------------------------------
-- Trigger
-- ---------------------------------------------------------------------
CREATE TRIGGER abbonamenti_non_attivo BEFORE INSERT OR UPDATE OF stato ON public.abbonamenti FOR EACH ROW EXECUTE FUNCTION segna_non_attivo();
CREATE TRIGGER medici_provincia BEFORE INSERT OR UPDATE ON public.medici FOR EACH ROW EXECUTE FUNCTION medico_provincia();

-- ---------------------------------------------------------------------
-- Sicurezza a livello di riga e regole di accesso
-- ---------------------------------------------------------------------
alter table public.abbonamenti enable row level security;
alter table public.candidature enable row level security;
alter table public.chiavi_interne enable row level security;
alter table public.chiusure enable row level security;
alter table public.comuni enable row level security;
alter table public.disponibilita enable row level security;
alter table public.hub enable row level security;
alter table public.impostazioni enable row level security;
alter table public.medici enable row level security;
alter table public.pazienti enable row level security;
alter table public.prenotazioni enable row level security;
alter table public.prestazioni enable row level security;
alter table public.profili enable row level security;
alter table public.registro enable row level security;

create policy "abbonamenti visibili all'admin" on public.abbonamenti as PERMISSIVE for SELECT to authenticated
  using ((mio_ruolo() = 'admin'::text));

create policy "candidature visibili all'admin" on public.candidature as PERMISSIVE for SELECT to authenticated
  using ((mio_ruolo() = 'admin'::text));

create policy "chiusure visibili al medico e all'admin" on public.chiusure as PERMISSIVE for SELECT to authenticated
  using (((mio_ruolo() = 'admin'::text) OR (medico_id = mio_medico())));

create policy "orari visibili al medico e all'admin" on public.disponibilita as PERMISSIVE for SELECT to authenticated
  using (((mio_ruolo() = 'admin'::text) OR (medico_id = mio_medico())));

create policy "hub visibili al personale" on public.hub as PERMISSIVE for SELECT to authenticated
  using (((mio_ruolo() = 'admin'::text) OR (id = mio_hub())));

create policy "impostazioni dell'amministratore" on public.impostazioni as PERMISSIVE for SELECT to authenticated
  using ((mio_ruolo() = 'admin'::text));

create policy "impostazioni leggibili" on public.impostazioni as PERMISSIVE for SELECT to anon, authenticated
  using ((chiave = ANY (ARRAY['ticket_cents'::text, 'quota_cents'::text, 'abbonamento_starter_cents'::text, 'abbonamento_plus_cents'::text, 'abbonamento_premium_cents'::text])));

create policy "medici delle mie prenotazioni" on public.medici as PERMISSIVE for SELECT to authenticated
  using ((EXISTS ( SELECT 1
   FROM prenotazioni p
  WHERE ((p.medico_id = medici.id) AND (p.paziente_id = auth.uid())))));

create policy "medici visibili al personale" on public.medici as PERMISSIVE for SELECT to authenticated
  using ((mio_ruolo() IS NOT NULL));

create policy "paziente vede i propri dati" on public.pazienti as PERMISSIVE for SELECT to authenticated
  using (((id = auth.uid()) OR (mio_ruolo() = 'admin'::text)));

create policy "prenotazioni visibili" on public.prenotazioni as PERMISSIVE for SELECT to authenticated
  using (((mio_ruolo() = 'admin'::text) OR ((hub_id IS NOT NULL) AND (hub_id = mio_hub())) OR (medico_id = mio_medico()) OR (paziente_id = auth.uid())));

create policy "prestazioni delle mie prenotazioni" on public.prestazioni as PERMISSIVE for SELECT to authenticated
  using ((EXISTS ( SELECT 1
   FROM prenotazioni p
  WHERE ((p.prestazione_id = prestazioni.id) AND (p.paziente_id = auth.uid())))));

create policy "prestazioni visibili al personale" on public.prestazioni as PERMISSIVE for SELECT to authenticated
  using ((mio_ruolo() IS NOT NULL));

create policy "profilo proprio o admin" on public.profili as PERMISSIVE for SELECT to authenticated
  using (((id = auth.uid()) OR (mio_ruolo() = 'admin'::text)));

create policy "registro admin" on public.registro as PERMISSIVE for SELECT to authenticated
  using ((mio_ruolo() = 'admin'::text));

-- ---------------------------------------------------------------------
-- Permessi
-- ---------------------------------------------------------------------
grant select on public.abbonamenti, public.candidature, public.chiusure, public.disponibilita, public.hub,
                public.impostazioni, public.medici, public.pazienti, public.prenotazioni, public.prestazioni,
                public.profili, public.registro to authenticated;
grant select on public.impostazioni, public.hub_prenotabili, public.hub_pubblici, public.medici_pubblici,
                public.prestazioni_pubbliche to anon, authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on sequence public.registro_id_seq to service_role;

revoke execute on function public.conferma_pagamento(uuid, text, text), public.genera_codice(text, text),
  public.prenotazioni_da_ricordare(), public.scadi_prenotazioni(), public.pulizia_dati() from public, anon, authenticated;
grant execute on function public.conferma_pagamento(uuid, text, text), public.genera_codice(text, text),
  public.prenotazioni_da_ricordare(), public.scadi_prenotazioni() to service_role;
revoke execute on function public.hub_per_pagamento(uuid), public.mio_hub(), public.mio_medico(), public.mio_ruolo(),
  public.profilo_abilitato(uuid) from public, anon;
grant execute on function public.hub_per_pagamento(uuid), public.mio_hub(), public.mio_medico(), public.mio_ruolo(),
  public.profilo_abilitato(uuid) to authenticated;
grant execute on function public.profilo_abilitato(uuid) to service_role;
-- usate dalle viste pubbliche: chi legge le viste deve poterle eseguire
grant execute on function public.abbonamento_valido(uuid, uuid), public.abbonamento_visibile(uuid, uuid),
  public.slot_liberi(uuid, date, integer) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Tempo reale (aggiornamento automatico delle aree riservate)
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.prenotazioni;

-- ---------------------------------------------------------------------
-- Attività pianificate (pg_cron). Il codice segreto è letto da public.chiavi_interne.
-- Su un progetto diverso sostituire l'indirizzo e la chiave pubblica del progetto.
-- ---------------------------------------------------------------------

select cron.schedule('promemoria-visite', '5 * * * *', $cron$
  select net.http_post(
    url := 'https://awxrrjwzlqghkmsqgkpw.supabase.co/functions/v1/api/promemoria',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', 'sb_publishable_r2K5TaXfKd8Bjj7iQek_Aw_WgIlHDQy',
      'x-cron-secret', (select valore from public.chiavi_interne where nome = 'cron')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000   -- la funzione può impiegare più dei 5 secondi predefiniti quando parte a freddo
  );
$cron$);

select cron.schedule('pulizia-dati', '17 3 * * *', $cron$ select public.pulizia_dati(); $cron$);

select cron.schedule('scadenze-prenotazioni', '*/5 * * * *', $cron$select public.scadi_prenotazioni()$cron$);

select cron.schedule('verifica-pagamenti-hub', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://awxrrjwzlqghkmsqgkpw.supabase.co/functions/v1/api/verifica-pagamenti',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', 'sb_publishable_r2K5TaXfKd8Bjj7iQek_Aw_WgIlHDQy',
      'x-cron-secret', (select valore from public.chiavi_interne where nome = 'cron')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000   -- la funzione può impiegare più dei 5 secondi predefiniti quando parte a freddo
  );
$cron$);

set check_function_bodies = on;

