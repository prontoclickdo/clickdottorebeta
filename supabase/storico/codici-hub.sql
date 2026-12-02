-- Codici identificativi degli hub e delle prenotazioni che prendono in carico
--   hub (struttura):            HB-<sigla provincia>-<numero>   es. HB-MT-001
--   medico che fa anche da hub: MHB-<sigla provincia>-<numero>  es. MHB-BA-001
-- Il codice è assegnato dal server alla creazione dell'hub (numero progressivo per tipo e provincia).
-- Ogni prenotazione presa in carico da un hub comincia con il suo codice: es. HB-MT-001-2026-7K3P9Q

alter table public.hub drop constraint if exists hub_codice_check;
alter table public.hub add constraint hub_codice_check
  check (codice ~ '^(HB|MHB)-[A-Z]{2}-[0-9]{3,}$' or codice ~ '^[A-Z0-9]{3,10}$');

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
  loop
    parte := '';
    for i in 1..6 loop
      parte := parte || substr(alfabeto, 1 + (get_byte(gen_random_bytes(1), 0) % 32), 1);
    end loop;
    if p_hub_codice is not null and p_hub_codice ~ '^(HB|MHB)-' then
      risultato := p_hub_codice || '-' || anno || '-' || parte;      -- hub che prende in carico la prenotazione
    elsif p_canale = 'online' then
      risultato := 'CDO-' || anno || '-' || parte;                   -- prenotazione online senza hub
    else
      risultato := 'CDH-' || p_hub_codice || '-' || anno || '-' || parte;
    end if;
    exit when not exists (select 1 from public.prenotazioni where codice = risultato);
  end loop;
  return risultato;
end;
$$;
revoke execute on function public.genera_codice(text, text) from public, anon, authenticated;

-- i due hub di prova passano al nuovo formato (le prenotazioni già fatte tengono il loro codice)
update public.hub set codice = 'HB-MT-001' where codice = 'PROVA';
update public.hub set codice = 'MHB-BA-001' where codice = 'NERI';

select nome, tipo, citta, codice from public.hub order by codice;
