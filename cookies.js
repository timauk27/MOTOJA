/* MotoJá — banner de cookies (LGPD).
   Só armazenamento essencial: sessão de login e a própria escolha
   deste banner. Token de acompanhamento não é guardado no aparelho.
   Sem cookies de publicidade ou rastreamento de terceiros.
   Aceitar/recusar guarda a escolha por 12 meses e não bloqueia o uso. */
(function () {
  'use strict';
  var CHAVE = 'mj_cookies_escolha';
  var VALIDADE_MS = 365 * 24 * 60 * 60 * 1000;

  function escolhaSalva() {
    try {
      var bruto = localStorage.getItem(CHAVE);
      if (!bruto) return null;
      var dados = JSON.parse(bruto);
      if (!dados || (dados.escolha !== 'aceito' && dados.escolha !== 'recusado')) return null;
      if (!dados.quando || (Date.now() - dados.quando) > VALIDADE_MS) return null;
      return dados.escolha;
    } catch (e) { return null; }
  }

  function guardar(escolha) {
    try {
      localStorage.setItem(CHAVE, JSON.stringify({ escolha: escolha, quando: Date.now() }));
    } catch (e) { /* sem armazenamento, o banner só fecha nesta visita */ }
  }

  function mostrar() {
    if (document.getElementById('mjCookies')) return;
    var base = /\/admin\//.test(window.location.pathname) ? '../' : '';
    var barra = document.createElement('div');
    barra.id = 'mjCookies';
    barra.className = 'mj-cookies';
    barra.setAttribute('role', 'region');
    barra.setAttribute('aria-label', 'Aviso de cookies');
    barra.innerHTML =
      '<p>Usamos só o armazenamento essencial pro site funcionar (login e acompanhamento do pedido), sem publicidade. ' +
      'Veja a <a href="' + base + 'privacidade.html">Política de Privacidade</a>.</p>' +
      '<div class="mj-cookies-acoes">' +
      '<button type="button" class="mj-cookies-recusar">Recusar</button>' +
      '<button type="button" class="mj-cookies-aceitar">Aceitar</button>' +
      '</div>';
    document.body.appendChild(barra);
    barra.querySelector('.mj-cookies-aceitar').addEventListener('click', function () {
      guardar('aceito'); barra.remove();
    });
    barra.querySelector('.mj-cookies-recusar').addEventListener('click', function () {
      guardar('recusado'); barra.remove();
    });
  }

  /* Permite rever a escolha: link "Cookies" no rodapé chama isto. */
  window.MJCookies = {
    rever: function () {
      try { localStorage.removeItem(CHAVE); } catch (e) {}
      mostrar();
    }
  };

  document.addEventListener('click', function (e) {
    var link = e.target.closest ? e.target.closest('[data-mj-cookies]') : null;
    if (!link) return;
    e.preventDefault();
    window.MJCookies.rever();
  });

  if (!escolhaSalva()) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mostrar);
    } else {
      mostrar();
    }
  }
})();
