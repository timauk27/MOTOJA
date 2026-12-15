(async function () {
  var s = await MJ.guard();
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  if (window.MJMap) MJMap.init('mapaDashboard', {origem:'Loja / origem', destino:'Cliente / destino'});

  var OPEN = ['created','waiting_driver','accepted','preparing','picked_up','on_way'];
  var uid = (s.user && s.user.id) || 'sem-usuario';
  var ordersCache = [];
  var extratoDias = 30;
  var repetirTratado = false;

  /* ---------- Favoritos e recorrentes: tabela da conta OU aparelho ----------
     As tabelas store_favorite_addresses / store_recurring_orders vêm em
     migration de outra frente. Enquanto ela não roda (ou se a leitura
     falhar), salvamos SÓ neste aparelho, por usuário logado, e a tela
     diz isso com todas as letras. Quando a tabela responder, o que
     estava no aparelho é migrado para a conta e apagado daqui. */
  var favs = { modo: 'carregando', itens: [] };
  var recs = { modo: 'carregando', itens: [] };
  var CHAVE_FAV = 'mj_store_favs_' + uid;
  var CHAVE_REC = 'mj_store_recurring_' + uid;

  function lerLocal(chave) {
    try { var v = JSON.parse(localStorage.getItem(chave) || '[]'); return Array.isArray(v) ? v : []; }
    catch (e) { return []; }
  }
  function gravarLocal(chave, itens) {
    try {
      if (itens && itens.length) localStorage.setItem(chave, JSON.stringify(itens));
      else localStorage.removeItem(chave);
    } catch (e) { /* aparelho sem espaço/permissão: a tela avisa no salvar */ }
  }

  function normFav(r) {
    return { id: r.id, rotulo: r.label || r.name || r.title || r.rotulo || 'Favorito',
      endereco: r.address || r.dropoff_address || r.full_address || r.endereco || '',
      tel: r.phone || r.recipient_phone || r.telefone || r.tel || '',
      obs: r.notes || r.obs || '' };
  }
  function normFreq(f) {
    f = String(f || '').toLowerCase();
    if (f === 'daily' || f === 'diaria' || f === 'diario' || f === 'todos_os_dias') return 'diaria';
    if (f === 'weekdays' || f === 'dias_uteis' || f === 'uteis') return 'dias_uteis';
    return 'semanal';
  }
  function normRec(r) {
    return { id: r.id, rotulo: r.label || r.name || r.title || r.rotulo || 'Recorrente',
      origem: r.pickup_address || r.origin_address || r.origem || '',
      destino: r.dropoff_address || r.destination_address || r.destino || '',
      tel: r.recipient_phone || r.phone || r.telefone || r.tel || '',
      obs: r.notes || r.obs || '',
      pagamento: (r.payment_method || r.payment || r.pagamento) === 'card' ? 'card' : 'pix',
      freq: Array.isArray(r.days_of_week) ? (r.days_of_week.length>=7?'diaria':(r.days_of_week.length===5&&r.days_of_week.every(function(d){return d>=1&&d<=5;})?'dias_uteis':'semanal')) : normFreq(r.frequency || r.cadence || r.frequencia || r.freq),
      dia: Array.isArray(r.days_of_week)&&r.days_of_week.length===1 ? +r.days_of_week[0] : (r.weekday != null ? +r.weekday : (r.day_of_week != null ? +r.day_of_week : (r.dia != null ? +r.dia : null))),
      hora: r.reminder_time || r.time_of_day || r.hora || '',
      ativo: r.is_active !== false && r.active !== false && r.ativo !== false,
      proximo: r.next_run_at || r.next_reminder_at || r.next_due_at || r.proximo || null };
  }

  /* Insert tolerante ao desenho final da tabela: se uma coluna não
     existir, renomeia para o sinônimo provável ou tira a coluna e
     tenta de novo. Dono: owner_id -> user_id -> store_id -> sem dono
     (default auth.uid() no banco). Nunca inventa sucesso: devolve o
     erro final para quem chamou cair no aparelho e avisar na tela. */
  var SINONIMOS = { label: ['name','title'], address: ['dropoff_address','full_address'],
    phone: ['recipient_phone'], recipient_phone: ['phone'], notes: ['obs'],
    payment_method: ['payment'], frequency: ['cadence'], weekday: ['day_of_week'],
    reminder_time: ['time_of_day','hora'], pickup_address: ['origin_address'],
    dropoff_address: ['destination_address'], is_active: ['active'] };
  var lojaIdCache = undefined;
  async function minhaLojaId() {
    if (lojaIdCache !== undefined) return lojaIdCache;
    try {
      var r = await MJ.sb().from('stores').select('id').eq('owner_id', uid).limit(1).maybeSingle();
      lojaIdCache = (r.data && r.data.id) || null;
    } catch (e) { lojaIdCache = null; }
    return lojaIdCache;
  }
  async function inserirAdaptativo(tabela, payload) {
    var atual = Object.assign({}, payload);
    var tentados = {};
    for (var i = 0; i < 10; i++) {
      var r = await MJ.sb().from(tabela).insert(atual).select('*').maybeSingle();
      if (!r.error) return r;
      var msg = String((r.error && (r.error.message || r.error.details || r.error.hint)) || '');
      var m = msg.match(/Could not find the '([a-z_]+)' column/i)
           || msg.match(/column "?([a-z_]+)"? (?:of relation|does not exist)/i)
           || msg.match(/'([a-z_]+)' column/i);
      var col = m && m[1];
      if (col && col in atual) {
        var alts = (SINONIMOS[col] || []).filter(function (a) { return !tentados[col + '>' + a]; });
        if (alts.length) { tentados[col + '>' + alts[0]] = 1; atual[alts[0]] = atual[col]; }
        delete atual[col];
        continue;
      }
      if ('owner_id' in atual && /owner_id|row-level|violates|null value|permission|policy/i.test(msg)) {
        if (!tentados.dono_user) { tentados.dono_user = 1; atual.user_id = atual.owner_id; delete atual.owner_id; continue; }
      }
      if ('user_id' in atual && /user_id|row-level|violates|null value|permission|policy/i.test(msg)) {
        var loja = await minhaLojaId();
        if (loja && !tentados.dono_store) { tentados.dono_store = 1; atual.store_id = loja; delete atual.user_id; continue; }
        if (!tentados.dono_sem) { tentados.dono_sem = 1; delete atual.user_id; continue; }
      }
      if ('store_id' in atual && /store_id|row-level|violates|null value|permission|policy/i.test(msg) && !tentados.dono_sem) {
        tentados.dono_sem = 1; delete atual.store_id; continue;
      }
      return r;
    }
    return { data: null, error: { message: 'Não foi possível salvar na conta.' } };
  }
  async function lerTabela(tabela) {
    var r = await MJ.sb().from(tabela).select('*').order('created_at', { ascending: false }).limit(50);
    if (r.error && /created_at|order/i.test(String(r.error.message || ''))) {
      r = await MJ.sb().from(tabela).select('*').limit(50);
    }
    return r;
  }

  function textoModo(estado, oQue) {
    if (estado.modo === 'conta') return 'Salvo na sua conta — aparece em qualquer aparelho em que você entrar.';
    if (estado.modo === 'aparelho') return 'Atenção: ' + oQue + ' ainda não está disponível na conta (tabela em implantação), então fica salvo só neste aparelho, para o seu usuário. Se trocar de aparelho ou limpar o navegador, some.';
    return 'Carregando…';
  }

  async function carregarColecao(tabela, chave, estado, norm, payloadDe, elModo, oQue, renderFn) {
    var r = null;
    try { r = await lerTabela(tabela); } catch (e) { r = { data: null, error: e }; }
    if (r.error || !Array.isArray(r.data)) {
      estado.modo = 'aparelho';
      estado.itens = lerLocal(chave).map(norm);
    } else {
      estado.modo = 'conta';
      estado.itens = r.data.map(norm);
      /* Migra o que foi salvo no aparelho antes da tabela existir. */
      var locais = lerLocal(chave).map(norm);
      if (locais.length) {
        var restantes = [];
        for (var i = 0; i < locais.length; i++) {
          var ins = await inserirAdaptativo(tabela, payloadDe(locais[i]));
          if (ins.error || !ins.data) restantes.push(locais[i]);
          else estado.itens.unshift(norm(ins.data));
        }
        gravarLocal(chave, restantes);
        if (restantes.length < locais.length) {
          MJ.toast((locais.length - restantes.length) + ' item(ns) que estavam neste aparelho foram salvos na sua conta.');
        }
        if (restantes.length) {
          estado.itens = restantes.concat(estado.itens);
          MJ.toast('Parte do que estava neste aparelho não coube na conta e continua só aqui.');
        }
      }
    }
    document.getElementById(elModo).textContent = textoModo(estado, oQue);
    renderFn();
  }

  /* ---------- Formulário de nova entrega ---------- */
  function preencherFormulario(d, aviso) {
    if (d.origem) document.getElementById('nOrigem').value = d.origem;
    if (d.destino) document.getElementById('nDestino').value = d.destino;
    document.getElementById('nTel').value = d.tel || '';
    document.getElementById('nObs').value = d.obs || '';
    document.getElementById('nPag').value = d.pagamento === 'card' ? 'card' : 'pix';
    document.getElementById('fNova').scrollIntoView({ behavior: 'smooth' });
    MJ.toast(aviso || 'Formulário preenchido. Confira e toque em “Criar entrega” — nada foi enviado ainda.');
    quote();
  }
  function dadosDoFormulario() {
    return { origem: document.getElementById('nOrigem').value.trim(),
      destino: document.getElementById('nDestino').value.trim(),
      tel: document.getElementById('nTel').value.trim(),
      obs: document.getElementById('nObs').value.trim(),
      pagamento: document.getElementById('nPag').value };
  }
  /* notes da loja vem como "Destinatário: (31) … · observação". */
  function telEObs(notes) {
    var texto = String(notes || '');
    var m = texto.match(/^Destinatário:\s*([^·]+?)(?:\s*·\s*(.*))?$/);
    if (m) return { tel: m[1].trim(), obs: (m[2] || '').trim() };
    return { tel: '', obs: texto.trim() };
  }
  function dadosDoPedido(o) {
    var t = telEObs(o.notes);
    return { origem: o.pickup_address || '', destino: o.dropoff_address || '',
      tel: t.tel, obs: t.obs, pagamento: o.payment_method === 'card' ? 'card' : 'pix' };
  }

  /* ---------- Repetir última entrega + extrato (de orders) ---------- */
  function ultimaEntrega() {
    var entregues = ordersCache.filter(function (o) { return o.status === 'delivered'; });
    if (entregues.length) return entregues[0];
    var validas = ordersCache.filter(function (o) { return o.status !== 'cancelled'; });
    return validas[0] || ordersCache[0] || null;
  }
  function renderUltima() {
    var el = document.getElementById('ultimaEntrega');
    var o = ultimaEntrega();
    if (!o) {
      el.innerHTML = '<p class="small mute">Nenhuma entrega registrada ainda. Depois da primeira, ela aparece aqui para repetir com um toque.</p>';
      return;
    }
    el.innerHTML = '<p><strong>' + MJ.esc(MJ.shortId(o.id)) + '</strong> ' + MJ.statusBadge(o.status)
      + ' <span class="small mute">' + MJ.when(o.created_at) + ' · ' + MJ.brl(o.price_total) + '</span></p>'
      + '<p class="small">Coleta: ' + MJ.esc(o.pickup_address || '—') + '<br>Entrega: ' + MJ.esc(o.dropoff_address || '—') + '</p>'
      + '<p><button class="btn btn-sm" type="button" data-acao="repetir" data-id="' + MJ.esc(o.id) + '">Repetir esta entrega</button></p>';
  }
  function dataConclusao(o) {
    return new Date(o.delivered_at || o.cancelled_at || o.created_at);
  }
  function renderExtrato() {
    var corte = Date.now() - extratoDias * 24 * 60 * 60 * 1000;
    var doPeriodo = ordersCache.filter(function (o) {
      return (o.status === 'delivered' || o.status === 'cancelled') && dataConclusao(o).getTime() >= corte;
    }).sort(function (a, b) { return dataConclusao(b) - dataConclusao(a); });
    var ent = doPeriodo.filter(function (o) { return o.status === 'delivered'; });
    var can = doPeriodo.filter(function (o) { return o.status === 'cancelled'; });
    var total = ent.reduce(function (a, o) { return a + (+o.price_total || 0); }, 0);
    document.getElementById('exTotal').textContent = MJ.brl(total);
    document.getElementById('exEntregues').textContent = ent.length;
    document.getElementById('exCanceladas').textContent = can.length;
    document.getElementById('exMedia').textContent = ent.length ? MJ.brl(total / ent.length) : '—';
    document.getElementById('ex7').setAttribute('aria-pressed', extratoDias === 7 ? 'true' : 'false');
    document.getElementById('ex30').setAttribute('aria-pressed', extratoDias === 30 ? 'true' : 'false');
    var recentes = doPeriodo.slice(0, 10);
    document.getElementById('exLista').innerHTML = recentes.length
      ? '<table><tr><th>Pedido</th><th>Destino</th><th>Data</th><th>Status</th><th>Valor</th><th></th></tr>'
        + recentes.map(function (o) {
            return '<tr><td><strong>' + MJ.esc(MJ.shortId(o.id)) + '</strong></td><td>' + MJ.esc(o.dropoff_address || '—')
              + '</td><td>' + dataConclusao(o).toLocaleDateString('pt-BR') + '</td><td>' + MJ.statusBadge(o.status)
              + '</td><td>' + MJ.brl(o.price_total) + '</td>'
              + '<td><button class="btn btn-line btn-sm" type="button" data-acao="repetir" data-id="' + MJ.esc(o.id) + '">Repetir</button></td></tr>';
          }).join('') + '</table>'
        + (doPeriodo.length > recentes.length ? '<p class="small mute">Mostrando as 10 mais recentes de ' + doPeriodo.length + ' no período. O histórico completo tem filtro por data.</p>' : '')
      : '<div class="card"><p><strong>Nenhuma entrega concluída ou cancelada nos últimos ' + extratoDias + ' dias.</strong></p><p class="small mute">Quando houver, o extrato aparece aqui com total, média e a lista recente.</p></div>';
  }
  document.getElementById('ex7').addEventListener('click', function () { extratoDias = 7; renderExtrato(); });
  document.getElementById('ex30').addEventListener('click', function () { extratoDias = 30; renderExtrato(); });

  /* ---------- Favoritos ---------- */
  function payloadFav(f) {
    return { store_id: lojaIdCache || null, label: f.rotulo, address: f.endereco,
      phone: f.tel || null, notes: f.obs || null };
  }
  function renderFavs() {
    var el = document.getElementById('favLista');
    if (!favs.itens.length) {
      el.innerHTML = '<div class="card"><p class="small mute">Nenhum endereço favorito ainda. Salve os destinos que você mais usa (cliente fiel, condomínio, filial) e preencha a entrega com um toque.</p></div>';
      return;
    }
    el.innerHTML = favs.itens.map(function (f) {
      return '<div class="card"><p><strong>' + MJ.esc(f.rotulo) + '</strong></p>'
        + '<p class="small">' + MJ.esc(f.endereco) + (f.tel ? '<br>' + MJ.esc(f.tel) : '') + '</p>'
        + '<p style="display:flex;gap:8px;flex-wrap:wrap">'
        + '<button class="btn btn-sm" type="button" data-acao="fav-destino" data-id="' + MJ.esc(f.id) + '">Usar como entrega</button>'
        + '<button class="btn btn-line btn-sm" type="button" data-acao="fav-coleta" data-id="' + MJ.esc(f.id) + '">Usar como coleta</button>'
        + '<button class="btn btn-line btn-sm" type="button" data-acao="fav-excluir" data-id="' + MJ.esc(f.id) + '">Excluir</button>'
        + '</p></div>';
    }).join('');
  }
  async function salvarFav(f) {
    if (f.endereco.length < 5) { MJ.toast('Informe o endereço completo (rua, número, bairro).'); return false; }
    if (!f.rotulo) f.rotulo = f.endereco.slice(0, 40);
    if (favs.itens.length >= 30) { MJ.toast('Limite de 30 favoritos. Exclua um para salvar outro.'); return false; }
    if (favs.modo === 'conta') {
      var r = await inserirAdaptativo('store_favorite_addresses', payloadFav(f));
      if (!r.error && r.data) {
        favs.itens.unshift(normFav(r.data)); renderFavs();
        MJ.toast('Favorito salvo na sua conta.'); return true;
      }
      favs.modo = 'aparelho';
      document.getElementById('favModo').textContent = textoModo(favs, 'o salvamento de favoritos na conta');
      MJ.toast('Não deu para salvar na conta agora — ficou salvo só neste aparelho.');
    }
    f.id = 'local-' + Date.now();
    favs.itens.unshift(f);
    gravarLocal(CHAVE_FAV, favs.itens);
    renderFavs();
    if (favs.modo === 'aparelho') MJ.toast('Favorito salvo neste aparelho (ainda não vai para a conta).');
    return true;
  }
  document.getElementById('fFav').addEventListener('submit', async function (e) {
    e.preventDefault();
    var ok = await salvarFav({ rotulo: document.getElementById('favRotulo').value.trim(),
      endereco: document.getElementById('favEndereco').value.trim(),
      tel: document.getElementById('favTel').value.trim(), obs: '' });
    if (ok) e.target.reset();
  });
  document.getElementById('nSalvarFav').addEventListener('click', function () {
    var d = dadosDoFormulario();
    if (d.destino.length < 5) { MJ.toast('Preencha o endereço de entrega primeiro.'); return; }
    salvarFav({ rotulo: '', endereco: d.destino, tel: d.tel, obs: d.obs });
  });

  /* ---------- Recorrentes (lembrete manual) ---------- */
  var DIAS = ['domingo','segunda','terça','quarta','quinta','sexta','sábado'];
  function rotuloFreq(rec) {
    if (rec.freq === 'diaria') return 'Todos os dias';
    if (rec.freq === 'dias_uteis') return 'Dias úteis (seg a sex)';
    return 'Toda ' + (DIAS[rec.dia != null ? rec.dia : new Date().getDay()] || 'semana');
  }
  function proximoLembrete(rec) {
    if (rec.proximo) {
      var p = new Date(rec.proximo);
      if (!isNaN(p)) return p;
    }
    var partes = String(rec.hora || '11:00').split(':');
    var hh = Math.min(23, Math.max(0, parseInt(partes[0], 10) || 11));
    var mm = Math.min(59, Math.max(0, parseInt(partes[1], 10) || 0));
    for (var i = 0; i < 9; i++) {
      var d = new Date(); d.setDate(d.getDate() + i); d.setHours(hh, mm, 0, 0);
      if (d.getTime() <= Date.now()) continue;
      if (rec.freq === 'diaria') return d;
      if (rec.freq === 'dias_uteis' && d.getDay() >= 1 && d.getDay() <= 5) return d;
      if (rec.freq === 'semanal' && d.getDay() === (rec.dia != null ? rec.dia : new Date().getDay())) return d;
    }
    return null;
  }
  function payloadRec(rec) {
    return { store_id: lojaIdCache || null, label: rec.rotulo, pickup_address: rec.origem,
      dropoff_address: rec.destino, recipient_phone: rec.tel || null,
      notes: rec.obs || null, payment_method: rec.pagamento,
      days_of_week: rec.freq === 'diaria' ? [0,1,2,3,4,5,6]
        : rec.freq === 'dias_uteis' ? [1,2,3,4,5] : [rec.dia != null ? rec.dia : new Date().getDay()],
      time_of_day: rec.hora || '11:00', is_active: rec.ativo !== false };
  }
  function renderRecs() {
    var el = document.getElementById('recLista');
    if (!recs.itens.length) {
      el.innerHTML = '<div class="card"><p class="small mute">Nenhum pedido recorrente ainda. Ex.: marmita de segunda a sexta, reposição semanal — salve uma vez e repita com “Usar agora”.</p></div>';
      return;
    }
    var agora = Date.now();
    var ordenados = recs.itens.slice().sort(function (a, b) {
      var pa = proximoLembrete(a), pb = proximoLembrete(b);
      return (pa ? pa.getTime() : Infinity) - (pb ? pb.getTime() : Infinity);
    });
    el.innerHTML = ordenados.map(function (rec) {
      var prox = proximoLembrete(rec);
      var vencido = rec.ativo && prox && prox.getTime() <= agora;
      var quando = !rec.ativo ? 'Pausado — sem lembrete.'
        : vencido ? 'Lembrete de ' + prox.toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' — hora de repetir, se ainda fizer sentido.'
        : prox ? 'Próximo lembrete: ' + prox.toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' (aparece aqui; não dispara sozinho).'
        : '';
      return '<div class="card"><p><strong>' + MJ.esc(rec.rotulo) + '</strong> '
        + (vencido ? '<span class="badge counter">Hora de repetir</span>' : '')
        + (rec.ativo ? '' : '<span class="badge pending">Pausado</span>') + '</p>'
        + '<p class="small">Coleta: ' + MJ.esc(rec.origem) + '<br>Entrega: ' + MJ.esc(rec.destino)
        + (rec.tel ? '<br>' + MJ.esc(rec.tel) : '') + '</p>'
        + '<p class="small mute">' + MJ.esc(rotuloFreq(rec)) + (rec.hora ? ' às ' + MJ.esc(String(rec.hora).slice(0, 5)) : '') + '. ' + MJ.esc(quando) + '</p>'
        + '<p style="display:flex;gap:8px;flex-wrap:wrap">'
        + '<button class="btn btn-sm" type="button" data-acao="rec-usar" data-id="' + MJ.esc(rec.id) + '">Usar agora</button>'
        + '<button class="btn btn-line btn-sm" type="button" data-acao="rec-pausar" data-id="' + MJ.esc(rec.id) + '">' + (rec.ativo ? 'Pausar lembrete' : 'Retomar lembrete') + '</button>'
        + '<button class="btn btn-line btn-sm" type="button" data-acao="rec-excluir" data-id="' + MJ.esc(rec.id) + '">Excluir</button>'
        + '</p></div>';
    }).join('');
  }
  document.getElementById('fRec').addEventListener('submit', async function (e) {
    e.preventDefault();
    var d = dadosDoFormulario();
    if (d.origem.length < 5 || d.destino.length < 5) {
      MJ.toast('Preencha coleta e entrega na Nova Entrega acima antes de salvar o recorrente.');
      document.getElementById('fNova').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (recs.itens.length >= 30) { MJ.toast('Limite de 30 recorrentes. Exclua um para salvar outro.'); return; }
    var rec = { rotulo: document.getElementById('recRotulo').value.trim() || ('Entrega para ' + d.destino.slice(0, 32)),
      origem: d.origem, destino: d.destino, tel: d.tel, obs: d.obs, pagamento: d.pagamento,
      freq: document.getElementById('recFreq').value,
      dia: +document.getElementById('recDia').value,
      hora: document.getElementById('recHora').value || '11:00', ativo: true, proximo: null };
    if (recs.modo === 'conta') {
      var r = await inserirAdaptativo('store_recurring_orders', payloadRec(rec));
      if (!r.error && r.data) {
        recs.itens.unshift(normRec(r.data)); renderRecs();
        MJ.toast('Recorrente salvo na sua conta. Ele só lembra — quem cria a entrega é você.'); return;
      }
      recs.modo = 'aparelho';
      document.getElementById('recModo').textContent = textoModo(recs, 'o salvamento de recorrentes na conta');
      MJ.toast('Não deu para salvar na conta agora — ficou salvo só neste aparelho.');
    }
    rec.id = 'local-' + Date.now();
    recs.itens.unshift(rec);
    gravarLocal(CHAVE_REC, recs.itens);
    renderRecs();
    if (recs.modo === 'aparelho') MJ.toast('Recorrente salvo neste aparelho (ainda não vai para a conta). Ele só lembra — quem cria a entrega é você.');
  });

  /* ---------- Ações dos cards (delegação: sobrevive ao polling) ---------- */
  async function excluir(estado, tabela, chave, id, renderFn, nome) {
    if (!confirm('Excluir ' + nome + '?')) return;
    if (estado.modo === 'conta' && String(id).indexOf('local-') !== 0) {
      var r = await MJ.sb().from(tabela).delete().eq('id', id);
      if (r.error) { MJ.toast('Não foi possível excluir: ' + MJ.errMsg(r.error)); return; }
    }
    estado.itens = estado.itens.filter(function (x) { return String(x.id) !== String(id); });
    gravarLocal(chave, estado.itens.filter(function (x) { return String(x.id).indexOf('local-') === 0; }));
    renderFn();
    MJ.toast('Excluído.');
  }
  document.querySelector('.main').addEventListener('click', async function (e) {
    var btn = e.target.closest ? e.target.closest('[data-acao]') : null;
    if (!btn) return;
    var acao = btn.getAttribute('data-acao'), id = btn.getAttribute('data-id');
    if (acao === 'repetir') {
      var o = ordersCache.filter(function (x) { return String(x.id) === String(id); })[0];
      if (o) preencherFormulario(dadosDoPedido(o), 'Entrega ' + MJ.shortId(o.id) + ' copiada para o formulário. Confira e toque em “Criar entrega” — nada foi enviado ainda.');
      return;
    }
    if (acao === 'fav-destino' || acao === 'fav-coleta') {
      var f = favs.itens.filter(function (x) { return String(x.id) === String(id); })[0];
      if (!f) return;
      var d = dadosDoFormulario();
      if (acao === 'fav-destino') { d.destino = f.endereco; if (f.tel) d.tel = f.tel; if (f.obs) d.obs = f.obs; }
      else d.origem = f.endereco;
      preencherFormulario(d, 'Favorito “' + f.rotulo + '” aplicado. Confira e toque em “Criar entrega”.');
      return;
    }
    if (acao === 'fav-excluir') { excluir(favs, 'store_favorite_addresses', CHAVE_FAV, id, renderFavs, 'este favorito'); return; }
    if (acao === 'rec-usar') {
      var rec = recs.itens.filter(function (x) { return String(x.id) === String(id); })[0];
      if (rec) preencherFormulario({ origem: rec.origem, destino: rec.destino, tel: rec.tel, obs: rec.obs, pagamento: rec.pagamento },
        'Recorrente “' + rec.rotulo + '” no formulário. Confira e toque em “Criar entrega” — o lembrete não cria pedido sozinho.');
      return;
    }
    if (acao === 'rec-excluir') { excluir(recs, 'store_recurring_orders', CHAVE_REC, id, renderRecs, 'este recorrente'); return; }
    if (acao === 'rec-pausar') {
      var r2 = recs.itens.filter(function (x) { return String(x.id) === String(id); })[0];
      if (!r2) return;
      var novo = !r2.ativo;
      if (recs.modo === 'conta' && String(id).indexOf('local-') !== 0) {
        var up = await MJ.sb().from('store_recurring_orders').update({ is_active: novo }).eq('id', id);
        if (up.error) up = await MJ.sb().from('store_recurring_orders').update({ active: novo }).eq('id', id);
        if (up.error) { MJ.toast('Não foi possível ' + (novo ? 'retomar' : 'pausar') + ' na conta: ' + MJ.errMsg(up.error)); return; }
      }
      r2.ativo = novo;
      gravarLocal(CHAVE_REC, recs.itens.filter(function (x) { return String(x.id).indexOf('local-') === 0; }));
      renderRecs();
      MJ.toast(novo ? 'Lembrete retomado.' : 'Lembrete pausado.');
    }
  });

  /* ---------- Operação (existente) ---------- */
  async function render() {
    var results = await Promise.all([
      MJ.sb().from('drivers_public').select('id,is_online'),
      MJ.sb().from('orders').select('id,pickup_address,dropoff_address,status,driver_id,price_total,payment_method,notes,created_at,delivered_at,cancelled_at,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng').order('created_at', { ascending: false }).limit(500)
    ]);
    var drivers = results[0].data || [], orders = results[1].data || [];
    if (results[1].error) MJ.toast('Não foi possível ler as entregas: ' + MJ.errMsg(results[1].error));
    ordersCache = orders;
    var open = orders.filter(function (o) { return OPEN.indexOf(o.status) >= 0; });
    var today = new Date().toDateString();
    var doneToday = orders.filter(function (o) { return o.status === 'delivered' && o.delivered_at && new Date(o.delivered_at).toDateString() === today; });
    var spent = orders.filter(function (o) { return o.status === 'delivered'; }).reduce(function (a, o) { return a + (+o.price_total || 0); }, 0);
    document.getElementById('stOnline').textContent = drivers.filter(function (d) { return d.is_online; }).length;
    document.getElementById('stOpen').textContent = open.length;
    document.getElementById('stDone').textContent = doneToday.length;
    document.getElementById('stSpent').textContent = MJ.brl(spent);
    document.getElementById('openList').innerHTML = open.length ? '<table><tr><th>Pedido</th><th>Destino</th><th>Status</th><th>Quem vem buscar</th><th>Valor</th><th></th></tr>' +
      open.map(function (o) { return '<tr><td><strong>' + MJ.esc(MJ.shortId(o.id)) + '</strong><br><span class="small mute">' + MJ.when(o.created_at) + '</span></td><td>' + MJ.esc(o.dropoff_address) + '</td><td>' + MJ.statusBadge(o.status) + '</td><td id="drv-' + MJ.esc(o.id) + '">' + (o.driver_id ? 'Motorista a caminho…' : 'Aguardando aceite') + '</td><td>' + MJ.brl(o.price_total) + '</td><td><a href="entrega.html?id=' + MJ.esc(o.id) + '">Ver detalhes</a></td></tr>'; }).join('') + '</table>'
      : '<div class="card"><p><strong>Nenhum pedido ainda em andamento.</strong></p><p class="small mute">Crie uma nova entrega acima — ela entra na fila e chama o motorista online.</p></div>';
    open.filter(function (o) { return o.driver_id; }).forEach(function (o) {
      MJ.storeOrderDriverInfo(o.id).then(function (r) {
        var el = document.getElementById('drv-' + o.id);
        var d = !r.error && r.data && r.data[0];
        if (el && d) el.innerHTML = '<strong>' + MJ.esc(d.driver_name || 'Motorista') + '</strong>'
          + '<br><span class="small mute">' + MJ.esc([d.vehicle_model, d.vehicle_color].filter(Boolean).join(' '))
          + (d.plate ? ' · Placa ' + MJ.esc(d.plate) : '')
          + (d.driver_phone ? '<br>' + MJ.esc(d.driver_phone) : '') + '</span>';
      }).catch(function () {});
    });
    renderUltima();
    renderExtrato();
    var first = open[0];
    if (first && window.MJMap && (first.pickup_lat || first.dropoff_lat)) {
      MJMap.init('mapaDashboard', {origem:'Coleta', destino:'Entrega'},
        {origem: first.pickup_lat ? [first.pickup_lat, first.pickup_lng] : null,
         destino: first.dropoff_lat ? [first.dropoff_lat, first.dropoff_lng] : null});
    }
    /* Vindo do histórico: dashboard.html?repetir=<id> preenche o form. */
    if (!repetirTratado) {
      repetirTratado = true;
      var repetirId = new URLSearchParams(location.search).get('repetir');
      if (repetirId) {
        var alvo = ordersCache.filter(function (x) { return String(x.id) === repetirId; })[0];
        if (!alvo) {
          var busca = await MJ.sb().from('orders')
            .select('id,pickup_address,dropoff_address,status,price_total,payment_method,notes,created_at')
            .eq('id', repetirId).maybeSingle();
          alvo = busca.data || null;
        }
        try { history.replaceState(null, '', location.pathname); } catch (e) {}
        if (alvo) preencherFormulario(dadosDoPedido(alvo), 'Entrega ' + MJ.shortId(alvo.id) + ' copiada do histórico. Confira e toque em “Criar entrega” — nada foi enviado ainda.');
        else MJ.toast('Não achamos essa entrega para repetir (pode ser de outra conta).');
      }
    }
  }
  function quote() {
    var origem = document.getElementById('nOrigem').value.trim();
    var destino = document.getElementById('nDestino').value.trim();
    var q = document.getElementById('nQ'), info = document.getElementById('nInfo');
    if (origem.length < 5 || destino.length < 5) { q.textContent = '—'; info.textContent = 'Informe coleta e entrega completos e toque em calcular.'; return; }
    info.textContent = 'Localizando endereços e calculando a rota…';
    MJ.quoteRoute(origem, destino).then(function (r) {
      if (r.error) { q.textContent = '—'; info.textContent = MJ.errMsg(r.error); return; }
      q.textContent = MJ.brl(r.data.price_total);
      info.textContent = String(r.data.distance_km).replace('.', ',') + ' km de rota calculada no servidor'
        + (r.data.counter_offer_required ? ' · fora da tabela: negociação antes de chamar motorista' : '');
    });
  }
  document.getElementById('nCotar').addEventListener('click', quote);
  document.getElementById('fNova').addEventListener('submit', async function (e) {
    e.preventDefault();
    var origem = document.getElementById('nOrigem').value.trim();
    var destino = document.getElementById('nDestino').value.trim();
    if (origem.length < 5 || destino.length < 5) { MJ.toast('Informe coleta e entrega completos (rua, número, bairro).'); return; }
    var obs = document.getElementById('nObs').value.trim();
    var tel = document.getElementById('nTel').value.trim();
    var notes = [tel ? 'Destinatário: ' + tel : '', obs].filter(Boolean).join(' · ') || null;
    var btn = e.target.querySelector('button.btn:not(.btn-line)'); if (btn) btn.disabled = true;
    var r = await MJ.createStoreOrder({origem: origem, destino: destino,
      pagamento: document.getElementById('nPag').value, obs: notes});
    if (btn) btn.disabled = false;
    if (r.error || !r.data || !r.data.length) { MJ.toast('Não foi possível criar a entrega: ' + MJ.errMsg(r.error)); return; }
    var rec = r.data[0];
    MJ.toast('Entrega criada por ' + MJ.brl(rec.price_total) + ' (' + String(rec.distance_km).replace('.', ',') + ' km calculados no servidor).'
      + (rec.counter_offer_required ? ' Fora da tabela: negociação antes de chamar motorista.' : ' Aguardando motorista.'));
    location.href = 'entrega.html?id=' + rec.order_id;
  });

  await minhaLojaId();
  carregarColecao('store_favorite_addresses', CHAVE_FAV, favs, normFav, payloadFav, 'favModo', 'o salvamento de favoritos na conta', renderFavs);
  carregarColecao('store_recurring_orders', CHAVE_REC, recs, normRec, payloadRec, 'recModo', 'o salvamento de recorrentes na conta', renderRecs);
  render();
  /* Polling mantém o dispatch andando e o contador de online honesto.
     Favoritos/recorrentes NÃO recarregam no polling (não apaga o que
     a loja está digitando); última entrega e extrato acompanham. */
  setInterval(function () { MJ.expireOffers().then(render); }, 15000);
})();
