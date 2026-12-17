/* MotoJá v9 — app.js (banco real: Supabase projeto_motoja)
   Sessão, perfil, pedidos, lojas, motoristas e banners vêm do banco,
   protegidos por RLS. Nada de dado salvo só neste navegador como fonte
   principal: no navegador ficam apenas o token de acompanhamento do
   pedido guest (documentado em pedir.html) e a sessão do Supabase Auth
   (gerenciada pela biblioteca oficial).
   A chave usada é a publishable/anon (config.js); service_role nunca
   entra no navegador. */
(function () {
  'use strict';
  var CFG = window.MOTOJA_CONFIG || {};
  var PR = (CFG.PRICING || {});
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var brl = function (n) { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(+n || 0); };
  var num = function (s) { return parseFloat(String(s == null ? '' : s).trim().replace(',', '.')); };
  var tt; function toast(m) { var t = $('#toast'); if (!t) { console.log(m); return; } t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(function () { t.classList.remove('on'); }, 4200); }
  function errMsg(error, fallback) {
    if (!error) return fallback || 'Algo deu errado. Tente de novo.';
    return error.message || error.error_description || fallback || 'Algo deu errado. Tente de novo.';
  }

  /* ---------- Cliente Supabase único ---------- */
  var client = null;
  function sb() {
    if (client) return client;
    if (!window.supabase || !CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) return null;
    client = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
    return client;
  }
  function supabaseReady() { return !!sb(); }
  var ADMIN_HOST = 'admin.motoja.eaclique.com.br';
  var EMPRESAS_HOST = 'empresas.motoja.eaclique.com.br';
  var MOTORISTA_HOST = 'motorista.motoja.eaclique.com.br';
  var PUBLIC_ORIGIN = 'https://motoja.eaclique.com.br';
  var EMPRESAS_ORIGIN = 'https://' + EMPRESAS_HOST;
  var MOTORISTA_ORIGIN = 'https://' + MOTORISTA_HOST;
  function isAdminHost() { return location.hostname === ADMIN_HOST; }
  function isEmpresasHost() { return location.hostname === EMPRESAS_HOST; }
  function isMotoristaHost() { return location.hostname === MOTORISTA_HOST; }
  function basePath() { return (!isAdminHost() && location.pathname.indexOf('/admin/') !== -1) ? '../' : ''; }

  /* ---------- Preço: estimativa na tela; quem manda é o servidor ---------- */
  function priceFor(km) {
    if (!(km > 0)) return null;
    var base = PR.basePrice || 10, baseKm = PR.baseKm || 2.5, extra = PR.perKmExtra == null ? 2 : PR.perKmExtra;
    var total = km <= baseKm ? base : Math.round((base + (km - baseKm) * extra) * 100) / 100;
    var driver = Math.round(total * ((PR.driverShare || 7.8) / base) * 100) / 100;
    return { total: total, driver: driver, company: Math.round((total - driver) * 100) / 100,
             counterAllowed: km > (PR.counterOfferAboveKm || 10) };
  }

  /* ---------- Status reais do banco ---------- */
  var STATUS = {
    created: ['Criado', 'pending'], waiting_driver: ['Aguardando motorista', 'pending'],
    requested: ['Solicitado', 'pending'], accepted: ['Aceito', 'transit'],
    preparing: ['Preparando', 'transit'], picked_up: ['Coletado', 'transit'],
    on_way: ['A caminho', 'transit'], in_progress: ['Em andamento', 'transit'],
    delivered: ['Entregue', 'delivered'], completed: ['Concluído', 'delivered'],
    cancelled: ['Cancelado', 'cancelled'], failed: ['Falhou', 'cancelled'],
    pending: ['Pendente', 'pending'], approved: ['Aprovado', 'approved'],
    incomplete: ['Incompleto', 'pending'], ready: ['Pronto pra conferir', 'pending'], expired: ['Expirado', 'blocked'],
    rejected: ['Rejeitado', 'blocked'], suspended: ['Bloqueado', 'blocked']
  };
  function statusBadge(s) { var v = STATUS[s] || [s || '—', 'pending']; return '<span class="badge ' + v[1] + '">' + esc(v[0]) + '</span>'; }
  function payBadge(p) {
    if (p === 'paid') return '<span class="badge paid">Pago</span>';
    if (p === 'failed' || p === 'cancelled' || p === 'refunded') return '<span class="badge cancelled">' + esc(p === 'refunded' ? 'Estornado' : p === 'failed' ? 'Falhou' : 'Cancelado') + '</span>';
    return '<span class="badge waiting">Aguardando pagamento</span>';
  }
  function when(t) {
    var ms = typeof t === 'number' ? t : Date.parse(t);
    if (!isFinite(ms)) return '—';
    var m = Math.round((Date.now() - ms) / 60000);
    return m < 1 ? 'agora' : m < 60 ? 'há ' + m + ' min' : m < 1440 ? 'há ' + Math.round(m / 60) + ' h' : new Date(ms).toLocaleDateString('pt-BR');
  }
  function shortId(id) { return id ? '#' + String(id).slice(0, 8) : '—'; }


  /* ---------- Barreira do cadastro de motorista (caminho 1) ----------
     Mesma régua na tela do cadastro, na fila do admin e no alerta:
     incompleto não entra na fila de aprovação. O servidor repete a
     conferência na migration-gestao-motoristas-2026-12-14.sql. */
  function soDigitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }
  function telefoneValido(v) {
    var d = soDigitos(v);
    if (d.length === 13 && d.slice(0, 2) === '55') d = d.slice(2);
    if (d.length === 12 && d.slice(0, 2) === '55') d = d.slice(2);
    if (d.length !== 10 && d.length !== 11) return false;
    var ddd = +d.slice(0, 2);
    if (ddd < 11 || ddd > 99) return false;
    if (d.length === 11 && d[2] !== '9') return false;
    if (/^(\d)\1+$/.test(d.slice(2))) return false;
    return true;
  }
  function telefoneE164(v) {
    var d = soDigitos(v);
    if ((d.length === 12 || d.length === 13) && d.slice(0, 2) === '55') return '+' + d;
    return '+55' + d;
  }
  function cpfValido(v) {
    var d = soDigitos(v);
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    for (var t = 9; t <= 10; t++) {
      var soma = 0;
      for (var i = 0; i < t; i++) soma += +d[i] * (t + 1 - i);
      var dig = (soma * 10) % 11; if (dig === 10) dig = 0;
      if (dig !== +d[t]) return false;
    }
    return true;
  }
  function placaValida(v) {
    var p = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return /^[A-Z]{3}[0-9]{4}$/.test(p) || /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/.test(p);
  }
  function cnhValida(v) { var d = soDigitos(v); return d.length >= 9 && d.length <= 11; }
  function anosDesde(data, hoje) {
    if (!data) return null;
    var d = new Date(data + 'T12:00:00'); if (isNaN(d)) return null;
    var h = hoje || new Date();
    var anos = h.getFullYear() - d.getFullYear();
    var m = h.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && h.getDate() < d.getDate())) anos--;
    return anos;
  }
  var DOCS_MOTORISTA = [
    ['photo', 'foto do rosto'], ['cnh', 'foto da CNH'],
    ['course_certificate', 'comprovante do curso especializado'],
    ['vehicle_document', 'documento da moto (CRLV)']
  ];
  /* d = linha de drivers, docs = driver_documents, tel = profiles.phone.
     Devolve a lista do que falta; vazia = pronto pra conferir. */
  function driverMissing(d, docs, tel) {
    d = d || {}; var falta = [];
    if (!telefoneValido(tel)) falta.push('telefone/WhatsApp válido com DDD');
    if (d.phone_verified_at === null) falta.push('telefone confirmado por código SMS');
    var idade = anosDesde(d.birth_date);
    if (idade === null || idade < 21) falta.push('21 anos completos');
    if (['A', 'AB'].indexOf(String(d.cnh_category || '').toUpperCase()) === -1) falta.push('CNH categoria A');
    var anosA = anosDesde(d.cnh_category_a_since);
    if (anosA === null || anosA < 2) falta.push('CNH categoria A há pelo menos 2 anos');
    if (!d.cnh_ear) falta.push('EAR na CNH');
    if (!d.specialized_course_completed) falta.push('curso especializado');
    if (!d.reflective_vest) falta.push('colete refletivo');
    if (!d.vehicle_rental_category) falta.push('moto categoria aluguel com inspeção em dia');
    if (!cpfValido(d.cpf)) falta.push('CPF válido');
    if (!cnhValida(d.cnh_number)) falta.push('número da CNH válido');
    if (!placaValida(d.plate)) falta.push('placa válida');
    if (d.service_mode !== undefined && d.service_mode !== null &&
        ['entregador', 'mototaxi', 'ambos'].indexOf(d.service_mode) === -1)
      falta.push('modalidade (entregador, mototaxista ou os dois)');
    var enviados = {};
    (docs || []).forEach(function (x) { if (x.status !== 'rejected') enviados[x.doc_type] = true; });
    DOCS_MOTORISTA.forEach(function (par) {
      if (!enviados[par[0]]) falta.push(par[1]);
    });
    return falta;
  }
  /* Fila do admin: só 'pronto' acende alerta. Incompleto parado há
     mais de 15 dias sai das filas ('expirado'), sem apagar nada. */
  function driverQueue(d, docs, tel) {
    if (!d) return 'incompleto';
    if (d.status === 'approved') return 'aprovado';
    if (d.status === 'suspended') return 'bloqueado';
    if (d.status === 'rejected') return 'recusado';
    var falta = driverMissing(d, docs, tel);
    if (!falta.length) return 'pronto';
    var ref = Date.parse(d.updated_at || d.created_at || '');
    if (isFinite(ref) && Date.now() - ref > 15 * 24 * 3600 * 1000) return 'expirado';
    return 'incompleto';
  }
  function driverWelcomeMessage(nome) {
    var primeiro = String(nome || '').trim().split(/\s+/)[0] || 'motorista';
    return 'Olá, ' + primeiro + '! Bem-vindo(a) ao MotoJá 🚀\n'
      + 'Seu cadastro de motorista foi aprovado. Entre no painel em '
      + 'https://motorista.motoja.eaclique.com.br/ , fique online e '
      + 'receba chamadas de entrega em Entre Rios de Minas.\n'
      + 'Qualquer dúvida, responda esta mensagem. Boa estrada!';
  }

  /* Prazo-alvo da conferência do cadastro completo. É meta operacional
     do piloto, não promessa de aprovação: documento ilegível ou dado
     divergente volta para correção e o prazo recomeça do reenvio. */
  var DRIVER_REVIEW_BUSINESS_DAYS = 2;
  function driverReviewDeadline(from) {
    var d = from ? new Date(from) : new Date();
    if (isNaN(d)) return null;
    var added = 0;
    while (added < DRIVER_REVIEW_BUSINESS_DAYS) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() !== 0 && d.getDay() !== 6) added++;
    }
    return d;
  }

  /* Chave Pix do repasse: só registro para acerto manual futuro.
     Não há gateway nem transferência automática nesta etapa. O
     servidor repete a validação e exige titular igual ao cadastro;
     chave CPF precisa ser o CPF do próprio motorista. */
  function pixKeyNormalize(type, key) {
    var k = String(key || '').trim();
    if (type === 'cpf') return soDigitos(k);
    if (type === 'phone') return telefoneE164(k);
    if (type === 'email' || type === 'random') return k.toLowerCase();
    return k;
  }
  function pixKeyValidate(type, key, driverCpf) {
    var k = pixKeyNormalize(type, key);
    if (type === 'cpf') {
      if (!cpfValido(k)) return { ok: false, error: 'CPF da chave Pix inválido.' };
      if (driverCpf && soDigitos(driverCpf) !== k) {
        return { ok: false, error: 'A chave CPF precisa ser o seu CPF cadastrado.' };
      }
    } else if (type === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(k) || k.length > 254) {
        return { ok: false, error: 'E-mail da chave Pix inválido.' };
      }
    } else if (type === 'phone') {
      if (!telefoneValido(k)) return { ok: false, error: 'Telefone da chave Pix inválido. Use DDD + número.' };
    } else if (type === 'random') {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(k)) {
        return { ok: false, error: 'Chave aleatória Pix inválida. Cole o código completo do banco.' };
      }
    } else {
      return { ok: false, error: 'Escolha o tipo da chave Pix.' };
    }
    return { ok: true, key: k };
  }
  function pixKeyMask(type, key) {
    var k = pixKeyNormalize(type, key);
    if (!k) return '—';
    if (type === 'cpf') return '***.***.***-' + k.slice(-2);
    if (type === 'phone') return '+55 (**) *****-' + k.slice(-4);
    if (type === 'email') {
      var parts = k.split('@');
      return (parts[0].slice(0, 2) || '*') + '***@' + (parts[1] || '***');
    }
    if (type === 'random') return k.slice(0, 8) + '-****-****-****-********' + k.slice(-4);
    return '***' + k.slice(-4);
  }

  /* ---------- Sessão real + perfil/papel ---------- */
  var profileCache = null;
  function currentUser() {
    var c = sb(); if (!c) return Promise.resolve(null);
    return c.auth.getSession().then(function (r) {
      return (r.data && r.data.session && r.data.session.user) || null;
    }).catch(function () { return null; });
  }
  function currentProfile(force) {
    if (profileCache && !force) return Promise.resolve(profileCache);
    return currentUser().then(function (user) {
      if (!user) return null;
      return sb().from('profiles')
        .select('id,email,full_name,phone,role,is_active,admin_level,admin_role,admin_permissions,blocked_reason,blocked_at,last_activity_at')
        .eq('id', user.id).maybeSingle().then(function (r) {
          if (r.error) return sb().from('profiles').select('id,email,full_name,phone,role,is_active')
            .eq('id', user.id).maybeSingle();
          return r;
        }).then(function (r) {
          if (r.error || !r.data) return { user: user, profile: null, role: null,
            nome: (user.user_metadata && user.user_metadata.full_name) || user.email || 'Conta MotoJá',
            email: user.email || '' };
          profileCache = { user: user, profile: r.data, role: r.data.role,
            nome: r.data.full_name || user.email || 'Conta MotoJá', email: r.data.email || user.email || '' };
          return profileCache;
        });
    });
  }
  /* Guard assíncrono: sem sessão vai para o login (com retorno);
     admin só entra com profiles.role = 'admin' (RLS reforça no banco). */
  function guard(role) {
    return currentProfile().then(function (s) {
      if (!s || !s.user) {
        var next = encodeURIComponent(location.pathname.split('/').pop() + location.search);
        location.href = basePath() + 'login.html?next=' + next;
        return null;
      }
      if (role === 'admin' && s.role !== 'admin') {
        toast('Esta área é só do administrador do MotoJá.');
        location.href = isEmpresasHost() ? 'dashboard.html' : EMPRESAS_ORIGIN + '/dashboard.html';
        return null;
      }
      return s;
    });
  }

  /* ---------- Escalabilidade de poder no admin (2026-12-14) ----------
     Admin TOTAL: só quem tem admin_level 'total' explícito no banco.
     Padrão seguro: admin_level vazio/null/desconhecido (inclusive
     antes da migration, quando a coluna nem existe) é LIMITADO,
     nunca total. Só o total cria admin e mexe em permissão. Admin
     LIMITADO tem cargo (operador, suporte, financeiro, assistente;
     sem cargo cai em assistente) e permissão ver/mexer por aba.
     A trava de verdade é o servidor (migration-usuarios-niveis);
     aqui o menu some e o acesso direto é barrado na tela. */
  var ADMIN_AREAS = [
    ['agora', 'Agora', 'agora.html'],
    ['motoristas', 'Motoristas', 'motoristas.html'],
    ['entregas', 'Entregas', 'entregas.html'],
    ['financeiro', 'Financeiro', 'financeiro.html'],
    ['banners', 'Banners da home', 'banners.html'],
    ['lojas', 'Lojas', 'lojas.html'],
    ['ocorrencias', 'Ocorrências', 'ocorrencias.html'],
    ['relatorios', 'Relatórios', 'relatorios.html'],
    ['usuarios', 'Usuários', 'usuarios.html']
  ];
  var ADMIN_CARGOS = {
    operador: { rotulo: 'Operador', descricao: 'Entregas e motoristas: aprova cadastro e fala com motorista. Sem financeiro nem usuários.',
      permissoes: { agora: 'mexer', motoristas: 'mexer', entregas: 'mexer', financeiro: 'nenhum', banners: 'nenhum', lojas: 'mexer', ocorrencias: 'mexer', relatorios: 'ver', usuarios: 'nenhum' } },
    suporte: { rotulo: 'Suporte', descricao: 'Pedidos e contato para atender. Não aprova, não bloqueia, não vê dinheiro.',
      permissoes: { agora: 'ver', motoristas: 'ver', entregas: 'ver', financeiro: 'nenhum', banners: 'nenhum', lojas: 'ver', ocorrencias: 'mexer', relatorios: 'nenhum', usuarios: 'nenhum' } },
    financeiro: { rotulo: 'Financeiro', descricao: 'Repasses e extrato. Não mexe em cadastro nem usuário.',
      permissoes: { agora: 'ver', motoristas: 'nenhum', entregas: 'ver', financeiro: 'mexer', banners: 'nenhum', lojas: 'nenhum', ocorrencias: 'ver', relatorios: 'mexer', usuarios: 'nenhum' } },
    assistente: { rotulo: 'Assistente', descricao: 'Permissão montada pelo admin total, aba por aba: ver ou mexer.',
      permissoes: { agora: 'ver', motoristas: 'ver', entregas: 'ver', financeiro: 'nenhum', banners: 'ver', lojas: 'ver', ocorrencias: 'ver', relatorios: 'ver', usuarios: 'nenhum' } }
  };
  function adminTotal(profile) {
    /* Padrão seguro: só 'total' explícito é total. Qualquer outro
       valor (vazio, null, 'limitado', desconhecido) é limitado. */
    return !!(profile && profile.role === 'admin' &&
      profile.admin_level === 'total');
  }
  function adminPermissions(profile) {
    var out = {};
    ADMIN_AREAS.forEach(function (a) { out[a[0]] = 'nenhum'; });
    if (!profile || profile.role !== 'admin' || profile.is_active === false) return out;
    if (adminTotal(profile)) {
      ADMIN_AREAS.forEach(function (a) { out[a[0]] = 'mexer'; });
      out.documentos = 'mexer';
      out.metricas = 'ver';
      return out;
    }
    var base = (ADMIN_CARGOS[profile.admin_role] || ADMIN_CARGOS.assistente).permissoes;
    var custom = profile.admin_permissions || {};
    ADMIN_AREAS.forEach(function (a) {
      var v = custom[a[0]] || base[a[0]] || 'nenhum';
      out[a[0]] = ['ver', 'mexer'].indexOf(v) !== -1 ? v : 'nenhum';
    });
    /* Admin limitado nunca gerencia usuários/permissões, nem se o
       JSON customizado disser o contrário. */
    out.usuarios = 'nenhum';
    /* Agora deriva de entregas e Ocorrências de suporte/entregas,
       igual ao servidor (admin_can): JSON não fura o teto. */
    var nivel = { nenhum: 0, ver: 1, mexer: 2 };
    var nome = ['nenhum', 'ver', 'mexer'];
    out.agora = nome[Math.min(nivel[out.agora], nivel[out.entregas])];
    if (profile.admin_role !== 'suporte') {
      out.ocorrencias = nome[Math.min(nivel[out.ocorrencias], nivel[out.entregas])];
    }
    /* Lojas deriva de motoristas (cadastro) e Relatórios do maior
       entre financeiro e entregas/mexer, igual às leituras do banco. */
    out.lojas = nome[Math.min(nivel[out.lojas], nivel[out.motoristas])];
    var tetoRel = Math.max(nivel[out.financeiro], nivel[out.entregas] === 2 ? 1 : 0);
    out.relatorios = nome[Math.min(nivel[out.relatorios], tetoRel)];
    /* Documentos deriva de motoristas só para operador, igual ao
       servidor (admin_can): suporte/assistente nunca veem documento. */
    out.documentos = profile.admin_role === 'operador' ? out.motoristas : 'nenhum';
    /* Métricas: só cargo suporte ou financeiro (ver), igual ao
       servidor admin_can('metricas','ver'). Assistente/operador não. */
    out.metricas = (profile.admin_role === 'suporte' ||
      profile.admin_role === 'financeiro') ? 'ver' : 'nenhum';
    return out;
  }
  function canAdmin(s, area, acao) {
    if (!s || !s.profile) return false;
    var nivel = adminPermissions(s.profile)[area] || 'nenhum';
    return acao === 'mexer' ? nivel === 'mexer' : nivel !== 'nenhum';
  }
  function adminCargoRotulo(profile) {
    if (!profile || profile.role !== 'admin') return '';
    if (adminTotal(profile)) return 'Admin total';
    var c = ADMIN_CARGOS[profile.admin_role];
    return 'Admin · ' + (c ? c.rotulo : 'Assistente');
  }
  /* Esconde do menu as abas sem permissão e barra acesso direto. */
  function guardAdmin(area) {
    return guard('admin').then(function (s) {
      if (!s) return null;
      s.permissoes = adminPermissions(s.profile);
      s.adminTotal = adminTotal(s.profile);
      /* Segurança / MFA é da própria conta: todo admin vê no menu,
         total ou limitado, fora das áreas por cargo. Injetado aqui
         para valer em todas as telas do painel sem duplicar o link
         no HTML de cada uma (na tela de MFA ele já vem no HTML). */
      var nav = document.querySelector('.side nav');
      if (nav && !nav.querySelector('a[href="agora.html"]')) {
        var agoraLink = document.createElement('a');
        agoraLink.href = 'agora.html';
        agoraLink.textContent = 'Agora';
        if (/\/agora\.html$/.test(location.pathname)) agoraLink.className = 'on';
        nav.insertBefore(agoraLink, nav.firstChild);
      }
      if (nav && !nav.querySelector('a[href="ocorrencias.html"]')) {
        var ocLink = document.createElement('a');
        ocLink.href = 'ocorrencias.html';
        ocLink.textContent = 'Ocorrências';
        if (/\/ocorrencias\.html$/.test(location.pathname)) ocLink.className = 'on';
        var usuariosL = nav.querySelector('a[href="usuarios.html"]');
        nav.insertBefore(ocLink, usuariosL || document.getElementById('logoutLink'));
      }
      /* Instagram: mesma permissão de Ocorrências (suporte). */
      if (nav && s.permissoes.ocorrencias !== 'nenhum' &&
          !nav.querySelector('a[href="instagram.html"]')) {
        var igLink = document.createElement('a');
        igLink.href = 'instagram.html';
        igLink.textContent = 'Instagram';
        if (/\/instagram\.html$/.test(location.pathname)) igLink.className = 'on';
        nav.insertBefore(igLink, nav.querySelector('a[href="relatorios.html"]')
          || nav.querySelector('a[href="usuarios.html"]')
          || document.getElementById('logoutLink'));
      }
      /* Expansão (leads de cidade): mesma permissão de Ocorrências. */
      if (nav && s.permissoes.ocorrencias !== 'nenhum' &&
          !nav.querySelector('a[href="expansao.html"]')) {
        var exLink = document.createElement('a');
        exLink.href = 'expansao.html';
        exLink.textContent = 'Expansão';
        if (/\/expansao\.html$/.test(location.pathname)) exLink.className = 'on';
        nav.insertBefore(exLink, nav.querySelector('a[href="relatorios.html"]')
          || nav.querySelector('a[href="usuarios.html"]')
          || document.getElementById('logoutLink'));
      }
      [['lojas.html', 'Lojas'], ['relatorios.html', 'Relatórios']].forEach(function (par) {
        if (!nav || nav.querySelector('a[href="' + par[0] + '"]')) return;
        var link = document.createElement('a');
        link.href = par[0]; link.textContent = par[1];
        if (location.pathname.split('/').pop() === par[0]) link.className = 'on';
        nav.insertBefore(link, nav.querySelector('a[href="usuarios.html"]')
          || document.getElementById('logoutLink'));
      });
      /* Métricas: suporte/financeiro/total (admin_can metricas). */
      if (nav && s.permissoes.metricas !== 'nenhum' &&
          !nav.querySelector('a[href="metricas.html"]')) {
        var mtLink = document.createElement('a');
        mtLink.href = 'metricas.html';
        mtLink.textContent = 'Métricas';
        if (/\/metricas\.html$/.test(location.pathname)) mtLink.className = 'on';
        nav.insertBefore(mtLink, nav.querySelector('a[href="usuarios.html"]')
          || document.getElementById('logoutLink'));
      }
      /* Auditoria geral: só admin total (RLS do audit_log também). */
      if (nav && s.adminTotal && !nav.querySelector('a[href="auditoria.html"]')) {
        var auLink = document.createElement('a');
        auLink.href = 'auditoria.html';
        auLink.textContent = 'Auditoria';
        if (/\/auditoria\.html$/.test(location.pathname)) auLink.className = 'on';
        nav.insertBefore(auLink, nav.querySelector('a[href="usuarios.html"]')
          || document.getElementById('logoutLink'));
      }
      if (nav && !nav.querySelector('a[href="mfa.html"]')) {
        var mfaLink = document.createElement('a');
        mfaLink.href = 'mfa.html';
        mfaLink.textContent = 'Segurança / MFA';
        if (/\/mfa\.html$/.test(location.pathname)) mfaLink.className = 'on';
        var usuariosLink = nav.querySelector('a[href="usuarios.html"]');
        var sairLink = document.getElementById('logoutLink');
        if (usuariosLink && usuariosLink.nextSibling) {
          nav.insertBefore(mfaLink, usuariosLink.nextSibling);
        } else {
          nav.insertBefore(mfaLink, sairLink || null);
        }
      }
      ADMIN_AREAS.forEach(function (a) {
        if (s.permissoes[a[0]] !== 'nenhum') return;
        $$('.side nav a').forEach(function (link) {
          if ((link.getAttribute('href') || '').split('/').pop() === a[2]) link.remove();
        });
      });
      var who = document.getElementById('who');
      if (who) who.textContent = s.nome + ' · ' + s.email + ' (' + adminCargoRotulo(s.profile) + ')';
      if (area && !canAdmin(s, area, 'ver')) {
        toast('Seu cargo não tem acesso a esta área do painel.');
        var primeira = ADMIN_AREAS.filter(function (a) {
          return s.permissoes[a[0]] !== 'nenhum';
        })[0];
        location.href = primeira ? primeira[2] : PUBLIC_ORIGIN + '/';
        return null;
      }
      return s;
    });
  }

  function logout() {
    profileCache = null;
    var c = sb();
    var done = function () {
      /* Limpa o que ficou no aparelho: sessão do Supabase, rascunhos
         e token antigo. A escolha de cookies fica (não é dado pessoal). */
      try {
        Object.keys(localStorage).forEach(function (k) {
          if (/^sb-|mj_guest_token|supabase/.test(k)) localStorage.removeItem(k);
        });
        sessionStorage.clear();
      } catch (e) {}
      location.href = basePath() + 'login.html';
    };
    if (!c) { done(); return Promise.resolve(); }
    return c.auth.signOut().then(done).catch(done);
  }
  function afterLoginUrl(s) {
    var next = new URLSearchParams(location.search).get('next');
    if (next && /^[a-z0-9._-]+\.html(\?.*)?$/i.test(next)) return next;
    if (s && s.role === 'admin') return isAdminHost() ? 'agora.html' : 'https://' + ADMIN_HOST + '/agora.html';
    if (s && s.role === 'driver') return isMotoristaHost() ? 'motorista.html' : MOTORISTA_ORIGIN + '/motorista.html';
    return isEmpresasHost() ? 'dashboard.html' : EMPRESAS_ORIGIN + '/dashboard.html';
  }

  /* ---------- Login real (Supabase Auth) ---------- */
  function signInWithOAuth(provider) {
    var c = sb();
    if (!c) { toast('Conexão com o banco não carregou. Recarregue a página.'); return Promise.resolve({ error: { message: 'sem cliente' } }); }
    return c.auth.signInWithOAuth({ provider: provider,
      options: { redirectTo: location.origin + location.pathname.replace(/[^/]*$/, 'login.html') } })
      .then(function (r) {
        if (r.error) toast('Não foi possível entrar: ' + errMsg(r.error));
        return r;
      });
  }
  function signInWithOtp(phone, captchaToken) {
    var c = sb();
    if (!c) { toast('Conexão com o banco não carregou. Recarregue a página.'); return Promise.resolve({ error: { message: 'sem cliente' } }); }
    var options = { channel: (CFG.AUTH && CFG.AUTH.phone && CFG.AUTH.phone.channel) || 'whatsapp' };
    if (captchaToken) options.captchaToken = captchaToken;
    return c.auth.signInWithOtp({ phone: phone, options: options })
      .then(function (r) {
        if (r.error) toast('Não foi possível enviar o código: ' + errMsg(r.error));
        else toast('Código enviado. Digite o código recebido para entrar.');
        return r;
      });
  }
  function verifyOtp(phone, token) {
    return sb().auth.verifyOtp({ phone: phone, token: token, type: 'sms' });
  }
  /* Confirmação do telefone do motorista: código SMS de 6 dígitos
     (Supabase Auth + Twilio). updateUser({phone}) envia o código e
     verifyOtp type 'phone_change' confirma na mesma conta do e-mail.
     Quando o número oficial existir, código e boas-vindas migram
     para o WhatsApp oficial da Meta. */
  function startPhoneVerification(phone) {
    return sb().auth.updateUser({ phone: telefoneE164(phone) });
  }
  function confirmPhoneVerification(phone, token) {
    return sb().auth.verifyOtp({ phone: telefoneE164(phone),
      token: String(token || '').trim(), type: 'phone_change' });
  }
  function signInPassword(email, password, captchaToken) {
    var options = {};
    if (captchaToken) options.captchaToken = captchaToken;
    return sb().auth.signInWithPassword({ email: email, password: password, options: options });
  }
  function signUp(email, password, fullName, phone, captchaToken) {
    var options = { data: { full_name: fullName || '', phone: phone || '' },
                 emailRedirectTo: location.origin + location.pathname.replace(/[^/]*$/, 'login.html') };
    if (captchaToken) options.captchaToken = captchaToken;
    return sb().auth.signUp({ email: email, password: password, options: options });
  }

  /* ---------- WhatsApp (mensagem pronta; número oficial pendente) ---------- */
  function waLink(text) {
    var n = String(CFG.WHATSAPP_NUMBER || '').replace(/\D/g, '');
    if (!n) return null; /* sem número oficial: nenhum botão de Zap aparece */
    return 'https://wa.me/' + n + '?text=' + encodeURIComponent(text);
  }
  function waMototaxi(nome, origem, destino) {
    return waLink('Olá! Quero chamar um mototáxi no MotoJá.\nNome: ' + (nome || '') + '\nDe (endereço): ' + (origem || '') + '\nPara (endereço): ' + (destino || ''));
  }
  function waEntrega(loja, retirada, destino, produto) {
    return waLink('Olá! Quero uma entrega no MotoJá.\nLoja/origem: ' + (loja || '') + '\nEndereço de retirada: ' + (retirada || '') + '\nCliente/destino: ' + (destino || '') + '\nProduto: ' + (produto || ''));
  }

  /* ---------- Pedido pelo servidor (km/preço nunca vêm do cliente) ----------
     A API geocodifica origem/destino, calcula a rota e grava no banco.
     Resposta no formato {data:[registro], error} para as telas. */
  function apiPost(path, body, comAuth) {
    var headers = { 'Content-Type': 'application/json' };
    var prep = Promise.resolve();
    if (comAuth && sb()) {
      prep = sb().auth.getSession().then(function (r) {
        var t = r.data && r.data.session && r.data.session.access_token;
        if (t) headers.Authorization = 'Bearer ' + t;
      }).catch(function () {});
    }
    return prep.then(function () {
      return fetch(basePath() + path, {
        method: 'POST', headers: headers, body: JSON.stringify(body || {})
      });
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (dados) {
        if (!r.ok || !dados || dados.ok !== true) {
          return { data: null, error: { message: (dados && dados.error) ||
            'Não foi possível falar com o servidor do MotoJá.' } };
        }
        return { data: [dados], error: null };
      });
    }).catch(function () {
      return { data: null, error: { message: 'Sem conexão com o servidor do MotoJá. Confira a internet.' } };
    });
  }
  function quoteRoute(origem, destino, destinoPonto) {
    return apiPost('api/rota', { origem: origem, destino: destino,
      destino_lat: destinoPonto ? destinoPonto.lat : null,
      destino_lng: destinoPonto ? destinoPonto.lng : null }).then(function (r) {
      return r.error ? r : { data: r.data[0], error: null };
    });
  }
  function createGuestOrder(o) {
    return apiPost('api/criar-pedido', {
      tipo: 'entrega', nome: o.nome, tel: o.tel,
      origem: o.origem, destino: o.destino,
      destino_lat: o.destinoPonto ? o.destinoPonto.lat : null,
      destino_lng: o.destinoPonto ? o.destinoPonto.lng : null,
      pagamento: o.pagamento || 'pix', obs: o.obs || null
    });
  }
  function createGuestRide(o) {
    return apiPost('api/criar-pedido', {
      tipo: 'mototaxi', nome: o.nome, tel: o.tel,
      origem: o.origem, destino: o.destino,
      destino_lat: o.destinoPonto ? o.destinoPonto.lat : null,
      destino_lng: o.destinoPonto ? o.destinoPonto.lng : null,
      pagamento: o.pagamento || 'pix', obs: o.obs || null
    });
  }
  function createStoreOrder(o) {
    return apiPost('api/criar-pedido', {
      tipo: 'entrega-loja', origem: o.origem, destino: o.destino,
      pagamento: o.pagamento || 'pix', obs: o.obs || null
    }, true);
  }
  /* ---------- Transições só por RPC (máquina de estados no banco) ---------- */
  function driverAdvanceOrder(id, next) {
    return sb().rpc('driver_advance_order', { p_order_id: id, p_next_status: next });
  }
  function driverAdvanceRide(id, next) {
    return sb().rpc('driver_advance_ride', { p_ride_id: id, p_next_status: next });
  }
  function cancelOrder(id) { return sb().rpc('cancel_order', { p_order_id: id }); }
  function cancelRide(id) { return sb().rpc('cancel_ride', { p_ride_id: id }); }
  function cancelGuestJob(token) { return sb().rpc('cancel_guest_job', { p_token: token }); }
  function registerDriver(d) {
    return sb().rpc('register_driver', {
      p_full_name: d.nome, p_phone: d.tel, p_cpf: d.cpf,
      p_cnh_number: d.cnh, p_plate: d.placa,
      p_vehicle_model: d.modelo || null, p_vehicle_color: d.cor || null,
      p_vehicle_year: d.ano || null, p_birth_date: d.nascimento,
      p_cnh_category: d.categoria, p_cnh_category_a_since: d.cnhDesde,
      p_cnh_ear: !!d.ear, p_specialized_course: !!d.curso,
      p_reflective_vest: !!d.colete, p_vehicle_rental_category: !!d.aluguel
    });
  }
  function setDriverServiceMode(mode) {
    return currentUser().then(function (user) {
      if (!user) return { error: { message: 'sem sessão' } };
      return sb().from('drivers').update({ service_mode: mode }).eq('id', user.id);
    });
  }
  function registerDriverDocument(docType, filePath) {
    return sb().rpc('register_driver_document',
      { p_doc_type: docType, p_file_path: filePath });
  }
  function driverSetPixKey(type, key, holderName) {
    return sb().rpc('driver_set_pix_key', {
      p_pix_key_type: type, p_pix_key: key,
      p_holder_name: holderName, p_holder_confirmed: true
    });
  }
  function adminDriverPixMasked(driverId) {
    return sb().rpc('admin_driver_pix_masked', { p_driver_id: driverId });
  }
  function adminSetDriverStatus(id, status) {
    return sb().rpc('admin_set_driver_status', { p_driver_id: id, p_status: status });
  }
  function adminReviewDocument(id, status) {
    return sb().rpc('admin_review_driver_document',
      { p_document_id: id, p_status: status, p_notes: null });
  }
  function adminReviewDriver(id, action, reason) {
    return sb().rpc('admin_review_driver_registration',
      { p_driver_id: id, p_action: action, p_reason: reason || null })
      .then(function (r) {
        if (!r.error) return r;
        /* Migration ainda não rodada: recusar cai no status antigo
           (motivo não grava); pedir correção não tem onde gravar. */
        if (action === 'reject') return adminSetDriverStatus(id, 'rejected');
        return r;
      });
  }

  /* ---------- Poderes manuais: motoristas (Pacote 1, 2026-12-15) ----------
     RPCs da migration-poderes-motoristas-2026-12-15.sql. Sem a
     migration rodada, o servidor recusa e a tela mostra o erro
     honesto (nada grava pela metade, sem fallback silencioso). */
  function adminDriverManualParams(d) {
    return {
      p_full_name: d.nome, p_phone: d.tel, p_cpf: d.cpf,
      p_cnh_number: d.cnh, p_cnh_category: d.categoria,
      p_cnh_category_a_since: d.cnhDesde || null,
      p_cnh_expires_at: d.cnhValidade || null,
      p_birth_date: d.nascimento || null,
      p_service_mode: d.modo, p_plate: d.placa,
      p_vehicle_model: d.modelo || null, p_vehicle_color: d.cor || null,
      p_vehicle_year: d.ano || null,
      p_cnh_ear: !!d.ear, p_specialized_course: !!d.curso,
      p_reflective_vest: !!d.colete,
      p_vehicle_rental_category: !!d.aluguel,
      p_reason: d.motivo
    };
  }
  function adminCreateDriverManual(d) {
    var params = adminDriverManualParams(d);
    params.p_account = d.conta;
    return sb().rpc('admin_create_driver_manual', params);
  }
  function adminUpdateDriverManual(id, d) {
    var params = adminDriverManualParams(d);
    params.p_driver_id = id;
    return sb().rpc('admin_update_driver_manual', params);
  }
  function adminReplaceDriverDocument(id, docType, filePath, reason) {
    return sb().rpc('admin_replace_driver_document', {
      p_driver_id: id, p_doc_type: docType,
      p_file_path: filePath, p_reason: reason
    });
  }
  function adminSuspendDriverUntil(id, untilIso, reason) {
    return sb().rpc('admin_suspend_driver_until', {
      p_driver_id: id, p_until: untilIso || null, p_reason: reason
    });
  }
  function adminAddDriverNote(id, kind, body, reason) {
    return sb().rpc('admin_add_driver_note', {
      p_driver_id: id, p_kind: kind, p_body: body,
      p_reason: reason || null
    });
  }
  function adminForceDriverOffline(id, reason) {
    return sb().rpc('admin_force_driver_offline',
      { p_driver_id: id, p_reason: reason });
  }
  function adminArchiveDriver(id, archive, reason) {
    return sb().rpc('admin_archive_driver', {
      p_driver_id: id, p_archive: !!archive, p_reason: reason
    });
  }
  function adminAnonymizeDriver(id, reason, confirmation) {
    return sb().rpc('admin_anonymize_driver', {
      p_driver_id: id, p_reason: reason, p_confirmation: confirmation
    });
  }
  function adminDeleteDriverNoHistory(id, reason, confirmation) {
    return sb().rpc('admin_delete_driver_no_history', {
      p_driver_id: id, p_reason: reason, p_confirmation: confirmation
    });
  }

  /* ---------- Poderes manuais: pedido manual (Pacote 2, 2026-12-15) ----------
     RPCs da migration-poderes-pedido-manual-2026-12-15.sql, todas com
     admin_can('entregas','mexer') + motivo obrigatório no servidor.
     Sem a migration rodada, o servidor recusa e a tela mostra o erro
     honesto (nada grava pela metade, sem fallback silencioso). */
  function adminCreateManualJob(d) {
    return sb().rpc('admin_create_manual_job', {
      p_kind: d.kind,
      p_customer_name: d.clienteNome,
      p_customer_phone: d.clienteTel,
      p_origin_address: d.origem,
      p_destination_address: d.destino,
      p_origin_lat: d.origemLat == null ? null : d.origemLat,
      p_origin_lng: d.origemLng == null ? null : d.origemLng,
      p_destination_lat: d.destinoLat == null ? null : d.destinoLat,
      p_destination_lng: d.destinoLng == null ? null : d.destinoLng,
      p_distance_km: d.distanciaKm == null ? null : d.distanciaKm,
      p_manual_total: d.valorManual == null ? null : d.valorManual,
      p_payment_method: d.pagamento || 'pix',
      p_notes: d.obs || null,
      p_manual_source: d.fonte || 'outro',
      p_reason: d.motivo,
      p_driver_id: d.motoristaId || null,
      p_discount_amount: d.desconto || 0
    });
  }
  function adminForceJobStatus(kind, id, targetStatus, reason) {
    return sb().rpc('admin_force_job_status', {
      p_kind: kind, p_id: id,
      p_target_status: targetStatus, p_reason: reason
    });
  }
  function adminCorrectJob(kind, id, d) {
    return sb().rpc('admin_correct_job', {
      p_kind: kind, p_id: id,
      p_origin_address: d.origem || null,
      p_destination_address: d.destino || null,
      p_new_total: d.novoTotal == null ? null : d.novoTotal,
      p_driver_amount: d.parteMotorista == null ? null : d.parteMotorista,
      p_company_amount: d.parteEmpresa == null ? null : d.parteEmpresa,
      p_reason: d.motivo
    });
  }
  function adminRegisterJobAdjustment(kind, id, adjustmentKind, amount, reason) {
    return sb().rpc('admin_register_job_adjustment', {
      p_kind: kind, p_id: id,
      p_adjustment_kind: adjustmentKind,
      p_amount: amount, p_reason: reason
    });
  }
  function adminReassignDriverManual(kind, id, driverId, reason) {
    return sb().rpc('admin_reassign_driver_manual', {
      p_kind: kind, p_id: id, p_driver_id: driverId, p_reason: reason
    });
  }

  /* ---------- Poderes manuais: financeiro + clientes (Pacote 3, 2026-12-15) ----------
     RPCs da migration-poderes-financeiro-2026-12-15.sql: financeiro
     exige admin_can('financeiro','mexer'), cliente exige
     admin_can('usuarios','mexer') (só admin total no servidor),
     motivo obrigatório em tudo. Sem a migration rodada, o servidor
     recusa e a tela mostra o erro honesto (sem fallback silencioso:
     confirmar Pix e acerto NÃO caem nas RPCs antigas sem motivo). */
  function adminAddFinancialAdjustment(driverId, kind, amount, reason, competenceDate) {
    return sb().rpc('admin_add_financial_adjustment', {
      p_driver_id: driverId, p_kind: kind, p_amount: amount,
      p_reason: reason, p_competence_date: competenceDate || null
    });
  }
  function adminSetAdjustmentSettled(adjustmentId, settled, reason) {
    return sb().rpc('admin_set_adjustment_settled', {
      p_adjustment_id: adjustmentId, p_settled: !!settled, p_reason: reason
    });
  }
  function adminConfirmPixWithReason(kind, id, proofNote, reason) {
    return sb().rpc('admin_confirm_pix_with_reason', {
      p_kind: kind, p_id: id, p_proof_note: proofNote, p_reason: reason
    });
  }
  function adminWeeklySettlement(driverId, from, to, paid, reason) {
    return sb().rpc('admin_weekly_settlement', {
      p_driver_id: driverId, p_from: from, p_to: to,
      p_paid: !!paid, p_reason: reason
    });
  }
  function adminUpdateCustomer(id, fullName, phone, reason) {
    return sb().rpc('admin_update_customer', {
      p_customer_id: id, p_full_name: fullName,
      p_phone: phone || null, p_reason: reason
    });
  }
  function adminArchiveCustomer(id, archive, reason) {
    return sb().rpc('admin_archive_customer', {
      p_customer_id: id, p_archive: !!archive, p_reason: reason
    });
  }
  function adminAnonymizeCustomer(id, reason, confirmation) {
    return sb().rpc('admin_anonymize_customer', {
      p_customer_id: id, p_reason: reason, p_confirmation: confirmation
    });
  }

  /* ---------- Gestão de usuários (RPCs; migration-usuarios-niveis) ---------- */
  function adminSetUserAccess(id, role, level, cargo, permissions) {
    return sb().rpc('admin_set_user_access', {
      p_user_id: id, p_role: role, p_admin_level: level || null,
      p_admin_role: cargo || null, p_permissions: permissions || null
    });
  }
  function adminSetUserBlocked(id, blocked, reason) {
    return sb().rpc('admin_set_user_blocked', {
      p_user_id: id, p_blocked: !!blocked, p_reason: reason || null
    }).then(function (r) {
      if (!r.error) return r;
      /* Migration ainda não rodada: bloquear/desbloquear cai no
         is_active direto (motivo não grava). */
      return sb().from('profiles').update({ is_active: !blocked }).eq('id', id)
        .then(function (r2) { r2._semMotivo = !r2.error; return r2; });
    });
  }
  function adminForceLogout(id) {
    return sb().rpc('admin_force_logout', { p_user_id: id });
  }
  function adminAddUserNote(id, note) {
    return sb().rpc('admin_add_user_note', { p_user_id: id, p_note: note });
  }

  /* ---------- Gestão do admin (migration-gestao-admin) ---------- */
  function waPersonLink(phone, text) {
    var d = soDigitos(phone);
    if (!telefoneValido(d)) return null;
    if (d.length === 10 || d.length === 11) d = '55' + d;
    return 'https://wa.me/' + d + '?text=' + encodeURIComponent(text || '');
  }
  function adminSetOrdersPaused(paused, message) {
    return sb().rpc('admin_set_orders_paused',
      { p_paused: !!paused, p_message: message || null });
  }
  function adminCancelJob(kind, id, reason) {
    return sb().rpc('admin_cancel_job',
      { p_kind: kind, p_id: id, p_reason: reason });
  }
  function adminReassignDriver(kind, id, driverId) {
    return sb().rpc('admin_reassign_driver',
      { p_kind: kind, p_id: id, p_driver_id: driverId });
  }
  function adminConfirmPix(kind, id, proofNote) {
    return sb().rpc('admin_confirm_pix',
      { p_kind: kind, p_id: id, p_proof_note: proofNote || null });
  }
  function adminSetPayoutPaid(driverId, paid, from, to, paymentId) {
    return sb().rpc('admin_set_payout_paid', {
      p_driver_id: driverId, p_paid: !!paid,
      p_from: from || null, p_to: to || null,
      p_payment_id: paymentId || null
    });
  }
  function adminUpdatePricing(p) {
    return sb().rpc('admin_update_pricing', {
      p_base_price: p.basePrice, p_base_km: p.baseKm,
      p_driver_share: p.driverShare, p_per_km_extra: p.perKmExtra,
      p_counter_offer_above_km: p.counterAboveKm
    });
  }
  function adminCreateTicket(t) {
    return sb().rpc('admin_create_ticket', {
      p_category: t.category, p_subject: t.subject, p_message: t.message,
      p_order_id: t.orderId || null, p_ride_id: t.rideId || null,
      p_priority: t.priority || 3
    });
  }
  function adminUpdateTicket(id, status, note) {
    return sb().rpc('admin_update_ticket', {
      p_ticket_id: id, p_status: status, p_resolution_note: note || null
    });
  }
  function adminCreateStore(d) {
    return sb().rpc('admin_create_store', {
      p_name: d.name, p_segment: d.segment, p_address: d.address || null,
      p_phone: d.phone || null, p_cnpj: d.cnpj || null,
      p_owner_id: d.ownerId || null, p_description: d.description || null
    });
  }
  function adminReviewStore(id, action, reason) {
    return sb().rpc('admin_review_store',
      { p_store_id: id, p_action: action, p_reason: reason || null });
  }
  function adminSetStoreActive(id, active) {
    return sb().rpc('admin_set_store_active',
      { p_store_id: id, p_active: !!active });
  }
  /* Pré-cadastro Receita: base pública da cidade inteira, inativo,
     sem dono. Busca por CNPJ adianta o cadastro; dono confirma e a
     loja só ativa pela aprovação normal. */
  function lookupStorePreRegistration(cnpj) {
    return sb().rpc('lookup_store_pre_registration', { p_cnpj: cnpj });
  }
  function claimStorePreRegistration(cnpj, storeId) {
    return sb().rpc('claim_store_pre_registration',
      { p_cnpj: cnpj, p_store_id: storeId });
  }
  function storeOrderDriverInfo(orderId) {
    return sb().rpc('store_order_driver_info', { p_order_id: orderId });
  }
  function adminImportStorePreRegistrations(rows, source, sourceDate) {
    return sb().rpc('admin_import_store_pre_registrations', {
      p_rows: rows, p_source: source || null,
      p_source_date: sourceDate || null
    });
  }
  /* Atendente de rua: ficha editável do pré-cadastro. Salvar não
     ativa; reivindicar cria loja pending/inativa (servidor trava). */
  function adminUpdateStorePreRegistrationField(id, d) {
    return sb().rpc('admin_update_store_pre_registration_field', {
      p_id: id, p_trade_name: d.tradeName || null,
      p_legal_name: d.legalName || null, p_address: d.address || null,
      p_district: d.district || null, p_cep: d.cep || null,
      p_city: d.city || null, p_state: d.state || null,
      p_reference_point: d.referencePoint || null,
      p_responsible_name: d.responsibleName || null,
      p_responsible_phone: d.responsiblePhone || null,
      p_payment_method: d.paymentMethod || 'combinado',
      p_notes: d.notes || null,
      p_google_url: d.googleUrl || null, p_google_id: d.googleId || null,
      p_google_status: d.googleStatus || 'pendente',
      p_google_consent: !!d.googleConsent
    });
  }
  function adminClaimStorePreRegistrationField(id) {
    return sb().rpc('admin_claim_store_pre_registration_field', { p_id: id });
  }
  function adminStorePreRegistrationHistory(id) {
    return sb().rpc('admin_store_pre_registration_history', { p_id: id });
  }
  function adminReleaseCounterOffer(kind, id) {
    return sb().rpc('admin_release_counter_offer', { p_kind: kind, p_id: id });
  }
  function guestTracking(token) {
    return sb().rpc('get_guest_tracking', { p_token: token });
  }

  /* ---------- Dispatch: chamada automática de motorista (v11) ----------
     O banco chama um motorista aprovado+online+livre por vez, 30s para
     aceitar; recusa/expiração chama o próximo. expireOffers() mantém a
     fila andando a partir de qualquer tela aberta (polling). */
  function expireOffers() {
    var c = sb(); if (!c) return Promise.resolve({ data: null, error: null });
    return c.rpc('expire_offers').catch(function () { return { data: null, error: null }; });
  }
  function driverSetOnline(online, lat, lng) {
    return sb().rpc('driver_set_online', {
      p_online: !!online,
      p_lat: lat == null ? null : lat,
      p_lng: lng == null ? null : lng
    });
  }
  function driverHeartbeat(lat, lng) {
    return sb().rpc('driver_heartbeat', {
      p_lat: lat == null ? null : lat,
      p_lng: lng == null ? null : lng
    });
  }
  function driverMyOffer() { return sb().rpc('driver_my_offer'); }
  function driverAcceptOffer(offerId) {
    return sb().rpc('driver_accept_offer', { p_offer_id: offerId });
  }
  function driverDeclineOffer(offerId) {
    return sb().rpc('driver_decline_offer', { p_offer_id: offerId });
  }
  function dispatchNext(orderId, rideId) {
    return sb().rpc('dispatch_next', {
      p_order_id: orderId || null, p_ride_id: rideId || null
    });
  }
  /* Motorista chamável de verdade: online E heartbeat fresco (< 90s). */
  function driverIsFresh(d) {
    return !!(d && d.is_online && d.last_seen_at &&
      (Date.now() - Date.parse(d.last_seen_at)) < 90000);
  }

  window.MJ = { $, $$, esc, brl, num, toast, errMsg, priceFor, statusBadge, payBadge, when, shortId,
    CFG: CFG, sb: sb, supabaseReady: supabaseReady, currentUser: currentUser,
    currentProfile: currentProfile, guard: guard, guardAdmin: guardAdmin, logout: logout,
    ADMIN_AREAS: ADMIN_AREAS, ADMIN_CARGOS: ADMIN_CARGOS, adminTotal: adminTotal,
    adminPermissions: adminPermissions, canAdmin: canAdmin, adminCargoRotulo: adminCargoRotulo,
    adminSetUserAccess: adminSetUserAccess, adminSetUserBlocked: adminSetUserBlocked,
    adminForceLogout: adminForceLogout, adminAddUserNote: adminAddUserNote, afterLoginUrl: afterLoginUrl,
    signInWithOAuth: signInWithOAuth, signInWithOtp: signInWithOtp, verifyOtp: verifyOtp,
    signInPassword: signInPassword, signUp: signUp,
    waLink: waLink, waMototaxi: waMototaxi, waEntrega: waEntrega,
    createGuestOrder: createGuestOrder, createGuestRide: createGuestRide,
    createStoreOrder: createStoreOrder, quoteRoute: quoteRoute,
    guestTracking: guestTracking,
    driverAdvanceOrder: driverAdvanceOrder, driverAdvanceRide: driverAdvanceRide,
    cancelOrder: cancelOrder, cancelRide: cancelRide, cancelGuestJob: cancelGuestJob,
    registerDriver: registerDriver, registerDriverDocument: registerDriverDocument, setDriverServiceMode: setDriverServiceMode,
    driverSetPixKey: driverSetPixKey, adminDriverPixMasked: adminDriverPixMasked,
    adminSetDriverStatus: adminSetDriverStatus, adminReviewDriver: adminReviewDriver,
    adminCreateDriverManual: adminCreateDriverManual,
    adminUpdateDriverManual: adminUpdateDriverManual,
    adminReplaceDriverDocument: adminReplaceDriverDocument,
    adminSuspendDriverUntil: adminSuspendDriverUntil,
    adminAddDriverNote: adminAddDriverNote,
    adminForceDriverOffline: adminForceDriverOffline,
    adminArchiveDriver: adminArchiveDriver,
    adminAnonymizeDriver: adminAnonymizeDriver,
    adminDeleteDriverNoHistory: adminDeleteDriverNoHistory,
    adminCreateManualJob: adminCreateManualJob,
    adminForceJobStatus: adminForceJobStatus,
    adminCorrectJob: adminCorrectJob,
    adminRegisterJobAdjustment: adminRegisterJobAdjustment,
    adminReassignDriverManual: adminReassignDriverManual,
    adminAddFinancialAdjustment: adminAddFinancialAdjustment,
    adminSetAdjustmentSettled: adminSetAdjustmentSettled,
    adminConfirmPixWithReason: adminConfirmPixWithReason,
    adminWeeklySettlement: adminWeeklySettlement,
    adminUpdateCustomer: adminUpdateCustomer,
    adminArchiveCustomer: adminArchiveCustomer,
    adminAnonymizeCustomer: adminAnonymizeCustomer,
    telefoneValido: telefoneValido, telefoneE164: telefoneE164, cpfValido: cpfValido,
    placaValida: placaValida, cnhValida: cnhValida, anosDesde: anosDesde,
    driverMissing: driverMissing, driverQueue: driverQueue,
    driverWelcomeMessage: driverWelcomeMessage,
    DRIVER_REVIEW_BUSINESS_DAYS: DRIVER_REVIEW_BUSINESS_DAYS,
    driverReviewDeadline: driverReviewDeadline,
    pixKeyNormalize: pixKeyNormalize, pixKeyValidate: pixKeyValidate,
    pixKeyMask: pixKeyMask,
    startPhoneVerification: startPhoneVerification,
    confirmPhoneVerification: confirmPhoneVerification,
    adminReviewDocument: adminReviewDocument,
    waPersonLink: waPersonLink,
    adminSetOrdersPaused: adminSetOrdersPaused, adminCancelJob: adminCancelJob,
    adminReassignDriver: adminReassignDriver, adminConfirmPix: adminConfirmPix,
    adminSetPayoutPaid: adminSetPayoutPaid, adminUpdatePricing: adminUpdatePricing,
    adminCreateTicket: adminCreateTicket, adminUpdateTicket: adminUpdateTicket,
    adminCreateStore: adminCreateStore, adminReviewStore: adminReviewStore,
    adminSetStoreActive: adminSetStoreActive,
    lookupStorePreRegistration: lookupStorePreRegistration,
    claimStorePreRegistration: claimStorePreRegistration,
    adminImportStorePreRegistrations: adminImportStorePreRegistrations,
    adminUpdateStorePreRegistrationField: adminUpdateStorePreRegistrationField,
    adminClaimStorePreRegistrationField: adminClaimStorePreRegistrationField,
    adminStorePreRegistrationHistory: adminStorePreRegistrationHistory,
    storeOrderDriverInfo: storeOrderDriverInfo,
    adminReleaseCounterOffer: adminReleaseCounterOffer,
    expireOffers: expireOffers, driverSetOnline: driverSetOnline,
    driverHeartbeat: driverHeartbeat, driverMyOffer: driverMyOffer,
    driverAcceptOffer: driverAcceptOffer, driverDeclineOffer: driverDeclineOffer,
    dispatchNext: dispatchNext, driverIsFresh: driverIsFresh };
})();

/* Global UI & Motion Polish (aplica em todas as páginas) */
(function () {
  if (typeof document === 'undefined') return;
  function initMotion() {
    var top = document.querySelector('header.top');
    if (top) {
      var onScroll = function () {
        top.classList.toggle('is-scrolled', window.scrollY > 12);
      };
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
    }
    var els = document.querySelectorAll('.leva-card, .step4, .band, .social-card, .driver-strip, .faq details, main .card:not(.intro-4)');
    if (!els.length) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !('IntersectionObserver' in window)) {
      els.forEach(function (el) { el.classList.add('is-in'); });
      return;
    }
    var delays = [0, 55, 100, 135];
    els.forEach(function (el) {
      if (el.closest('[hidden]')) return;
      el.classList.add('mj-reveal');
      var parent = el.parentElement;
      if (parent) {
        var idx = Array.prototype.indexOf.call(parent.children, el);
        if (idx > 0 && idx < delays.length) {
          el.style.transitionDelay = delays[idx] + 'ms';
        }
      }
    });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -16px 0px' });
    els.forEach(function (el) {
      if (el.classList.contains('mj-reveal')) io.observe(el);
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMotion);
  } else {
    initMotion();
  }
})();
