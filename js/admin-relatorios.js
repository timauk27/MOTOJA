/* Relatórios por dia, motorista e loja + CSV. Leitura do banco com
   as permissões de cada área; CSV nasce na tela, sem tabela nova. */
(async function () {
  var s = await MJ.guardAdmin('relatorios');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var pedidos = [], payments = [], perfis = {}, lojas = {};
  var relatorios = { dia: [], motorista: [], loja: [] };

  function inicioPeriodo() {
    var v = document.getElementById('periodo').value;
    var d = new Date(); d.setHours(0, 0, 0, 0);
    if (v === 'mes') { d.setDate(1); return d; }
    d.setDate(d.getDate() - (+v - 1));
    return d;
  }
  function diaDe(t) {
    var d = new Date(t);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
      + '-' + String(d.getDate()).padStart(2, '0');
  }
  function nomeMotorista(id) {
    if (!id) return 'Sem motorista';
    var p = perfis[id];
    return p && p.full_name ? p.full_name : MJ.shortId(id);
  }
  function agrupa(chaveFn, rotuloFn) {
    var ini = inicioPeriodo();
    var mapa = {};
    pedidos.filter(function (x) { return new Date(x.d.created_at) >= ini; })
      .forEach(function (x) {
        var k = chaveFn(x);
        mapa[k] = mapa[k] || { rotulo: rotuloFn(x, k), pedidos: 0, entregues: 0,
          cancelados: 0, valor: 0, taxa: 0, repasse: 0 };
        var v = mapa[k];
        v.pedidos++;
        if (x.d.status === 'delivered' || x.d.status === 'completed') v.entregues++;
        if (x.d.status === 'cancelled') v.cancelados++;
        if (x.d.status !== 'cancelled') {
          v.valor += +x.d.price_total || 0;
          v.taxa += +x.d.company_amount || 0;
          v.repasse += +x.d.driver_amount || 0;
        }
      });
    return Object.keys(mapa).sort().map(function (k) { return mapa[k]; });
  }
  function tabela(linhas, primeira) {
    if (!linhas.length) return '<div class="card"><p class="small mute">Nada no período.</p></div>';
    return '<table><tr><th>' + primeira + '</th><th>Pedidos</th><th>Entregues</th>'
      + '<th>Cancelados</th><th>Valor</th><th>Taxa empresa</th><th>Repasse motorista</th></tr>'
      + linhas.map(function (v) {
          return '<tr><td><strong>' + MJ.esc(v.rotulo) + '</strong></td><td>' + v.pedidos
            + '</td><td>' + v.entregues + '</td><td>' + v.cancelados + '</td><td>'
            + MJ.esc(MJ.brl(v.valor)) + '</td><td>' + MJ.esc(MJ.brl(v.taxa)) + '</td><td>'
            + MJ.esc(MJ.brl(v.repasse)) + '</td></tr>';
        }).join('') + '</table>';
  }
  function csvDe(linhas, primeira) {
    function cel(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
    function numero(n) { return (+n || 0).toFixed(2).replace('.', ','); }
    var out = [[primeira, 'pedidos', 'entregues', 'cancelados', 'valor',
      'taxa_empresa', 'repasse_motorista'].join(';')];
    linhas.forEach(function (v) {
      out.push([cel(v.rotulo), v.pedidos, v.entregues, v.cancelados,
        numero(v.valor), numero(v.taxa), numero(v.repasse)].join(';'));
    });
    return '\uFEFF' + out.join('\r\n');
  }
  function baixar(nome, conteudo) {
    var blob = new Blob([conteudo], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function render() {
    var ini = inicioPeriodo();
    var doPeriodo = pedidos.filter(function (x) { return new Date(x.d.created_at) >= ini; });
    document.getElementById('rPedidos').textContent = doPeriodo.length;
    document.getElementById('rEntregues').textContent = doPeriodo.filter(function (x) {
      return x.d.status === 'delivered' || x.d.status === 'completed';
    }).length;
    document.getElementById('rReceita').textContent = MJ.brl(doPeriodo
      .filter(function (x) { return x.d.status !== 'cancelled'; })
      .reduce(function (a, x) { return a + (+x.d.price_total || 0); }, 0));
    document.getElementById('rTaxa').textContent = MJ.brl(doPeriodo
      .filter(function (x) { return x.d.status !== 'cancelled'; })
      .reduce(function (a, x) { return a + (+x.d.company_amount || 0); }, 0));
    relatorios.dia = agrupa(function (x) { return diaDe(x.d.created_at); },
      function (x, k) { return k.split('-').reverse().join('/'); });
    relatorios.motorista = agrupa(function (x) { return x.d.driver_id || 'sem'; },
      function (x) { return nomeMotorista(x.d.driver_id); })
      .sort(function (a, b) { return b.valor - a.valor; });
    relatorios.loja = agrupa(function (x) {
        return x.kind === 'order' && x.d.store_id ? x.d.store_id : 'sem_loja';
      }, function (x) {
        return x.kind === 'order' && x.d.store_id
          ? (lojas[x.d.store_id] || MJ.shortId(x.d.store_id))
          : 'Sem loja (cliente direto/mototáxi)';
      }).sort(function (a, b) { return b.valor - a.valor; });
    document.getElementById('porDia').innerHTML = tabela(relatorios.dia, 'Dia');
    document.getElementById('porMotorista').innerHTML = tabela(relatorios.motorista, 'Motorista');
    document.getElementById('porLoja').innerHTML = tabela(relatorios.loja, 'Loja');
  }
  document.getElementById('periodo').addEventListener('change', render);
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-csv]'); if (!b) return;
    var tipo = b.dataset.csv;
    var primeira = tipo === 'dia' ? 'dia' : tipo === 'motorista' ? 'motorista' : 'loja';
    baixar('motoja-relatorio-' + tipo + '-' + diaDe(new Date()) + '.csv',
      csvDe(relatorios[tipo], primeira));
  });
  document.getElementById('csvGeral').addEventListener('click', function () {
    var ini = inicioPeriodo();
    function cel(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
    function numero(n) { return n == null ? '' : (+n).toFixed(2).replace('.', ','); }
    var pagPor = {};
    payments.forEach(function (p) { pagPor[p.order_id || p.ride_id] = p; });
    var linhas = [['data', 'codigo', 'tipo', 'status', 'loja', 'motorista',
      'valor', 'taxa_empresa', 'repasse_motorista', 'pix', 'repasse_pago'].join(';')];
    pedidos.filter(function (x) { return new Date(x.d.created_at) >= ini; })
      .forEach(function (x) {
        var p = pagPor[x.d.id];
        linhas.push([
          cel(new Date(x.d.created_at).toLocaleString('pt-BR')),
          cel(MJ.shortId(x.d.id)),
          x.kind === 'order' ? 'entrega' : 'mototaxi',
          cel(x.d.status),
          cel(x.d.store_id ? (lojas[x.d.store_id] || '') : ''),
          cel(nomeMotorista(x.d.driver_id)),
          numero(x.d.price_total), numero(x.d.company_amount),
          numero(x.d.driver_amount),
          p ? cel(p.status) : '',
          p ? (p.payout_status === 'paid' ? 'sim' : 'nao') : ''
        ].join(';'));
      });
    baixar('motoja-relatorio-geral-' + diaDe(new Date()) + '.csv',
      '\uFEFF' + linhas.join('\r\n'));
  });
  async function load() {
    var rs = await Promise.all([
      MJ.sb().from('orders').select('id,status,store_id,driver_id,price_total,driver_amount,company_amount,created_at')
        .order('created_at', { ascending: false }).limit(2000),
      MJ.sb().from('rides').select('id,status,driver_id,price_total,driver_amount,company_amount,created_at')
        .order('created_at', { ascending: false }).limit(2000),
      MJ.sb().from('payments').select('order_id,ride_id,status,payout_status,paid_at').limit(2000),
      MJ.sb().from('profiles').select('id,full_name').limit(1000),
      MJ.sb().from('stores').select('id,name').limit(500)
    ]);
    pedidos = (rs[0].data || []).map(function (d) { return { kind: 'order', d: d }; })
      .concat((rs[1].data || []).map(function (d) { return { kind: 'ride', d: d }; }))
      .sort(function (a, b) { return new Date(b.d.created_at) - new Date(a.d.created_at); });
    payments = rs[2].data || [];
    perfis = {}; (rs[3].data || []).forEach(function (p) { perfis[p.id] = p; });
    lojas = {}; (rs[4].data || []).forEach(function (l) { lojas[l.id] = l.name; });
    render();
  }
  load();
})();
