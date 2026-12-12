/* MotoJá PWA — service worker.
   Regra de ouro: dado de pedido/login/dispatch NUNCA vem do cache.
   - Navegação (HTML): rede primeiro; sem rede, cache; sem cache, offline.html.
   - Estático próprio (css/js/imagens): cache primeiro, atualiza em segundo plano.
   - Supabase, /api/ e qualquer outra origem: direto na rede, sem cache. */
'use strict';

var CACHE = 'motoja-pwa-v20';
var ESSENCIAL = [
  '/',
  '/index.html',
  '/offline.html',
  '/instalar.html',
  '/pedir.html',
  '/login.html',
  '/ajuda.html',
  '/manifest.json',
  '/styles.css?v=19',
  '/config.js?v=19',
  '/app.js?v=19',
  '/banners.js?v=19',
  '/mapa.js?v=19',
  '/pwa.js?v=19',
  '/api/icon?tam=192',
  '/api/icon?tam=512',
  '/api/icon?tam=maskable',
  '/assets/icons/icon-192.svg',
  '/assets/icons/icon-512.svg',
  '/assets/icons/icon-maskable-512.svg',
  '/assets/motoja-logo-escuro.svg',
  '/assets/motoja-logo-principal.svg',
  '/assets/banners/banner-1-empresa-v15.svg',
  '/assets/banners/banner-2-motorista-v15.svg',
  '/assets/banners/banner-3-cliente-v15.svg',
  '/assets/banners/banner-4-como-funciona-1-v15.svg',
  '/assets/banners/banner-5-como-funciona-2-v15.svg',
  '/assets/banners/banner-6-como-funciona-3-v15.svg'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) {
        return Promise.allSettled(ESSENCIAL.map(function (url) {
          return cache.add(url);
        }));
      })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== CACHE; })
          .map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (e) { return; }

  /* Banco, autenticação e API: sempre rede, nunca cache. */
  if (url.origin !== self.location.origin || url.pathname.indexOf('/api/') === 0) return;

  /* Páginas: rede primeiro (login, dispatch e preços sempre atuais). */
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') !== -1) {
    event.respondWith(
      fetch(req)
        .then(function (resp) {
          if (resp && resp.ok) {
            var copia = resp.clone();
            caches.open(CACHE).then(function (c) { c.put(req, copia); });
          }
          return resp;
        })
        .catch(function () {
          return caches.match(req, { ignoreSearch: true })
            .then(function (hit) { return hit || caches.match('/offline.html'); });
        })
    );
    return;
  }

  /* Estático próprio: cache primeiro, revalida em segundo plano. */
  event.respondWith(
    caches.match(req, { ignoreSearch: false }).then(function (hit) {
      var rede = fetch(req).then(function (resp) {
        if (resp && resp.ok) {
          var copia = resp.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copia); });
        }
        return resp;
      }).catch(function () { return hit; });
      return hit || rede;
    })
  );
});
