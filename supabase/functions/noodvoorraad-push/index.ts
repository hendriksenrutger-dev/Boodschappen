// Noodvoorraad-pushmeldingen voor de Boodschappen-app (Supabase Edge Function).
//
// Drie manieren om deze functie aan te roepen:
//   GET  ?sleutel=1                      → de openbare sleutel voor pushmeldingen (maakt de sleutels de eerste keer aan)
//   POST met header x-cron-geheim        → dagelijkse controle (het tijdschema uit pushmeldingen.sql)
//   POST {"test":true} + je login-token  → een testmelding naar alle aangemelde telefoons
//
// Instellen: zie supabase/pushmeldingen.sql. Zet bij deze functie "Verify JWT" UIT:
// de functie controleert zelf wie hem aanroept.

import webpush from 'npm:web-push@3.6.7';

const APP_URL = 'https://hendriksenrutger-dev.github.io/Boodschappen/';
const WAARSCHUW_DAGEN = 60;        // gewone producten: twee maanden van tevoren
const WAARSCHUW_VERVERS = 14;      // water in jerrycans: twee weken van tevoren
const KORT_RE = /gehakt|vlees|kip|vis\b|worst|spek|diepvries|vriezer|vries/i;   // zelfde als in de app
const OPNIEUW_NA_DAGEN = 7;        // dezelfde melding hooguit eens per week
const MAX_LOS = 3;                 // meer dan dit: één samenvattende melding

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-cron-geheim',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// ---------- datums (Nederlandse tijd) ----------
function vandaagNL(nu) {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(nu);
  return d; // JJJJ-MM-DD
}
const dag = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const dagenTussen = (van, tot) => Math.round((dag(tot) - dag(van)) / 864e5);
function plusMaanden(s, m) {
  const d = new Date(dag(s)); d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
}
const datumNL = s => new Date(dag(s)).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const getal = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) && n >= 0 ? n : 0; };
const tekst = n => String(Math.round(n * 100) / 100).replace('.', ',');

// ---------- status van een product (zelfde regels als in de app) ----------
function tht(x) {
  if (!x.maanden) return x.tht || '';
  return x.gevuld ? plusMaanden(x.gevuld, x.maanden) : '';
}
// Per product in te stellen (x.waarschuw, in dagen); anders 2 weken voor vlees/vis/vriezer (niet in blik), 2 maanden voor de rest
function waarschuwDagen(x) {
  if (x.maanden) return WAARSCHUW_VERVERS;
  if (x.waarschuw > 0) return x.waarschuw;
  return x.groep !== 'Blik en pot' && KORT_RE.test(x.naam || '') ? 14 : WAARSCHUW_DAGEN;
}
function status(x, vandaag) {
  const t = tht(x);
  if (t && getal(x.aantal) > 0) {
    const d = dagenTussen(vandaag, t);
    if (d < 0) return 'verlopen';
    if (d <= waarschuwDagen(x)) return 'vervangen';
  }
  return getal(x.doel) - getal(x.aantal) > 0 ? 'aanvullen' : 'compleet';
}

// Welke meldingen horen er vandaag bij deze voorraad? (verzonden = { sleutel: 'JJJJ-MM-DD' })
export function meldingenVoor(lijst, vandaag, weekdag, verzonden) {
  const recent = k => verzonden[k] && dagenTussen(verzonden[k], vandaag) < OPNIEUW_NA_DAGEN;
  const los = [];
  for (const x of lijst) {
    const s = status(x, vandaag);
    if (s !== 'vervangen' && s !== 'verlopen') continue;
    const t = tht(x), d = dagenTussen(vandaag, t);
    const soort = x.maanden ? 'verversen' : s;
    const sleutel = x.id + ':' + soort;
    if (recent(sleutel)) continue;
    let m;
    if (soort === 'verversen') m = {
      title: x.naam + ' verversen',
      body: s === 'verlopen'
        ? 'Staat er langer dan ' + x.maanden + ' maanden. Leeg, schoonmaken en opnieuw vullen.'
        : 'Gevuld op ' + datumNL(x.gevuld) + '. Over ' + d + ' dagen staat het er ' + x.maanden + ' maanden: leeg, schoonmaken en opnieuw vullen.',
      actions: [{ action: 'ververst', title: 'Vandaag ververst' }, { action: 'later', title: 'Later' }],
    };
    else if (s === 'verlopen') m = {
      title: x.naam + ' is verlopen',
      body: 'Verlopen op ' + datumNL(t) + '. Kijk of het nog goed is en zet vervanging op de lijst.',
      actions: [{ action: 'oplijst', title: 'Zet op de lijst' }, { action: 'open', title: 'Openen' }],
    };
    else m = {
      title: x.naam + ' vervangen',
      body: 'Het oudste verloopt op ' + datumNL(t) + '. Gebruik het in de keuken en koop vervanging.',
      actions: [{ action: 'oplijst', title: 'Zet op de lijst' }, { action: 'open', title: 'Openen' }],
    };
    los.push({ sleutel, melding: { ...m, tag: 'nood-' + x.id, data: { id: x.id } } });
  }
  const uit = [];
  if (los.length > MAX_LOS) {
    const namen = los.map(l => l.melding.title);
    uit.push({ sleutels: los.map(l => l.sleutel), melding: {
      title: 'Noodvoorraad: ' + los.length + ' dingen te doen',
      body: namen.slice(0, 3).join(', ') + (namen.length > 3 ? ' en meer.' : '.'),
      tag: 'nood-samenvatting', actions: [{ action: 'open', title: 'Openen' }], data: {},
    } });
  } else los.forEach(l => uit.push({ sleutels: [l.sleutel], melding: l.melding }));

  // Op zondag: wat er nog ontbreekt (kraanwater in jerrycans telt niet mee)
  if (weekdag === 0 && !recent('aanvullen')) {
    const tekort = lijst.filter(x => !x.maanden && status(x, vandaag) === 'aanvullen');
    if (tekort.length) {
      const v = tekort[0], n = getal(v.doel) - getal(v.aantal);
      uit.push({ sleutels: ['aanvullen'], melding: {
        title: 'Noodvoorraad aanvullen',
        body: tekort.length === 1
          ? 'Er ontbreekt nog ' + tekst(n) + (v.eenheid ? ' ' + v.eenheid : '') + ' ' + v.naam.toLowerCase() + '.'
          : 'Er ontbreken nog ' + tekort.length + ' producten, waaronder ' + v.naam.toLowerCase() + '.',
        tag: 'nood-aanvullen', actions: [{ action: 'alles', title: 'Alles op de lijst' }, { action: 'later', title: 'Later' }], data: {},
      } });
    }
  }
  return uit;
}

// ---------- de functie ----------
export async function verwerk(req, { url, sleutel, wp, nu = new Date(), fetchFn = fetch }) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const db = async (method, pad, body, prefer) => {
    const r = await fetchFn(url + '/rest/v1/' + pad, {
      method, headers: { apikey: sleutel, Authorization: 'Bearer ' + sleutel, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw new Error(method + ' ' + pad + ': ' + r.status + ' ' + await r.text());
    return method === 'GET' ? r.json() : null;
  };
  async function sleutels() {
    let rijen = await db('GET', 'push_sleutels?select=naam,waarde');
    let s = Object.fromEntries(rijen.map(r => [r.naam, r.waarde]));
    if (!s.vapid_publiek || !s.vapid_prive || !s.cron) {
      const k = wp.generateVAPIDKeys();
      const geheim = crypto.randomUUID() + crypto.randomUUID();
      await db('POST', 'push_sleutels?on_conflict=naam', [
        { naam: 'vapid_publiek', waarde: k.publicKey }, { naam: 'vapid_prive', waarde: k.privateKey }, { naam: 'cron', waarde: geheim },
      ], 'resolution=ignore-duplicates,return=minimal');
      rijen = await db('GET', 'push_sleutels?select=naam,waarde');
      s = Object.fromEntries(rijen.map(r => [r.naam, r.waarde]));
    }
    return s;
  }
  async function stuur(meldingen, s) {
    const abonnementen = await db('GET', 'push_abonnementen?select=endpoint,p256dh,auth');
    wp.setVapidDetails(APP_URL, s.vapid_publiek, s.vapid_prive);
    let verstuurd = 0;
    for (const a of abonnementen) {
      for (const m of meldingen) {
        try {
          await wp.sendNotification({ endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } }, JSON.stringify(m), { TTL: 60 * 60 * 12, urgency: 'normal' });
          verstuurd++;
        } catch (e) {
          if (e && (e.statusCode === 404 || e.statusCode === 410)) {   // telefoon afgemeld: adres opruimen
            await db('DELETE', 'push_abonnementen?endpoint=eq.' + encodeURIComponent(a.endpoint)).catch(() => {});
            break;
          }
        }
      }
    }
    return { telefoons: abonnementen.length, verstuurd };
  }

  try {
    const u = new URL(req.url);
    if (req.method === 'GET') {
      if (!u.searchParams.has('sleutel')) return json({ fout: 'onbekend verzoek' }, 400);
      const s = await sleutels();
      return json({ publicKey: s.vapid_publiek });
    }
    if (req.method !== 'POST') return json({ fout: 'onbekend verzoek' }, 405);
    const body = await req.json().catch(() => ({}));
    const s = await sleutels();

    // Testmelding: alleen voor iemand die is ingelogd
    if (body && body.test) {
      const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const r = token ? await fetchFn(url + '/auth/v1/user', { headers: { apikey: sleutel, Authorization: 'Bearer ' + token } }) : null;
      if (!r || !r.ok) return json({ fout: 'niet ingelogd' }, 401);
      const res = await stuur([{ title: 'Testmelding van Boodschappen', body: 'Meldingen werken. Je hoort het als er iets in je noodvoorraad te doen is.', tag: 'nood-test', actions: [{ action: 'open', title: 'Noodvoorraad openen' }], data: {} }], s);
      return json(res);
    }

    // Dagelijkse controle: alleen met het geheim uit het tijdschema
    if (req.headers.get('x-cron-geheim') !== s.cron) return json({ fout: 'geen toegang' }, 403);
    const vandaag = vandaagNL(nu);
    const weekdag = new Date(dag(vandaag)).getUTCDay();
    const inst = await db('GET', 'boodschappen_instellingen?select=waarde&sleutel=eq.noodvoorraad');
    let lijst = [];
    try { lijst = JSON.parse((inst[0] && inst[0].waarde) || '[]'); } catch { lijst = []; }
    const verzonden = Object.fromEntries((await db('GET', 'push_verzonden?select=sleutel,verzonden')).map(r => [r.sleutel, r.verzonden]));
    const te = meldingenVoor(Array.isArray(lijst) ? lijst : [], vandaag, weekdag, verzonden);
    if (!te.length) return json({ vandaag, meldingen: 0 });
    const res = await stuur(te.map(t => t.melding), s);
    if (res.verstuurd) await db('POST', 'push_verzonden?on_conflict=sleutel', te.flatMap(t => t.sleutels).map(k => ({ sleutel: k, verzonden: vandaag })), 'resolution=merge-duplicates,return=minimal');
    return json({ vandaag, meldingen: te.length, ...res });
  } catch (e) {
    return json({ fout: String(e && e.message || e) }, 500);
  }
}

if (typeof Deno !== 'undefined' && Deno.serve) {
  Deno.serve(req => verwerk(req, {
    url: Deno.env.get('SUPABASE_URL'),
    sleutel: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
    wp: webpush,
  }));
}
