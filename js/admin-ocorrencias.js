/* Ocorrências: support_tickets ligadas ao pedido. Permissão:
   área 'ocorrencias' na tela; servidor usa admin_can('suporte'). */
(async function () {
  var s = await MJ.guardAdmin('ocorrencias');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var podeMexer = MJ.canAdmin(s, 'ocorrencias', 'mexer');
  var tickets = [], pedidosRecentes = [];
  var CAT = { reclamacao: 'Reclamação', atraso: 'Atraso', acidente: 'Acidente',
    pagamento: 'Pagamento', outro: 'Outro', cadastro: 'Cadastro e aprovação',
    conta: 'Conta e acesso', veiculo: 'Moto e documentos',
    seguranca: 'Acidente ou segurança' };
  var ST = { open: ['Aberta', 'pending'], in_progress: ['Em andamento', 'transit'],
    resolved: ['Resolvida', 'approved'], closed: ['Fechada', 'blocked'] };

  function normaliza(t) {
    return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  function renderNova() {
    var box = document.getElementById('novaOcorrencia');
    if (!podeMexer) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="card ag-form"><h3>Registrar ocorrência</h3>'
      + '<div class="ag-grid2">'
      + '<label>Categoria<select id="ocCategoria">'
      + Object.keys(CAT).map(function (k) {
          return '<option value="' + k + '">' + CAT[k] + '</option>';
        }).join('') + '</select></label>'
      + '<label>Prioridade<select id="ocPrioridade">'
      + '<option value="5">5 — urgente</option><option value="4">4 — alta</option>'
      + '<option value="3" selected>3 — normal</option><option value="2">2 — baixa</option>'
      + '<option value="1">1 — mínima</option></select></label></div>'
      + '<label>Assunto<input id="ocAssunto" maxlength="160" placeholder="Ex.: entrega atrasou 40 min"></label>'
      + '<label>Descrição<textarea id="ocMensagem" maxlength="2000" rows="3" placeholder="O que aconteceu, quem ligou, o que foi combinado…"></textarea></label>'
      + '<label>Pedido ligado (opcional)<select id="ocPedido"><option value="">Sem pedido</option>'
      + pedidosRecentes.map(function (x) {
          return '<option value="' + x.kind + ':' + MJ.esc(x.d.id) + '">'
            + (x.kind === 'order' ? 'Entrega ' : 'Mototáxi ') + MJ.esc(MJ.shortId(x.d.id))
            + ' · ' + MJ.when(x.d.created_at) + '</option>';
        }).join('') + '</select></label>'
      + '<div class="ag-acoes"><button type="button" class="btn" id="btnNovaOcorrencia">Registrar</button></div>'
      + '<p class="small mute">Depende da migration de gestão rodada no painel.</p></div>';
    document.getElementById('btnNovaOcorrencia').addEventListener('click', async function () {
      var ligado = document.getElementById('ocPedido').value.split(':');
      var r = await MJ.adminCreateTicket({
        category: document.getElementById('ocCategoria').value,
        subject: document.getElementById('ocAssunto').value.trim(),
        message: document.getElementById('ocMensagem').value.trim(),
        priority: +document.getElementById('ocPrioridade').value,
        orderId: ligado[0] === 'order' ? ligado[1] : null,
        rideId: ligado[0] === 'ride' ? ligado[1] : null
      });
      if (r.error) { MJ.toast('Não registrou: ' + MJ.errMsg(r.error)); return; }
      MJ.toast('Ocorrência registrada.'); load();
    });
  }
  function render() {
    document.getElementById('nAbertas').textContent =
      tickets.filter(function (t) { return t.status === 'open'; }).length;
    document.getElementById('nAndamento').textContent =
      tickets.filter(function (t) { return t.status === 'in_progress'; }).length;
    document.getElementById('nResolvidas').textContent =
      tickets.filter(function (t) { return t.status === 'resolved' || t.status === 'closed'; }).length;
    document.getElementById('nUrgentes').textContent =
      tickets.filter(function (t) { return t.priority >= 4 && t.status !== 'resolved' && t.status !== 'closed'; }).length;
    var q = normaliza(document.getElementById('busca').value);
    var st = document.getElementById('filtroStatus').value;
    var cat = document.getElementById('filtroCategoria').value;
    var lista = tickets.filter(function (t) {
      if (st && t.status !== st) return false;
      if (cat && (t.category || 'outro') !== cat) return false;
      if (q && normaliza([t.subject, t.message, t.order_id, t.ride_id].join(' ')).indexOf(q) === -1) return false;
      return true;
    });
    document.getElementById('list').innerHTML = lista.length ? lista.map(function (t) {
      var rot = ST[t.status] || [t.status, 'pending'];
      var pedidoId = t.order_id || t.ride_id;
      return '<div class="card"><p><strong>' + MJ.esc(t.subject) + '</strong> '
        + '<span class="badge ' + rot[1] + '">' + MJ.esc(rot[0]) + '</span> '
        + '<span class="badge">' + MJ.esc(CAT[t.category || 'outro'] || t.category) + '</span> '
        + '<span class="small mute">prioridade ' + MJ.esc(t.priority) + ' · ' + MJ.when(t.created_at)
        + (pedidoId ? ' · pedido <a href="entregas.html?pedido=' + MJ.esc(pedidoId) + '">'
          + MJ.esc(MJ.shortId(pedidoId)) + '</a>' : '') + '</span></p>'
        + '<p>' + MJ.esc(t.message) + '</p>'
        + (t.resolution_note ? '<p class="small mute">Resolução: ' + MJ.esc(t.resolution_note) + '</p>' : '')
        + (podeMexer && t.status !== 'closed'
          ? '<div class="ag-form"><label>Nota de resolução (opcional)'
            + '<input maxlength="500" data-nota="' + MJ.esc(t.id) + '" placeholder="O que foi feito"></label>'
            + '<div class="ag-acoes">'
            + (t.status === 'open' ? '<button type="button" class="btn btn-line btn-sm" data-ticket="in_progress:' + MJ.esc(t.id) + '">Começar a tratar</button>' : '')
            + (t.status !== 'resolved' ? '<button type="button" class="btn btn-sm" data-ticket="resolved:' + MJ.esc(t.id) + '">Resolver</button>' : '')
            + '<button type="button" class="btn btn-line btn-sm" data-ticket="closed:' + MJ.esc(t.id) + '">Fechar</button>'
            + '</div></div>' : '')
        + '</div>';
    }).join('')
      : '<div class="card"><p><strong>Nenhuma ocorrência neste filtro.</strong></p></div>';
  }
  ['busca', 'filtroStatus', 'filtroCategoria'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', render);
    document.getElementById(id).addEventListener('change', render);
  });
  document.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-ticket]'); if (!b) return;
    var partes = b.dataset.ticket.split(':');
    var campo = document.querySelector('[data-nota="' + partes[1] + '"]');
    var r = await MJ.adminUpdateTicket(partes[1], partes[0], campo ? campo.value.trim() : null);
    if (r.error) { MJ.toast('Não atualizou: ' + MJ.errMsg(r.error)); return; }
    MJ.toast('Ocorrência atualizada.'); load();
  });
  async function load() {
    var rs = await Promise.all([
      MJ.sb().from('support_tickets').select('*').order('created_at', { ascending: false }).limit(500),
      MJ.sb().from('orders').select('id,created_at').order('created_at', { ascending: false }).limit(30),
      MJ.sb().from('rides').select('id,created_at').order('created_at', { ascending: false }).limit(30)
    ]);
    tickets = rs[0].data || [];
    pedidosRecentes = (rs[1].data || []).map(function (d) { return { kind: 'order', d: d }; })
      .concat((rs[2].data || []).map(function (d) { return { kind: 'ride', d: d }; }))
      .sort(function (a, b) { return new Date(b.d.created_at) - new Date(a.d.created_at); })
      .slice(0, 40);
    document.getElementById('avisoMigration').innerHTML = rs[0].error
      ? '<div class="ag-pausado">Não foi possível ler ocorrências: ' + MJ.esc(MJ.errMsg(rs[0].error)) + '</div>'
      : (tickets.length && tickets[0].category === undefined
        ? '<div class="ag-pausado">Categorias e registro pelo admin dependem da '
          + '<strong>migration-gestao-admin-2026-12-14.sql</strong> rodada no painel.</div>' : '');
    renderNova(); render();
  }
  load();
})();
