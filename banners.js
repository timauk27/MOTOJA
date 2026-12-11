/* MotoJá v7 — banners.js (banners rotativos da home, editáveis no admin)
   MODO DE TESTE: os banners editados em admin/banners.html ficam salvos
   só neste navegador, na chave localStorage "mj_banners".
   MIGRAÇÃO FUTURA (Supabase): criar tabela public.home_banners
   (id, audience, eyebrow, title, subtitle, cta_text, cta_href, theme,
    active, sort_order, updated_at), leitura pública só dos ativos
   (RLS: select where active = true) e escrita só para admin
   (Supabase Auth + RLS). Aí load() troca o localStorage por um
   select ordenado por sort_order, sem mudar a home.
   Sem nada salvo (ou dado inválido), valem os 3 banners padrão abaixo:
   1) cliente (prioridade, entrada rápida sem conta),
   2) empresa/lojista, 3) motorista. */
(function () {
  'use strict';
  var KEY = 'mj_banners';
  var THEMES = ['azul', 'amarelo', 'branco'];
  var DEFAULTS = [
    {
      id: 'cliente', audience: 'cliente', eyebrow: 'Para você, cliente',
      title: 'Peça da loja. A moto leva até você.',
      subtitle: 'Entrega e mototáxi em Entre Rios de Minas, sem criar conta: só nome, telefone e endereço. R$ 10,00 até 2,5 km + R$ 2,00/km extra, Pix ou cartão.',
      ctaText: 'Pedir agora sem conta', ctaHref: 'pedir.html',
      theme: 'azul', active: true, order: 1
    },
    {
      id: 'empresa', audience: 'empresa', eyebrow: 'Para empresas e lojistas',
      title: 'Tem uma loja? A loja chama a moto.',
      subtitle: 'Seu cliente continua pedindo pelo WhatsApp da sua loja e você cria a entrega no painel do MotoJá, sem contratar entregador próprio.',
      ctaText: 'Cadastrar minha loja', ctaHref: 'cadastro.html',
      theme: 'amarelo', active: true, order: 2
    },
    {
      id: 'motorista', audience: 'motorista', eyebrow: 'Para motoristas',
      title: 'Quer ganhar por corrida e entrega?',
      subtitle: 'Cadastro com conferência de documentos e requisitos legais (21 anos, 2 anos de CNH A e curso especializado). Você fica online quando quiser.',
      ctaText: 'Cadastrar como motorista', ctaHref: 'cadastro-motorista.html',
      theme: 'branco', active: true, order: 3
    }
  ];
  function clone(list) { return JSON.parse(JSON.stringify(list)); }
  function clean(b, i) {
    if (!b || typeof b !== 'object') return null;
    var d = DEFAULTS[i] || DEFAULTS[0];
    return {
      id: String(b.id || d.id),
      audience: String(b.audience || d.audience),
      eyebrow: String(b.eyebrow == null ? d.eyebrow : b.eyebrow),
      title: String(b.title == null ? d.title : b.title),
      subtitle: String(b.subtitle == null ? d.subtitle : b.subtitle),
      ctaText: String(b.ctaText == null ? d.ctaText : b.ctaText),
      ctaHref: String(b.ctaHref == null ? d.ctaHref : b.ctaHref),
      theme: THEMES.indexOf(b.theme) !== -1 ? b.theme : d.theme,
      active: b.active !== false,
      order: isFinite(+b.order) ? +b.order : d.order
    };
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return clone(DEFAULTS);
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed) || !parsed.length) return clone(DEFAULTS);
      var list = parsed.map(clean).filter(Boolean);
      return list.length ? list : clone(DEFAULTS);
    } catch (e) { return clone(DEFAULTS); }
  }
  function save(list) {
    var cleanList = (list || []).map(clean).filter(Boolean);
    try { localStorage.setItem(KEY, JSON.stringify(cleanList)); } catch (e) {}
    return cleanList;
  }
  function reset() {
    try { localStorage.removeItem(KEY); } catch (e) {}
    return clone(DEFAULTS);
  }
  function activeSorted(list) {
    return (list || load()).filter(function (b) { return b.active; })
      .slice().sort(function (a, b) { return a.order - b.order; });
  }
  window.MJBanners = {
    KEY: KEY, THEMES: THEMES.slice(), DEFAULTS: clone(DEFAULTS),
    load: load, save: save, reset: reset, activeSorted: activeSorted
  };
})();
