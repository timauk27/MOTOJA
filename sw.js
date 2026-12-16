/* MotoJá PWA — service worker.
   Regra de ouro: dado de pedido/login/dispatch NUNCA vem do cache.
   - Navegação (HTML): rede primeiro; sem rede, cache; sem cache, offline.html.
   - Estático próprio (css/js/imagens): cache primeiro, atualiza em segundo plano.
   - Banners da home NÃO baixam na instalação: entram no cache ao aparecer.
   - Supabase, /api/ e qualquer outra origem: direto na rede, sem cache.
   - Push: handlers push/notificationclick no fim do arquivo; envio em
     api/push.js, assinatura em js/push.js. Inertes até existirem as
     chaves VAPID no ambiente + migration bastidores (docs/web-push.md). */
'use strict';

var CACHE = 'motoja-pwa-v35';
var ESSENCIAL = [
  '/',
  '/index.html',
  '/offline.html',
  '/instalar.html',
  '/pedir.html',
  '/login.html',
  '/ajuda.html',
  '/manifest.json',
  '/styles.css?v=32',
  '/config.js?v=24',
  '/app.js?v=36',
  '/js/captcha.js?v=1',
  '/banners.js?v=24',
  '/mapa.js?v=22',
  '/pwa.js?v=23',
  '/cookies.js?v=24',
  '/js/monitor.js?v=2',
  '/js/push.js?v=1',
  '/api/icon?tam=192',
  '/api/icon?tam=512',
  '/api/icon?tam=maskable',
  '/assets/icons/icon-192.svg',
  '/assets/icons/icon-512.svg',
  '/assets/icons/icon-maskable-512.svg',
  '/assets/motoja-logo-escuro.svg',
  '/assets/motoja-logo-principal.svg'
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

/* ------------------------------------------------------------------ */
/* Web Push — ponta do service worker (sem segredo nenhum aqui).      */
/* Assinatura em js/push.js, envio em api/push.js (VAPID + aes128gcm  */
/* em api/_push.js). Sem VAPID_* no ambiente e sem a migration        */
/* bastidores no banco, ninguém assina e estes handlers não disparam. */
/* Contrato do payload (JSON): { title, body, url, tag }               */
/*   url: caminho do próprio site (ex.: "/motorista.html").            */
/* ------------------------------------------------------------------ */

function urlSeguraPush(url) {
  /* Só caminho interno: barra inicial única, sem esquema nem "//host". */
  if (typeof url !== 'string') return '/';
  if (url.charAt(0) !== '/' || url.charAt(1) === '/') return '/';
  return url;
}

self.addEventListener('push', function (event) {
  var dados = {};
  try {
    if (event.data) dados = event.data.json() || {};
  } catch (e) {
    try { dados = { body: event.data.text() }; } catch (e2) { dados = {}; }
  }

  var titulo = typeof dados.title === 'string' && dados.title ? dados.title : 'MotoJá';
  var opcoes = {
    body: typeof dados.body === 'string' && dados.body
      ? dados.body
      : 'Você tem uma novidade no MotoJá. Toque para abrir.',
    icon: '/api/icon?tam=192',
    badge: '/api/icon?tam=192',
    tag: typeof dados.tag === 'string' && dados.tag ? dados.tag : 'motoja',
    renotify: true,
    /* Chamada de motorista não pode passar despercebida: vibra no
       mesmo padrão do beep da tela aberta e fica até o toque
       (requireInteraction é ignorado onde não há suporte, ex. iOS). */
    vibrate: [300, 150, 300, 150, 500],
    requireInteraction: true,
    data: { url: urlSeguraPush(dados.url) }
  };

  /* iOS exige notificação visível para todo push: sempre mostrar,
     mesmo com payload vazio/quebrado. */
  event.waitUntil(self.registration.showNotification(titulo, opcoes));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var destino = urlSeguraPush(event.notification.data && event.notification.data.url);
  var urlAbsoluta = new URL(destino, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (janelas) {
        for (var i = 0; i < janelas.length; i++) {
          var janela = janelas[i];
          if (janela.url.indexOf(self.location.origin) === 0 && 'focus' in janela) {
            if ('navigate' in janela && janela.url !== urlAbsoluta) {
              return janela.navigate(urlAbsoluta)
                .then(function (j) { return (j || janela).focus(); })
                .catch(function () { return janela.focus(); });
            }
            return janela.focus();
          }
        }
        return self.clients.openWindow(urlAbsoluta);
      })
  );
});
