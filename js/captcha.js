/* MotoJá — Cloudflare Turnstile nas telas de autenticação.
   O token é de uso único: quem chama MJCaptcha.require() deve passar o
   token nas options do Supabase Auth (captchaToken) e chamar
   MJCaptcha.reset() depois da tentativa, dê certo ou errado.
   A secret key NÃO fica aqui: ela vive só no painel do Supabase.
   Sem widget carregado, require() barra o envio com aviso claro —
   melhor travar na tela do que mandar sem token e o Auth recusar. */
(function () {
  'use strict';
  var CFG = window.MOTOJA_CONFIG || {};
  var SITE_KEY = CFG.TURNSTILE_SITE_KEY || '';
  var widgets = []; /* {el, statusEl, widgetId, token} */
  var carregando = false;
  var carregou = false;

  function status(w, texto) {
    if (w.statusEl) w.statusEl.textContent = texto;
  }
  function falha(w) {
    status(w, 'A verificação de segurança não carregou. Confira a internet e toque em tentar de novo.');
    if (!w.statusEl || w.statusEl.querySelector('button')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-line btn-sm';
    btn.textContent = 'Tentar de novo';
    btn.style.marginLeft = '8px';
    btn.addEventListener('click', function () { carregar(true); });
    w.statusEl.appendChild(btn);
  }
  function renderizar() {
    if (!window.turnstile) return;
    carregou = true;
    widgets.forEach(function (w) {
      if (w.widgetId != null || !w.el.isConnected) return;
      try {
        w.widgetId = window.turnstile.render(w.el, {
          sitekey: SITE_KEY,
          theme: 'light',
          language: 'pt-BR',
          action: w.el.getAttribute('data-action') || 'auth',
          callback: function (token) { w.token = token; status(w, 'Verificação de segurança concluída.'); },
          'expired-callback': function () { w.token = null; status(w, 'A verificação expirou. Aguarde ela renovar para continuar.'); },
          'error-callback': function () { w.token = null; falha(w); }
        });
        status(w, 'Verificação de segurança: aguarde concluir para continuar.');
      } catch (e) { falha(w); }
    });
  }
  function carregar(forcar) {
    if (carregou) { renderizar(); return; }
    if (carregando && !forcar) return;
    if (!SITE_KEY) { widgets.forEach(falha); return; }
    carregando = true;
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.defer = true;
    var timer = setTimeout(function () {
      if (!carregou) { carregando = false; widgets.forEach(falha); }
    }, 10000);
    s.onload = function () { clearTimeout(timer); carregando = false; renderizar(); };
    s.onerror = function () { clearTimeout(timer); carregando = false; widgets.forEach(falha); };
    document.head.appendChild(s);
  }
  function iniciar() {
    var els = document.querySelectorAll('.mj-turnstile');
    if (!els.length) return;
    Array.prototype.forEach.call(els, function (el) {
      var wrap = el.parentElement;
      widgets.push({
        el: el,
        statusEl: wrap ? wrap.querySelector('.mj-turnstile-status') : null,
        widgetId: null,
        token: null
      });
    });
    carregar(false);
  }
  function token() {
    for (var i = 0; i < widgets.length; i++) {
      if (widgets[i].token) return widgets[i].token;
    }
    return null;
  }
  function require() {
    var t = token();
    if (t) return t;
    var msg = carregou
      ? 'Aguarde a verificação de segurança concluir e tente de novo.'
      : 'A verificação de segurança ainda não carregou. Confira a internet, aguarde alguns segundos e tente de novo.';
    if (window.MJ && MJ.toast) MJ.toast(msg);
    if (!carregou) carregar(true);
    return null;
  }
  function reset() {
    widgets.forEach(function (w) {
      w.token = null;
      if (w.widgetId != null && window.turnstile) {
        try { window.turnstile.reset(w.widgetId); } catch (e) { /* widget já removido */ }
        status(w, 'Verificação de segurança: aguarde concluir para continuar.');
      }
    });
  }

  /* Monta widget em elemento criado depois (ex.: ficha do admin). */
  function mount(el) {
    if (!el) return;
    var wrap = el.parentElement;
    widgets.push({ el: el,
      statusEl: wrap ? wrap.querySelector('.mj-turnstile-status') : null,
      widgetId: null, token: null });
    carregar(false); renderizar();
  }
  window.MJCaptcha = { token: token, require: require, reset: reset, mount: mount };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})();
