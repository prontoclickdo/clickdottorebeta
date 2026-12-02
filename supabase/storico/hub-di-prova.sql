-- Hub di prova: possono ricevere prenotazioni online anche senza conto Stripe collegato,
-- per provare il percorso del paziente. Il pagamento online del ticket resta disattivato
-- finché l'hub non collega Stripe: il paziente lo paga presso l'hub, che registra l'incasso.
-- Per togliere un hub dalla prova: update public.hub set prova = false where nome = '...';

alter table public.hub add column if not exists prova boolean not null default false;

create or replace view public.hub_prenotabili as
  select id, nome, tipo, citta, indirizzo, lat, lng
    from public.hub h
   where attivo
     and (prova or (stripe_pronto and stripe_account_id is not null))
     and public.abbonamento_valido(id, null::uuid);

-- i due hub di prova: abilitati e con abbonamento attivo (senza addebiti Stripe)
update public.hub set prova = true where nome in ('Hub di prova', 'Studio Dott. Paolo Neri');

update public.abbonamenti set stato = 'active'
 where hub_id in (select id from public.hub where nome in ('Hub di prova', 'Studio Dott. Paolo Neri'));
insert into public.abbonamenti (hub_id, piano, stato)
select h.id, 'starter', 'active' from public.hub h
 where h.nome in ('Hub di prova', 'Studio Dott. Paolo Neri')
   and not exists (select 1 from public.abbonamenti a where a.hub_id = h.id);

select h.nome, h.prova, public.abbonamento_valido(h.id, null) as abbonamento,
       exists (select 1 from public.hub_prenotabili p where p.id = h.id) as prenotabile
  from public.hub h order by h.nome;
