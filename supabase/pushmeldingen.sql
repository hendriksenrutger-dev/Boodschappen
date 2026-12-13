-- =====================================================================
--  Pushmeldingen voor de noodvoorraad (Boodschappen)
--
--  Volgorde:
--   1. Voer dit script uit in Supabase -> SQL Editor (in één keer).
--   2. Maak de functie aan: Edge Functions -> Deploy a new function ->
--      "Via Editor", naam: noodvoorraad-push, en plak de inhoud van
--      supabase/functions/noodvoorraad-push/index.ts. Deploy.
--      Zet daarna bij de functie (Details/Settings) "Verify JWT" UIT.
--   3. Open Boodschappen -> Noodvoorraad -> "Meldingen aanzetten",
--      en stuur een testmelding.
--
--  Vereist: beveiliging.sql van Cucina (de functie is_toegestaan()).
-- =====================================================================


-- Adressen van de telefoons die meldingen willen ---------------------------
create table if not exists public.push_abonnementen (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  user_id    uuid default auth.uid(),
  aangemaakt timestamptz default now()
);
alter table public.push_abonnementen enable row level security;
drop policy if exists push_eigen_huishouden on public.push_abonnementen;
create policy push_eigen_huishouden on public.push_abonnementen for all to authenticated
  using (public.is_toegestaan()) with check (public.is_toegestaan());

-- Sleutels (maakt de functie zelf aan) en wat er wanneer verstuurd is ------
-- RLS aan zonder regels: alleen de functie (met de service-sleutel) kan erbij.
create table if not exists public.push_sleutels (naam text primary key, waarde text not null);
alter table public.push_sleutels enable row level security;
revoke all on public.push_sleutels from anon, authenticated;

create table if not exists public.push_verzonden (sleutel text primary key, verzonden date not null);
alter table public.push_verzonden enable row level security;
revoke all on public.push_verzonden from anon, authenticated;


-- Elke ochtend controleren ---------------------------------------------------
-- 7:00 UTC = 8:00 in de winter, 9:00 in de zomer.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.unschedule('noodvoorraad-push') where exists (select 1 from cron.job where jobname = 'noodvoorraad-push');
select cron.schedule('noodvoorraad-push', '0 7 * * *', $$
  select net.http_post(
    url := 'https://kegpsbtlfnqxrwiaeovc.supabase.co/functions/v1/noodvoorraad-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', 'sb_publishable_4afcXICjvnZHcjxruVoMRA_PKFBp1hp',
      'x-cron-geheim', coalesce((select waarde from public.push_sleutels where naam = 'cron'), '')
    ),
    body := '{}'::jsonb
  );
$$);


-- Controle: hier moet één regel met noodvoorraad-push staan -----------------
select jobname, schedule, active from cron.job where jobname = 'noodvoorraad-push';


-- UITZETTEN (alleen als je geen meldingen meer wilt) ------------------------
-- select cron.unschedule('noodvoorraad-push');
-- drop table if exists public.push_abonnementen, public.push_sleutels, public.push_verzonden;
