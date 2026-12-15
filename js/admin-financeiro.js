/* Financeiro de gestão + Pacote 3 (2026-12-15): editor de preços
   (mexer só admin total), confirmar Pix com referência + motivo,
   lançamentos manuais bônus/multa/ajuste, acerto semanal somando
   corridas + lançamentos e CSV da semana. Escrita só por RPC com
   financeiro/mexer + motivo no servidor
   (migration-poderes-financeiro-2026-12-15.sql); sem a migration,
   a lista abre com os dados antigos e as ações novas recusam —
   nada cai nas RPCs antigas sem motivo. Quem só vê não vê ação. */
(async function () {
  var s = await MJ.guardAdmin('financeiro');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var podeMexer = MJ.canAdmin(s, 'financeiro', 'mexer');
  var ehTotal = !!s.adminTotal;
  var payments = [], pedidos = [], perfis = {}, pricing = null, pricingErro = false;
  var ajustes = [], ajustesErro = false, p3Ok = true;
  var semanaOffset = 0;
  var AJUSTE_ROTULO = { bonus: 'Bônus', penalty: 'Multa', adjustment: 'Ajuste',
    discount: 'Desconto (cliente)', refund: 'Reembolso (cliente)' };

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
  function parseValor(txt) {
    var v = String(txt == null ? '' : txt).trim().replace(/\s/g, '');
    if (v.indexOf(',') !== -1) v = v.replace(/\./g, '').replace(',', '.');
    return parseFloat(v);
  }
  function dataLocal(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
      + '-' + String(d.getDate()).padStart(2, '0');
  }
  /* Competência do lançamento; linha antiga sem a coluna usa a criação. */
  function competenciaDe(a) {
    if (a.competence_date) return String(a.competence_date).slice(0, 10);
    return a.created_at ? dataLocal(new Date(a.created_at)) : '';
  }
  function ajusteDoMotorista(a) {
    return a.kind === 'bonus' || a.kind === 'penalty' || a.kind === 'adjustment';
  }
  function motoristasConhecidos() {
    var ids = {};
    Object.keys(perfis).forEach(function (id) {
      if (perfis[id].role === 'driver') ids[id] = true;
    });
    payments.forEach(function (p) { if (p.driver_id) ids[p.driver_id] = true; });
    ajustes.forEach(function (a) { if (a.driver_id) ids[a.driver_id] = true; });
    pedidos.forEach(function (x) { if (x.d.driver_id) ids[x.d.driver_id] = true; });
    return Object.keys(ids).sort(function (a, b) {
      return nomeMotorista(a).localeCompare(nomeMotorista(b), 'pt-BR');
    });
  }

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
              ? '<div class="ag-form"><label>Referência do comprovante (obrigatória)'
                + '<input maxlength="300" data-proof="' + x.kind + ':' + MJ.esc(d.id)
                + '" placeholder="Ex.: Pix 14/12 21:03, nome de quem pagou"></label>'
                + '<label>Motivo da confirmação manual (obrigatório, fica no histórico)'
                + '<input maxlength="500" data-pix-reason="' + x.kind + ':' + MJ.esc(d.id)
                + '" placeholder="Ex.: conferido no extrato do banco"></label>'
                + '<div class="ag-acoes"><button type="button" class="btn btn-sm" data-confirmar-pix="'
                + x.kind + ':' + MJ.esc(d.id) + '">Confirmar Pix recebido</button></div></div>'
              : '<p class="small mute">Seu cargo só vê; confirmar é financeiro/mexer.</p>')
            + '</div>';
        }).join('')
      : '<div class="card"><p><strong>Nenhum Pix aguardando conferência.</strong></p></div>';
  }

  function renderLancamentos() {
    var form = document.getElementById('lancamentoForm');
    if (!podeMexer) {
      form.innerHTML = '<div class="card"><p class="small mute">Seu cargo só vê o financeiro; lançar bônus/multa/ajuste e liquidar é financeiro/mexer.</p></div>';
    } else if (ajustesErro) {
      form.innerHTML = '<div class="card"><p><strong>Lançamentos manuais ainda não disponíveis.</strong></p>'
        + '<p class="small mute">Dependem das migrations do Pacote 2 (financial_adjustments) e do Pacote 3 '
        + '(migration-poderes-financeiro-2026-12-15.sql) rodadas no painel. Nada foi lançado.</p></div>';
    } else {
      var motoristas = motoristasConhecidos();
      form.innerHTML = '<div class="card ag-form"><div class="ag-grid2">'
        + '<label>Motorista<select id="ajMotorista">'
        + (motoristas.length
          ? motoristas.map(function (id) {
              return '<option value="' + MJ.esc(id) + '">' + MJ.esc(nomeMotorista(id)) + '</option>';
            }).join('')
          : '<option value="">Nenhum motorista conhecido ainda</option>')
        + '</select></label>'
        + '<label>Tipo<select id="ajKind">'
        + '<option value="bonus">Bônus (a mais para o motorista)</option>'
        + '<option value="penalty">Multa (desconta do repasse)</option>'
        + '<option value="adjustment">Ajuste (valor com sinal: − desconta)</option>'
        + '</select></label>'
        + '<label>Valor (R$)<input id="ajValor" inputmode="decimal" maxlength="12" placeholder="Ex.: 20,00"></label>'
        + '<label>Data de competência<input id="ajData" type="date" value="' + dataLocal(new Date()) + '"></label>'
        + '</div>'
        + '<label>Motivo (obrigatório, fica no histórico)<input id="ajMotivo" maxlength="500" '
        + 'placeholder="Ex.: bônus por trabalhar no feriado / multa por atraso repetido"></label>'
        + '<div class="ag-acoes"><button type="button" class="btn" id="btnLancarAjuste">Lançar (nasce pendente)</button></div>'
        + '<p class="small mute">Bônus entra positivo e multa negativa no acerto da semana da competência. '
        + 'Ajuste aceita valor negativo. Sem a migration do Pacote 3, o servidor recusa e nada grava.</p></div>';
    }
    var periodo = document.getElementById('filtroAjustePeriodo').value;
    var status = document.getElementById('filtroAjusteStatus').value;
    var ini = inicioSemana(semanaOffset);
    var fim = new Date(ini); fim.setDate(fim.getDate() + 7);
    var vis = ajustes.filter(function (a) {
      if (status && a.payout_status !== status) return false;
      if (periodo === 'semana') {
        var c = competenciaDe(a);
        if (!c || c < dataLocal(ini) || c >= dataLocal(fim)) return false;
      }
      return true;
    });
    document.getElementById('lancamentosLista').innerHTML = ajustesErro
      ? '<div class="card"><p class="small mute">Não foi possível ler os lançamentos (financial_adjustments): a tabela nasce na migration do Pacote 2. Pagamentos e Pix acima continuam valendo.</p></div>'
      : vis.length
        ? '<div class="fin-scroll"><table><tr><th>Competência</th><th>Motorista</th><th>Tipo</th><th>Valor</th><th>Motivo</th><th>Status</th><th>Ação</th></tr>'
          + vis.slice(0, 200).map(function (a) {
              var st = a.payout_status === 'settled'
                ? '<span class="badge approved">liquidado</span>'
                : a.payout_status === 'cancelled'
                  ? '<span class="badge waiting">cancelado</span>'
                  : '<span class="badge waiting">pendente</span>';
              var acao = '';
              if (podeMexer && a.kind !== 'discount' && a.payout_status !== 'cancelled') {
                acao = a.payout_status === 'settled'
                  ? '<button type="button" class="btn btn-line btn-sm" data-ajuste-reabrir="' + MJ.esc(a.id) + '">Voltar p/ pendente</button>'
                  : '<button type="button" class="btn btn-sm" data-ajuste-liquidar="' + MJ.esc(a.id) + '">'
                    + (a.kind === 'refund' ? 'Marcar devolução feita' : 'Marcar liquidado') + '</button>';
              }
              return '<tr><td>' + MJ.esc(competenciaDe(a).split('-').reverse().join('/')) + '</td>'
                + '<td><strong>' + MJ.esc(nomeMotorista(a.driver_id)) + '</strong></td>'
                + '<td>' + MJ.esc(AJUSTE_ROTULO[a.kind] || a.kind) + '</td>'
                + '<td class="' + (+a.amount < 0 ? 'fin-negativo' : '') + '">' + MJ.esc(MJ.brl(a.amount)) + '</td>'
                + '<td>' + MJ.esc(a.reason || '') + '</td>'
                + '<td>' + st + '</td><td>' + acao + '</td></tr>';
            }).join('') + '</table></div>'
        : '<div class="card"><p><strong>Nenhum lançamento neste filtro.</strong></p></div>';
  }

  function renderAcerto() {
    var ini = inicioSemana(semanaOffset);
    var fim = new Date(ini); fim.setDate(fim.getDate() + 7);
    document.getElementById('semanaRotulo').textContent =
      ini.toLocaleDateString('pt-BR') + ' a '
      + new Date(fim - 86400000).toLocaleDateString('pt-BR');
    var por = {};
    function linhaDe(k) {
      por[k] = por[k] || { n: 0, corridas: 0, bonus: 0, multas: 0, ajustes: 0,
        aPagar: 0, jaPago: 0, pendentes: 0, pagos: 0 };
      return por[k];
    }
    payments.filter(function (p) {
      return p.status === 'paid' && p.paid_at
        && new Date(p.paid_at) >= ini && new Date(p.paid_at) < fim;
    }).forEach(function (p) {
      var v = linhaDe(p.driver_id || 'sem');
      v.n++; v.corridas += +p.driver_amount || 0;
      if (p.payout_status === 'paid') { v.jaPago += +p.driver_amount || 0; v.pagos++; }
      else { v.aPagar += +p.driver_amount || 0; v.pendentes++; }
    });
    /* Só bônus/multa/ajuste entram no repasse; desconto/reembolso
       são da empresa/cliente e ficam fora do líquido. */
    ajustes.filter(function (a) {
      if (!ajusteDoMotorista(a) || a.payout_status === 'cancelled') return false;
      var c = competenciaDe(a);
      return c >= dataLocal(ini) && c < dataLocal(fim);
    }).forEach(function (a) {
      var v = linhaDe(a.driver_id || 'sem');
      if (a.kind === 'bonus') v.bonus += +a.amount || 0;
      else if (a.kind === 'penalty') v.multas += +a.amount || 0;
      else v.ajustes += +a.amount || 0;
      if (a.payout_status === 'settled') { v.jaPago += +a.amount || 0; v.pagos++; }
      else { v.aPagar += +a.amount || 0; v.pendentes++; }
    });
    var chaves = Object.keys(por).sort(function (a, b) {
      return nomeMotorista(a === 'sem' ? null : a)
        .localeCompare(nomeMotorista(b === 'sem' ? null : b), 'pt-BR');
    });
    document.getElementById('acerto').innerHTML = chaves.length
      ? '<div class="fin-scroll"><table><tr><th>Motorista</th><th>Corridas pagas</th><th>Repasse corridas</th><th>Bônus</th><th>Multas</th><th>Ajustes</th><th>Líquido</th><th>A pagar</th><th>Já pago/liquidado</th><th>Ação</th></tr>'
        + chaves.map(function (k) {
            var v = por[k];
            var liquido = v.corridas + v.bonus + v.multas + v.ajustes;
            var acoes = '';
            if (podeMexer && k !== 'sem') {
              if (v.pendentes > 0) {
                acoes += '<button type="button" class="btn btn-sm" data-acerto-pago="' + MJ.esc(k)
                  + '" data-liquido="' + liquido.toFixed(2) + '">Marcar acerto pago</button> ';
              }
              if (v.pagos > 0) {
                acoes += '<button type="button" class="btn btn-line btn-sm" data-acerto-pendente="' + MJ.esc(k)
                  + '">Desfazer acerto</button>';
              }
            }
            return '<tr><td><strong>' + MJ.esc(nomeMotorista(k === 'sem' ? null : k)) + '</strong></td>'
              + '<td>' + v.n + '</td><td>' + MJ.esc(MJ.brl(v.corridas)) + '</td>'
              + '<td>' + MJ.esc(MJ.brl(v.bonus)) + '</td>'
              + '<td class="' + (v.multas < 0 ? 'fin-negativo' : '') + '">' + MJ.esc(MJ.brl(v.multas)) + '</td>'
              + '<td class="' + (v.ajustes < 0 ? 'fin-negativo' : '') + '">' + MJ.esc(MJ.brl(v.ajustes)) + '</td>'
              + '<td class="' + (liquido < 0 ? 'fin-negativo' : '') + '"><strong>' + MJ.esc(MJ.brl(liquido)) + '</strong>'
              + (liquido < 0 ? '<br><span class="small">líquido negativo: não marca pago</span>' : '') + '</td>'
              + '<td>' + MJ.esc(MJ.brl(v.aPagar)) + '</td>'
              + '<td>' + MJ.esc(MJ.brl(v.jaPago)) + '</td>'
              + '<td>' + acoes + '</td></tr>';
          }).join('') + '</table></div>'
        + '<p class="small mute">Marcar pago pede o motivo, registra quem marcou e liquida corridas + lançamentos da semana juntos (migration do Pacote 3).</p>'
      : '<div class="card"><p><strong>Nenhum pagamento confirmado nem lançamento nesta semana.</strong></p></div>';
  }

  function exportarCsvFinanceiro() {
    var ini = inicioSemana(semanaOffset);
    var fim = new Date(ini); fim.setDate(fim.getDate() + 7);
    function cel(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
    function numero(n) { return n == null ? '' : (+n).toFixed(2).replace('.', ','); }
    var linhas = [['tipo', 'data', 'motorista', 'pedido', 'descricao_motivo',
      'valor', 'repasse_motorista', 'taxa_empresa', 'status_repasse'].join(';')];
    payments.filter(function (p) {
      return p.status === 'paid' && p.paid_at
        && new Date(p.paid_at) >= ini && new Date(p.paid_at) < fim;
    }).forEach(function (p) {
      linhas.push([cel('pagamento'),
        cel(new Date(p.paid_at).toLocaleString('pt-BR')),
        cel(nomeMotorista(p.driver_id)),
        cel(MJ.shortId(p.order_id || p.ride_id)),
        cel(p.proof_note || ''),
        numero(p.amount), numero(p.driver_amount), numero(p.company_amount),
        cel(p.payout_status === 'paid' ? 'pago' : 'a_pagar')].join(';'));
    });
    ajustes.filter(function (a) {
      var c = competenciaDe(a);
      return c >= dataLocal(ini) && c < dataLocal(fim);
    }).forEach(function (a) {
      linhas.push([cel('lancamento_' + a.kind),
        cel(competenciaDe(a).split('-').reverse().join('/')),
        cel(nomeMotorista(a.driver_id)),
        cel(a.order_id || a.ride_id ? MJ.shortId(a.order_id || a.ride_id) : ''),
        cel(a.reason || ''),
        numero(a.amount),
        ajusteDoMotorista(a) ? numero(a.amount) : '',
        ajusteDoMotorista(a) ? '' : numero(a.amount),
        cel(a.payout_status === 'settled' ? 'liquidado'
          : a.payout_status === 'cancelled' ? 'cancelado' : 'pendente')].join(';'));
    });
    var blob = new Blob(['\uFEFF' + linhas.join('\r\n')],
      { type: 'text/csv;charset=utf-8' });
    var link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'motoja-financeiro-semana-' + dataLocal(ini) + '.csv';
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 2000);
  }

  function render() {
    var pagos = payments.filter(function (p) { return p.status === 'paid'; });
    document.getElementById('fPix').textContent =
      MJ.brl(pagos.reduce(function (a, p) { return a + (+p.amount || 0); }, 0));
    document.getElementById('fTaxa').textContent =
      MJ.brl(pagos.reduce(function (a, p) { return a + (+p.company_amount || 0); }, 0));
    document.getElementById('fRepassePendente').textContent = MJ.brl(pagos
      .filter(function (p) { return p.payout_status !== 'paid'; })
      .reduce(function (a, p) { return a + (+p.driver_amount || 0); }, 0)
      + ajustes.filter(function (a) {
          return ajusteDoMotorista(a) && a.payout_status === 'pending';
        }).reduce(function (a, x) { return a + (+x.amount || 0); }, 0));
    renderPreco(); renderPix(); renderLancamentos(); renderAcerto();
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
      MJ.sb().from('profiles').select('id,full_name,phone,role').limit(1000),
      MJ.sb().from('pricing_config').select('*').eq('scope', 'both').eq('is_active', true).maybeSingle(),
      MJ.sb().from('financial_adjustments').select('*')
        .order('created_at', { ascending: false }).limit(1000),
      /* Sonda da migration do Pacote 3: competence_date só existe depois dela. */
      MJ.sb().from('financial_adjustments').select('competence_date').limit(1)
    ]);
    payments = rs[0].data || [];
    pedidos = (rs[1].data || []).map(function (d) { return { kind: 'order', d: d }; })
      .concat((rs[2].data || []).map(function (d) { return { kind: 'ride', d: d }; }))
      .sort(function (a, b) { return new Date(b.d.created_at) - new Date(a.d.created_at); });
    perfis = {};
    (rs[3].data || []).forEach(function (p) { perfis[p.id] = p; });
    pricingErro = !!rs[4].error; pricing = rs[4].data || null;
    ajustesErro = !!rs[5].error;
    ajustes = rs[5].data || [];
    p3Ok = !rs[6].error;
    var avisos = [];
    if (payments.length && payments[0].payout_status === undefined) {
      avisos.push('Acerto semanal e confirmação manual dependem da '
        + '<strong>migration-gestao-admin-2026-12-14.sql</strong> rodada no painel.');
    }
    if (ajustesErro) {
      avisos.push('Lançamentos manuais dependem da migration do Pacote 2 '
        + '(<strong>migration-poderes-pedido-manual-2026-12-15.sql</strong>, que cria '
        + 'financial_adjustments) e da do Pacote 3, ainda não rodadas.');
    } else if (!p3Ok) {
      avisos.push('Lançar bônus/multa/ajuste, liquidar ajuste, confirmar Pix com motivo '
        + 'e o acerto com lançamentos dependem da '
        + '<strong>migration-poderes-financeiro-2026-12-15.sql</strong> (Pacote 3), '
        + 'ainda não rodada. A lista abre com os dados antigos e as ações novas '
        + 'são recusadas pelo servidor — nada grava pela metade.');
    }
    document.getElementById('avisoMigration').innerHTML = avisos.length
      ? '<div class="ag-pausado">' + avisos.join('<br>') + '</div>' : '';
    render();
  }
  document.getElementById('semanaAnterior').addEventListener('click', function () { semanaOffset--; renderAcerto(); renderLancamentos(); });
  document.getElementById('semanaSeguinte').addEventListener('click', function () { semanaOffset++; renderAcerto(); renderLancamentos(); });
  document.getElementById('btnCsvFinanceiro').addEventListener('click', exportarCsvFinanceiro);
  document.getElementById('filtroAjustePeriodo').addEventListener('change', renderLancamentos);
  document.getElementById('filtroAjusteStatus').addEventListener('change', renderLancamentos);
  document.addEventListener('click', async function (e) {
    if (e.target.id === 'btnLancarAjuste') {
      var driverSel = document.getElementById('ajMotorista').value;
      var kind = document.getElementById('ajKind').value;
      var valor = parseValor(document.getElementById('ajValor').value);
      var data = document.getElementById('ajData').value || null;
      var motivo = document.getElementById('ajMotivo').value.trim();
      if (!driverSel) { MJ.toast('Escolha o motorista do lançamento.'); return; }
      if (!isFinite(valor) || valor === 0) { MJ.toast('Confira o valor do lançamento.'); return; }
      if (motivo.length < 3) { MJ.toast('Escreva o motivo do lançamento (fica no histórico).'); return; }
      /* Sinal pelo tipo: bônus +, multa −, ajuste como digitado. */
      var amount = kind === 'bonus' ? Math.abs(valor)
        : kind === 'penalty' ? -Math.abs(valor) : valor;
      if (!confirm('Lançar ' + AJUSTE_ROTULO[kind] + ' de ' + MJ.brl(amount)
          + ' para ' + nomeMotorista(driverSel)
          + (data ? ' (competência ' + data.split('-').reverse().join('/') + ')' : '')
          + '? Nasce pendente e entra no acerto da semana.')) return;
      e.target.disabled = true;
      var rl = await MJ.adminAddFinancialAdjustment(driverSel, kind, amount, motivo, data);
      e.target.disabled = false;
      if (rl.error) {
        MJ.toast('Não lançou (migration do Pacote 3 ainda não rodada?): ' + MJ.errMsg(rl.error));
        return;
      }
      MJ.toast('Lançamento registrado como pendente.'); load(); return;
    }
    var bl = e.target.closest('[data-ajuste-liquidar],[data-ajuste-reabrir]');
    if (bl) {
      var liquidar = bl.hasAttribute('data-ajuste-liquidar');
      var ajusteId = liquidar ? bl.dataset.ajusteLiquidar : bl.dataset.ajusteReabrir;
      var motivoL = prompt(liquidar
        ? 'Motivo de marcar este lançamento como liquidado (fica no histórico):'
        : 'Motivo de voltar este lançamento para pendente (fica no histórico):');
      if (motivoL === null) return;
      if (motivoL.trim().length < 3) { MJ.toast('Escreva o motivo.'); return; }
      bl.disabled = true;
      var rliq = await MJ.adminSetAdjustmentSettled(ajusteId, liquidar, motivoL.trim());
      bl.disabled = false;
      if (rliq.error) { MJ.toast('Não marcou: ' + MJ.errMsg(rliq.error)); return; }
      MJ.toast(liquidar ? 'Lançamento liquidado.' : 'Lançamento voltou para pendente.');
      load(); return;
    }
    var bp = e.target.closest('[data-confirmar-pix]');
    if (bp) {
      var partes = bp.dataset.confirmarPix.split(':');
      var campo = document.querySelector('[data-proof="' + bp.dataset.confirmarPix + '"]');
      var campoMotivo = document.querySelector('[data-pix-reason="' + bp.dataset.confirmarPix + '"]');
      var referencia = campo ? campo.value.trim() : '';
      var motivoPix = campoMotivo ? campoMotivo.value.trim() : '';
      if (referencia.length < 3) { MJ.toast('Informe a referência do comprovante do Pix.'); return; }
      if (motivoPix.length < 3) { MJ.toast('Escreva o motivo da confirmação manual do Pix.'); return; }
      if (!confirm('Confirmar que o Pix deste pedido caiu na conta?')) return;
      bp.disabled = true;
      var r = await MJ.adminConfirmPixWithReason(partes[0], partes[1], referencia, motivoPix);
      bp.disabled = false;
      if (r.error) {
        MJ.toast('Não confirmou (migration do Pacote 3 ainda não rodada?): ' + MJ.errMsg(r.error));
        return;
      }
      MJ.toast('Pix confirmado e registrado com motivo.'); load(); return;
    }
    var ba = e.target.closest('[data-acerto-pago],[data-acerto-pendente]');
    if (ba) {
      var pago = ba.hasAttribute('data-acerto-pago');
      var driverId = pago ? ba.dataset.acertoPago : ba.dataset.acertoPendente;
      var ini = inicioSemana(semanaOffset);
      var fim = new Date(ini); fim.setDate(fim.getDate() + 7);
      var liquido = parseFloat(ba.dataset.liquido);
      var motivoA = prompt((pago
        ? 'Marcar o acerto da semana de ' + nomeMotorista(driverId)
          + ' como pago' + (isFinite(liquido) ? ' (líquido ' + MJ.brl(liquido) + ')' : '')
          + '? Corridas e lançamentos pendentes liquidam juntos.'
        : 'Desfazer o acerto da semana de ' + nomeMotorista(driverId)
          + '? Corridas e lançamentos voltam para pendente.')
        + '\nMotivo (obrigatório, fica no histórico):');
      if (motivoA === null) return;
      if (motivoA.trim().length < 3) { MJ.toast('Escreva o motivo do acerto.'); return; }
      ba.disabled = true;
      var ra = await MJ.adminWeeklySettlement(driverId, ini.toISOString(),
        fim.toISOString(), pago, motivoA.trim());
      ba.disabled = false;
      if (ra.error) {
        MJ.toast('Não marcou (migration do Pacote 3 ainda não rodada?): ' + MJ.errMsg(ra.error));
        return;
      }
      var linha = ra.data && ra.data[0];
      if (linha && linha.negative) {
        MJ.toast('Líquido negativo (' + MJ.brl(linha.net_total)
          + '): nada foi marcado como pago. ' + (linha.warning || ''));
      } else if (linha && linha.warning) {
        MJ.toast(linha.warning);
      } else {
        MJ.toast(pago
          ? 'Acerto marcado como pago. Líquido ' + MJ.brl(linha ? linha.net_total : liquido) + '.'
          : 'Acerto desfeito: voltou para pendente.');
      }
      load();
    }
  });
  load();
})();
