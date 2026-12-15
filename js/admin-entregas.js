/* Entregas: busca/filtro, detalhe com linha do tempo do dispatch,
   reatribuir motorista, cancelar com motivo, Zap 1 toque.
   Permissão: entregas ver/mexer (servidor repete via admin_can). */
(async function () {
  var s = await MJ.guardAdmin('entregas');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var podeMexer = MJ.canAdmin(s, 'entregas', 'mexer');
  var OPEN = ['created', 'waiting_driver', 'accepted', 'preparing', 'picked_up', 'on_way', 'requested', 'in_progress'];
  var orders = [], rides = [], payments = {}, drivers = [], perfis = {};
  var detalheAberto = null;

  function nomeMotorista(id) {
    if (!id) return '—';
    var p = perfis[id], d = drivers.filter(function (x) { return x.id === id; })[0];
    return (p && p.full_name ? p.full_name : MJ.shortId(id)) + (d && d.plate ? ' · ' + d.plate : '');
  }
  function telMotorista(id) { var p = perfis[id]; return p ? p.phone : null; }
  function clienteDe(kind, d) {
    if (d.guest_name) return { nome: d.guest_name, tel: d.guest_phone };
    var p = d.customer_id ? perfis[d.customer_id] : null;
    return { nome: p ? p.full_name : 'Cliente', tel: p ? p.phone : null };
  }
  function normaliza(t) {
    return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  async function load() {
    var rs = await Promise.all([
      MJ.sb().from('orders').select('id,status,pickup_address,dropoff_address,driver_id,customer_id,guest_name,guest_phone,price_total,driver_amount,company_amount,distance_km,counter_offer_required,notes,created_at,accepted_at,delivered_at,cancelled_at')
        .order('created_at', { ascending: false }).limit(300),
      MJ.sb().from('rides').select('id,status,origin_address,destination_address,driver_id,customer_id,guest_name,guest_phone,price_total,driver_amount,company_amount,distance_km,counter_offer_required,notes,created_at,accepted_at,completed_at,cancelled_at')
        .order('created_at', { ascending: false }).limit(300),
      MJ.sb().from('payments').select('id,order_id,ride_id,status,method,amount,paid_at').order('created_at', { ascending: false }).limit(500),
      MJ.sb().from('drivers').select('id,status,is_online,last_seen_at,plate,service_mode').limit(500),
      MJ.sb().from('profiles').select('id,full_name,phone').limit(1000)
    ]);
    orders = rs[0].data || []; rides = rs[1].data || []; drivers = rs[3].data || [];
    payments = {};
    (rs[2].data || []).forEach(function (p) {
      var k = p.order_id || p.ride_id;
      if (k && !payments[k]) payments[k] = p;
    });
    perfis = {};
    (rs[4].data || []).forEach(function (p) { perfis[p.id] = p; });
    render();
    var alvo = new URLSearchParams(location.search).get('pedido');
    if (alvo && !detalheAberto) {
      var achou = todos().filter(function (x) { return x.d.id === alvo; })[0];
      if (achou) abrirDetalhe(achou.kind, achou.d);
    }
  }
  function todos() {
    return orders.map(function (d) { return { kind: 'order', d: d }; })
      .concat(rides.map(function (d) { return { kind: 'ride', d: d }; }))
      .sort(function (a, b) { return new Date(b.d.created_at) - new Date(a.d.created_at); });
  }
  function filtrados() {
    var q = normaliza(document.getElementById('busca').value);
    var st = document.getElementById('filtroStatus').value;
    var tp = document.getElementById('filtroTipo').value;
    return todos().filter(function (x) {
      if (tp && x.kind !== tp) return false;
      if (st === 'abertos' && OPEN.indexOf(x.d.status) === -1) return false;
      if (st === 'sem_motorista' && (x.d.driver_id || OPEN.indexOf(x.d.status) === -1)) return false;
      if (st === 'contraproposta' && !x.d.counter_offer_required) return false;
      if (st === 'entregues' && ['delivered', 'completed'].indexOf(x.d.status) === -1) return false;
      if (st === 'cancelados' && x.d.status !== 'cancelled') return false;
      if (q) {
        var texto = normaliza([x.d.id, x.d.pickup_address, x.d.origin_address,
          x.d.dropoff_address, x.d.destination_address,
          clienteDe(x.kind, x.d).nome, nomeMotorista(x.d.driver_id)].join(' '));
        if (texto.indexOf(q) === -1) return false;
      }
      return true;
    });
  }
  function render() {
    var all = todos();
    document.getElementById('nAbertas').textContent =
      all.filter(function (x) { return OPEN.indexOf(x.d.status) >= 0; }).length;
    document.getElementById('nSemMotorista').textContent =
      all.filter(function (x) { return !x.d.driver_id && OPEN.indexOf(x.d.status) >= 0; }).length;
    document.getElementById('nContra').textContent =
      all.filter(function (x) { return x.d.counter_offer_required && OPEN.indexOf(x.d.status) >= 0; }).length;
    var hoje = new Date().toDateString();
    document.getElementById('nHoje').textContent = orders.filter(function (d) {
      return d.status === 'delivered' && d.delivered_at
        && new Date(d.delivered_at).toDateString() === hoje;
    }).length;
    var lista = filtrados();
    document.getElementById('list').innerHTML = lista.length ? lista.map(function (x) {
      var d = x.d, pag = payments[d.id];
      return '<button type="button" class="ag-linha" data-detalhe="' + x.kind + ':' + MJ.esc(d.id) + '">'
        + '<span class="ag-linha-main"><strong>' + (x.kind === 'order' ? 'Entrega ' : 'Mototáxi ')
        + MJ.esc(MJ.shortId(d.id)) + '</strong> · ' + MJ.esc(MJ.brl(d.price_total))
        + ' · ' + MJ.when(d.created_at)
        + '<br><span class="small mute">' + MJ.esc(d.pickup_address || d.origin_address)
        + ' → ' + MJ.esc(d.dropoff_address || d.destination_address) + '</span>'
        + '<br><span class="small mute">' + MJ.esc(clienteDe(x.kind, d).nome)
        + ' · Motorista: ' + MJ.esc(nomeMotorista(d.driver_id)) + '</span></span>'
        + MJ.statusBadge(d.status)
        + (d.counter_offer_required && !d.driver_id ? ' <span class="badge counter">contraproposta</span>' : '')
        + ' ' + (pag ? MJ.payBadge(pag.status) : '<span class="badge waiting">Pix a conferir</span>')
        + '</button>';
    }).join('')
      : '<div class="card"><p><strong>Nenhum pedido neste filtro.</strong></p></div>';
  }
  ['busca', 'filtroStatus', 'filtroTipo'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', render);
    document.getElementById(id).addEventListener('change', render);
  });

  var OFERTA = {
    offered: ['chamado, aguardando resposta', 'wait'],
    accepted: ['aceitou', 'ok'],
    declined: ['recusou', 'bad'],
    expired: ['ignorou / expirou', 'bad']
  };
  async function abrirDetalhe(kind, d) {
    detalheAberto = kind + ':' + d.id;
    var cli = clienteDe(kind, d);
    var zapCli = MJ.waPersonLink(cli.tel,
      'Olá, ' + (cli.nome || '') + '! Aqui é do MotoJá, sobre seu pedido ' + MJ.shortId(d.id) + '.');
    var zapMot = d.driver_id ? MJ.waPersonLink(telMotorista(d.driver_id),
      'Olá! Aqui é do MotoJá, sobre o pedido ' + MJ.shortId(d.id) + '.') : null;
    var livres = drivers.filter(function (x) {
      return x.status === 'approved'
        && (kind === 'order'
          ? ['entregador', 'ambos'].indexOf(x.service_mode || 'entregador') >= 0
          : ['mototaxi', 'ambos'].indexOf(x.service_mode || 'entregador') >= 0);
    });
    var overlay = document.createElement('div');
    overlay.className = 'ficha-overlay'; overlay.id = 'detalheOverlay';
    overlay.innerHTML = '<div class="ficha-card" role="dialog" aria-label="Detalhe do pedido">'
      + '<button type="button" class="btn btn-line btn-sm ficha-fechar" data-fechar>Fechar</button>'
      + '<h2>' + (kind === 'order' ? 'Entrega ' : 'Mototáxi ') + MJ.esc(MJ.shortId(d.id)) + '</h2>'
      + '<p>' + MJ.statusBadge(d.status) + ' <strong>' + MJ.esc(MJ.brl(d.price_total)) + '</strong>'
      + '<span class="small mute"> · motorista ' + MJ.esc(MJ.brl(d.driver_amount))
      + ' · empresa ' + MJ.esc(MJ.brl(d.company_amount))
      + (d.distance_km != null ? ' · ' + MJ.esc(d.distance_km) + ' km' : '')
      + ' · criado ' + MJ.when(d.created_at) + '</span></p>'
      + '<div class="gm-bloco"><h3>Rota e pessoas</h3>'
      + '<div class="gm-campo"><span>De</span><strong>' + MJ.esc(d.pickup_address || d.origin_address) + '</strong></div>'
      + '<div class="gm-campo"><span>Para</span><strong>' + MJ.esc(d.dropoff_address || d.destination_address) + '</strong></div>'
      + '<div class="gm-campo"><span>Cliente</span><strong>' + MJ.esc(cli.nome || '—') + '</strong></div>'
      + '<div class="gm-campo"><span>Motorista</span><strong>' + MJ.esc(nomeMotorista(d.driver_id)) + '</strong></div>'
      + (d.notes ? '<div class="gm-campo"><span>Obs.</span><strong>' + MJ.esc(d.notes) + '</strong></div>' : '')
      + '<div class="ag-acoes">'
      + (zapCli ? '<a class="btn btn-sm" target="_blank" rel="noopener" href="' + MJ.esc(zapCli) + '">Zap do cliente</a>' : '')
      + (zapMot ? '<a class="btn btn-sm btn-dark" target="_blank" rel="noopener" href="' + MJ.esc(zapMot) + '">Zap do motorista</a>' : '')
      + '<a class="btn btn-line btn-sm" href="../entrega.html?id=' + MJ.esc(d.id) + '">Ver acompanhamento</a>'
      + '</div></div>'
      + '<div class="gm-bloco"><h3>Linha do tempo das chamadas</h3><div id="timeline">Carregando…</div></div>'
      + (podeMexer && OPEN.indexOf(d.status) >= 0
        ? '<div class="gm-bloco"><h3>Intervir</h3>'
          + (d.counter_offer_required && !d.driver_id
            ? '<div class="ag-acoes"><button type="button" class="btn btn-sm" data-acao="liberar">Liberar pelo valor da tabela</button></div>' : '')
          + '<div class="ag-form"><label>Reatribuir para o motorista'
          + '<select id="reatribuirSelect"><option value="">Escolha um motorista aprovado…</option>'
          + livres.map(function (x) {
              return '<option value="' + MJ.esc(x.id) + '">' + MJ.esc(nomeMotorista(x.id))
                + (MJ.driverIsFresh(x) ? ' · online' : ' · offline') + '</option>';
            }).join('') + '</select></label>'
          + '<div class="ag-acoes"><button type="button" class="btn btn-sm" data-acao="reatribuir">Reatribuir</button></div>'
          + '<label>Motivo do cancelamento<input id="cancelMotivo" maxlength="300" placeholder="Ex.: cliente desistiu, endereço errado…"></label>'
          + '<div class="ag-acoes"><button type="button" class="btn btn-line btn-sm" data-acao="cancelar">Cancelar com motivo</button></div>'
          + '</div><p class="small mute">Reatribuir e cancelar com motivo dependem da migration de gestão rodada no painel; sem ela, o servidor recusa e nada muda.</p></div>'
        : '')
      + '</div>';
    document.body.appendChild(overlay);
    overlay.addEventListener('click', async function (e) {
      if (e.target === overlay || e.target.closest('[data-fechar]')) {
        overlay.remove(); detalheAberto = null; return;
      }
      var b = e.target.closest('[data-acao]'); if (!b) return;
      if (b.dataset.acao === 'liberar') {
        if (!confirm('Liberar pelo valor da tabela já calculado e chamar motorista?')) return;
        var rl = await MJ.adminReleaseCounterOffer(kind, d.id);
        if (rl.error) { MJ.toast('Não liberou: ' + MJ.errMsg(rl.error)); return; }
        MJ.toast('Liberado.'); overlay.remove(); detalheAberto = null; load();
      }
      if (b.dataset.acao === 'reatribuir') {
        var novo = document.getElementById('reatribuirSelect').value;
        if (!novo) { MJ.toast('Escolha o motorista.'); return; }
        if (!confirm('Atribuir este pedido a ' + nomeMotorista(novo) + '?')) return;
        var rr = await MJ.adminReassignDriver(kind, d.id, novo);
        if (rr.error) { MJ.toast('Não reatribuiu: ' + MJ.errMsg(rr.error)); return; }
        MJ.toast('Motorista reatribuído. Avise ele no Zap.'); overlay.remove(); detalheAberto = null; load();
      }
      if (b.dataset.acao === 'cancelar') {
        var motivo = document.getElementById('cancelMotivo').value.trim();
        if (!motivo) { MJ.toast('Informe o motivo do cancelamento.'); return; }
        if (!confirm('Cancelar este pedido? Motivo: ' + motivo)) return;
        var rc = await MJ.adminCancelJob(kind, d.id, motivo);
        if (rc.error) { MJ.toast('Não cancelou: ' + MJ.errMsg(rc.error)); return; }
        MJ.toast('Cancelado com motivo registrado.'); overlay.remove(); detalheAberto = null; load();
      }
    });
    var col = kind === 'order' ? 'order_id' : 'ride_id';
    var ro = await MJ.sb().from('dispatch_offers')
      .select('id,driver_id,status,distance_km,created_at,responded_at,expires_at')
      .eq(col, d.id).order('created_at', { ascending: true }).limit(100);
    var tl = document.getElementById('timeline');
    if (!tl) return;
    if (ro.error) { tl.innerHTML = '<p class="small mute">Não foi possível ler as chamadas: ' + MJ.esc(MJ.errMsg(ro.error)) + '</p>'; return; }
    var ofertas = ro.data || [];
    tl.innerHTML = ofertas.length ? '<ul class="ag-timeline">' + ofertas.map(function (o) {
      var rot = OFERTA[o.status] || [o.status, 'wait'];
      return '<li><span class="ag-ponto ' + rot[1] + '"></span><span><strong>'
        + MJ.esc(nomeMotorista(o.driver_id)) + '</strong> ' + MJ.esc(rot[0])
        + '<br><span class="small mute">chamado ' + MJ.when(o.created_at)
        + (o.distance_km != null ? ' · a ' + MJ.esc(o.distance_km) + ' km da coleta' : '')
        + (o.responded_at ? ' · respondeu ' + MJ.when(o.responded_at) : '')
        + '</span></span></li>';
    }).join('') + '</ul>'
      : '<p class="small mute">Nenhum motorista foi chamado ainda'
        + (d.counter_offer_required ? ' — está aguardando contraproposta/liberação.' : '.') + '</p>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-detalhe]'); if (!b) return;
    var partes = b.dataset.detalhe.split(':');
    var achou = todos().filter(function (x) { return x.kind === partes[0] && x.d.id === partes[1]; })[0];
    if (achou) abrirDetalhe(achou.kind, achou.d);
  });
  load();
  setInterval(function () { if (!document.hidden && !detalheAberto) load(); }, 15000);
})();
