-- Codice definitivo della prenotazione (assegnato al pagamento del ticket) con la stessa nomenclatura
-- di quello provvisorio: <codice hub>-<anno>-<6 caratteri>, es. HB-MT-001-2026-7K3P9Q o MHB-BA-001-2026-T2K5A4.
-- Il codice provvisorio resta salvato in codice_richiesta.

create or replace function public.codice_definitivo(p prenotazioni)
returns text
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
declare
  alfabeto constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  hub_cod text;
  parte text;
  risultato text;
  i int;
  anno text := to_char(now() at time zone 'Europe/Rome', 'YYYY');
begin
  select h.codice into hub_cod from public.hub h where h.id = p.hub_id;
  if hub_cod is null then
    raise exception 'Prenotazione senza hub: impossibile assegnare il codice definitivo';
  end if;
  loop
    parte := '';
    for i in 1..6 loop
      parte := parte || substr(alfabeto, 1 + (get_byte(gen_random_bytes(1), 0) % 32), 1);
    end loop;
    risultato := hub_cod || '-' || anno || '-' || parte;
    exit when risultato is distinct from p.codice
          and not exists (select 1 from public.prenotazioni where codice = risultato);
  end loop;
  return risultato;
end;
$function$;

create or replace function public.assegna_codice_definitivo()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  -- già definitivo: il provvisorio è stato spostato in codice_richiesta (le transizioni sotto avvengono una sola volta)
  if tg_op = 'UPDATE' and old.codice_richiesta is not null then
    return new;
  end if;
  if (new.pagata_il is not null and (tg_op = 'INSERT' or old.pagata_il is null))
     or (coalesce(new.quota_cents, 0) = 0 and new.stato = 'confermata'
         and (tg_op = 'INSERT' or old.stato is distinct from 'confermata')) then
    if tg_op = 'UPDATE' then new.codice_richiesta := old.codice; end if;
    new.codice := public.codice_definitivo(new);
  end if;
  return new;
end;
$function$;
