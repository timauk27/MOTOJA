/* Financeiro de gestão: editor de preços (pricing_config, mexer só
   admin total no servidor), confirmar Pix na mão com comprovante e
   acerto semanal por motorista (repasse pago/não pago). */
(async function () {
  var s = await MJ.guardAdmin('financeiro');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var podeMexer = MJ.canAdmin(s, 'financeiro', 'mexer');
  var ehTotal = !!s.adminTotal;
  var payments = [], pedidos = [], perfis = {}, pricing = null, pricingErro = false;
  var semanaOffset = 0;

  function inicioSemana(offset) {
    var d = new Date(); d.setHours(0, 0, 0, 0);
    var dia = (d.getDay() + 6) % 7; /* segunda = 0 */
    d.setDate(d.getDate() - dia + offset * 7);
    return d;
  }
  function nomeMotorista(id) {
    if (!id) return 'Sem motorista';
    var p = perfis[id];
    return p && p.full_name ? p.full_name : MJ.shortId(id);
  }
  function num(id) { return MJ.num(document.getElementById(id).value); }

  function renderPreco() {
    var box = document.getElementById('editorPreco');
    if (pricingErro || !pricing) {
      box.innerHTML = '<div class="card"><p><strong>Não foi possível ler a tabela de preços.</strong></p>'
        + '<p class="small mute">Regra conhecida: R$ 10,00 até 2,5 km + R$ 2,00/km extra, '
        + 'R$ 7,80 motorista / R$ 2,20 empresa. Editor depende da leitura de pricing_config.</p></div>';
      return;
    }
    var p = pricing;
    var empresa = Math.round((p.base_price - p.driver_share) * 100) / 100;
    if (!ehTotal) {
      box.innerHTML = '<div class="card"><p>Tabela atual: <strong>' + MJ.esc(MJ.brl(p.base_price))
        + ' até ' + MJ.esc(p.base_km) + ' km + ' + MJ.esc(MJ.brl(p.per_km_extra)) + '/km extra</strong>. '
        + 'Motorista ' + MJ.esc(MJ.brl(p.driver_share)) + ' · empresa ' + MJ.esc(MJ.brl(empresa))
        + '. Contraproposta acima de ' + MJ.esc(p.counter_offer_above_km) + ' km.</p>'
        + '<p class="small mute">Alterar preço é só do admin total (trava no servidor).</p></div>';
      return;
    }
    box.innerHTML = '<div class="card ag-form"><div class="ag-grid2">'
      + '<label>Preço base (R$)<input id="prBase" inputmode="decimal" maxlength="10" value="' + MJ.esc(p.base_price) + '"></label>'
      + '<label>Km incluídos na base<input id="prBaseKm" inputmode="decimal" maxlength="10" value="' + MJ.esc(p.base_km) + '"></label>'
      + '<label>Parte do motorista na base (R$)<input id="prMotorista" inputmode="decimal" maxlength="10" value="' + MJ.esc(p.driver_share) + '"></label>'
      + '<label>Km extra (R$/km)<input id="prExtra" inputmode="decimal" maxlength="10" value="' + MJ.esc(p.per_km_extra) + '"></label>'
      + '<label>Contraproposta acima de (km)<input id="prContra" inputmode="decimal" maxlength="10" value="' + MJ.esc(p.counter_offer_above_km) + '"></label>'
      + '<label>Parte da empresa (calculada)<input id="prEmpresa" disabled value="' + MJ.esc(empresa.toFixed(2).replace('.', ',')) + '"></label>'
      + '</div><p class="small mute" id="prResumo"></p>'
      + '<div class="ag-acoes"><button type="button" class="btn" id="btnSalvarPreco">Salvar nova tabela</button></div>'
      + '<p class="small mute">Vale para pedidos novos; pedido já criado mantém o preço dele. '
      + 'Depende da migration de gestão rodada no painel.</p></div>';
    function resumo() {
      var base = num('prBase'), mot = num('prMotorista');
      var emp = isFinite(base) && isFinite(mot) ? base - mot : NaN;
      document.getElementById('prEmpresa').value =
        isFinite(emp) ? emp.toFixed(2).replace('.', ',') : '—';
      document.getElementById('prResumo').textContent = isFinite(emp)
        ? 'Na base: motorista ' + MJ.brl(mot) + ' · empresa ' + MJ.brl(emp)
          + '. Km extra segue a mesma proporção.'
        : 'Confira os valores.';
    }
    ['prBase', 'prMotorista', 'prBaseKm', 'prExtra', 'prContra'].forEach(function (id) {
      document.getElementById(id).addEventListener('input', resumo);
    });
    resumo();
    document.getElementById('btnSalvarPreco').addEventListener('click', async function () {
      var dados = { basePrice: num('prBase'), baseKm: num('prBaseKm'),
        driverShare: num('prMotorista'), perKmExtra: num('prExtra'),
        counterAboveKm: num('prContra') };
      if (Object.keys(dados).some(function (k) { return !isFinite(dados[k]); })) {
        MJ.toast('Confira os valores do preço.'); return;
      }
      if (!confirm('Salvar nova tabela? Base ' + MJ.brl(dados.basePrice)
        + ' até ' + dados.baseKm + ' km, motorista ' + MJ.brl(dados.driverShare) + '.')) return;
      var r = await MJ.adminUpdatePricing(dados);
      if (r.error) { MJ.toast('Não salvou: ' + MJ.errMsg(r.error)); return; }
      MJ.toast('Nova tabela de preços ativa.'); load();
    });
  }

  function renderPix() {
    var pagosIds = {};
    payments.filter(function (p) { return p.status === 'paid'; })
      .forEach(function (p) { pagosIds[p.order_id || p.ride_id] = true; });
    var pendentes = pedidos.filter(function (x) {
      return !pagosIds[x.d.id] && x.d.status !== 'cancelled';
    });
    document.getElementById('fAguardando').textContent = pendentes.length;
    document.getElementById('pixPendentes').innerHTML = pendentes.length
      ? pendentes.slice(0, 50).map(function (x) {
          var d = x.d;
          return '<div class="card"><p><strong>' + (x.kind === 'order' ? 'Entrega ' : 'Mototáxi ')
            + MJ.esc(MJ.shortId(d.id)) + '</strong> · ' + MJ.esc(MJ.brl(d.price_total))
            + ' · ' + MJ.when(d.created_at) + ' ' + MJ.statusBadge(d.status)
            + '<br><span class="small mute">' + MJ.esc(d.pickup_address || d.origin_address)
            + ' → ' + MJ.esc(d.dropoff_address || d.destination_address)
            + ' · Motorista: ' + MJ.esc(nomeMotorista(d.driver_id)) + '</span></p>'
            + (podeMexer
              ? '<div class="ag-form"><label>Referência do comprovante (opcional)'
                + '<input maxlength="300" data-proof="' + x.kind + ':' + MJ.esc(d.id)
                + '" placeholder="Ex.: Pix 14/12 21:03, nome de quem pagou"></label>'
                + '<div class="ag-acoes"><button type="button" class="btn btn-sm" data-confirmar-pix="'
                + x.kind + ':' + MJ.esc(d.id) + '">Confirmar Pix recebido</button></div></div>'
              : '<p class="small mute">Seu cargo só vê; confirmar é financeiro/mexer.</p>')
            + '</div>';
        }).join('')
      : '<div class="card"><p><strong>Nenhum Pix aguardando conferência.</strong></p></div>';
  }

  function renderAcerto() {
    var ini = inicioSemana(semanaOffset);
    var fim = new Date(ini); fim.setDate(fim.getDate() + 7);
    document.getElementById('semanaRotulo').textContent =
      ini.toLocaleDateString('pt-BR') + ' a '
      + new Date(fim - 86400000).toLocaleDateString('pt-BR');
    var daSemana = payments.filter(function (p) {
      return p.status === 'paid' && p.paid_at
        && new Date(p.paid_at) >= ini && new Date(p.paid_at) < fim;
    });
    var por = {};
    daSemana.forEach(function (p) {
      var k = p.driver_id || 'sem';
      por[k] = por[k] || { n: 0, total: 0, pendente: 0, pago: 0 };
      por[k].n++; por[k].total += +p.driver_amount || 0;
      if (p.payout_status === 'paid') por[k].pago += +p.driver_amount || 0;
      else por[k].pendente += +p.driver_amount || 0;
    });
    var chaves = Object.keys(por);
    document.getElementById('acerto').innerHTML = chaves.length
      ? '<table><tr><th>Motorista</th><th>Corridas pagas</th><th>Repasse da semana</th><th>A pagar</th><th>Já pago</th><th>Ação</th></tr>'
        + chaves.map(function (k) {
            var v = por[k];
            return '<tr><td><strong>' + MJ.esc(nomeMotorista(k === 'sem' ? null : k)) + '</strong></td>'
              + '<td>' + v.n + '</td><td>' + MJ.esc(MJ.brl(v.total)) + '</td>'
              + '<td>' + MJ.esc(MJ.brl(v.pendente)) + '</td><td>' + MJ.esc(MJ.brl(v.pago)) + '</td>'
              + '<td>' + (podeMexer && k !== 'sem'
                ? (v.pendente > 0
                  ? '<button type="button" class="btn btn-sm" data-acerto-pago="' + MJ.esc(k) + '">Marcar repasse pago</button>'
                  : '<button type="button" class="btn btn-line btn-sm" data-acerto-pendente="' + MJ.esc(k) + '">Desfazer</button>')
                : '') + '</td></tr>';
          }).join('') + '</table>'
        + '<p class="small mute">Marcar pago registra quem marcou e quando. Depende da migration de gestão.</p>'
      : '<div class="card"><p><strong>Nenhum pagamento confirmado nesta semana.</strong></p></div>';
  }

  function render() {
    var pagos = payments.filter(function (p) { return p.status === 'paid'; });
    document.getElementById('fPix').textContent =
      MJ.brl(pagos.reduce(function (a, p) { return a + (+p.amount || 0); }, 0));
    document.getElementById('fTaxa').textContent =
      MJ.brl(pagos.reduce(function (a, p) { return a + (+p.company_amount || 0); }, 0));
    document.getElementById('fRepassePendente').textContent = MJ.brl(pagos
      .filter(function (p) { return p.payout_status !== 'paid'; })
      .reduce(function (a, p) { return a + (+p.driver_amount || 0); }, 0));
    renderPreco(); renderPix(); renderAcerto();
    document.getElementById('list').innerHTML = pagos.length
      ? '<table><tr><th>Pagamento</th><th>Pedido</th><th>Motorista</th><th>Valor</th><th>Repasse</th><th>Taxa</th><th>Repasse</th></tr>'
        + pagos.slice(0, 100).map(function (p) {
            return '<tr><td><strong>' + MJ.esc(MJ.shortId(p.id)) + '</strong><br><span class="small mute">'
              + (p.paid_at ? new Date(p.paid_at).toLocaleDateString('pt-BR') : '') + '</span></td>'
              + '<td>' + MJ.esc(MJ.shortId(p.order_id || p.ride_id)) + '</td>'
              + '<td>' + MJ.esc(nomeMotorista(p.driver_id)) + '</td>'
              + '<td>' + MJ.esc(MJ.brl(p.amount)) + '</td>'
              + '<td>' + MJ.esc(MJ.brl(p.driver_amount)) + '</td>'
              + '<td>' + MJ.esc(MJ.brl(p.company_amount)) + '</td>'
              + '<td>' + (p.payout_status === 'paid'
                ? '<span class="badge approved">pago</span>'
                : '<span class="badge waiting">a pagar</span>') + '</td></tr>';
          }).join('') + '</table>'
      : '<div class="card"><p class="small mute">Nenhum pagamento confirmado ainda.</p></div>';
  }

  async function load() {
    var rs = await Promise.all([
      MJ.sb().from('payments').select('*').order('created_at', { ascending: false }).limit(1000),
      MJ.sb().from('orders').select('id,status,pickup_address,dropoff_address,driver_id,price_total,created_at')
        .order('created_at', { ascending: false }).limit(300),
      MJ.sb().from('rides').select('id,status,origin_address,destination_address,driver_id,price_total,created_at')
        .order('created_at', { ascending: false }).limit(300),
      MJ.sb().from('profiles').select('id,full_name,phone').limit(1000),
      MJ.sb().from('pricing_config').select('*').eq('scope', 'both').eq('is_active', true).maybeSingle()
    ]);
    payments = rs[0].data || [];
    pedidos = (rs[1].data || []).map(function (d) { return { kind: 'order', d: d }; })
      .concat((rs[2].data || []).map(function (d) { return { kind: 'ride', d: d }; }))
      .sort(function (a, b) { return new Date(b.d.created_at) - new Date(a.d.created_at); });
    perfis = {};
    (rs[3].data || []).forEach(function (p) { perfis[p.id] = p; });
    pricingErro = !!rs[4].error; pricing = rs[4].data || null;
    document.getElementById('avisoMigration').innerHTML = payments.length
      && payments[0].payout_status === undefined
      ? '<div class="ag-pausado">Acerto semanal e confirmação manual dependem da '
        + '<strong>migration-gestao-admin-2026-12-14.sql</strong> rodada no painel. '
        + 'Até lá, os botões são recusados pelo servidor.</div>' : '';
    render();
  }
  document.getElementById('semanaAnterior').addEventListener('click', function () { semanaOffset--; renderAcerto(); });
  document.getElementById('semanaSeguinte').addEventListener('click', function () { semanaOffset++; renderAcerto(); });
  document.addEventListener('click', async function (e) {
    var bp = e.target.closest('[data-confirmar-pix]');
    if (bp) {
      var partes = bp.dataset.confirmarPix.split(':');
      var campo = document.querySelector('[data-proof="' + bp.dataset.confirmarPix + '"]');
      if (!confirm('Confirmar que o Pix deste pedido caiu na conta?')) return;
      var r = await MJ.adminConfirmPix(partes[0], partes[1], campo ? campo.value.trim() : null);
      if (r.error) { MJ.toast('Não confirmou: ' + MJ.errMsg(r.error)); return; }
      MJ.toast('Pix confirmado e registrado.'); load(); return;
    }
    var ba = e.target.closest('[data-acerto-pago],[data-acerto-pendente]');
    if (ba) {
      var pago = ba.hasAttribute('data-acerto-pago');
      var driverId = pago ? ba.dataset.acertoPago : ba.dataset.acertoPendente;
      var ini = inicioSemana(semanaOffset);
      var fim = new Date(ini); fim.setDate(fim.getDate() + 7);
      if (!confirm(pago ? 'Marcar o repasse da semana como pago?' : 'Voltar o repasse da semana para a pagar?')) return;
      var ra = await MJ.adminSetPayoutPaid(driverId, pago, ini.toISOString(), fim.toISOString(), null);
      if (ra.error) { MJ.toast('Não marcou: ' + MJ.errMsg(ra.error)); return; }
      MJ.toast(pago ? 'Repasse marcado como pago.' : 'Repasse voltou para a pagar.'); load();
    }
  });
  load();
})();
