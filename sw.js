// Boodschappen service worker
// - De app zelf (index.html): altijd eerst het netwerk, zodat je de nieuwste versie krijgt.
//   Geen antwoord binnen 3 seconden (slecht bereik in de winkel) of een foutpagina? Dan de bewaarde versie.
// - Overige bestanden (iconen, lettertypen, bibliotheken): uit de cache, op de achtergrond ververst.
// - Ruimt alleen eigen caches op (voorvoegsel 'boodschappen-'), nooit die van Cucina of andere apps.
// Je hoeft dit bestand NIET aan te passen bij een nieuwe versie van index.html.

const PREFIX = 'boodschappen-';
const CACHE = PREFIX + 'v2';
const APP = new URL('index.html', self.registration.scope).href;
const VOORAF = ['index.html', 'manifest.json', 'icon-192.png', 'icon-512.png'];
const EXTERN = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(VOORAF)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const namen = await caches.keys();
    await Promise.all(namen.filter(n => n.startsWith(PREFIX) && n !== CACHE).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

function metTijdslimiet(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(r => { clearTimeout(t); resolve(r); }, err => { clearTimeout(t); reject(err); });
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('supabase.co')) return;               // data nooit cachen

  const binnenApp = url.origin === self.location.origin && url.href.startsWith(self.registration.scope);
  const isPagina = req.mode === 'navigate' || (binnenApp && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')));

  // manifest.json altijd vers van het netwerk (anders ziet Chrome een oud manifest)
  if (binnenApp && url.pathname.endsWith('/manifest.json')) {
    e.respondWith(fetch(req, { cache: 'no-store' }).catch(() => caches.match(req)));
    return;
  }

  if (isPagina && binnenApp) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const netwerk = fetch(APP, { cache: 'no-store' }).then(res => {
        if (res.ok) cache.put(APP, res.clone());
        return res;
      });
      try {
        const res = await metTijdslimiet(netwerk, 3000);
        if (res.ok) return res;
        // Foutpagina van de server (bijv. een storing bij GitHub Pages): liever de bewaarde app
        return (await cache.match(APP)) || res;
      } catch {
        const bewaard = await cache.match(APP);
        if (bewaard) return bewaard;
        return netwerk;                                            // nog niets bewaard: gewoon wachten
      }
    })());
    return;
  }

  if (binnenApp || EXTERN.includes(url.hostname)) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const bewaard = await cache.match(req);
      const vers = fetch(req).then(res => {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      }).catch(() => bewaard);
      return bewaard || vers;
    })());
  }
});

// ---------- Pushmeldingen (noodvoorraad) ----------
// De melding komt van de functie noodvoorraad-push in Supabase.
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { title: 'Boodschappen', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Boodschappen', {
    body: m.body || '',
    tag: m.tag || 'boodschappen',
    icon: new URL('icon-192.png', self.registration.scope).href,
    data: m.data || {},
    actions: Array.isArray(m.actions) ? m.actions.slice(0, 2) : [],
  }));
});

// Tik op de melding of een knop: open de app (of de al geopende app) met de gekozen actie
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const actie = e.action || 'open';
  if (actie === 'later') return;
  const d = e.notification.data || {};
  const url = new URL('./', self.registration.scope);
  url.searchParams.set('nood', actie);
  if (d.id) url.searchParams.set('id', d.id);
  e.waitUntil((async () => {
    const vensters = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = vensters.find(w => w.url.startsWith(self.registration.scope));
    if (app) { try { await app.navigate(url.href); } catch {} return app.focus(); }
    return self.clients.openWindow(url.href);
  })());
});
