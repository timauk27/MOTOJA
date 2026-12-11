/* MotoJá v8 — banners.js (banners rotativos da home, editáveis no admin)
   MODO DE TESTE: os banners editados em admin/banners.html ficam salvos
   só neste navegador, na chave localStorage "mj_banners_v8".
   A chave mudou na v8 para uma lista antiga de 3 banners (v7) não
   esconder os 6 banners atuais.
   MIGRAÇÃO FUTURA (Supabase): tabela public.home_banners
   (id, audience, eyebrow, title, subtitle, cta_text, cta_href, theme,
    active, sort_order, updated_at), leitura pública só dos ativos
   (RLS: select where active = true) e escrita só para admin
   (Supabase Auth + RLS). Aí load() troca o localStorage por um
   select ordenado por sort_order, sem mudar a home.
   Sem nada salvo (ou dado inválido/incompleto), valem os 6 banners
   padrão abaixo, nesta ordem pedida pelo Tiago:
   1) empresa/lojista, 2) motorista, 3) cliente (aviso),
   4) cliente como funciona 1/3, 5) cliente como funciona 2/3,
   6) cliente como funciona 3/3. */
(function () {
  'use strict';
  var KEY = 'mj_banners_v8';
  var THEMES = ['azul', 'amarelo', 'branco'];
  var DEFAULTS = [
    {
      id: 'empresa', audience: 'empresa', eyebrow: 'Para empresas e lojistas',
      title: 'Tem uma loja? A loja chama a moto.',
      subtitle: 'Seu cliente continua pedindo pelo WhatsApp da sua loja e você cria a entrega no painel do MotoJá, sem contratar entregador próprio.',
      ctaText: 'Cadastrar minha loja', ctaHref: 'cadastro.html',
      theme: 'amarelo', active: true, order: 1
    },
    {
      id: 'motorista', audience: 'motorista', eyebrow: 'Para motoristas',
      title: 'Quer ganhar por corrida e entrega?',
      subtitle: 'Cadastro com conferência de documentos e requisitos legais (21 anos, 2 anos de CNH A e curso especializado). Você fica online quando quiser.',
      ctaText: 'Cadastrar como motorista', ctaHref: 'cadastro-motorista.html',
      theme: 'branco', active: true, order: 2
    },
    {
      id: 'cliente', audience: 'cliente', eyebrow: 'Para você, cliente',
      title: 'Peça da loja. A moto leva até você.',
      subtitle: 'Entrega e mototáxi em Entre Rios de Minas, sem criar conta: só nome, telefone e endereço.',
      ctaText: 'Pedir agora sem conta', ctaHref: 'pedir.html',
      theme: 'azul', active: true, order: 3
    },
    {
      id: 'cliente-como-funciona-1', audience: 'cliente como funciona 1/3',
      eyebrow: 'Cliente, como funciona · 1 de 3',
      title: 'Peça pelo site ou pelo WhatsApp da loja.',
      subtitle: 'Sem cadastro longo: você pede, a loja confirma e chama a moto pelo MotoJá. Para mototáxi, peça direto aqui.',
      ctaText: 'Pedir sem cadastro longo', ctaHref: 'pedir.html',
      theme: 'branco', active: true, order: 4
    },
    {
      id: 'cliente-como-funciona-2', audience: 'cliente como funciona 2/3',
      eyebrow: 'Cliente, como funciona · 2 de 3',
      title: 'Preço fechado, sem surpresa.',
      subtitle: 'R$ 10,00 até 2,5 km + R$ 2,00 por km extra. Pagamento por Pix ou cartão, sem dinheiro.',
      ctaText: 'Ver como pedir', ctaHref: 'pedir.html',
      theme: 'amarelo', active: true, order: 5
    },
    {
      id: 'cliente-como-funciona-3', audience: 'cliente como funciona 3/3',
      eyebrow: 'Cliente, como funciona · 3 de 3',
      title: 'Acompanhe no mapa, dentro do MotoJá.',
      subtitle: 'Veja a moto a caminho sem sair do aplicativo, receba sua entrega ou chegue ao seu destino.',
      ctaText: 'Começar agora', ctaHref: 'pedir.html',
      theme: 'azul', active: true, order: 6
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
  function isComplete(list) {
    if (!Array.isArray(list) || list.length !== DEFAULTS.length) return false;
    var ids = list.map(function (b) { return b && b.id; });
    return DEFAULTS.every(function (d) { return ids.indexOf(d.id) !== -1; });
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return clone(DEFAULTS);
      var parsed = JSON.parse(raw);
      /* Lista antiga/incompleta não pode esconder banners: volta ao padrão de 6. */
      if (!isComplete(parsed)) return clone(DEFAULTS);
      var byId = {};
      parsed.forEach(function (b) { byId[b.id] = b; });
      return DEFAULTS.map(function (d, i) { return clean(byId[d.id], i); });
    } catch (e) { return clone(DEFAULTS); }
  }
  function save(list) {
    var cleanList = isComplete(list)
      ? DEFAULTS.map(function (d, i) {
          var found = list.filter(function (b) { return b && b.id === d.id; })[0];
          return clean(found, i);
        })
      : clone(DEFAULTS);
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
