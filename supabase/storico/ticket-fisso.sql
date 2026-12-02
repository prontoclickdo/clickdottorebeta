-- =====================================================================
-- Click Dottore - ticket di prenotazione fisso (28/11/2026)
-- Il ticket non è più il 10% della tariffa: è un importo fisso, uguale per
-- ogni prestazione (10,00 €). Modificabile dall'area riservata dell'amministratore
-- (Impostazioni → Ticket di prenotazione). Le prenotazioni già registrate mantengono
-- l'importo salvato al momento della richiesta (colonna quota_cents).
-- =====================================================================
insert into public.impostazioni (chiave, valore) values ('ticket_cents', '1000')
on conflict (chiave) do update set valore = excluded.valore;

-- la vecchia percentuale non è più usata
delete from public.impostazioni where chiave = 'ticket_percento';

select chiave, valore from public.impostazioni where chiave in ('ticket_cents', 'ticket_percento');
