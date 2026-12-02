-- Un solo codice per prenotazione: quello assegnato alla richiesta (es. HB-MT-001-2026-7K3P9Q) resta lo stesso
-- dalla richiesta alla conferma e al pagamento del ticket. Non si assegna più un codice "definitivo" al pagamento.
-- Se il paziente annulla la richiesta prima della conferma, la prenotazione passa ad "annullata" e il codice
-- non è più valido (resta solo nello storico e non viene mai riassegnato: il generatore evita i codici già usati).

drop trigger if exists prenotazioni_codice_definitivo on public.prenotazioni;
drop function if exists public.assegna_codice_definitivo();
drop function if exists public.codice_definitivo(public.prenotazioni);

select count(*) as trigger_rimasti
  from pg_trigger
 where tgrelid = 'public.prenotazioni'::regclass and tgname = 'prenotazioni_codice_definitivo';
