(async function () {
  var s = await MJ.guard();
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  if (window.MJMap) MJMap.init('mapaMotorista', { origem: 'Você', destino: 'Destino' });

  var stateBox = document.getElementById('driverState');
  var offerBox = document.getElementById('offerBox');
  var jobBox = document.getElementById('activeJob');
  var driver = null;
  var online = false;
  var pos = null;            // {lat, lng} ou null (sem GPS: continua chamável)
  var geoWatch = null;
  var heartbeatTimer = null;
  var pollTimer = null;
  var currentOffer = null;
  var countdownTimer = null;
  var audioCtx = null;
  var lastBeepOffer = null;

  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      [0, 0.35, 0.7].forEach(function (delay) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.frequency.value = 880; o.type = 'sine';
        g.gain.setValueAtTime(0.001, audioCtx.currentTime + delay);
        g.gain.exponentialRampToValueAtTime(0.25, audioCtx.currentTime + delay + 0.05);
        g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + delay + 0.3);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(audioCtx.currentTime + delay);
        o.stop(audioCtx.currentTime + delay + 0.32);
      });
    } catch (e) { /* sem som: a tela e a vibração continuam */ }
    try { if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 500]); } catch (e) {}
  }

  var modeSel = document.getElementById('serviceMode');
  if (modeSel) {
    document.getElementById('saveServiceMode').addEventListener('click', async function () {
      var r = await MJ.setDriverServiceMode(modeSel.value);
      if (r && r.error) { MJ.toast('Não foi possível salvar a escolha agora. Tente de novo.'); return; }
      if (driver) driver.service_mode = modeSel.value;
      MJ.toast('Escolha salva: ' + modeSel.options[modeSel.selectedIndex].text + '.');
    });
  }
  /* Web Push (js/push.js): botão/estado + teste para si mesmo. Sem
     suporte/chave no servidor, o texto do card explica e a chamada
     continua chegando nesta tela com som e vibração (beep acima). */
  if (window.MJPush) {
    MJPush.ligar(document.getElementById('pushToggle'),
      document.getElementById('pushStatus'));
    var pushTest = document.getElementById('pushTest');
    if (pushTest) pushTest.addEventListener('click', async function () {
      pushTest.disabled = true;
      try {
        var r = await MJPush.testar();
        MJ.toast(r.enviados
          ? 'Teste enviado: a notificação deve aparecer neste aparelho.'
          : 'Nenhum aparelho assinado ainda. Ative as notificações primeiro.');
      } catch (e) {
        MJ.toast('Não foi possível enviar o teste agora.');
      }
      pushTest.disabled = false;
    });
  }
  function renderState() {
    if (modeSel && driver && driver.service_mode) modeSel.value = driver.service_mode;
    if (!driver) {
      stateBox.innerHTML = '<p><strong>Você ainda não tem cadastro de motorista nesta conta.</strong></p>'
        + '<p class="small mute">O motorista precisa de conta, documentos conferidos e aprovação do admin antes de receber chamadas.</p>'
        + '<p><a class="btn" href="cadastro-motorista.html">Fazer cadastro de motorista</a></p>';
      return;
    }
    if (driver.status !== 'approved') {
      var falta = driver._falta || [];
      var label = driver.status === 'suspended' ? 'Cadastro bloqueado'
        : driver.status === 'rejected' ? 'Cadastro recusado'
        : falta.length ? 'Cadastro incompleto — ainda não entrou na fila de aprovação'
        : 'Cadastro completo, aguardando conferência e aprovação';
      stateBox.innerHTML = '<p>' + MJ.statusBadge(driver.status) + ' <strong>' + label + '</strong></p>'
        + (driver.review_reason ? '<p class="small"><strong>Motivo da conferência:</strong> '
            + MJ.esc(driver.review_reason) + '</p>' : '')
        + (falta.length ? '<p class="small"><strong>Falta:</strong> ' + MJ.esc(falta.join('; '))
            + '.</p><p><a class="btn" href="cadastro-motorista.html">Completar meu cadastro</a></p>' : '')
        + '<p class="small mute">Só motorista aprovado pode ficar online e receber chamadas. '
        + 'Placa ' + MJ.esc(driver.plate || '—') + (driver.vehicle_model ? ' · ' + MJ.esc(driver.vehicle_model) : '') + '.</p>'
        + '<button class="btn online-toggle is-offline" type="button" disabled>Estou offline</button>';
      return;
    }
    stateBox.innerHTML = '<p>' + MJ.statusBadge('approved') + ' <strong>'
      + (online ? 'Você está ONLINE e pode ser chamado' : 'Você está offline') + '</strong></p>'
      + '<p class="small mute">Placa ' + MJ.esc(driver.plate || '—')
      + (driver.vehicle_model ? ' · ' + MJ.esc(driver.vehicle_model) : '')
      + (online ? (pos ? ' · localização ativa' : ' · sem GPS: você ainda é chamado, mas sem prioridade de proximidade') : '')
      + '</p>'
      + '<button class="btn online-toggle ' + (online ? 'is-online' : 'is-offline') + '" type="button" id="toggleOnline">'
      + (online ? 'Estou online — tocar para sair' : 'Ficar online e receber chamadas') + '</button>';
    document.getElementById('toggleOnline').addEventListener('click', function () {
      setOnline(!online);
    });
  }

  function startGeo() {
    if (!navigator.geolocation || geoWatch !== null) return;
    geoWatch = navigator.geolocation.watchPosition(function (p) {
      pos = { lat: p.coords.latitude, lng: p.coords.longitude };
      if (online) MJ.driverHeartbeat(pos.lat, pos.lng);
    }, function () {
      pos = null; /* permissão negada/sem GPS: online continua valendo */
      if (online) renderState();
    }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 });
  }
  function stopGeo() {
    if (geoWatch !== null && navigator.geolocation) navigator.geolocation.clearWatch(geoWatch);
    geoWatch = null;
  }

  async function setOnline(want) {
    if (want) { startGeo(); beepUnlock(); }
    var r = await MJ.driverSetOnline(want, pos && pos.lat, pos && pos.lng);
    if (r.error) {
      MJ.toast('Não foi possível mudar seu status: ' + MJ.errMsg(r.error));
      return;
    }
    online = !!(r.data && r.data[0] && r.data[0].is_online);
    renderState();
    if (online) {
      MJ.toast('Você está online. O sistema vai te chamar aqui.');
      startLoops();
      pollOffer();
    } else {
      stopLoops();
      clearOffer();
      MJ.toast('Você saiu. Nenhuma chamada nova será enviada.');
    }
    renderJob();
  }
  function beepUnlock() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {}
  }

  function startLoops() {
    stopLoops();
    heartbeatTimer = setInterval(function () {
      MJ.driverHeartbeat(pos && pos.lat, pos && pos.lng).then(function (r) {
        if (r.data && r.data[0] && !r.data[0].is_online && online) {
          online = false; renderState();
          MJ.toast('Você foi marcado offline (sem sinal ou bloqueio). Toque para voltar.');
        }
      });
    }, 20000);
    pollTimer = setInterval(pollOffer, 3000);
  }
  function stopLoops() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (pollTimer) clearInterval(pollTimer);
    heartbeatTimer = pollTimer = null;
  }

  function clearOffer() {
    currentOffer = null;
    lastBeepOffer = null;
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = null;
    offerBox.innerHTML = '';
  }

  async function pollOffer() {
    if (!online) return;
    var r = await MJ.driverMyOffer();
    if (r.error) return; /* rede oscilou: tenta no próximo ciclo */
    var offer = r.data && r.data[0];
    if (!offer) {
      if (currentOffer) { clearOffer(); renderJob(); }
      return;
    }
    if (currentOffer && currentOffer.offer_id === offer.offer_id) return;
    currentOffer = offer;
    renderOffer(offer);
    if (lastBeepOffer !== offer.offer_id) { lastBeepOffer = offer.offer_id; beep(); }
  }

  function renderOffer(o) {
    var kindLabel = o.kind === 'ride' ? 'Chamada de mototáxi' : 'Chamada de entrega';
    offerBox.innerHTML = '<div class="offer-card" role="alert">'
      + '<h2>' + kindLabel + '</h2>'
      + '<div class="offer-count" id="offerCount">30</div>'
      + '<p class="small">segundos para aceitar — depois o sistema chama o próximo</p>'
      + (o.store_name ? '<p><strong>Loja:</strong> ' + MJ.esc(o.store_name) + '</p>' : '')
      + '<p><strong>De:</strong> ' + MJ.esc(o.pickup_address) + '<br>'
      + (o.pickup_reference ? '<strong>Referência:</strong> ' + MJ.esc(o.pickup_reference) + '<br>' : '')
      + (o.pickup_responsible_name ? '<strong>Responsável:</strong> ' + MJ.esc(o.pickup_responsible_name)
          + (o.pickup_responsible_phone ? ' · ' + MJ.esc(o.pickup_responsible_phone) : '') + '<br>' : '')
      + '<strong>Para:</strong> ' + MJ.esc(o.dropoff_address) + '<br>'
      + (o.customer_name ? '<strong>Cliente:</strong> ' + MJ.esc(o.customer_name) + '<br>' : '')
      + '<strong>Distância:</strong> ' + MJ.esc(String(o.distance_km == null ? '—' : o.distance_km).replace('.', ',')) + ' km'
      + ' · <strong>Você recebe:</strong> ' + MJ.brl(o.driver_amount)
      + ' · ' + (o.payment_method === 'pix' ? 'Pix' : 'Cartão') + '</p>'
      + (o.counter_offer_required ? '<p class="note">Fora da tabela (acima de 10 km): negociação necessária.</p>' : '')
      + (o.notes ? '<p class="small">Obs.: ' + MJ.esc(o.notes) + '</p>' : '')
      + '<div class="offer-actions">'
      + '<button class="btn" type="button" id="acceptOffer">Aceitar</button>'
      + '<button class="btn btn-line" type="button" id="declineOffer">Recusar</button>'
      + '</div></div>';
    offerBox.scrollIntoView({ behavior: 'smooth', block: 'center' });

    function tick() {
      var left = Math.max(0, Math.ceil((Date.parse(o.expires_at) - Date.now()) / 1000));
      var el = document.getElementById('offerCount');
      if (el) el.textContent = left;
      if (left <= 0) { clearOffer(); MJ.expireOffers().then(pollOffer); }
    }
    tick();
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = setInterval(tick, 500);

    document.getElementById('acceptOffer').addEventListener('click', async function () {
      this.disabled = true;
      var r = await MJ.driverAcceptOffer(o.offer_id);
      if (r.error) {
        MJ.toast('Não foi possível aceitar: ' + MJ.errMsg(r.error));
        clearOffer(); pollOffer(); renderJob();
        return;
      }
      clearOffer();
      MJ.toast('Chamada aceita! O cliente já vê que você está a caminho.');
      renderJob();
    });
    document.getElementById('declineOffer').addEventListener('click', async function () {
      this.disabled = true;
      var r = await MJ.driverDeclineOffer(o.offer_id);
      clearOffer();
      if (r.error) MJ.toast('Não foi possível recusar: ' + MJ.errMsg(r.error));
      else MJ.toast('Recusado. O sistema já chamou o próximo motorista.');
      pollOffer();
    });
  }

  async function renderJob() {
    var results = await Promise.all([
      MJ.sb().from('orders')
        .select('id,status,pickup_address,dropoff_address,price_total,driver_amount,created_at,guest_name,notes,store_name,pickup_reference,pickup_responsible_name,pickup_responsible_phone')
        .eq('driver_id', s.user.id)
        .in('status', ['accepted', 'preparing', 'picked_up', 'on_way'])
        .order('created_at', { ascending: false }).limit(1),
      MJ.sb().from('rides')
        .select('id,status,origin_address,destination_address,price_total,driver_amount,created_at,guest_name,notes')
        .eq('driver_id', s.user.id)
        .in('status', ['accepted', 'on_way', 'in_progress'])
        .order('created_at', { ascending: false }).limit(1)
    ]);
    var order = results[0].data && results[0].data[0];
    var ride = results[1].data && results[1].data[0];
    if (!order && !ride) {
      jobBox.innerHTML = '<div class="card"><p class="small mute">Nenhum trabalho ativo agora.'
        + (online ? ' Fique com esta tela aberta: a chamada aparece aqui com som e vibração.' : '') + '</p></div>';
      return;
    }
    if (order) {
      jobBox.innerHTML = '<div class="card"><p>' + MJ.statusBadge(order.status)
        + ' <strong>Entrega ' + MJ.esc(MJ.shortId(order.id)) + '</strong></p>'
        + (order.store_name ? '<p><strong>Loja:</strong> ' + MJ.esc(order.store_name) + '</p>' : '')
        + '<p><strong>Coleta:</strong> ' + MJ.esc(order.pickup_address) + '<br>'
        + (order.pickup_reference ? '<strong>Referência:</strong> ' + MJ.esc(order.pickup_reference) + '<br>' : '')
        + (order.pickup_responsible_name ? '<strong>Responsável:</strong> ' + MJ.esc(order.pickup_responsible_name)
            + (order.pickup_responsible_phone ? ' · ' + MJ.esc(order.pickup_responsible_phone) : '') + '<br>' : '')
        + '<strong>Entrega:</strong> ' + MJ.esc(order.dropoff_address) + '<br>'
        + '<strong>Você recebe:</strong> ' + MJ.brl(order.driver_amount) + '</p>'
        + '<div class="map-actions">'
        + ((order.status==='accepted'||order.status==='preparing')
            ? '<button class="btn btn-sm" type="button" data-job="order" data-next="picked_up">Peguei</button>' : '')
        + (order.status==='picked_up'
            ? '<button class="btn btn-sm" type="button" data-job="order" data-next="on_way">Sair para entrega</button>' : '')
        + ((order.status==='picked_up'||order.status==='on_way')
            ? '<button class="btn btn-dark btn-sm" type="button" data-job="order" data-next="delivered">Entreguei</button>' : '')
        + '<a class="btn btn-line btn-sm" href="entrega.html?id=' + MJ.esc(order.id) + '">Detalhes e mapa</a>'
        + '</div></div>';
    } else {
      var nextBtn = ride.status === 'accepted'
        ? '<button class="btn btn-sm" type="button" data-job="ride" data-next="on_way">Estou a caminho</button>'
        : ride.status === 'on_way'
          ? '<button class="btn btn-sm" type="button" data-job="ride" data-next="in_progress">Passageiro a bordo</button>'
          : '<button class="btn btn-dark btn-sm" type="button" data-job="ride" data-next="completed">Finalizar corrida</button>';
      jobBox.innerHTML = '<div class="card"><p>' + MJ.statusBadge(ride.status)
        + ' <strong>Mototáxi ' + MJ.esc(MJ.shortId(ride.id)) + '</strong></p>'
        + '<p><strong>Origem:</strong> ' + MJ.esc(ride.origin_address) + '<br>'
        + '<strong>Destino:</strong> ' + MJ.esc(ride.destination_address) + '<br>'
        + (ride.guest_name ? '<strong>Passageiro:</strong> ' + MJ.esc(ride.guest_name) + '<br>' : '')
        + '<strong>Você recebe:</strong> ' + MJ.brl(ride.driver_amount) + '</p>'
        + '<div class="map-actions">' + nextBtn + '</div></div>';
    }
    Array.prototype.forEach.call(jobBox.querySelectorAll('[data-job]'), function (b) {
      b.addEventListener('click', async function () {
        b.disabled = true;
        var jobId = b.dataset.job === 'order' ? order.id : ride.id;
        var r = b.dataset.job === 'order'
          ? await MJ.driverAdvanceOrder(jobId, b.dataset.next)
          : await MJ.driverAdvanceRide(jobId, b.dataset.next);
        if (r.error) { MJ.toast('Não foi possível atualizar: ' + MJ.errMsg(r.error)); b.disabled = false; return; }
        MJ.toast('Atualizado.');
        renderJob();
        if (online) { MJ.expireOffers(); pollOffer(); }
      });
    });
  }

  /* Estado inicial: cadastro, online salvo e trabalho ativo. */
  var DRV_COLS = 'id,status,is_online,plate,vehicle_model,vehicle_color,last_seen_at,cpf,cnh_number,birth_date,cnh_category,cnh_category_a_since,cnh_ear,specialized_course_completed,reflective_vest,vehicle_rental_category,created_at,updated_at';
  var dr = await MJ.sb().from('drivers')
    .select(DRV_COLS + ',service_mode,phone_verified_at,review_reason')
    .eq('id', s.user.id).maybeSingle();
  if (dr.error) { /* colunas novas ainda não migradas */
    dr = await MJ.sb().from('drivers').select(DRV_COLS)
      .eq('id', s.user.id).maybeSingle();
  }
  driver = dr.data || null;
  if (driver) {
    var dd = await MJ.sb().from('driver_documents')
      .select('doc_type,status').eq('driver_id', driver.id);
    driver._falta = MJ.driverMissing(driver, dd.data || [], (s.profile && s.profile.phone) || '');
  }
  online = !!(driver && driver.status === 'approved' && MJ.driverIsFresh(driver));
  renderState();
  renderJob();
  if (online) { startGeo(); startLoops(); pollOffer(); }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && online) {
      MJ.driverHeartbeat(pos && pos.lat, pos && pos.lng);
      pollOffer(); renderJob();
    }
  });
  window.addEventListener('beforeunload', function () { stopGeo(); });
})();
