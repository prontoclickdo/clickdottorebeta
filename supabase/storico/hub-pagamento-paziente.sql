-- Dati dell'hub per il pagamento del ticket, letti dal paziente nella sua area:
-- dove pagare di persona e se l'hub accetta il pagamento online (Stripe collegato).
-- Restituisce qualcosa solo per le prenotazioni del paziente che ha fatto l'accesso.

create or replace function public.hub_per_pagamento(p_prenotazione uuid)
returns table (nome text, indirizzo text, citta text, telefono text, pagamento_online boolean)
language sql stable security definer set search_path = public as $$
  select h.nome, h.indirizzo, h.citta, h.telefono,
         coalesce(h.stripe_pronto, false) and h.stripe_account_id is not null
    from public.prenotazioni p
    join public.hub h on h.id = p.hub_id
   where p.id = p_prenotazione
     and p.paziente_id = auth.uid()
$$;

revoke all on function public.hub_per_pagamento(uuid) from public, anon;
grant execute on function public.hub_per_pagamento(uuid) to authenticated;
