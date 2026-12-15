/* Entregas: busca/filtro, detalhe com linha do tempo do dispatch,
   reatribuir motorista, cancelar com motivo, Zap 1 toque.
   Pacote 2 (2026-12-15): pedido manual do gestor (ligação, WhatsApp,
   presencial), forçar entregue/concluído/cancelado/reabrir, corrigir
   endereço/valor, desconto/reembolso registrado e reatribuir com
   motivo — tudo por RPC com entregas/mexer + motivo no servidor.
   Sem a migration-poderes-pedido-manual rodada, a tela avisa e as
   ações novas recusam no servidor: nada finge sucesso.
   Permissão: entregas ver/mexer (servidor repete via admin_can). */
(async function () {
  var s = await MJ.guardAdmin('entregas');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var podeMexer = MJ.canAdmin(s, 'entregas', 'mexer');
  var btnManual = document.getElementById('btnPedidoManual');
  btnManual.hidden = !podeMexer;
  var OPEN = ['created', 'waiting_driver', 'accepted', 'preparing', 'picked_up', 'on_way', 'requested', 'in_progress'];
  var FONTE_LABEL = { ligacao: 'ligação', whatsapp: 'WhatsApp', presencial: 'presencial', outro: 'outro' };
  var orders = [], rides = [], payments = {}, drivers = [], perfis = {};
  var detalheAberto = null;
  var migrationP2 = true;
  var pedidosPausados = false;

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
  function motoristasPara(kind) {
    return drivers.filter(function (x) {
      if (x.status !== 'approved' || x.archived_at || x.anonymized_at) return false;
      if (x.suspended_until && Date.parse(x.suspended_until) > Date.now()) return false;
      return kind === 'order'
        ? ['entregador', 'ambos'].indexOf(x.service_mode || 'entregador') >= 0
        : ['mototaxi', 'ambos'].indexOf(x.service_mode || 'entregador') >= 0;
    });
  }
  function opcoesMotorista(kind, vazio) {
    return '<option value="">' + MJ.esc(vazio) + '</option>'
      + motoristasPara(kind).map(function (x) {
          return '<option value="' + MJ.esc(x.id) + '">' + MJ.esc(nomeMotorista(x.id))
            + (MJ.driverIsFresh(x) ? ' · online' : ' · offline') + '</option>';
        }).join('');
  }
  function renderAviso() {
    var partes = [];
    if (!migrationP2) {
      partes.push('<div class="ag-pausado">⚠ Pedido manual, forçar status, corrigir valor e desconto/reembolso dependem da migration-poderes-pedido-manual-2026-12-15.sql, ainda não rodada no Supabase. Até lá, essas ações recusam no servidor e nada grava pela metade.</div>');
    }
    if (!podeMexer) {
      partes.push('<div class="ag-pausado">Seu cargo só vê esta área: dá para acompanhar pedidos, mas não criar pedido manual nem intervir.</div>');
    }
    if (pedidosPausados && podeMexer) {
      partes.push('<div class="ag-pausado">Pedidos do cliente estão <strong>pausados</strong>. Pedido manual do gestor fura a pausa, com o motivo registrado na auditoria.</div>');
    }
    document.getElementById('avisoPedidoManual').innerHTML = partes.join('');
  }

  /* Colunas do Pacote 2 podem não existir ainda: tenta com elas e,
     se o banco disser que não existem, volta às colunas antigas e
     avisa — a lista nunca quebra por causa da migration pendente. */
  async function buscarJobs(tabela, base, manual) {
    var r = await MJ.sb().from(tabela).select(base + manual)
      .order('created_at', { ascending: false }).limit(300);
    if (!r.error) return r.data || [];
    var msg = String((r.error && r.error.message) || '');
    if (/manual_source|manual_created_by|manual_reason|discount_amount|refund_amount/.test(msg)) {
      migrationP2 = false;
      var r2 = await MJ.sb().from(tabela).select(base)
        .order('created_at', { ascending: false }).limit(300);
      return r2.data || [];
    }
    return [];
  }
  async function buscarMotoristas() {
    var base = 'id,status,is_online,last_seen_at,plate,service_mode';
    var r = await MJ.sb().from('drivers')
      .select(base + ',cnh_expires_at,suspended_until,archived_at,anonymized_at')
      .limit(500);
    if (!r.error) return r.data || [];
    var r2 = await MJ.sb().from('drivers').select(base).limit(500);
    return r2.data || [];
  }

  async function load() {
    var manualCols = ',manual_source,manual_created_by,manual_reason,discount_amount,refund_amount';
    var rs = await Promise.all([
      buscarJobs('orders',
        'id,status,pickup_address,dropoff_address,driver_id,customer_id,guest_name,guest_phone,price_total,driver_amount,company_amount,distance_km,counter_offer_required,notes,payment_method,created_at,accepted_at,delivered_at,cancelled_at',
        manualCols),
      buscarJobs('rides',
        'id,status,origin_address,destination_address,driver_id,customer_id,guest_name,guest_phone,price_total,driver_amount,company_amount,distance_km,counter_offer_required,notes,payment_method,created_at,accepted_at,completed_at,cancelled_at',
        manualCols),
      MJ.sb().from('payments').select('id,order_id,ride_id,status,method,amount,paid_at').order('created_at', { ascending: false }).limit(500),
      buscarMotoristas(),
      MJ.sb().from('profiles').select('id,full_name,phone').limit(1000),
      MJ.sb().from('operation_settings').select('orders_paused').eq('id', 1).maybeSingle()
    ]);
    orders = rs[0]; rides = rs[1]; drivers = rs[3];
    payments = {};
    (rs[2].data || []).forEach(function (p) {
      var k = p.order_id || p.ride_id;
      if (k && !payments[k]) payments[k] = p;
    });
    perfis = {};
    (rs[4].data || []).forEach(function (p) { perfis[p.id] = p; });
    pedidosPausados = !!(rs[5].data && rs[5].data.orders_paused);
    renderAviso();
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
    var origem = document.getElementById('filtroOrigem').value;
    return todos().filter(function (x) {
      if (tp && x.kind !== tp) return false;
      if (origem === 'manual' && !x.d.manual_source) return false;
      if (origem === 'normal' && x.d.manual_source) return false;
      if (st === 'abertos' && OPEN.indexOf(x.d.status) === -1) return false;
      if (st === 'sem_motorista' && (x.d.driver_id || OPEN.indexOf(x.d.status) === -1)) return false;
      if (st === 'contraproposta' && !x.d.counter_offer_required) return false;
      if (st === 'entregues' && ['delivered', 'completed'].indexOf(x.d.status) === -1) return false;
      if (st === 'cancelados' && x.d.status !== 'cancelled') return false;
      if (q) {
        var texto = normaliza([x.d.id, x.d.pickup_address, x.d.origin_address,
          x.d.dropoff_address, x.d.destination_address,
          clienteDe(x.kind, x.d).nome, nomeMotorista(x.d.driver_id),
          x.d.manual_source ? 'manual ' + (FONTE_LABEL[x.d.manual_source] || '') : ''].join(' '));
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
        + (+d.discount_amount > 0 ? ' <span class="small mute">(desconto ' + MJ.esc(MJ.brl(d.discount_amount)) + ')</span>' : '')
        + ' · ' + MJ.when(d.created_at)
        + '<br><span class="small mute">' + MJ.esc(d.pickup_address || d.origin_address)
        + ' → ' + MJ.esc(d.dropoff_address || d.destination_address) + '</span>'
        + '<br><span class="small mute">' + MJ.esc(clienteDe(x.kind, d).nome)
        + ' · Motorista: ' + MJ.esc(nomeMotorista(d.driver_id)) + '</span></span>'
        + (d.manual_source ? '<span class="badge manual">manual · ' + MJ.esc(FONTE_LABEL[d.manual_source] || d.manual_source) + '</span> ' : '')
        + MJ.statusBadge(d.status)
        + (d.counter_offer_required && !d.driver_id ? ' <span class="badge counter">contraproposta</span>' : '')
        + ' ' + (pag ? MJ.payBadge(pag.status) : '<span class="badge waiting">Pix a conferir</span>')
        + '</button>';
    }).join('')
      : '<div class="card"><p><strong>Nenhum pedido neste filtro.</strong></p></div>';
  }
  ['busca', 'filtroStatus', 'filtroTipo', 'filtroOrigem'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', render);
    document.getElementById(id).addEventListener('change', render);
  });

  function texto(id) {
    var el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }
  function numero(id) {
    var v = texto(id);
    return v === '' ? null : MJ.num(v);
  }
  function motivoDe(id, rotulo) {
    var m = texto(id);
    if (m.length < 3) {
      MJ.toast('Informe o motivo ' + rotulo + ' (fica registrado na auditoria).');
      return null;
    }
    return m;
  }

  /* ---------- Novo pedido manual ---------- */
  function abrirFormManual() {
    if (!podeMexer) return;
    var overlay = document.createElement('div');
    overlay.className = 'ficha-overlay'; overlay.id = 'manualOverlay';
    overlay.innerHTML = '<div class="ficha-card ag-manual-card" role="dialog" aria-label="Novo pedido manual">'
      + '<button type="button" class="btn btn-line btn-sm ficha-fechar" data-fechar>Fechar</button>'
      + '<h2>Novo pedido manual</h2>'
      + '<p class="small mute">Para pedido que chegou por ligação, WhatsApp ou presencial. '
      + 'Pagamento só Pix ou cartão, nunca dinheiro vivo. Mototáxi só com autorização da Prefeitura.</p>'
      + (pedidosPausados
        ? '<div class="ag-pausado">Pedidos do cliente estão pausados: este manual fura a pausa e o motivo fica registrado.</div>' : '')
      + (!migrationP2
        ? '<div class="ag-pausado">⚠ A migration do pedido manual ainda não foi rodada no Supabase: ao salvar, o servidor recusa e nada grava.</div>' : '')
      + '<div class="ag-form" id="manualForm">'
      + '<div class="ag-grid2">'
      + '<label>Tipo<select id="mTipo"><option value="order">Entrega</option>'
      + '<option value="ride">Mototáxi (só com autorização da Prefeitura)</option></select></label>'
      + '<label>Chegou por<select id="mFonte"><option value="ligacao">Ligação</option>'
      + '<option value="whatsapp">WhatsApp</option><option value="presencial">Presencial</option>'
      + '<option value="outro">Outro</option></select></label>'
      + '<label>Nome do cliente<input id="mNome" maxlength="120" autocomplete="off" placeholder="Nome de quem pediu"></label>'
      + '<label>Telefone do cliente (DDD + número)<input id="mTel" maxlength="20" inputmode="tel" autocomplete="off" placeholder="31 99999-9999"></label>'
      + '</div>'
      + '<label>Origem (coleta / embarque)<input id="mOrigem" maxlength="500" placeholder="Rua, número, bairro"></label>'
      + '<label>Destino (entrega / desembarque)<input id="mDestino" maxlength="500" placeholder="Rua, número, bairro"></label>'
      + '<div class="ag-grid2">'
      + '<label>Distância em km (preço pela tabela)<input id="mDistancia" maxlength="10" inputmode="decimal" placeholder="Ex.: 3,2"></label>'
      + '<label>OU valor total manual (R$)<input id="mValor" maxlength="10" inputmode="decimal" placeholder="Ex.: 15,00"></label>'
      + '<label>Desconto (R$, opcional)<input id="mDesconto" maxlength="10" inputmode="decimal" placeholder="0,00"></label>'
      + '<label>Pagamento<select id="mPagamento"><option value="pix">Pix</option>'
      + '<option value="card">Cartão</option></select></label>'
      + '</div>'
      + '<p class="small mute" id="mEstimativa">Informe a distância para preço pela tabela, ou o valor total manual justificado no motivo. Split proporcional da tabela ativa (hoje 78% motorista / 22% empresa); desconto sai da empresa, não do motorista.</p>'
      + '<label>Motorista já atribuído (opcional)<select id="mMotorista">'
      + opcoesMotorista('order', 'Nenhum: chamar pelo dispatch')
      + '</select></label>'
      + '<label>Observações<input id="mObs" maxlength="1000" placeholder="Ex.: portaria, troco no Pix, encomenda frágil…"></label>'
      + '<details class="ag-coords"><summary>Coordenadas (opcional, ajuda o dispatch a achar o mais perto)</summary>'
      + '<div class="ag-grid2">'
      + '<label>Latitude origem<input id="mOrigemLat" maxlength="20" inputmode="decimal" placeholder="-20.6700"></label>'
      + '<label>Longitude origem<input id="mOrigemLng" maxlength="20" inputmode="decimal" placeholder="-44.0600"></label>'
      + '<label>Latitude destino<input id="mDestinoLat" maxlength="20" inputmode="decimal" placeholder="-20.6800"></label>'
      + '<label>Longitude destino<input id="mDestinoLng" maxlength="20" inputmode="decimal" placeholder="-44.0700"></label>'
      + '</div></details>'
      + '<label>Motivo do pedido manual (obrigatório)<textarea id="mMotivo" maxlength="500" rows="2" placeholder="Ex.: cliente ligou pedindo entrega da farmácia, sem baixar o app"></textarea></label>'
      + '<div class="ag-acoes"><button type="button" class="btn" data-criar-manual>Criar pedido manual</button></div>'
      + '</div><div id="manualResultado"></div></div>';
    document.body.appendChild(overlay);

    function estimativa() {
      var km = numero('mDistancia'), valor = numero('mValor');
      var el = document.getElementById('mEstimativa');
      if (valor != null && isFinite(valor) && valor > 0) {
        el.textContent = 'Valor manual de ' + MJ.brl(valor)
          + ': split proporcional da tabela ativa, justificado pelo motivo.';
      } else if (km != null && isFinite(km) && km > 0) {
        var p = MJ.priceFor(km);
        el.textContent = p
          ? 'Estimativa pela tabela: ' + MJ.brl(p.total) + ' (motorista '
            + MJ.brl(p.driver) + ' · empresa ' + MJ.brl(p.company)
            + '). Quem calcula de verdade é o servidor.'
          : 'Confira a distância.';
      }
    }
    ['mDistancia', 'mValor'].forEach(function (id) {
      document.getElementById(id).addEventListener('input', estimativa);
    });
    document.getElementById('mTipo').addEventListener('change', function (e) {
      document.getElementById('mMotorista').innerHTML =
        opcoesMotorista(e.target.value, 'Nenhum: chamar pelo dispatch');
    });

    overlay.addEventListener('click', async function (e) {
      if (e.target === overlay || e.target.closest('[data-fechar]')) {
        overlay.remove(); load(); return;
      }
      var b = e.target.closest('[data-criar-manual]');
      if (!b) return;
      var tipo = document.getElementById('mTipo').value;
      var nome = texto('mNome'), tel = texto('mTel');
      var origem = texto('mOrigem'), destino = texto('mDestino');
      var distancia = numero('mDistancia'), valor = numero('mValor');
      var desconto = numero('mDesconto') || 0;
      var motivo = motivoDe('mMotivo', 'do pedido manual');
      if (!motivo) return;
      if (nome.length < 2) { MJ.toast('Informe o nome do cliente.'); return; }
      if (!MJ.telefoneValido(tel)) { MJ.toast('Telefone inválido: informe DDD + número.'); return; }
      if (origem.length < 5 || destino.length < 5) {
        MJ.toast('Informe origem e destino completos (rua, número, bairro).'); return;
      }
      if (origem.toLowerCase() === destino.toLowerCase()) {
        MJ.toast('Origem e destino são o mesmo endereço.'); return;
      }
      if ((distancia == null) === (valor == null)) {
        MJ.toast('Informe a distância em km OU o valor total manual (só um dos dois).'); return;
      }
      if (distancia != null && (!isFinite(distancia) || distancia <= 0 || distancia > 50)) {
        MJ.toast('Distância fora da área do piloto (até 50 km).'); return;
      }
      if (valor != null && (!isFinite(valor) || valor <= 0 || valor > 1000)) {
        MJ.toast('Valor total manual inválido.'); return;
      }
      if (!isFinite(desconto) || desconto < 0) { MJ.toast('Confira o desconto.'); return; }
      var coords = ['mOrigemLat', 'mOrigemLng', 'mDestinoLat', 'mDestinoLng']
        .map(numero);
      var coordsPreenchidas = coords.filter(function (c) { return c != null; }).length;
      if (coordsPreenchidas !== 0 && coordsPreenchidas !== 4) {
        MJ.toast('Coordenadas incompletas: informe as quatro ou nenhuma.'); return;
      }
      if (coords.some(function (c) { return c != null && !isFinite(c); })) {
        MJ.toast('Confira as coordenadas.'); return;
      }
      var motoristaId = document.getElementById('mMotorista').value || null;
      if (!confirm('Criar ' + (tipo === 'order' ? 'entrega' : 'mototáxi') + ' manual para '
        + nome + (motoristaId ? ', já atribuída a ' + nomeMotorista(motoristaId) : ', chamando motorista pelo dispatch')
        + '? Motivo: ' + motivo)) return;
      b.disabled = true;
      var r = await MJ.adminCreateManualJob({
        kind: tipo, clienteNome: nome, clienteTel: tel,
        origem: origem, destino: destino,
        origemLat: coords[0], origemLng: coords[1],
        destinoLat: coords[2], destinoLng: coords[3],
        distanciaKm: distancia, valorManual: valor,
        pagamento: document.getElementById('mPagamento').value,
        obs: texto('mObs') || null,
        fonte: document.getElementById('mFonte').value,
        motivo: motivo, motoristaId: motoristaId, desconto: desconto
      });
      b.disabled = false;
      if (r.error || !r.data || !r.data.length) {
        MJ.toast('Não criou: ' + MJ.errMsg(r.error)
          + (migrationP2 ? '' : ' (migration do pedido manual ainda não rodada)'));
        return;
      }
      var rec = r.data[0];
      var link = 'https://motoja.eaclique.com.br/pedir.html?token='
        + encodeURIComponent(rec.tracking_token || '');
      var zap = MJ.waPersonLink(tel,
        'Olá, ' + nome + '! Aqui é do MotoJá. Seu pedido foi registrado: '
        + 'acompanhe por aqui: ' + link);
      document.getElementById('manualForm').hidden = true;
      document.getElementById('manualResultado').innerHTML =
        '<div class="gm-bloco"><h3>Pedido manual criado</h3>'
        + '<p><strong>' + (tipo === 'order' ? 'Entrega ' : 'Mototáxi ')
        + MJ.esc(MJ.shortId(rec.record_id)) + '</strong> · '
        + MJ.statusBadge(rec.job_status) + '</p>'
        + '<div class="gm-campo"><span>Total</span><strong>' + MJ.esc(MJ.brl(rec.price_total)) + '</strong></div>'
        + (+rec.discount_amount > 0
          ? '<div class="gm-campo"><span>Desconto</span><strong>− ' + MJ.esc(MJ.brl(rec.discount_amount)) + '</strong></div>' : '')
        + '<div class="gm-campo"><span>Cliente deve</span><strong>' + MJ.esc(MJ.brl(rec.amount_due)) + '</strong></div>'
        + '<div class="gm-campo"><span>Motorista / empresa</span><strong>'
        + MJ.esc(MJ.brl(rec.driver_amount)) + ' / ' + MJ.esc(MJ.brl(rec.company_amount)) + '</strong></div>'
        + (rec.dispatch_status
          ? '<div class="gm-campo"><span>Dispatch</span><strong>' + MJ.esc(rec.dispatch_status) + '</strong></div>' : '')
        + '<p class="small mute">Link de acompanhamento do cliente (mostrado uma vez, trate como senha dele):<br>'
        + '<a href="' + MJ.esc(link) + '" target="_blank" rel="noopener">' + MJ.esc(link) + '</a></p>'
        + '<div class="ag-acoes">'
        + (zap ? '<a class="btn btn-sm" target="_blank" rel="noopener" href="' + MJ.esc(zap) + '">Enviar link no Zap do cliente</a>' : '')
        + '<button type="button" class="btn btn-line btn-sm" data-fechar>Fechar</button>'
        + '</div></div>';
      MJ.toast('Pedido manual criado: ' + MJ.brl(rec.price_total) + '.');
      load();
    });
  }
  btnManual.addEventListener('click', abrirFormManual);

  /* ---------- Detalhe + intervenções ---------- */
  var OFERTA = {
    offered: ['chamado, aguardando resposta', 'wait'],
    accepted: ['aceitou', 'ok'],
    declined: ['recusou', 'bad'],
    expired: ['ignorou / expirou', 'bad']
  };
  function poderesHtml(kind, d) {
    if (!podeMexer) {
      return '<div class="gm-bloco"><h3>Intervir</h3>'
        + '<p class="small mute">Seu cargo só vê esta área: sem botão de mexer.</p></div>';
    }
    var aberto = OPEN.indexOf(d.status) >= 0;
    var encerrado = ['delivered', 'completed'].indexOf(d.status) >= 0;
    var rotuloFim = kind === 'order' ? 'entregue' : 'concluído';
    var h = '';
    if (aberto) {
      h += '<div class="gm-bloco"><h3>Intervir</h3>'
        + (d.counter_offer_required && !d.driver_id
          ? '<div class="ag-acoes"><button type="button" class="btn btn-sm" data-acao="liberar">Liberar pelo valor da tabela</button></div>' : '')
        + '<div class="ag-form"><label>Reatribuir para o motorista'
        + '<select id="reatribuirSelect">' + opcoesMotorista(kind, 'Escolha um motorista aprovado…')
        + '</select></label>'
        + '<label>Motivo da reatribuição<input id="reatribuirMotivo" maxlength="500" placeholder="Ex.: motorista original quebrou a moto"></label>'
        + '<div class="ag-acoes"><button type="button" class="btn btn-sm" data-acao="reatribuir">Reatribuir com motivo</button></div>'
        + '<label>Motivo do cancelamento<input id="cancelMotivo" maxlength="500" placeholder="Ex.: cliente desistiu, endereço errado…"></label>'
        + '<div class="ag-acoes"><button type="button" class="btn btn-line btn-sm" data-acao="cancelar">Cancelar com motivo</button></div>'
        + '</div></div>';
    }
    h += '<div class="gm-bloco"><h3>Forçar status</h3><div class="ag-form">'
      + '<label>Motivo (obrigatório)<input id="forcaMotivo" maxlength="500" placeholder="Ex.: cliente confirmou recebimento no Zap"></label>'
      + '<div class="ag-acoes">'
      + (aberto
        ? '<button type="button" class="btn btn-sm" data-acao="forcar-fim">Forçar ' + rotuloFim + '</button>' : '')
      + (encerrado || d.status === 'cancelled'
        ? '<button type="button" class="btn btn-sm" data-acao="reabrir">Reabrir (aguardando motorista)</button>' : '')
      + '</div><p class="small mute">Forçar ' + rotuloFim + ' expira chamadas abertas e recalcula o total do motorista sem duplicar. '
      + 'Reabrir limpa o motorista, renova o link do cliente e chama o dispatch de novo; com reembolso registrado não reabre.</p>'
      + '</div></div>';
    if (d.status !== 'cancelled') {
      h += '<div class="gm-bloco"><h3>Corrigir endereço / valor</h3><div class="ag-form">'
        + '<label>Origem<input id="corrigeOrigem" maxlength="500" value="'
        + MJ.esc(d.pickup_address || d.origin_address) + '"' + (encerrado ? ' disabled' : '') + '></label>'
        + '<label>Destino<input id="corrigeDestino" maxlength="500" value="'
        + MJ.esc(d.dropoff_address || d.destination_address) + '"' + (encerrado ? ' disabled' : '') + '></label>'
        + '<div class="ag-grid2">'
        + '<label>Novo total (R$)<input id="corrigeTotal" maxlength="10" inputmode="decimal" value="'
        + MJ.esc(String(d.price_total).replace('.', ',')) + '"></label>'
        + '<label>Parte do motorista (opcional)<input id="corrigeMotorista" maxlength="10" inputmode="decimal" placeholder="vazio = proporcional"></label>'
        + '<label>Parte da empresa (opcional)<input id="corrigeEmpresa" maxlength="10" inputmode="decimal" placeholder="vazio = proporcional"></label>'
        + '</div>'
        + '<label>Justificativa da correção<input id="corrigeMotivo" maxlength="500" placeholder="Ex.: endereço digitado errado na ligação"></label>'
        + '<div class="ag-acoes"><button type="button" class="btn btn-sm" data-acao="corrigir">Corrigir com justificativa</button></div>'
        + '<p class="small mute">Antes/depois fica na auditoria. Pagamento já confirmado barra mudar o valor: a diferença vira desconto ou reembolso abaixo.'
        + (encerrado ? ' Já ' + rotuloFim + ': endereço é histórico e não muda.' : '') + '</p>'
        + '</div></div>';
    }
    h += '<div class="gm-bloco"><h3>Desconto / reembolso</h3><div class="ag-form">'
      + '<div class="ag-grid2">'
      + '<label>Tipo<select id="ajusteTipo"><option value="discount">Desconto ao cliente</option>'
      + '<option value="refund">Reembolso ao cliente</option></select></label>'
      + '<label>Valor (R$)<input id="ajusteValor" maxlength="10" inputmode="decimal" placeholder="Ex.: 2,00"></label>'
      + '</div>'
      + '<label>Motivo<input id="ajusteMotivo" maxlength="500" placeholder="Ex.: atraso na coleta, combinado no Zap"></label>'
      + '<div class="ag-acoes"><button type="button" class="btn btn-sm" data-acao="ajuste">Registrar desconto/reembolso</button></div>'
      + '<p class="small mute">Desconto sai da empresa (split do motorista não muda) e não passa do total. '
      + 'Reembolso fica pendente de devolução manual no financeiro, sem gateway.</p>'
      + '</div>'
      + '<p class="small mute">Ações novas dependem da migration-poderes-pedido-manual rodada no painel; sem ela, o servidor recusa e nada muda.</p></div>';
    return h;
  }

  async function abrirDetalhe(kind, d) {
    detalheAberto = kind + ':' + d.id;
    var cli = clienteDe(kind, d);
    var pag = payments[d.id];
    var zapCli = MJ.waPersonLink(cli.tel,
      'Olá, ' + (cli.nome || '') + '! Aqui é do MotoJá, sobre seu pedido ' + MJ.shortId(d.id) + '.');
    var zapMot = d.driver_id ? MJ.waPersonLink(telMotorista(d.driver_id),
      'Olá! Aqui é do MotoJá, sobre o pedido ' + MJ.shortId(d.id) + '.') : null;
    var overlay = document.createElement('div');
    overlay.className = 'ficha-overlay'; overlay.id = 'detalheOverlay';
    overlay.innerHTML = '<div class="ficha-card" role="dialog" aria-label="Detalhe do pedido">'
      + '<button type="button" class="btn btn-line btn-sm ficha-fechar" data-fechar>Fechar</button>'
      + '<h2>' + (kind === 'order' ? 'Entrega ' : 'Mototáxi ') + MJ.esc(MJ.shortId(d.id)) + '</h2>'
      + '<p>' + MJ.statusBadge(d.status)
      + (d.manual_source ? ' <span class="badge manual">manual · ' + MJ.esc(FONTE_LABEL[d.manual_source] || d.manual_source) + '</span>' : '')
      + ' <strong>' + MJ.esc(MJ.brl(d.price_total)) + '</strong>'
      + '<span class="small mute"> · motorista ' + MJ.esc(MJ.brl(d.driver_amount))
      + ' · empresa ' + MJ.esc(MJ.brl(d.company_amount))
      + (d.distance_km != null ? ' · ' + MJ.esc(d.distance_km) + ' km' : '')
      + ' · criado ' + MJ.when(d.created_at) + '</span></p>'
      + '<div class="gm-bloco"><h3>Rota e pessoas</h3>'
      + '<div class="gm-campo"><span>De</span><strong>' + MJ.esc(d.pickup_address || d.origin_address) + '</strong></div>'
      + '<div class="gm-campo"><span>Para</span><strong>' + MJ.esc(d.dropoff_address || d.destination_address) + '</strong></div>'
      + '<div class="gm-campo"><span>Cliente</span><strong>' + MJ.esc(cli.nome || '—') + '</strong></div>'
      + '<div class="gm-campo"><span>Motorista</span><strong>' + MJ.esc(nomeMotorista(d.driver_id)) + '</strong></div>'
      + '<div class="gm-campo"><span>Pagamento</span><strong>'
      + MJ.esc(d.payment_method === 'card' ? 'Cartão' : 'Pix')
      + (pag ? ' · ' + MJ.esc(pag.status) : ' · a conferir') + '</strong></div>'
      + (d.manual_source
        ? '<div class="gm-campo"><span>Origem</span><strong>Manual do gestor · '
          + MJ.esc(FONTE_LABEL[d.manual_source] || d.manual_source) + '</strong></div>'
          + (d.manual_reason
            ? '<div class="gm-campo"><span>Motivo manual</span><strong>' + MJ.esc(d.manual_reason) + '</strong></div>' : '')
        : '')
      + (+d.discount_amount > 0
        ? '<div class="gm-campo"><span>Desconto</span><strong>− ' + MJ.esc(MJ.brl(d.discount_amount))
          + ' · cliente deve ' + MJ.esc(MJ.brl(+d.price_total - +d.discount_amount)) + '</strong></div>' : '')
      + (+d.refund_amount > 0
        ? '<div class="gm-campo"><span>Reembolso registrado</span><strong>' + MJ.esc(MJ.brl(d.refund_amount))
          + ' (devolução manual pendente)</strong></div>' : '')
      + (d.notes ? '<div class="gm-campo"><span>Obs.</span><strong>' + MJ.esc(d.notes) + '</strong></div>' : '')
      + '<div class="ag-acoes">'
      + (zapCli ? '<a class="btn btn-sm" target="_blank" rel="noopener" href="' + MJ.esc(zapCli) + '">Zap do cliente</a>' : '')
      + (zapMot ? '<a class="btn btn-sm btn-dark" target="_blank" rel="noopener" href="' + MJ.esc(zapMot) + '">Zap do motorista</a>' : '')
      + '<a class="btn btn-line btn-sm" href="../entrega.html?id=' + MJ.esc(d.id) + '">Ver acompanhamento</a>'
      + '</div></div>'
      + '<div class="gm-bloco"><h3>Linha do tempo das chamadas</h3><div id="timeline">Carregando…</div></div>'
      + poderesHtml(kind, d)
      + '</div>';
    document.body.appendChild(overlay);
    overlay.addEventListener('click', async function (e) {
      if (e.target === overlay || e.target.closest('[data-fechar]')) {
        overlay.remove(); detalheAberto = null; return;
      }
      var b = e.target.closest('[data-acao]'); if (!b) return;
      var acao = b.dataset.acao;
      function fecharEAtualizar(msg) {
        MJ.toast(msg); overlay.remove(); detalheAberto = null; load();
      }
      if (acao === 'liberar') {
        if (!confirm('Liberar pelo valor da tabela já calculado e chamar motorista?')) return;
        var rl = await MJ.adminReleaseCounterOffer(kind, d.id);
        if (rl.error) { MJ.toast('Não liberou: ' + MJ.errMsg(rl.error)); return; }
        fecharEAtualizar('Liberado.');
      }
      if (acao === 'reatribuir') {
        var novo = document.getElementById('reatribuirSelect').value;
        if (!novo) { MJ.toast('Escolha o motorista.'); return; }
        var motivoR = motivoDe('reatribuirMotivo', 'da reatribuição');
        if (!motivoR) return;
        if (!confirm('Atribuir este pedido a ' + nomeMotorista(novo) + '? Motivo: ' + motivoR)) return;
        var rr = await MJ.adminReassignDriverManual(kind, d.id, novo, motivoR);
        if (rr.error) { MJ.toast('Não reatribuiu: ' + MJ.errMsg(rr.error)); return; }
        fecharEAtualizar('Motorista reatribuído com motivo. Avise ele no Zap.');
      }
      if (acao === 'cancelar') {
        var motivoC = motivoDe('cancelMotivo', 'do cancelamento');
        if (!motivoC) return;
        if (!confirm('Cancelar este pedido? Motivo: ' + motivoC)) return;
        var rc = await MJ.adminCancelJob(kind, d.id, motivoC);
        if (rc.error) { MJ.toast('Não cancelou: ' + MJ.errMsg(rc.error)); return; }
        fecharEAtualizar('Cancelado com motivo registrado.');
      }
      if (acao === 'forcar-fim' || acao === 'reabrir') {
        var motivoF = motivoDe('forcaMotivo', 'de forçar o status');
        if (!motivoF) return;
        var alvo = acao === 'reabrir' ? 'waiting_driver'
          : (kind === 'order' ? 'delivered' : 'completed');
        var rotulo = alvo === 'waiting_driver' ? 'reabrir aguardando motorista'
          : 'forçar ' + (kind === 'order' ? 'entregue' : 'concluído');
        if (!confirm('Confirmar: ' + rotulo + '? Motivo: ' + motivoF)) return;
        var rf = await MJ.adminForceJobStatus(kind, d.id, alvo, motivoF);
        if (rf.error) { MJ.toast('Não forçou: ' + MJ.errMsg(rf.error)); return; }
        fecharEAtualizar(alvo === 'waiting_driver'
          ? 'Reaberto: dispatch chamado de novo.'
          : 'Status forçado com motivo registrado.');
      }
      if (acao === 'corrigir') {
        var motivoJ = motivoDe('corrigeMotivo', 'da correção');
        if (!motivoJ) return;
        var origemNova = texto('corrigeOrigem');
        var destinoNovo = texto('corrigeDestino');
        var totalNovo = numero('corrigeTotal');
        var parteMot = numero('corrigeMotorista');
        var parteEmp = numero('corrigeEmpresa');
        var dados = { motivo: motivoJ };
        if (origemNova && origemNova !== (d.pickup_address || d.origin_address)) dados.origem = origemNova;
        if (destinoNovo && destinoNovo !== (d.dropoff_address || d.destination_address)) dados.destino = destinoNovo;
        if (totalNovo != null && Math.abs(totalNovo - +d.price_total) > 0.004) dados.novoTotal = totalNovo;
        if ((parteMot == null) !== (parteEmp == null)) {
          MJ.toast('Split explícito exige parte do motorista E da empresa.'); return;
        }
        if (parteMot != null) {
          dados.parteMotorista = parteMot; dados.parteEmpresa = parteEmp;
          var totalRef = dados.novoTotal != null ? dados.novoTotal : +d.price_total;
          if (Math.abs(parteMot + parteEmp - totalRef) > 0.005) {
            MJ.toast('Motorista + empresa tem que somar o total (' + MJ.brl(totalRef) + ').'); return;
          }
        }
        if (!dados.origem && !dados.destino && dados.novoTotal == null && parteMot == null) {
          MJ.toast('Nada mudou: altere endereço e/ou valor antes de corrigir.'); return;
        }
        if (!confirm('Corrigir este pedido? Justificativa: ' + motivoJ)) return;
        var rj = await MJ.adminCorrectJob(kind, d.id, dados);
        if (rj.error) { MJ.toast('Não corrigiu: ' + MJ.errMsg(rj.error)); return; }
        fecharEAtualizar('Corrigido com antes/depois na auditoria.');
      }
      if (acao === 'ajuste') {
        var tipoAjuste = document.getElementById('ajusteTipo').value;
        var valorAjuste = numero('ajusteValor');
        var motivoA = motivoDe('ajusteMotivo', 'do desconto/reembolso');
        if (!motivoA) return;
        if (valorAjuste == null || !isFinite(valorAjuste) || valorAjuste <= 0) {
          MJ.toast('Informe o valor do desconto/reembolso.'); return;
        }
        if (!confirm('Registrar ' + (tipoAjuste === 'discount' ? 'desconto' : 'reembolso')
          + ' de ' + MJ.brl(valorAjuste) + '? Motivo: ' + motivoA)) return;
        var ra = await MJ.adminRegisterJobAdjustment(kind, d.id, tipoAjuste, valorAjuste, motivoA);
        if (ra.error) { MJ.toast('Não registrou: ' + MJ.errMsg(ra.error)); return; }
        fecharEAtualizar(tipoAjuste === 'discount'
          ? 'Desconto registrado (sai da empresa).'
          : 'Reembolso registrado: devolução manual pendente no financeiro.');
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
