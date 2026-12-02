-- Aggiornamento in tempo reale dell'area riservata: le modifiche alla tabella delle prenotazioni vengono
-- trasmesse (Supabase Realtime) ai medici e agli hub collegati, sempre nel rispetto delle regole di accesso (RLS):
-- ciascuno riceve solo le prenotazioni che può già vedere nel proprio elenco.

alter publication supabase_realtime add table public.prenotazioni;

select schemaname, tablename from pg_publication_tables where pubname = 'supabase_realtime';
