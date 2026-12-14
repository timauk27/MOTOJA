/* MotoJá PWA: registra o service worker e oferece a instalação.
   Não interfere em login, pedidos nem dispatch. */
(function () {
  'use strict';

  if ('serviceWorker' in navigator && location.hostname !== 'admin.motoja.eaclique.com.br') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () { /* site segue normal */ });
    });
  }

  var promptGuardado = null;

  function jaInstalado() {
    return window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
  }

  function mostrarBotao() {
    var secao = document.getElementById('instalarApp');
    var btn = document.getElementById('installAppBtn');
    if (jaInstalado()) {
      if (secao) secao.hidden = true;
      return;
    }
    if (secao) secao.hidden = false;
    if (btn && promptGuardado) btn.hidden = false;
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    promptGuardado = e;
    mostrarBotao();
  });

  window.addEventListener('appinstalled', function () {
    promptGuardado = null;
    var secao = document.getElementById('instalarApp');
    if (secao) secao.hidden = true;
  });

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('[data-mj-reload]').forEach(function (el) {
      el.addEventListener('click', function () { window.location.reload(); });
    });
    mostrarBotao();
    var btn = document.getElementById('installAppBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      if (!promptGuardado) {
        window.location.href = 'instalar.html';
        return;
      }
      promptGuardado.prompt();
      promptGuardado.userChoice.then(function () { promptGuardado = null; mostrarBotao(); });
    });
  });
})();
