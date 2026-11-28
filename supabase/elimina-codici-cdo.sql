-- Fine dei vecchi codici di prenotazione CDO- (online senza hub) e CDH- (hub con il vecchio codice):
-- ogni prenotazione ha ora un hub e il suo codice comincia con quello dell'hub (HB-… o MHB-…).

-- 1) eliminate le vecchie prenotazioni di prova con i codici CDO- e CDH-
delete from public.prenotazioni where codice like 'CDO-%' or codice like 'CDH-%';

-- 2) il generatore accetta solo il codice di un hub (HB-… o MHB-…)
create or replace function public.genera_codice(p_canale text, p_hub_codice text)
returns text
language plpgsql
set search_path = public, extensions
as $$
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
$$;
revoke execute on function public.genera_codice(text, text) from public, anon, authenticated;

-- 3) anche gli hub hanno solo codici nel nuovo formato
alter table public.hub drop constraint if exists hub_codice_check;
alter table public.hub add constraint hub_codice_check check (codice ~ '^(HB|MHB)-[A-Z]{2}-[0-9]{3,}$');

select count(*) filter (where codice like 'CDO-%' or codice like 'CDH-%') as vecchie_rimaste, count(*) as prenotazioni_totali
  from public.prenotazioni;
