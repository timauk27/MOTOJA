/* MotoJá — app.js (modo de teste com localStorage)
   Quando o Supabase for conectado (ver config.js), este é o ponto de
   integração: trocar o store local pelas tabelas do schema.sql —
   orders, rides, drivers, driver_documents, stores, products,
   payments, pricing_config e support_tickets. Nada aqui finge que
   já está conectado ao Supabase. */
(function () {
  'use strict';
  var CFG = window.MOTOJA_CONFIG || {};
  var PRICING_DEFAULT = { basePrice: 10.00, baseKm: 2.5, driverShare: 7.80, companyShare: 2.20, perKmExtra: null };
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var brl = function (n) { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(+n || 0); };
  var num = function (s) { return parseFloat(String(s).trim().replace(',', '.')); };
  var fmt = function (n) { return String(n).replace('.', ','); };
  var ls = {
    get: function (k, d) { try { var v = localStorage.getItem('mj2_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('mj2_' + k, JSON.stringify(v)); } catch (e) {} }
  };
  var tt; function toast(m) { var t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(function () { t.classList.remove('on'); }, 2800); }
  var ago = function (t) { var m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'agora' : m < 60 ? 'há ' + m + ' min' : 'há ' + Math.round(m / 60) + ' h'; };
  var mapa = function (a) { return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(a); };

  /* ---------- Estado ---------- */
  var pricing = Object.assign({}, PRICING_DEFAULT, CFG.PRICING || {}, ls.get('pricing', {}));
  var me = ls.get('uid', null) || ('u' + Math.random().toString(36).slice(2, 10)); ls.set('uid', me);
  var pedidos = ls.get('pedidos', []);
  var drivers = ls.get('drivers', []);
  var stores = ls.get('stores', []);
  var tickets = ls.get('tickets', []);
  var drvInfo = ls.get('drv', null);
  var online = ls.get('on', true);
  var tab = 'entrega', filtro = 'todos';
  function saveAll() { ls.set('pedidos', pedidos); ls.set('drivers', drivers); ls.set('stores', stores); ls.set('tickets', tickets); ls.set('pricing', pricing); }

  /* ---------- Preço — nunca inventa o valor acima da base ---------- */
  function priceFor(km) {
    if (!(km > 0)) return null;
    if (km <= pricing.baseKm) return { total: pricing.basePrice, driver: pricing.driverShare, company: pricing.companyShare, confirmed: true };
    if (pricing.perKmExtra == null) return { total: null, driver: null, company: null, confirmed: false };
    var total = Math.round((pricing.basePrice + (km - pricing.baseKm) * pricing.perKmExtra) * 100) / 100;
    var driver = Math.round(total * (pricing.driverShare / pricing.basePrice) * 100) / 100;
    return { total: total, driver: driver, company: Math.round((total - driver) * 100) / 100, confirmed: true };
  }
  function quote() {
    [['e', 'eCol', 'eDes'], ['c', 'cOri', 'cDes']].forEach(function (x) {
      var p = x[0], km = num($('#' + p + 'Km').value), q = $('#' + p + 'Q'), info = $('#' + p + 'Info');
      if (!(km > 0 && km < 500)) { q.textContent = '—'; info.textContent = 'Informe a distância'; return; }
      var pr = priceFor(km);
      if (!pr) { q.textContent = '—'; info.textContent = 'Informe a distância'; return; }
      if (!pr.confirmed) { q.textContent = 'A confirmar'; info.textContent = fmt(km) + ' km · acima de 2,5 km — valor a confirmar pelo admin'; return; }
      q.textContent = brl(pr.total);
      info.textContent = fmt(km) + ' km · ' + (pr.total === pricing.basePrice ? 'até 2,5 km' : 'com km extra');
      var oa = $('#' + x[1]).value.trim(), da = $('#' + x[2]).value.trim();
      $('#' + p + 'Map').href = oa && da ? 'https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=' + encodeURIComponent(oa) + '&destination=' + encodeURIComponent(da) : 'https://www.google.com/maps';
    });
  }
  ['eKm', 'cKm', 'eCol', 'eDes', 'cOri', 'cDes'].forEach(function (k) { var el = $('#' + k); if (el) el.addEventListener('input', quote); });

  /* ---------- Abas entrega / corrida ---------- */
  function setTab(t) {
    tab = t;
    $('#tE').setAttribute('aria-pressed', t === 'entrega');
    $('#tC').setAttribute('aria-pressed', t === 'corrida');
    $('#fE').hidden = t !== 'entrega'; $('#fC').hidden = t !== 'corrida';
  }
  $('#tE').onclick = function () { setTab('entrega'); };
  $('#tC').onclick = function () { setTab('corrida'); };

  /* ---------- Publicar pedido ---------- */
  function publicar(d, form) {
    var btn = form.querySelector('.btn'); btn.disabled = true;
    var pr = priceFor(d.km);
    var rec = Object.assign({ id: 'p' + Date.now(), status: 'aberto', criadoPor: me, criadoEm: Date.now() }, d,
      pr && pr.confirmed ? { valor: pr.total, driverAmount: pr.driver, companyAmount: pr.company, valorConfirmado: true }
                         : { valor: null, driverAmount: null, companyAmount: null, valorConfirmado: false });
    pedidos = [rec].concat(pedidos); saveAll(); render();
    toast(pr && pr.confirmed ? (d.tipo === 'entrega' ? 'Entrega publicada! Aguardando motorista.' : 'Moto chamada! Aguardando motorista.')
                             : 'Pedido publicado com valor a confirmar pelo admin (acima de 2,5 km).');
    form.reset(); quote();
    document.getElementById('myList').scrollIntoView({ behavior: 'smooth' });
    btn.disabled = false;
  }
  $('#fE').onsubmit = function (e) {
    e.preventDefault();
    var km = num($('#eKm').value); if (!(km > 0 && km < 500)) return toast('Informe a distância em km');
    publicar({ tipo: 'entrega', nome: $('#eEmp').value.trim(), origem: $('#eCol').value.trim(), destino: $('#eDes').value.trim(), km: km, tel: $('#eTel').value.trim(), obs: $('#eObs').value.trim(), pagamento: $('#ePag').value }, e.target);
  };
  $('#fC').onsubmit = function (e) {
    e.preventDefault();
    var km = num($('#cKm').value); if (!(km > 0 && km < 500)) return toast('Informe a distância em km');
    publicar({ tipo: 'corrida', nome: $('#cNome').value.trim(), origem: $('#cOri').value.trim(), destino: $('#cDes').value.trim(), km: km, tel: $('#cTel').value.trim(), obs: '', pagamento: $('#cPag').value }, e.target);
  };

  /* ---------- Cards de pedido ---------- */
  var STAT = {
    aberto: ['live', 'Procurando motorista…'],
    aceito: ['go', function (p) { return (p.motorista ? p.motorista.nome + ' (' + p.motorista.placa + ')' : 'Motorista') + ' aceitou e está indo ' + (p.tipo === 'entrega' ? 'buscar na empresa' : 'até você'); }],
    rota: ['go', function (p) { return p.tipo === 'entrega' ? 'Pedido coletado, a caminho da entrega' : 'Em viagem'; }],
    concluido: ['ok', function (p) { return p.tipo === 'entrega' ? 'Entregue' : 'Corrida finalizada'; }],
    cancelado: ['bad', 'Cancelado']
  };
  var passo = { aberto: 0, aceito: 1, rota: 2, concluido: 3, cancelado: 0 };
  function cardHTML(p, mode) {
    var st = STAT[p.status] || STAT.aberto, txt = typeof st[1] === 'function' ? st[1](p) : st[1], ent = p.tipo === 'entrega';
    var a = passo[p.status], acts = '';
    var valorTxt = p.valorConfirmado ? brl(p.valor) : 'A confirmar';
    if (mode === 'cli' && (p.status === 'aberto' || p.status === 'aceito')) acts = '<button class="btn btn-line" data-act="cancel" data-id="' + esc(p.id) + '">Cancelar pedido</button>';
    if (mode === 'open') acts = '<button class="btn btn-primary" data-act="aceitar" data-id="' + esc(p.id) + '">Aceitar ' + (ent ? 'entrega' : 'corrida') + ' · ' + esc(valorTxt) + '</button>';
    if (mode === 'ativo') {
      var alvo = p.status === 'aceito' ? p.origem : p.destino;
      acts = '<a class="btn btn-line" href="' + esc(mapa(alvo)) + '" target="_blank" rel="noopener">Abrir rota no mapa</a>' +
        (p.status === 'aceito' ? '<button class="btn btn-primary" data-act="coletar" data-id="' + esc(p.id) + '">' + (ent ? 'Peguei a encomenda' : 'Passageiro embarcou') + '</button>'
          : '<button class="btn btn-primary" data-act="finalizar" data-id="' + esc(p.id) + '">' + (ent ? 'Entrega feita' : 'Finalizar corrida') + '</button>');
    }
    var quem = ent ? esc(p.nome) : 'Passageiro: ' + esc(p.nome);
    return '<div class="card job"><div class="hd"><div><span class="tag ' + (ent ? '' : 'c') + '">' + (ent ? 'Entrega' : 'Corrida') + '</span><div style="font-weight:700;margin-top:6px">' + quem + '</div><div class="mute small">' + esc(ago(p.criadoEm)) + (p.km ? ' · ' + esc(fmt(p.km)) + ' km' : '') + ' · ' + esc(p.pagamento === 'card' ? 'Cartão' : 'Pix') + '</div></div><div class="price">' + esc(valorTxt) + '</div></div>' +
      '<div class="route"><div class="stop"><small>' + (ent ? 'Coleta na empresa' : 'Buscar em') + '</small><span>' + esc(p.origem) + '</span></div><div class="stop to"><small>' + (ent ? 'Entregar em' : 'Destino') + '</small><span>' + esc(p.destino) + '</span></div></div>' +
      (p.obs ? '<p class="small mute" style="margin-top:8px">Obs.: ' + esc(p.obs) + '</p>' : '') +
      (mode === 'ativo' && p.tel ? '<p class="small" style="margin-top:8px">Telefone: <b>' + esc(p.tel) + '</b></p>' : '') +
      (mode !== 'open' ? '<div class="status"><span class="dot ' + (st[0] === 'live' ? 'live' : st[0]) + '"></span>' + esc(txt) + '</div>' : '') +
      (mode !== 'open' && p.status !== 'cancelado' ? '<div class="steps"><i class="' + (a >= 1 ? 'on' : '') + '"></i><i class="' + (a >= 2 ? 'on' : '') + '"></i><i class="' + (a >= 3 ? 'on' : '') + '"></i></div>' : '') +
      acts + '</div>';
  }
  var vazio = function (t, s) { return '<div class="card empty"><p style="font-weight:700;color:var(--ink)">' + t + '</p><p class="small">' + s + '</p></div>'; };

  /* ---------- Motorista: cadastro e painel ---------- */
  $('#fPerfil').onsubmit = function (e) {
    e.preventDefault();
    drvInfo = { id: me, nome: $('#mNome').value.trim(), cpf: $('#mCpf').value.trim(), cnh: $('#mCnh').value.trim(), placa: $('#mPlaca').value.trim().toUpperCase(), foto: $('#mFoto').value.trim(), status: 'pending' };
    var i = drivers.findIndex(function (d) { return d.id === me; });
    if (i >= 0) drivers[i] = drvInfo; else drivers.push(drvInfo);
    ls.set('drv', drvInfo); saveAll(); render();
    toast('Cadastro enviado! Aguardando aprovação do admin.');
  };
  $('#editPerfil').onclick = function () { if (drvInfo) { $('#mNome').value = drvInfo.nome; $('#mCpf').value = drvInfo.cpf; $('#mCnh').value = drvInfo.cnh; $('#mPlaca').value = drvInfo.placa; $('#mFoto').value = drvInfo.foto || ''; } drvInfo = null; ls.set('drv', null); render(); };
  $('#tog').onclick = function () { online = !online; ls.set('on', online); render(); };
  $('#filt').onclick = function (e) {
    var b = e.target.closest('button'); if (!b) return;
    filtro = b.dataset.f; Array.prototype.forEach.call($('#filt').children, function (x) { x.setAttribute('aria-pressed', x === b); }); render();
  };

  /* ---------- Admin: preços, aprovação, listas ---------- */
  function fillTar() {
    $('#t_base').value = fmt(pricing.basePrice); $('#t_km').value = fmt(pricing.baseKm);
    $('#t_drv').value = fmt(pricing.driverShare); $('#t_emp').value = fmt(pricing.companyShare);
    $('#t_extra').value = pricing.perKmExtra == null ? '' : fmt(pricing.perKmExtra);
  }
  $('#fTar').onsubmit = function (e) {
    e.preventDefault();
    var base = num($('#t_base').value), km = num($('#t_km').value), drv = num($('#t_drv').value), emp = num($('#t_emp').value);
    var extraRaw = $('#t_extra').value.trim(), extra = extraRaw === '' ? null : num(extraRaw);
    if (!(base > 0 && km > 0 && drv >= 0 && emp >= 0) || Math.round((drv + emp) * 100) !== Math.round(base * 100)) return toast('Confira os valores: motorista + empresa precisa somar o preço base.');
    if (extra != null && !(extra >= 0)) return toast('Confira o valor por km extra.');
    pricing = { basePrice: base, baseKm: km, driverShare: drv, companyShare: emp, perKmExtra: extra };
    saveAll(); fillTar(); quote(); render();
    toast('Preços salvos' + (extra == null ? ' — acima da base segue “a confirmar”.' : '.'));
  };

  /* ---------- Lojas e suporte ---------- */
  $('#fLoja').onsubmit = function (e) {
    e.preventDefault();
    stores.push({ id: 's' + Date.now(), name: $('#lNome').value.trim(), segment: $('#lSeg').value, phone: $('#lTel').value.trim(), address: $('#lEnd').value.trim(), menu_enabled: false, createdAt: Date.now() });
    saveAll(); render(); e.target.reset();
    toast('Interesse registrado! O MotoJá entra em contato para ativar sua loja.');
  };
  $('#fSup').onsubmit = function (e) {
    e.preventDefault();
    tickets.push({ id: 't' + Date.now(), subject: $('#sAssunto').value.trim(), message: $('#sMsg').value.trim(), status: 'open', createdAt: Date.now() });
    saveAll(); render(); e.target.reset();
    toast('Chamado aberto! Assim que possível o suporte responde.');
  };

  /* ---------- Ações nos pedidos ---------- */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var id = b.dataset.id, act = b.dataset.act, p = pedidos.find(function (x) { return x.id === id; });
    if (!p) return;
    if (act === 'aceitar') {
      if (!drvInfo || drvInfo.status !== 'approved') return toast('Seu cadastro precisa ser aprovado pelo admin primeiro.');
      if (pedidos.some(function (x) { return x.motorista && x.motorista.id === me && (x.status === 'aceito' || x.status === 'rota'); })) return toast('Finalize o pedido atual primeiro.');
      if (p.status !== 'aberto') return toast('Outro motorista pegou esse pedido.');
      p.status = 'aceito'; p.motorista = { id: me, nome: drvInfo.nome, placa: drvInfo.placa }; p.aceitoEm = Date.now();
      saveAll(); render(); toast('Aceito! Siga até o local de coleta.');
    }
    if (act === 'coletar') { p.status = 'rota'; p.coletaEm = Date.now(); saveAll(); render(); toast('Boa! Agora siga para o destino.'); }
    if (act === 'finalizar') { p.status = 'concluido'; p.fimEm = Date.now(); saveAll(); render(); toast('Concluído! Valor somado aos ganhos de hoje.'); }
    if (act === 'cancel') { p.status = 'cancelado'; saveAll(); render(); toast('Pedido cancelado'); }
    if (act === 'aprovar') {
      var d = drivers.find(function (x) { return x.id === b.dataset.id; });
      if (d) { d.status = 'approved'; if (drvInfo && drvInfo.id === d.id) { drvInfo.status = 'approved'; ls.set('drv', drvInfo); } saveAll(); render(); toast('Motorista aprovado.'); }
    }
    if (act === 'habilitar-loja') {
      var s = stores.find(function (x) { return x.id === b.dataset.id; });
      if (s) { s.menu_enabled = true; saveAll(); render(); toast('Cardápio da loja habilitado.'); }
    }
  });

  /* ---------- Render ---------- */
  function render() {
    var mine = pedidos.filter(function (p) { return p.criadoPor === me; });
    $('#myList').innerHTML = mine.length ? mine.map(function (p) { return cardHTML(p, 'cli'); }).join('') : vazio('Nenhum pedido ainda', 'Quando você publicar uma entrega ou chamar uma moto, o andamento aparece aqui.');
    // Motorista
    var drvSection = $('#drv'), form = $('#fPerfil');
    form.hidden = !!drvInfo; drvSection.hidden = !drvInfo;
    if (drvInfo) {
      $('#mHello').textContent = 'Olá, ' + drvInfo.nome;
      var feitos = pedidos.filter(function (p) { return p.motorista && p.motorista.id === me && p.status === 'concluido'; });
      var hoje = feitos.filter(function (p) { return new Date(p.fimEm || 0).toDateString() === new Date().toDateString(); }).reduce(function (s, p) { return s + (+p.valor || 0); }, 0);
      $('#mSub').textContent = drvInfo.placa + ' · ' + (drvInfo.status === 'approved' ? 'Aprovado' : 'Aguardando aprovação do admin') + ' · ' + (online ? 'Online' : 'Offline') + ' · hoje: ' + brl(hoje);
      $('#tog').setAttribute('aria-pressed', online);
      var ativo = pedidos.find(function (p) { return p.motorista && p.motorista.id === me && (p.status === 'aceito' || p.status === 'rota'); });
      $('#active').innerHTML = ativo ? '<h3>Em andamento</h3>' + cardHTML(ativo, 'ativo') : '';
      $('#openWrap').hidden = !!ativo;
      if (drvInfo.status !== 'approved') {
        $('#openList').innerHTML = vazio('Cadastro aguardando aprovação', 'Assim que o admin aprovar no painel abaixo, os pedidos abertos aparecem aqui.');
      } else {
        var abertos = pedidos.filter(function (p) { return p.status === 'aberto' && (filtro === 'todos' || p.tipo === filtro); });
        $('#openList').innerHTML = !online ? vazio('Você está offline', 'Ligue o botão acima para ver pedidos.')
          : abertos.length ? abertos.map(function (p) { return cardHTML(p, 'open'); }).join('') : vazio('Nenhum pedido aberto agora', 'Assim que uma empresa ou passageiro chamar, aparece aqui na hora.');
      }
    }
    // Admin
    $('#drvList').innerHTML = drivers.length ? drivers.map(function (d) {
      return '<div class="card"><b>' + esc(d.nome) + '</b> · ' + esc(d.placa) + ' · CPF ' + esc(d.cpf) + ' · CNH ' + esc(d.cnh) + (d.foto ? ' · foto: ' + esc(d.foto) : '') + '<br><span class="mute small">Status: ' + (d.status === 'approved' ? 'Aprovado' : d.status === 'pending' ? 'Aguardando aprovação' : esc(d.status)) + '</span>' +
        (d.status === 'pending' ? ' <button class="btn btn-primary btn-sm" data-act="aprovar" data-id="' + esc(d.id) + '" style="margin-left:8px">Aprovar</button>' : '') + '</div>';
    }).join('') : vazio('Nenhum motorista cadastrado ainda', 'Os cadastros de motoristas aparecem aqui para aprovação.');
    $('#adminList').innerHTML = pedidos.length ? pedidos.map(function (p) { return cardHTML(p, 'cli'); }).join('') : vazio('Nenhum pedido ainda', 'Pedidos e corridas aparecem aqui.');
    $('#storeList').innerHTML = stores.length ? stores.map(function (s) {
      return '<div class="card"><b>' + esc(s.name) + '</b> · ' + esc(s.segment) + (s.phone ? ' · ' + esc(s.phone) : '') + '<br><span class="mute small">Cardápio: ' + (s.menu_enabled ? 'habilitado' : 'desabilitado — só aparece no app quando habilitado') + '</span>' +
        (!s.menu_enabled ? ' <button class="btn btn-primary btn-sm" data-act="habilitar-loja" data-id="' + esc(s.id) + '" style="margin-left:8px">Habilitar cardápio</button>' : '') + '</div>';
    }).join('') : vazio('Nenhuma loja cadastrada ainda', 'Os interesses de lojas aparecem aqui.');
    $('#supList').innerHTML = tickets.length ? tickets.map(function (t) {
      return '<div class="card"><b>' + esc(t.subject) + '</b><br><span class="small">' + esc(t.message) + '</span><br><span class="mute small">' + esc(ago(t.createdAt)) + ' · ' + esc(t.status) + '</span></div>';
    }).join('') : '';
    quote();
  }

  /* ---------- Início ---------- */
  var supConfigured = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
  var banner = $('#testBanner');
  if (supConfigured) { banner.textContent = 'Supabase configurado em config.js — a integração com as tabelas do schema.sql está documentada no README.md.'; }
  fillTar(); setTab('entrega'); render();
  setInterval(function () { if (document.visibilityState === 'visible') render(); }, 60000);
})();
