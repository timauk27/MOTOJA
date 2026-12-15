/* MotoJá v10 — banners.js (6 banners rotativos, fonte: public.home_banners)
   A home lê os banners ativos do banco (leitura pública só dos ativos,
   por RLS). Se a rede/banco falhar, valem os 6 padrões abaixo, na ordem
   cliente primeiro: 1 cliente (aviso), 2/3/4 cliente como funciona,
   5 empresa, 6 motorista. O admin salva no banco (só admin, RLS) e a
   home mantém cliente na frente mesmo se a ordem salva for outra. */
(function () {
  'use strict';
  var THEMES = ['azul', 'amarelo', 'branco'];
  var DEFAULTS = [
    { id: 'cliente', image: 'assets/banners/banner-3-cliente-v16.svg', audience: 'cliente', eyebrow: 'Para você, cliente',
      title: 'Peça da loja. A moto leva até você.',
      subtitle: 'Entrega e mototáxi em Entre Rios de Minas, sem criar conta: só nome, telefone e endereço.',
      ctaText: 'Pedir agora sem conta', ctaHref: 'pedir.html', theme: 'azul', active: true, order: 1 },
    { id: 'cliente-como-funciona-1', image: 'assets/banners/banner-4-como-funciona-1-v16.svg', audience: 'cliente como funciona 1/3',
      eyebrow: 'Cliente, como funciona · 1 de 3',
      title: 'Peça pelo site ou pelo WhatsApp da loja.',
      subtitle: 'Sem cadastro longo: você pede, a loja confirma e chama a moto pelo MotoJá. Para mototáxi, peça direto aqui.',
      ctaText: 'Pedir sem cadastro longo', ctaHref: 'pedir.html', theme: 'branco', active: true, order: 2 },
    { id: 'cliente-como-funciona-2', image: 'assets/banners/banner-5-como-funciona-2-v16.svg', audience: 'cliente como funciona 2/3',
      eyebrow: 'Cliente, como funciona · 2 de 3',
      title: 'Preço fechado, sem surpresa.',
      subtitle: 'R$ 10,00 até 2,5 km + R$ 2,00 por km extra. Peça sem conta.',
      ctaText: 'Ver como pedir', ctaHref: 'pedir.html', theme: 'amarelo', active: true, order: 3 },
    { id: 'cliente-como-funciona-3', image: 'assets/banners/banner-6-como-funciona-3-v16.svg', audience: 'cliente como funciona 3/3',
      eyebrow: 'Cliente, como funciona · 3 de 3',
      title: 'Acompanhe no mapa, dentro do MotoJá.',
      subtitle: 'Veja a moto a caminho sem sair do aplicativo, receba sua entrega ou chegue ao seu destino.',
      ctaText: 'Começar agora', ctaHref: 'pedir.html', theme: 'azul', active: true, order: 4 },
    { id: 'empresa', image: 'assets/banners/banner-1-empresa-v16.svg', audience: 'empresa', eyebrow: 'Para empresas e lojistas',
      title: 'Tem uma loja? A loja chama a moto.',
      subtitle: 'Seu cliente continua pedindo pelo WhatsApp da sua loja e você cria a entrega no painel do MotoJá, sem contratar entregador próprio.',
      ctaText: 'Cadastrar minha loja', ctaHref: 'https://empresas.motoja.eaclique.com.br/cadastro.html', theme: 'amarelo', active: true, order: 5 },
    { id: 'motorista', image: 'assets/banners/banner-2-motorista-v16.svg', audience: 'motorista', eyebrow: 'Para motoristas',
      title: 'Quer ganhar por corrida e entrega?',
      subtitle: 'Cadastro com conferência de documentos e requisitos legais (21 anos, 2 anos de CNH A e curso especializado). Você fica online quando quiser.',
      ctaText: 'Cadastrar como motorista', ctaHref: 'https://motorista.motoja.eaclique.com.br/cadastro-motorista.html', theme: 'branco', active: true, order: 6 }
  ];
  function clone(list) { return JSON.parse(JSON.stringify(list)); }
  function audienceLabel(slug, audience) {
    var d = DEFAULTS.filter(function (x) { return x.id === slug; })[0];
    return d ? d.audience : (audience || 'cliente');
  }
  function defaultImage(slug) {
    var d = DEFAULTS.filter(function (x) { return x.id === slug; })[0];
    return d ? d.image : '';
  }
  /* Artes padrão conhecidas: image_url antigo do banco (.jpg, .svg sem
     versão ou -v15.svg, com ou sem query) vira o wrapper v16 (WebP
     1200x675 embutido em SVG texto). URL externa, data: e caminho
     customizado fora desta lista passam intactos. */
  var KNOWN_STEMS = DEFAULTS.map(function (d) {
    return d.image.replace(/^assets\/banners\//, '').replace(/-v16\.svg$/, '');
  });
  function normalizeImage(img) {
    var m = /^assets\/banners\/(banner-\d-[a-z0-9-]+?)(?:-v15)?\.(?:jpg|svg)(?:[?#].*)?$/.exec(img || '');
    if (m && KNOWN_STEMS.indexOf(m[1]) !== -1) return 'assets/banners/' + m[1] + '-v16.svg';
    return img;
  }
  function fromRow(r) {
    var img = normalizeImage(r.image_url || defaultImage(r.slug));
    return { id: r.slug, image: img, audience: audienceLabel(r.slug, r.audience),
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
      image_url: b.image || null,
      sort_order: +b.order || 1, active: b.active !== false };
  }
  /* Cliente primeiro na home, sempre: cliente, depois empresa e
     motorista; dentro de cada público vale a ordem do admin. */
  function audienceRank(b) {
    var aud = b.id === 'empresa' ? 'empresa' : b.id === 'motorista' ? 'motorista' : 'cliente';
    return aud === 'cliente' ? 0 : aud === 'empresa' ? 1 : 2;
  }
  function activeSorted(list) {
    return (list || clone(DEFAULTS)).filter(function (b) { return b.active; })
      .slice().sort(function (a, b) {
        return audienceRank(a) - audienceRank(b) || a.order - b.order;
      });
  }
  /* Lê do banco; em qualquer falha devolve os padrões (home nunca quebra). */
  function loadRemote() {
    var c = window.MJ && MJ.sb();
    if (!c) return Promise.resolve(clone(DEFAULTS));
    var cols = 'slug,audience,eyebrow,title,subtitle,cta_text,cta_href,theme,sort_order,active';
    function query(withImage) {
      return c.from('home_banners')
        .select(withImage ? cols + ',image_url' : cols)
        .order('sort_order', { ascending: true });
    }
    return query(true).then(function (r) {
        /* Antes da migration image_url, a coluna não existe: tenta sem ela
           e usa as imagens padrão locais (home nunca quebra). */
        if (r.error) return query(false);
        return r;
      }).then(function (r) {
        if (!r || r.error || !r.data || !r.data.length) return clone(DEFAULTS);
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
      .then(function (r) {
        if (!r.error) return r;
        /* Coluna image_url ainda não criada: salva o resto sem a imagem. */
        var rows = list.map(toRow).map(function (row) { delete row.image_url; return row; });
        return c.from('home_banners').upsert(rows, { onConflict: 'slug' })
          .then(function (r2) {
            if (!r2.error) r2.imageNotSaved = true;
            return r2;
          });
      });
  }
  function resetRemote() { return saveRemote(clone(DEFAULTS)); }

  window.MJBanners = { THEMES: THEMES.slice(), DEFAULTS: clone(DEFAULTS),
    activeSorted: activeSorted, loadRemote: loadRemote, loadForAdmin: loadForAdmin,
    saveRemote: saveRemote, resetRemote: resetRemote };
})();
