/* MotoJá — Web Push no navegador (botão/estado).
   Permissão SÓ a partir de toque do usuário (ativar()). Sem suporte,
   sem chave pública no servidor ou com permissão negada, o estado é
   explicado em texto e nada quebra: a tela aberta com som/vibração
   continua sendo o caminho principal da chamada.
   iPhone: exige iOS 16.4+ e o site adicionado à Tela de Início,
   aberto pelo ícone (ver instalar.html). */
(function () {
  'use strict';

  function suportado() {
    return 'serviceWorker' in navigator && 'PushManager' in window &&
      'Notification' in window;
  }

  function ehIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function instalado() {
    return window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
  }

  function urlBase64ParaUint8(base64) {
    var padding = '='.repeat((4 - (base64.length % 4)) % 4);
    var bruto = window.atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
    var saida = new Uint8Array(bruto.length);
    for (var i = 0; i < bruto.length; i++) saida[i] = bruto.charCodeAt(i);
    return saida;
  }

  async function tokenSessao() {
    if (!window.MJ || !MJ.sb || !MJ.sb()) return null;
    var r = await MJ.sb().auth.getSession();
    return (r.data && r.data.session && r.data.session.access_token) || null;
  }

  async function chamarApi(corpo) {
    var token = await tokenSessao();
    if (!token) throw new Error('faca_login');
    var r = await fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(corpo)
    });
    var dados = await r.json().catch(function () { return {}; });
    if (!r.ok || !dados.ok) throw new Error(dados.error || 'push_falhou');
    return dados;
  }

  async function registro() {
    return navigator.serviceWorker.ready;
  }

  /* Estado atual sem pedir permissão nenhuma:
     'sem_suporte' | 'precisa_instalar' | 'negado' | 'ativo' | 'inativo' */
  async function estado() {
    if (!suportado()) return ehIOS() && !instalado() ? 'precisa_instalar' : 'sem_suporte';
    if (Notification.permission === 'denied') return 'negado';
    try {
      var reg = await registro();
      var assinatura = await reg.pushManager.getSubscription();
      return assinatura ? 'ativo' : 'inativo';
    } catch (e) { return 'inativo'; }
  }

  var TEXTOS = {
    sem_suporte: 'Este navegador não suporta notificações push. Mantenha a tela do painel aberta para receber as chamadas com som e vibração.',
    precisa_instalar: 'No iPhone, as notificações só funcionam com o MotoJá adicionado à Tela de Início. Veja como instalar e abra pelo ícone.',
    negado: 'As notificações estão bloqueadas para o MotoJá neste aparelho. Libere nas configurações do navegador/aparelho e tente de novo.',
    ativo: 'Notificações ativadas neste aparelho: a nova chamada aparece mesmo com o app em segundo plano.',
    inativo: 'Ative para receber a nova chamada mesmo com o app fechado ou em segundo plano. Sem ativar, só recebe com esta tela aberta.'
  };

  /* Liga o botão + texto de estado. O botão alterna ativar/desativar;
     quando ativo, um segundo toque desativa (com confirmação simples
     pelo próprio texto). Retorna função para atualizar o estado. */
  function ligar(botao, textoEl) {
    if (!botao) return function () {};
    async function atualizar() {
      var e = await estado();
      if (textoEl) textoEl.textContent = TEXTOS[e] || '';
      botao.disabled = e === 'sem_suporte' || e === 'precisa_instalar' || e === 'negado';
      botao.textContent = e === 'ativo'
        ? 'Notificações ativadas — tocar para desativar'
        : 'Ativar notificações neste aparelho';
      botao.dataset.pushEstado = e;
      return e;
    }
    botao.addEventListener('click', async function () {
      botao.disabled = true;
      try {
        var e = await estado();
        if (e === 'ativo') await desativar();
        else await ativar();
      } catch (err) {
        if (textoEl) {
          textoEl.textContent = err && err.message === 'push_nao_configurado'
            ? 'As notificações ainda não foram liberadas no servidor. Por enquanto, mantenha esta tela aberta.'
            : err && err.message === 'push_tabela_ausente'
              ? 'As notificações estão quase prontas no servidor. Por enquanto, mantenha esta tela aberta.'
              : 'Não foi possível mudar as notificações agora. Tente de novo.';
        }
      }
      await atualizar();
    });
    atualizar();
    return atualizar;
  }

  async function ativar() {
    if (!suportado()) throw new Error('sem_suporte');
    var permissao = await Notification.requestPermission();
    if (permissao !== 'granted') throw new Error('negado');
    var r = await fetch('/api/push');
    var dados = await r.json().catch(function () { return {}; });
    if (!r.ok || !dados.publicKey) throw new Error(dados.error || 'push_nao_configurado');
    var reg = await registro();
    var assinatura = await reg.pushManager.getSubscription();
    if (!assinatura) {
      assinatura = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ParaUint8(dados.publicKey)
      });
    }
    try {
      await chamarApi({ action: 'subscribe', subscription: assinatura.toJSON() });
    } catch (e) {
      /* Servidor recusou: desfaz a assinatura local para o estado não
         mentir "ativo" sem o servidor conhecer o aparelho. */
      await assinatura.unsubscribe().catch(function () {});
      throw e;
    }
    return assinatura;
  }

  async function desativar() {
    if (!suportado()) return;
    var reg = await registro();
    var assinatura = await reg.pushManager.getSubscription();
    if (!assinatura) return;
    var endpoint = assinatura.endpoint;
    await assinatura.unsubscribe().catch(function () {});
    await chamarApi({ action: 'unsubscribe', endpoint: endpoint })
      .catch(function () { /* local já saiu; servidor limpa no 410 */ });
  }

  async function testar() {
    return chamarApi({ action: 'test' });
  }

  window.MJPush = {
    suportado: suportado, estado: estado, ativar: ativar,
    desativar: desativar, testar: testar, ligar: ligar
  };
})();
