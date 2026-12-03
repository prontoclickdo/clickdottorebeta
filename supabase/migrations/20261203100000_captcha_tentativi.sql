-- Click Dottore - limite di tentativi per la verifica anti-robot (captcha)
-- Al massimo 3 risposte sbagliate per connessione; alla terza la verifica si sospende per 2 ore,
-- poi si riparte con altri 3 tentativi. Una risposta giusta azzera il conteggio.
-- La connessione è identificata solo da un'impronta (HMAC) dell'indirizzo IP, mai dall'IP in chiaro.
-- Rieseguibile senza danni.

create table if not exists public.captcha_tentativi (
  chiave        text primary key,
  errori        integer not null default 0,
  primo_errore  timestamptz,
  bloccato_fino timestamptz
);
create index if not exists captcha_tentativi_pulizia_idx
  on public.captcha_tentativi ((coalesce(bloccato_fino, primo_errore)));
alter table public.captcha_tentativi enable row level security;
revoke all on public.captcha_tentativi from public, anon, authenticated;

-- Se la connessione è sospesa restituisce fino a quando, altrimenti null
create or replace function public.captcha_bloccato(p_chiave text)
returns timestamptz
language sql stable security definer set search_path = public as $$
  select t.bloccato_fino from public.captcha_tentativi t
   where t.chiave = left(p_chiave, 200) and t.bloccato_fino > now();
$$;

-- Registra una risposta sbagliata. Restituisce { errori, rimasti, bloccato_fino }.
-- Gli errori valgono per p_secondi dal primo: dopo, il conteggio riparte da zero.
create or replace function public.captcha_errore(p_chiave text, p_max integer, p_secondi integer)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  k text := left(p_chiave, 200);
  durata interval := make_interval(secs => greatest(p_secondi, 60));
  r public.captcha_tentativi;
begin
  insert into public.captcha_tentativi as t (chiave, errori, primo_errore, bloccato_fino)
  values (k, 1, now(), null)
  on conflict (chiave) do update set
    errori = case
               when t.bloccato_fino > now() then t.errori
               when t.bloccato_fino is not null or t.primo_errore is null or t.primo_errore <= now() - durata then 1
               else t.errori + 1 end,
    primo_errore = case
               when t.bloccato_fino > now() then t.primo_errore
               when t.bloccato_fino is not null or t.primo_errore is null or t.primo_errore <= now() - durata then now()
               else t.primo_errore end,
    bloccato_fino = case when t.bloccato_fino > now() then t.bloccato_fino else null end
  returning t.* into r;

  if r.bloccato_fino is null and r.errori >= p_max then
    update public.captcha_tentativi t
       set bloccato_fino = now() + durata
     where t.chiave = k
    returning t.* into r;
  end if;

  -- righe vecchie (più di un giorno dopo la fine del blocco o il primo errore)
  delete from public.captcha_tentativi t
   where coalesce(t.bloccato_fino, t.primo_errore) < now() - interval '1 day';

  return jsonb_build_object(
    'errori', r.errori,
    'rimasti', case when r.bloccato_fino > now() then 0 else greatest(p_max - r.errori, 0) end,
    'bloccato_fino', case when r.bloccato_fino > now() then r.bloccato_fino end);
end;
$$;

-- Risposta giusta: azzera il conteggio (non tocca un blocco ancora in corso)
create or replace function public.captcha_superato(p_chiave text)
returns void
language sql security definer set search_path = public as $$
  delete from public.captcha_tentativi t
   where t.chiave = left(p_chiave, 200) and (t.bloccato_fino is null or t.bloccato_fino <= now());
$$;

revoke execute on function public.captcha_bloccato(text) from public, anon, authenticated;
revoke execute on function public.captcha_errore(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.captcha_superato(text) from public, anon, authenticated;
grant execute on function public.captcha_bloccato(text) to service_role;
grant execute on function public.captcha_errore(text, integer, integer) to service_role;
grant execute on function public.captcha_superato(text) to service_role;

-- Controllo finale: deve restituire true, false
select
  has_function_privilege('service_role', 'public.captcha_errore(text, integer, integer)', 'execute') as servizio_ok,
  has_function_privilege('anon', 'public.captcha_errore(text, integer, integer)', 'execute') as anonimo_puo;
