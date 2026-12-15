/* Lojas no admin: aprovar, ativar/desativar, cadastrar assistido.
   Tela área 'lojas'; servidor usa admin_can('motoristas'). */
(async function () {
  var s = await MJ.guardAdmin('lojas');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var podeMexer = MJ.canAdmin(s, 'lojas', 'mexer');
  var lojas = [], donos = [];
  var SEG = { food: 'Comida', market: 'Mercado', pharmacy: 'Farmácia', other: 'Outro' };

  function normaliza(t) {
    return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  function selo(l) {
    if (l.approval_status === 'pending') return '<span class="badge pending">aguardando aprovação</span>';
    if (l.approval_status === 'rejected') return '<span class="badge blocked">recusada</span>';
    return l.is_active ? '<span class="badge approved">ativa</span>'
      : '<span class="badge blocked">desativada</span>';
  }
  function renderNova() {
    var box = document.getElementById('novaLoja');
    if (!podeMexer) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="card ag-form"><h3>Cadastrar loja (atendimento assistido)</h3>'
      + '<div class="ag-grid2">'
      + '<label>Nome da loja<input id="ljNome" maxlength="120"></label>'
      + '<label>Segmento<select id="ljSegmento">'
      + Object.keys(SEG).map(function (k) { return '<option value="' + k + '">' + SEG[k] + '</option>'; }).join('')
      + '</select></label>'
      + '<label>Endereço<input id="ljEndereco" maxlength="200"></label>'
      + '<label>Telefone/Zap<input id="ljTelefone" maxlength="20" inputmode="tel"></label>'
      + '<label>CNPJ (opcional)<input id="ljCnpj" maxlength="18" inputmode="numeric"></label>'
      + '<label>Dono (conta já cadastrada)<select id="ljDono"><option value="">Eu cadastro e seguro por enquanto</option>'
      + donos.map(function (p) {
          return '<option value="' + MJ.esc(p.id) + '">' + MJ.esc(p.full_name || p.email || MJ.shortId(p.id)) + '</option>';
        }).join('') + '</select></label></div>'
      + '<label>Descrição (opcional)<input id="ljDescricao" maxlength="200"></label>'
      + '<div class="ag-acoes"><button type="button" class="btn" id="btnNovaLoja">Cadastrar e aprovar</button></div>'
      + '<p class="small mute">Loja cadastrada pelo admin já nasce aprovada e ativa. '
      + 'Sem dono escolhido, fica na sua conta até transferir. Depende da migration de gestão.</p></div>';
    document.getElementById('btnNovaLoja').addEventListener('click', async function () {
      var nome = document.getElementById('ljNome').value.trim();
      if (!nome) { MJ.toast('Informe o nome da loja.'); return; }
      var r = await MJ.adminCreateStore({
        name: nome,
        segment: document.getElementById('ljSegmento').value,
        address: document.getElementById('ljEndereco').value.trim(),
        phone: document.getElementById('ljTelefone').value.trim(),
        cnpj: document.getElementById('ljCnpj').value.trim(),
        ownerId: document.getElementById('ljDono').value || null,
        description: document.getElementById('ljDescricao').value.trim()
      });
      if (r.error) { MJ.toast('Não cadastrou: ' + MJ.errMsg(r.error)); return; }
      MJ.toast('Loja cadastrada e aprovada.'); load();
    });
  }
  function render() {
    document.getElementById('nPendentes').textContent =
      lojas.filter(function (l) { return l.approval_status === 'pending'; }).length;
    document.getElementById('nAtivas').textContent =
      lojas.filter(function (l) { return l.approval_status === 'approved' && l.is_active; }).length;
    document.getElementById('nInativas').textContent =
      lojas.filter(function (l) { return l.approval_status === 'approved' && !l.is_active; }).length;
    document.getElementById('nTotal').textContent = lojas.length;
    var q = normaliza(document.getElementById('busca').value);
    var f = document.getElementById('filtro').value;
    var lista = lojas.filter(function (l) {
      if (f === 'pending' && l.approval_status !== 'pending') return false;
      if (f === 'rejected' && l.approval_status !== 'rejected') return false;
      if (f === 'ativas' && !(l.approval_status === 'approved' && l.is_active)) return false;
      if (f === 'inativas' && !(l.approval_status === 'approved' && !l.is_active)) return false;
      if (q && normaliza([l.name, l.address, l.phone, l.cnpj].join(' ')).indexOf(q) === -1) return false;
      return true;
    });
    document.getElementById('list').innerHTML = lista.length ? lista.map(function (l) {
      var zap = MJ.waPersonLink(l.phone, 'Olá! Aqui é do MotoJá, sobre a loja ' + l.name + '.');
      return '<div class="card"><p><strong>' + MJ.esc(l.name) + '</strong> ' + selo(l)
        + ' <span class="badge">' + MJ.esc(SEG[l.segment] || l.segment) + '</span>'
        + '<br><span class="small mute">' + MJ.esc(l.address || 'sem endereço')
        + (l.phone ? ' · ' + MJ.esc(l.phone) : '')
        + (l.cnpj ? ' · CNPJ ' + MJ.esc(l.cnpj) : '')
        + ' · desde ' + MJ.when(l.created_at) + '</span>'
        + (l.review_reason ? '<br><span class="small mute">Motivo: ' + MJ.esc(l.review_reason) + '</span>' : '')
        + '</p><div class="ag-acoes">'
        + (zap ? '<a class="btn btn-line btn-sm" target="_blank" rel="noopener" href="' + MJ.esc(zap) + '">Zap da loja</a>' : '')
        + (podeMexer && l.approval_status === 'pending'
          ? '<button type="button" class="btn btn-sm" data-loja="approve:' + MJ.esc(l.id) + '">Aprovar</button>'
            + '<button type="button" class="btn btn-line btn-sm" data-loja="reject:' + MJ.esc(l.id) + '">Recusar</button>' : '')
        + (podeMexer && l.approval_status === 'approved'
          ? (l.is_active
            ? '<button type="button" class="btn btn-line btn-sm" data-loja="deactivate:' + MJ.esc(l.id) + '">Desativar</button>'
            : '<button type="button" class="btn btn-sm" data-loja="activate:' + MJ.esc(l.id) + '">Ativar</button>') : '')
        + (podeMexer && l.approval_status === 'rejected'
          ? '<button type="button" class="btn btn-sm" data-loja="approve:' + MJ.esc(l.id) + '">Aprovar mesmo assim</button>' : '')
        + '</div></div>';
    }).join('')
      : '<div class="card"><p><strong>Nenhuma loja neste filtro.</strong></p></div>';
  }
  ['busca', 'filtro'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', render);
    document.getElementById(id).addEventListener('change', render);
  });
  document.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-loja]'); if (!b) return;
    var partes = b.dataset.loja.split(':'), acao = partes[0], id = partes[1], r;
    if (acao === 'approve') {
      if (!confirm('Aprovar esta loja?')) return;
      r = await MJ.adminReviewStore(id, 'approve', null);
    } else if (acao === 'reject') {
      var motivo = prompt('Motivo da recusa (fica registrado):');
      if (!motivo) return;
      r = await MJ.adminReviewStore(id, 'reject', motivo);
    } else {
      if (!confirm(acao === 'activate' ? 'Ativar esta loja?' : 'Desativar esta loja? Ela some da operação.')) return;
      r = await MJ.adminSetStoreActive(id, acao === 'activate');
    }
    if (r.error) { MJ.toast('Não fez: ' + MJ.errMsg(r.error)); return; }
    MJ.toast('Loja atualizada.'); load();
  });
  async function load() {
    var rs = await Promise.all([
      MJ.sb().from('stores').select('*').order('created_at', { ascending: false }).limit(500),
      MJ.sb().from('profiles').select('id,full_name,email,role').eq('role', 'store_owner').limit(500)
    ]);
    lojas = rs[0].data || []; donos = rs[1].data || [];
    document.getElementById('avisoMigration').innerHTML = rs[0].error
      ? '<div class="ag-pausado">Não foi possível ler lojas: ' + MJ.esc(MJ.errMsg(rs[0].error)) + '</div>'
      : (lojas.length && lojas[0].approval_status === undefined
        ? '<div class="ag-pausado">Aprovação e cadastro pelo admin dependem da '
          + '<strong>migration-gestao-admin-2026-12-14.sql</strong> rodada no painel.</div>' : '');
    renderNova(); render();
  }
  load();
})();
