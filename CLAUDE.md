# Boodschappen

Boodschappenlijst en noodvoorraad, als installeerbare webapp (PWA). Eén bestand: `index.html` (gewone JavaScript, geen bouwstap), plus `sw.js` (service worker) en `manifest.json`. Gepubliceerd via GitHub Pages op `hendriksenrutger-dev.github.io/Boodschappen/`. Wat op `main` komt, staat na ongeveer een halve minuut live.

## Werkwijze
- Antwoord en schrijf in het Nederlands. Teksten in de app zijn Nederlands, kort en gewoon.
- De gebruiker werkt vooral op een Android-telefoon. Controleer wijzigingen op een smal scherm (390 px breed).
- Kleine, afgebakende pull requests. Maak alleen een pull request als erom gevraagd wordt en voeg pas samen na uitdrukkelijk akkoord ("merge"). Volg daarna de publicatie (Actions).
- Geen force-push, geen geschiedenis herschrijven.
- Test in de browser (Playwright) met een nagebootste Supabase-REST. Laat zien wat je test en wat je niet kon testen (bijvoorbeeld echte pushmeldingen op de telefoon).
- Zet geen persoonlijke gegevens of werkgegevens in code, commits, pull requests of uitleg.

## Gedeelde omgeving (belangrijk)
- Alle apps van de gebruiker (Boodschappen, Cucina/`recepten`, `energie`, `fitnessapp`) staan op hetzelfde adres en delen dus `localStorage` en Cache Storage.
- Wis nooit `localStorage` in zijn geheel en verwijder alleen caches met de eigen prefix (zie `PREFIX` in `sw.js`).
- Inlogsessie: `localStorage`-sleutel `cucina_session`, gedeeld met Cucina. Database: Supabase, met rijbeveiliging (RLS) via `public.is_toegestaan()`.
- Instellingen staan in de tabel `boodschappen_instellingen` (`sleutel`, `waarde`). Schrijven via `wijzig({tabel: T.inst, soort: 'upsert', rij: {sleutel, waarde}})`. Cucina bewaart daar ook `cucina_vandaag`; pas sleutels van andere apps niet aan.
- Escape alle gebruikersinvoer bij weergave (`esc()`), tegen XSS.

## Service worker
- Netwerk eerst, met de bewaarde versie bij een time-out of foutpagina. Verhoog `CACHE` in `sw.js` alleen als het cachegedrag zelf verandert.
- Handelt ook `push` en `notificationclick` af.

## Noodvoorraad
- Opslag: sleutel `noodvoorraad` (JSON-lijst), `noodvoorraad_versie` (nummer), `noodvoorraad_categorieen` (totalen).
- Product: `{id, groep, naam, doel, eenheid, aantal, tht, notitie, partijen:[{tht,n}], maanden?, gevuld?, codes:{ean:per}, inhoud?, waarschuw?}`. `partijen` houdt per houdbaarheidsdatum het aantal bij; `tht` is de oudste. `waarschuw` is de waarschuwingstermijn in dagen.
- Startlijst: `NV_START`. Een bestaande lijst van de gebruiker verandert niet vanzelf. Wil je de startlijst voor bestaande gebruikers bijwerken, verhoog dan `NV_START_VERSIE` en schrijf een kleine, eenmalige bijwerking in `nvStartBijwerken()`.
  - Die bijwerking mag alleen aanpassen wat je bedoelt, en alleen als er nog de oude waarde staat. Aantallen, nodig, datums, codes en eigen aanpassingen van de gebruiker blijven staan.
- Categorieën met een totaal (Groenten, Peulvruchten): producten daarin hebben `doel` 0 en het totaal staat bij de categorie.
- Waarschuwingstermijn: zie `nvWaarschuwDagen()`. Standaard 2 maanden, 2 weken voor vlees, vis en vriezerproducten (niet in blik) en voor water in jerrycans.
- Jerrycans zijn van 10 liter. Het aantal vakjes op de printversie volgt daaruit (`nvVakjes`).

## Pushmeldingen
- Client: `pushAan`, `pushUit`, `pushHerstel` in `index.html`. De app onthoudt lokaal dat meldingen aan moeten staan (`boodschappen_push_aan`) en meldt de telefoon bij het openen weer aan als het abonnement is verdwenen. Bewust uitzetten blijft uit.
- Server: Edge Function `supabase/functions/noodvoorraad-push/index.ts` (`web-push`), dagelijks aangeroepen door pg_cron. Tabellen: `push_abonnementen`, `push_sleutels`, `push_verzonden`. Instellen met `supabase/pushmeldingen.sql`.
- **De Edge Function wordt niet door GitHub Pages gepubliceerd.** Na een wijziging in dat bestand moet de gebruiker de code zelf opnieuw plakken en publiceren in Supabase (Edge Functions, `noodvoorraad-push`, Code, Deploy). Zeg dat er altijd bij. De regels voor de termijnen (`waarschuwDagen`) staan zowel in de app als in deze functie en moeten gelijk blijven.
- Dezelfde melding komt hooguit eens per 7 dagen.
