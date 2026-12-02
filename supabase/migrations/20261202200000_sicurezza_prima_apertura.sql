-- =====================================================================
-- Click Dottore - sicurezza prima dell'apertura al pubblico (2 dicembre 2026)
-- Da eseguire una sola volta nell'editor SQL di Supabase (si può rieseguire senza danni).
--
--  1) Limitatore delle richieste (anti-abuso) usato dalla funzione server "api":
--     registrazione, recupero password, captcha monouso, richieste di prenotazione,
--     pagine pubbliche (stato del pagamento, bollettino).
--  2) Cancellazione automatica dei dati: anche le visite confermate e ormai passate
--     diventano anonime dopo 24 mesi; i contatori del limitatore si cancellano dopo 2 giorni.
--  3) Dati dei medici: email e telefono leggibili solo dall'amministratore e dal medico stesso
--     (gli hub e i pazienti vedono solo nome, specializzazione, città e indirizzo dello studio).
--  4) Permessi ridotti al necessario: niente TRUNCATE/TRIGGER/REFERENCES per i ruoli pubblici,
--     profilo_abilitato e le funzioni interne non più richiamabili dal browser.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Limitatore delle richieste
-- ---------------------------------------------------------------------
create table if not exists public.limiti_richieste (
  chiave text not null,            -- es. "registrazione:ip:<impronta>" (mai indirizzi IP o email in chiaro)
  finestra timestamptz not null,   -- inizio della finestra di tempo
  conteggio integer not null default 0,
  primary key (chiave, finestra)
);
alter table public.limiti_richieste enable row level security;   -- nessuna policy: solo la funzione server
revoke all on public.limiti_richieste from anon, authenticated;
grant all on public.limiti_richieste to service_role;

-- Conta una richiesta nella finestra corrente e dice se è ancora entro il limite
create or replace function public.consuma_limite(p_chiave text, p_max integer, p_secondi integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  f timestamptz := to_timestamp(floor(extract(epoch from now()) / greatest(p_secondi, 1)) * greatest(p_secondi, 1));
  n integer;
begin
  insert into public.limiti_richieste (chiave, finestra, conteggio) values (left(p_chiave, 200), f, 1)
  on conflict (chiave, finestra) do update set conteggio = public.limiti_richieste.conteggio + 1
  returning conteggio into n;
  return n <= p_max;
end;
$$;
revoke execute on function public.consuma_limite(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consuma_limite(text, integer, integer) to service_role;

-- ricerche più veloci per i controlli sul registro
create index if not exists registro_azione_quando_idx on public.registro (azione, quando desc);

-- ---------------------------------------------------------------------
-- 2) Cancellazione automatica dei dati (sostituisce anonimizza-visite-passate.sql)
-- ---------------------------------------------------------------------
create or replace function public.pulizia_dati() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n_richieste int; n_anonime int; n_registro int; n_candidature int; n_limiti int;
begin
  -- richieste mai concluse
  delete from public.prenotazioni
   where pagata_il is null
     and stato in ('rifiutata', 'scaduta', 'annullata')
     and aggiornata_il < now() - interval '12 months';
  get diagnostics n_richieste = row_count;

  -- prenotazioni concluse o con la visita passata da 24 mesi: restano solo i dati non personali
  update public.prenotazioni
     set paziente_nome = 'Anonimo', paziente_cognome = 'Anonimo', paziente_codice_fiscale = 'ANONIMO',
         paziente_data_nascita = date '1900-01-01', paziente_telefono = '-', paziente_email = 'anonimo@invalid',
         paziente_id = null, note = null, nota_medico = null, motivo_rifiuto = null, token_pagamento = null
   where paziente_email <> 'anonimo@invalid'
     and (stato not in ('richiesta', 'da_pagare', 'confermata')
          or (stato = 'confermata' and visita_il is not null))
     and coalesce(visita_il, aggiornata_il) < now() - interval '24 months';
  get diagnostics n_anonime = row_count;

  delete from public.registro where quando < now() - interval '12 months';
  get diagnostics n_registro = row_count;

  delete from public.candidature where stato <> 'accettata' and creata_il < now() - interval '24 months';
  get diagnostics n_candidature = row_count;

  delete from public.limiti_richieste where finestra < now() - interval '2 days';
  get diagnostics n_limiti = row_count;

  return jsonb_build_object('richieste_cancellate', n_richieste, 'prenotazioni_anonimizzate', n_anonime,
                            'registro_cancellato', n_registro, 'candidature_cancellate', n_candidature,
                            'contatori_cancellati', n_limiti);
end;
$$;
revoke execute on function public.pulizia_dati() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3) Dati dei medici
-- ---------------------------------------------------------------------
-- Le righe restano visibili come prima (personale; pazienti per i medici delle proprie prenotazioni),
-- ma dal browser si leggono solo le colonne non riservate.
revoke select on public.medici from authenticated;
grant select (id, nome, cognome, specializzazione, citta, indirizzo, provincia, attivo, creato_il,
              lat, lng, genere, titolo, dicitura_specializzazione) on public.medici to authenticated;

-- Email e telefono: l'amministratore li vede tutti, il medico solo i propri
create or replace function public.contatti_medici()
returns table (id uuid, email text, telefono text)
language sql stable security definer set search_path = public as $$
  select m.id, m.email, m.telefono
    from public.medici m
   where public.mio_ruolo() = 'admin'
      or m.id = public.mio_medico();
$$;
revoke execute on function public.contatti_medici() from public, anon;
grant execute on function public.contatti_medici() to authenticated;

-- ---------------------------------------------------------------------
-- 4) Permessi ridotti al necessario
-- ---------------------------------------------------------------------
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p')
  loop
    execute format('revoke truncate, trigger, references on public.%I from anon, authenticated', t.relname);
  end loop;
end $$;
-- lo stesso per le tabelle che verranno create in futuro
alter default privileges in schema public revoke truncate, trigger, references on tables from anon, authenticated;

-- usata solo dentro le regole di accesso e dalla funzione server: non serve richiamarla dal browser
revoke execute on function public.profilo_abilitato(uuid) from public, anon, authenticated;
grant execute on function public.profilo_abilitato(uuid) to service_role;

-- funzioni interne (trigger e conversione dei comuni): nessuna chiamata diretta dal browser
revoke execute on function public.medico_provincia() from public, anon, authenticated;
revoke execute on function public.segna_non_attivo() from public, anon, authenticated;
revoke execute on function public.provincia_comune(text) from public, anon, authenticated;
grant execute on function public.medico_provincia() to service_role;
grant execute on function public.segna_non_attivo() to service_role;
grant execute on function public.provincia_comune(text) to service_role;

-- ---------------------------------------------------------------------
-- Controllo finale (deve mostrare: limitatore presente, medici senza email per authenticated)
-- ---------------------------------------------------------------------
select
  to_regclass('public.limiti_richieste') is not null as limitatore_presente,
  has_column_privilege('authenticated', 'public.medici', 'email', 'select') as email_medici_leggibile,
  has_table_privilege('anon', 'public.prenotazioni', 'truncate') as truncate_anon,
  has_function_privilege('authenticated', 'public.profilo_abilitato(uuid)', 'execute') as profilo_abilitato_dal_browser;
