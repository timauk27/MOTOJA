/* Painel Agora: visão geral da operação com atualização automática,
   alerta sonoro opcional, mapa ao vivo e pausa de pedidos.
   Permissão: área 'agora' (deriva de entregas, igual ao servidor). */
(async function () {
  var s = await MJ.guardAdmin('agora');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var podeMexer = MJ.canAdmin(s, 'agora', 'mexer');
  var OPEN = ['created', 'waiting_driver', 'accepted', 'preparing', 'picked_up', 'on_way', 'requested', 'in_progress'];
  var SEM_MOTORISTA_MIN = 5;
  var somAtivo = false, audioCtx = null, ultimoAlerta = 0;
  var mapa = null, camada = null;
  /* Centro de Entre Rios de Minas-MG. Não trocar por coordenada
     solta: o mapa já abriu em área rural por centro errado. */
  var CENTRO_CIDADE = (window.MOTOJA_CONFIG && window.MOTOJA_CONFIG.MAP_CENTER)
    || [-20.6708, -44.0658];
  var pausa = null, pausaErro = false;

  function minutosDesde(t) { return Math.floor((Date.now() - Date.parse(t)) / 60000); }
  function beep() {
    if (!somAtivo) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; g.gain.value = 0.12;
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + 0.35);
    } catch (e) { /* som é opcional */ }
  }
  document.getElementById('btnSom').addEventListener('click', function () {
    somAtivo = !somAtivo;
    this.textContent = somAtivo ? 'Desativar alerta sonoro' : 'Ativar alerta sonoro';
    if (somAtivo) beep();
  });
  document.getElementById('btnAtualizar').addEventListener('click', load);

  function renderPausa() {
    var banner = document.getElementById('bannerPausa');
    var box = document.getElementById('pausaControles');
    if (pausaErro || !pausa) {
      banner.innerHTML = '';
      box.innerHTML = '<p class="small mute">Pausa de pedidos depende da migration de gestão '
        + '(<strong>migration-gestao-admin-2026-12-14.sql</strong>) rodada no painel do Supabase. '
        + 'Até lá, este botão não existe de verdade — nada foi pausado.</p>';
      return;
    }
    banner.innerHTML = pausa.orders_paused
      ? '<div class="ag-pausado"><strong>Pedidos pausados.</strong> O cliente vê: “'
        + MJ.esc(pausa.pause_message) + '”</div>' : '';
    if (!podeMexer) {
      box.innerHTML = '<p class="small mute">Seu cargo só vê esta tela; pausar é de quem tem entregas/mexer.</p>';
      return;
    }
    box.innerHTML = pausa.orders_paused
      ? '<button class="btn" id="btnRetomar" type="button">Retomar pedidos</button>'
      : '<div class="ag-form"><label>Mensagem pro cliente'
        + '<input id="pausaMsg" maxlength="240" value="Estamos pausados por alguns minutos. Volte já já!"></label>'
        + '<button class="btn btn-dark" id="btnPausar" type="button">Pausar pedidos agora</button></div>';
    var bp = document.getElementById('btnPausar');
    if (bp) bp.addEventListener('click', async function () {
      var msg = document.getElementById('pausaMsg').value.trim();
      if (!confirm('Pausar pedidos novos? O cliente vai ver a sua mensagem.')) return;
      var r = await MJ.adminSetOrdersPaused(true, msg);
      if (r.error) { MJ.toast('Não pausou: ' + MJ.errMsg(r.error)); return; }
      MJ.toast('Pedidos pausados.'); load();
    });
    var br = document.getElementById('btnRetomar');
    if (br) br.addEventListener('click', async function () {
      var r = await MJ.adminSetOrdersPaused(false, null);
      if (r.error) { MJ.toast('Não retomou: ' + MJ.errMsg(r.error)); return; }
      MJ.toast('Pedidos retomados.'); load();
    });
  }

  function renderMapa(motoristas, pedidos) {
    var el = document.getElementById('mapaAgora');
    if (!window.L) { el.innerHTML = '<div class="map-ph"><strong>Mapa não carregou.</strong><span>Os números e a lista abaixo seguem valendo.</span></div>'; return; }
    if (!mapa) {
      mapa = L.map('mapaAgora', { scrollWheelZoom: false }).setView(CENTRO_CIDADE, 15);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
      }).addTo(mapa);
      camada = L.layerGroup().addTo(mapa);
    }
    camada.clearLayers();
    var pts = [];
    motoristas.forEach(function (d) {
      if (d.current_lat == null || d.current_lng == null) return;
      var p = [ +d.current_lat, +d.current_lng ]; pts.push(p);
      L.circleMarker(p, { radius: 10, color: '#0B2A4A', fillColor: '#FFC400', fillOpacity: 1 })
        .addTo(camada).bindPopup('<strong>Motorista online</strong><br>' + MJ.esc(d.plate || '')
          + '<br>Sinal ' + MJ.when(d.last_seen_at));
    });
    pedidos.forEach(function (x) {
      var lat = x.d.pickup_lat != null ? x.d.pickup_lat : x.d.origin_lat;
      var lng = x.d.pickup_lng != null ? x.d.pickup_lng : x.d.origin_lng;
      if (lat == null || lng == null) return;
      var p = [ +lat, +lng ]; pts.push(p);
      L.circleMarker(p, { radius: 8, color: '#fff', fillColor: '#0B2A4A', fillOpacity: 1 })
        .addTo(camada).bindPopup('<strong>' + (x.kind === 'order' ? 'Entrega ' : 'Mototáxi ')
          + MJ.esc(MJ.shortId(x.d.id)) + '</strong><br>' + MJ.esc(x.d.pickup_address || x.d.origin_address || '')
          + '<br>' + (x.d.driver_id ? 'Com motorista' : 'SEM motorista há ' + minutosDesde(x.d.created_at) + ' min'));
    });
    /* Enquadra marcadores junto com o centro: nunca perde a cidade
       de vista, e maxZoom evita aproximar até sumir a rua. */
    if (pts.length > 1) mapa.fitBounds(pts.concat([CENTRO_CIDADE]), { padding: [30, 30], maxZoom: 16 });
    else if (pts.length === 1) mapa.fitBounds([pts[0], CENTRO_CIDADE], { padding: [30, 30], maxZoom: 15 });
    setTimeout(function () { mapa.invalidateSize(); }, 150);
  }

  async function load() {
    var rs = await Promise.all([
      MJ.sb().from('orders').select('id,status,pickup_address,dropoff_address,pickup_lat,pickup_lng,driver_id,price_total,counter_offer_required,created_at')
        .in('status', OPEN).order('created_at', { ascending: true }).limit(200),
      MJ.sb().from('rides').select('id,status,origin_address,destination_address,origin_lat,origin_lng,driver_id,price_total,counter_offer_required,created_at')
        .in('status', OPEN).order('created_at', { ascending: true }).limit(200),
      MJ.sb().from('drivers').select('id,status,is_online,current_lat,current_lng,last_seen_at,plate,registration_state')
        .limit(500),
      MJ.sb().from('support_tickets').select('id,status').in('status', ['open', 'in_progress']).limit(500),
      MJ.sb().from('operation_settings').select('orders_paused,pause_message,paused_at').eq('id', 1).maybeSingle()
    ]);
    var orders = rs[0].data || [], rides = rs[1].data || [], drivers = rs[2].data || [];
    pausaErro = !!rs[4].error; pausa = rs[4].data || null;
    var pedidos = orders.map(function (d) { return { kind: 'order', d: d }; })
      .concat(rides.map(function (d) { return { kind: 'ride', d: d }; }))
      .sort(function (a, b) { return new Date(a.d.created_at) - new Date(b.d.created_at); });
    var semMotorista = pedidos.filter(function (x) {
      return !x.d.driver_id && minutosDesde(x.d.created_at) >= SEM_MOTORISTA_MIN;
    });
    var online = drivers.filter(function (d) { return MJ.driverIsFresh(d); });
    var aguardando = drivers.filter(function (d) {
      return d.registration_state === 'ready' || (d.status === 'pending' && d.registration_state !== 'incomplete');
    });
    document.getElementById('nSemMotorista').textContent = semMotorista.length;
    document.getElementById('statSemMotorista').className =
      'stat' + (semMotorista.length ? ' ag-stat-alerta' : '');
    document.getElementById('nAbertos').textContent = pedidos.length;
    document.getElementById('nOnline').textContent = online.length;
    document.getElementById('nContra').textContent =
      pedidos.filter(function (x) { return x.d.counter_offer_required && !x.d.driver_id; }).length;
    document.getElementById('nAprovacao').textContent = aguardando.length;
    document.getElementById('nOcorrencias').textContent = rs[3].error ? '—' : (rs[3].data || []).length;
    document.getElementById('atualizadoEm').textContent =
      'Última atualização às ' + new Date().toLocaleTimeString('pt-BR') + '.';
    document.getElementById('alertaSemMotorista').innerHTML = semMotorista.length
      ? '<div class="ag-alerta">' + semMotorista.length + ' pedido(s) sem motorista há mais de '
        + SEM_MOTORISTA_MIN + ' minutos. Abra em Entregas, veja quem recusou e reatribua na mão se precisar.</div>'
      : '';
    if (semMotorista.length && Date.now() - ultimoAlerta > 60000) {
      ultimoAlerta = Date.now(); beep();
    }
    renderPausa();
    renderMapa(online, pedidos);
    var urgentes = pedidos.filter(function (x) {
      return !x.d.driver_id || x.d.counter_offer_required;
    });
    document.getElementById('listaUrgente').innerHTML = urgentes.length
      ? urgentes.map(function (x) {
          return '<a class="ag-linha" href="entregas.html?pedido=' + MJ.esc(x.d.id) + '">'
            + '<span class="ag-linha-main"><strong>' + (x.kind === 'order' ? 'Entrega ' : 'Mototáxi ')
            + MJ.esc(MJ.shortId(x.d.id)) + '</strong> · ' + MJ.esc(MJ.brl(x.d.price_total))
            + '<br><span class="small mute">' + MJ.esc(x.d.pickup_address || x.d.origin_address)
            + ' → ' + MJ.esc(x.d.dropoff_address || x.d.destination_address) + '</span></span>'
            + (x.d.counter_offer_required && !x.d.driver_id
              ? '<span class="badge counter">contraproposta</span>' : '')
            + '<span class="ag-tempo">' + minutosDesde(x.d.created_at) + ' min</span></a>';
        }).join('')
      : '<div class="card"><p><strong>Nada travado agora.</strong></p>'
        + '<p class="small mute">Pedido sem motorista ou contraproposta aparece aqui na hora.</p></div>';
  }
  load();
  setInterval(function () { if (!document.hidden) load(); }, 15000);
})();
