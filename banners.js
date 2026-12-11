/* MotoJá v9 — banners.js (6 banners rotativos, fonte: public.home_banners)
   A home lê os banners ativos do banco (leitura pública só dos ativos,
   por RLS). Se a rede/banco falhar, valem os 6 padrões abaixo, na ordem
   pedida pelo Tiago: 1 empresa, 2 motorista, 3 cliente (aviso),
   4/5/6 cliente como funciona. O admin salva no banco (só admin, RLS). */
(function () {
  'use strict';
  var THEMES = ['azul', 'amarelo', 'branco'];
  var DEFAULTS = [
    { id: 'empresa', audience: 'empresa', eyebrow: 'Para empresas e lojistas',
      title: 'Tem uma loja? A loja chama a moto.',
      subtitle: 'Seu cliente continua pedindo pelo WhatsApp da sua loja e você cria a entrega no painel do MotoJá, sem contratar entregador próprio.',
      ctaText: 'Cadastrar minha loja', ctaHref: 'cadastro.html', theme: 'amarelo', active: true, order: 1 },
    { id: 'motorista', audience: 'motorista', eyebrow: 'Para motoristas',
      title: 'Quer ganhar por corrida e entrega?',
      subtitle: 'Cadastro com conferência de documentos e requisitos legais (21 anos, 2 anos de CNH A e curso especializado). Você fica online quando quiser.',
      ctaText: 'Cadastrar como motorista', ctaHref: 'cadastro-motorista.html', theme: 'branco', active: true, order: 2 },
    { id: 'cliente', audience: 'cliente', eyebrow: 'Para você, cliente',
      title: 'Peça da loja. A moto leva até você.',
      subtitle: 'Entrega e mototáxi em Entre Rios de Minas, sem criar conta: só nome, telefone e endereço.',
      ctaText: 'Pedir agora sem conta', ctaHref: 'pedir.html', theme: 'azul', active: true, order: 3 },
    { id: 'cliente-como-funciona-1', audience: 'cliente como funciona 1/3',
      eyebrow: 'Cliente, como funciona · 1 de 3',
      title: 'Peça pelo site ou pelo WhatsApp da loja.',
      subtitle: 'Sem cadastro longo: você pede, a loja confirma e chama a moto pelo MotoJá. Para mototáxi, peça direto aqui.',
      ctaText: 'Pedir sem cadastro longo', ctaHref: 'pedir.html', theme: 'branco', active: true, order: 4 },
    { id: 'cliente-como-funciona-2', audience: 'cliente como funciona 2/3',
      eyebrow: 'Cliente, como funciona · 2 de 3',
      title: 'Preço fechado, sem surpresa.',
      subtitle: 'R$ 10,00 até 2,5 km + R$ 2,00 por km extra. Pagamento por Pix ou cartão, sem dinheiro.',
      ctaText: 'Ver como pedir', ctaHref: 'pedir.html', theme: 'amarelo', active: true, order: 5 },
    { id: 'cliente-como-funciona-3', audience: 'cliente como funciona 3/3',
      eyebrow: 'Cliente, como funciona · 3 de 3',
      title: 'Acompanhe no mapa, dentro do MotoJá.',
      subtitle: 'Veja a moto a caminho sem sair do aplicativo, receba sua entrega ou chegue ao seu destino.',
      ctaText: 'Começar agora', ctaHref: 'pedir.html', theme: 'azul', active: true, order: 6 }
  ];
  function clone(list) { return JSON.parse(JSON.stringify(list)); }
  function audienceLabel(slug, audience) {
    var d = DEFAULTS.filter(function (x) { return x.id === slug; })[0];
    return d ? d.audience : (audience || 'cliente');
  }
  function fromRow(r) {
    return { id: r.slug, audience: audienceLabel(r.slug, r.audience),
      eyebrow: r.eyebrow || '', title: r.title || '', subtitle: r.subtitle || '',
      ctaText: r.cta_text || '', ctaHref: r.cta_href || 'pedir.html',
      theme: THEMES.indexOf(r.theme) !== -1 ? r.theme : 'azul',
      active: r.active !== false, order: +r.sort_order || 1 };
  }
  function toRow(b) {
    /* No banco, audience aceita só cliente/empresa/motorista. */
    var aud = b.id === 'empresa' ? 'empresa' : b.id === 'motorista' ? 'motorista' : 'cliente';
    return { slug: b.id, audience: aud, eyebrow: b.eyebrow || '', title: b.title,
      subtitle: b.subtitle || '', cta_text: b.ctaText, cta_href: b.ctaHref,
      theme: THEMES.indexOf(b.theme) !== -1 ? b.theme : 'azul',
      sort_order: +b.order || 1, active: b.active !== false };
  }
  function activeSorted(list) {
    return (list || clone(DEFAULTS)).filter(function (b) { return b.active; })
      .slice().sort(function (a, b) { return a.order - b.order; });
  }
  /* Lê do banco; em qualquer falha devolve os padrões (home nunca quebra). */
  function loadRemote() {
    var c = window.MJ && MJ.sb();
    if (!c) return Promise.resolve(clone(DEFAULTS));
    return c.from('home_banners')
      .select('slug,audience,eyebrow,title,subtitle,cta_text,cta_href,theme,sort_order,active')
      .order('sort_order', { ascending: true })
      .then(function (r) {
        if (r.error || !r.data || !r.data.length) return clone(DEFAULTS);
        return r.data.map(fromRow);
      }).catch(function () { return clone(DEFAULTS); });
  }
  /* Admin: completa com os padrões os slugs que faltarem no banco. */
  function loadForAdmin() {
    return loadRemote().then(function (list) {
      return DEFAULTS.map(function (d) {
        return list.filter(function (b) { return b.id === d.id; })[0] || clone([d])[0];
      });
    });
  }
  function saveRemote(list) {
    var c = window.MJ && MJ.sb();
    if (!c) return Promise.resolve({ error: { message: 'Conexão com o banco não carregou.' } });
    return c.from('home_banners').upsert(list.map(toRow), { onConflict: 'slug' })
      .then(function (r) { return r; });
  }
  function resetRemote() { return saveRemote(clone(DEFAULTS)); }

  window.MJBanners = { THEMES: THEMES.slice(), DEFAULTS: clone(DEFAULTS),
    activeSorted: activeSorted, loadRemote: loadRemote, loadForAdmin: loadForAdmin,
    saveRemote: saveRemote, resetRemote: resetRemote };
})();
