-- Le visite confermate e ormai passate (anche se il medico non le ha segnate come svolte)
-- vengono rese anonime 24 mesi dopo la data della visita, come indicato nell'informativa privacy.
create or replace function public.pulizia_dati() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n_richieste int; n_anonime int; n_registro int; n_candidature int;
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

  return jsonb_build_object('richieste_cancellate', n_richieste, 'prenotazioni_anonimizzate', n_anonime,
                            'registro_cancellato', n_registro, 'candidature_cancellate', n_candidature);
end;
$$;
revoke execute on function public.pulizia_dati() from public, anon, authenticated;
