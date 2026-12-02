-- 1) Modalità di pagamento del ticket accettate da ogni hub (scelte dall'hub nella scheda Incassi dell'area riservata)
--    online   = carta online (Stripe), valida solo quando il conto Stripe dell'hub è pronto
--    pos      = carta o bancomat allo sportello
--    contanti = contanti allo sportello
--    bonifico = bonifico istantaneo all'hub
alter table public.hub add column if not exists metodi_pagamento text[] not null default array['online', 'pos', 'contanti'];
alter table public.hub drop constraint if exists hub_metodi_pagamento_check;
alter table public.hub add constraint hub_metodi_pagamento_check
  check (cardinality(metodi_pagamento) >= 1 and metodi_pagamento <@ array['online', 'pos', 'contanti', 'bonifico']);

-- dati dell'hub per il pagamento, letti dal paziente nella sua area (solo per le sue prenotazioni)
drop function if exists public.hub_per_pagamento(uuid);
create function public.hub_per_pagamento(p_prenotazione uuid)
returns table (nome text, indirizzo text, citta text, telefono text, pagamento_online boolean, metodi_pagamento text[])
language sql stable security definer set search_path = public as $$
  select h.nome, h.indirizzo, h.citta, h.telefono,
         coalesce(h.stripe_pronto, false) and h.stripe_account_id is not null and 'online' = any(h.metodi_pagamento),
         h.metodi_pagamento
    from public.prenotazioni p
    join public.hub h on h.id = p.hub_id
   where p.id = p_prenotazione
     and p.paziente_id = auth.uid()
$$;
revoke all on function public.hub_per_pagamento(uuid) from public, anon;
grant execute on function public.hub_per_pagamento(uuid) to authenticated;

-- 2) Impostazioni: chiunque legge solo i valori pubblici (importi); il resto (es. email per le candidature) solo l'amministratore
drop policy if exists "impostazioni leggibili" on public.impostazioni;
create policy "impostazioni leggibili" on public.impostazioni for select to anon, authenticated
  using (chiave in ('ticket_cents', 'quota_cents', 'abbonamento_starter_cents', 'abbonamento_plus_cents', 'abbonamento_premium_cents'));
drop policy if exists "impostazioni dell'amministratore" on public.impostazioni;
create policy "impostazioni dell'amministratore" on public.impostazioni for select to authenticated
  using (public.mio_ruolo() = 'admin');

select nome, metodi_pagamento from public.hub order by nome;
