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
  var preCadastros = [], preTotalServidor = null;
  /* PostgREST devolve no máximo 1000 linhas por consulta: pagina com range
     até acabar e usa a contagem exata do servidor no contador. */
  async function loadPreCadastros() {
    var colunas = 'id,cnpj,legal_name,trade_name,cnae_description,category,'
      + 'address,district,registration_status_label,claim_status';
    var todos = [], pagina = 0, total = null;
    for (;;) {
      var r = await MJ.sb().from('store_pre_registrations')
        .select(colunas, { count: 'exact' })
        .order('category').order('trade_name').order('cnpj')
        .range(pagina * 1000, pagina * 1000 + 999);
      if (r.error) return { data: [], total: null, error: r.error };
      if (typeof r.count === 'number') total = r.count;
      todos = todos.concat(r.data || []);
      if (!r.data || r.data.length < 1000) break;
      pagina++;
      if (pagina > 50) break; /* trava de segurança: 51 mil linhas */
    }
    return { data: todos, total: total, error: null };
  }
  function renderPre() {
    var cats = {};
    preCadastros.forEach(function (p) { cats[p.category || 'Outros'] = (cats[p.category || 'Outros'] || 0) + 1; });
    document.getElementById('nPreTotal').textContent =
      preTotalServidor != null ? preTotalServidor : preCadastros.length;
    document.getElementById('nPreAguardando').textContent =
      preCadastros.filter(function (p) { return p.claim_status === 'pre_cadastro'; }).length;
    document.getElementById('nPreReivindicadas').textContent =
      preCadastros.filter(function (p) { return p.claim_status === 'claimed'; }).length;
    document.getElementById('nPreCategorias').textContent = Object.keys(cats).length;
    var sel = document.getElementById('filtroPre');
    var atual = sel.value;
    sel.innerHTML = '<option value="">Todas</option>' + Object.keys(cats).sort()
      .map(function (c) { return '<option value="' + MJ.esc(c) + '">' + MJ.esc(c) + ' (' + cats[c] + ')</option>'; }).join('');
    sel.value = atual;
    var q = normaliza(document.getElementById('buscaPre').value);
    var lista = preCadastros.filter(function (p) {
      if (sel.value && p.category !== sel.value) return false;
      if (q && normaliza([p.trade_name, p.legal_name, p.cnpj, p.address, p.district,
        p.category, p.cnae_description].join(' ')).indexOf(q) === -1) return false;
      return true;
    });
    document.getElementById('listPre').innerHTML = lista.length
      ? '<p class="small mute">Mostrando ' + Math.min(lista.length, 100) + ' de ' + lista.length
        + ' — refine pela busca ou categoria.</p>'
        + lista.slice(0, 100).map(function (p) {
          return '<div class="card"><p><strong>' + MJ.esc(p.trade_name || p.legal_name || p.cnpj) + '</strong> '
            + '<span class="badge">' + MJ.esc(p.category || 'Outros') + '</span> '
            + (p.claim_status === 'claimed'
              ? '<span class="badge approved">reivindicada</span>'
              : '<span class="badge pending">aguardando dono</span>')
            + '<br><span class="small mute">' + MJ.esc(p.legal_name || '')
            + ' · CNPJ ' + MJ.esc(p.cnpj)
            + (p.cnae_description ? ' · ' + MJ.esc(p.cnae_description) : '')
            + '<br>' + MJ.esc([p.address, p.district].filter(Boolean).join(' - ') || 'sem endereço')
            + ' · Situação: ' + MJ.esc(p.registration_status_label || 'Ativa')
            + '</span></p></div>';
        }).join('')
      : '<div class="card"><p><strong>Nenhum pré-cadastro neste filtro.</strong> '
        + 'Se a lista estiver vazia, rode a migration de pré-cadastro e importe o CSV abaixo (o arquivo fica fora do GitHub).</p></div>';
  }
  function parseCsv(texto) {
    var linhas = texto.replace(/\r\n/g, '\n').split('\n').filter(function (l) { return l.trim(); });
    if (linhas.length < 2) return [];
    function campos(l) {
      var out = [], cur = '', aspas = false;
      for (var i = 0; i < l.length; i++) {
        var ch = l[i];
        if (aspas) {
          if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; }
          else if (ch === '"') aspas = false;
          else cur += ch;
        } else if (ch === '"') aspas = true;
        else if (ch === ';') { out.push(cur); cur = ''; }
        else cur += ch;
      }
      out.push(cur); return out;
    }
    var cab = campos(linhas[0]).map(function (c) { return c.trim(); });
    return linhas.slice(1).map(function (l) {
      var v = campos(l), o = {};
      cab.forEach(function (c, i) { o[c] = (v[i] || '').trim(); });
      return o;
    }).filter(function (o) { return o.cnpj; });
  }
  function renderImportPre() {
    var box = document.getElementById('importPre');
    if (!podeMexer) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="card ag-form"><h3>Importar base da Receita (CSV)</h3>'
      + '<p class="small mute">Arquivo gerado da base pública, só CNPJs ativos da cidade. '
      + 'Importar de novo atualiza os dados e preserva quem já reivindicou. Nada vira loja ativa.</p>'
      + '<label>Arquivo CSV<input id="preCsv" type="file" accept=".csv,text/csv"></label>'
      + '<div class="ag-acoes"><button type="button" class="btn" id="btnImportPre">Importar pré-cadastros</button></div></div>';
    document.getElementById('btnImportPre').addEventListener('click', async function () {
      var f = document.getElementById('preCsv').files[0];
      if (!f) { MJ.toast('Escolha o arquivo CSV.'); return; }
      var rows = parseCsv(await f.text());
      if (!rows.length) { MJ.toast('CSV sem linhas de CNPJ.'); return; }
      var novos = 0, atualizados = 0;
      for (var i = 0; i < rows.length; i += 500) {
        var lote = rows.slice(i, i + 500).map(function (o) { var c = Object.assign({}, o); delete c.phone; delete c.email; delete c.telefone; return c; });
        var r = await MJ.adminImportStorePreRegistrations(lote,
          'Receita Federal — Dados Abertos CNPJ', null);
        if (r.error) { MJ.toast('Importação parou: ' + MJ.errMsg(r.error)); return; }
        var d = r.data && r.data[0];
        if (d) { novos += d.imported || 0; atualizados += d.updated || 0; }
      }
      MJ.toast('Pré-cadastros importados: ' + novos + ' novos, ' + atualizados + ' atualizados.');
      load();
    });
  }
  ['buscaPre', 'filtroPre'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', renderPre);
    document.getElementById(id).addEventListener('change', renderPre);
  });
  async function load() {
    var rs = await Promise.all([
      MJ.sb().from('stores').select('*').order('created_at', { ascending: false }).limit(500),
      MJ.sb().from('profiles').select('id,full_name,email,role').eq('role', 'store_owner').limit(500),
      loadPreCadastros()
    ]);
    lojas = rs[0].data || []; donos = rs[1].data || [];
    preCadastros = rs[2].error ? [] : (rs[2].data || []);
    preTotalServidor = rs[2].error ? null : rs[2].total;
    document.getElementById('avisoMigration').innerHTML = rs[0].error
      ? '<div class="ag-pausado">Não foi possível ler lojas: ' + MJ.esc(MJ.errMsg(rs[0].error)) + '</div>'
      : (lojas.length && lojas[0].approval_status === undefined
        ? '<div class="ag-pausado">Aprovação e cadastro pelo admin dependem da '
          + '<strong>migration-gestao-admin-2026-12-14.sql</strong> rodada no painel.</div>' : '');
    renderNova(); render(); renderImportPre(); renderPre();
  }
  load();
})();
