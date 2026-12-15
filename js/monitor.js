/* MotoJá — monitoramento próprio, sem cookie e sem terceiros.
   - Analytics (funil page_view/pedido_inicio/pedido_criado): SÓ envia
     com a escolha "aceito" salva pelo banner de cookies
     (mj_cookies_escolha). Sem aceite — ou com "recusado" — nada de
     analytics sai do aparelho.
   - Erros técnicos mínimos (mensagem limpa, página, linha): podem
     enviar sem aceite, porque são o mínimo para consertar o site e
     não carregam dado pessoal (sem nome, telefone, e-mail, token,
     query string nem stack).
   - Nenhum cookie é criado. Com aceite, um id de sessão aleatório
     fica no sessionStorage (some ao fechar a aba) só para ligar as
     etapas do funil na mesma visita.
   Quem quiser marcar etapa do funil de outra tela dispara:
     window.dispatchEvent(new CustomEvent('mj:pedido_inicio', {detail:{tipo:'entrega'}}))
     window.dispatchEvent(new CustomEvent('mj:pedido_criado', {detail:{tipo:'mototaxi'}}))
   Só "tipo" (mototaxi/entrega/entrega-loja) é aproveitado; o resto do
   detail é ignorado de propósito. */
(function () {
  'use strict';

  var CHAVE_ESCOLHA = 'mj_cookies_escolha';
  var CHAVE_SESSAO = 'mj_monitor_sessao';
  var VALIDADE_MS = 365 * 24 * 60 * 60 * 1000;
  var TIPOS = ['mototaxi', 'entrega', 'entrega-loja'];

  function consentido() {
    try {
      var dados = JSON.parse(localStorage.getItem(CHAVE_ESCOLHA) || 'null');
      return !!dados && dados.escolha === 'aceito' &&
        !!dados.quando && (Date.now() - dados.quando) <= VALIDADE_MS;
    } catch (e) { return false; }
  }

  function sessaoId() {
    try {
      var id = sessionStorage.getItem(CHAVE_SESSAO);
      if (!id) {
        id = (window.crypto && crypto.randomUUID)
          ? crypto.randomUUID()
          : 's-' + Date.now().toString(36) + '-' +
            Math.random().toString(36).slice(2, 12);
        sessionStorage.setItem(CHAVE_SESSAO, id);
      }
      return id;
    } catch (e) { return null; }
  }

  /* Só o caminho, sem query/fragmento (query pode carregar token). */
  function caminhoLimpo(url) {
    try {
      var u = new URL(url, window.location.origin);
      return u.pathname.slice(0, 200);
    } catch (e) { return null; }
  }

  function enviar(corpo) {
    try {
      var texto = JSON.stringify(corpo);
      if (navigator.sendBeacon &&
          navigator.sendBeacon('/api/monitor',
            new Blob([texto], { type: 'application/json' }))) return;
      fetch('/api/monitor', {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: texto
      }).catch(function () {});
    } catch (e) { /* monitoramento nunca quebra a página */ }
  }

  function evento(nome, props) {
    if (!consentido()) return false;
    var limpos = {};
    if (props && TIPOS.indexOf(props.tipo) !== -1) limpos.tipo = props.tipo;
    enviar({
      kind: 'analytics', event: nome,
      path: caminhoLimpo(window.location.href),
      referrer_path: document.referrer ? caminhoLimpo(document.referrer) : null,
      session_id: sessaoId(),
      props: limpos
    });
    return true;
  }

  /* ---- Funil ---- */
  var pageViewEnviado = false;
  function pageView() {
    if (pageViewEnviado) return;
    if (evento('page_view')) pageViewEnviado = true;
  }

  /* Clique em link para pedir = começo do pedido (pedido_inicio). */
  document.addEventListener('click', function (e) {
    var alvo = e.target && e.target.closest
      ? e.target.closest('a[href*="pedir.html"], [data-mj-pedido-inicio]') : null;
    if (alvo) evento('pedido_inicio');
    /* Aceitou os cookies agora: a visita passa a contar no funil. */
    if (e.target && e.target.closest && e.target.closest('.mj-cookies-aceitar')) {
      setTimeout(pageView, 0);
    }
  }, true);

  window.addEventListener('mj:pedido_inicio', function (e) {
    evento('pedido_inicio', e && e.detail);
  });
  window.addEventListener('mj:pedido_criado', function (e) {
    evento('pedido_criado', e && e.detail);
  });

  /* ---- Erros técnicos mínimos (sem PII) ---- */
  var errosEnviados = 0;
  var errosVistos = {};
  function limparMensagem(msg) {
    return String(msg || 'erro')
      .replace(/https?:\/\/[^\s'")]+/g, function (u) { return caminhoLimpo(u) || '[url]'; })
      .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
      .replace(/\b[0-9a-f]{16,}\b/gi, '[token]')
      .replace(/\b\d{8,}\b/g, '[numero]')
      .slice(0, 300);
  }
  function erroTecnico(mensagem, fonte, linha, coluna) {
    if (errosEnviados >= 5) return;
    var limpa = limparMensagem(mensagem);
    var chave = limpa + '|' + (linha || '');
    if (errosVistos[chave]) return;
    errosVistos[chave] = true;
    errosEnviados += 1;
    enviar({
      kind: 'erro', message: limpa,
      path: caminhoLimpo(window.location.href),
      source_path: fonte ? caminhoLimpo(fonte) : null,
      line: typeof linha === 'number' ? linha : null,
      col: typeof coluna === 'number' ? coluna : null
    });
  }
  window.addEventListener('error', function (e) {
    erroTecnico(e.message, e.filename, e.lineno, e.colno);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var razao = e.reason;
    erroTecnico(razao && razao.message ? razao.message : String(razao || 'rejeicao'));
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', pageView);
  } else {
    pageView();
  }

  window.MJMonitor = { evento: evento, consentido: consentido };
})();
