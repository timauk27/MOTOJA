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
  var preCadastros = [], preTotalServidor = null, preMigrationOk = true;
  /* PostgREST devolve no máximo 1000 linhas por consulta: pagina com range
     até acabar e usa a contagem exata do servidor no contador.
     Colunas field_* são a conferência do atendente de rua; se a
     migration ainda não rodou, cai pras colunas antigas e avisa. */
  async function loadPreCadastros() {
    var base = 'id,cnpj,legal_name,trade_name,cnae_description,category,'
      + 'address,district,cep,city,state,segment,registration_status_label,claim_status';
    var campo = ',field_trade_name,field_legal_name,field_address,field_district,'
      + 'field_cep,field_city,field_state,reference_point,responsible_name,'
      + 'responsible_phone,agreed_payment_method,field_notes,field_updated_at,'
      + 'google_business_url,google_business_id,google_business_status,google_business_consent';
    async function pagina(colunas) {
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
    var r = await pagina(base + campo);
    if (!r.error) { preMigrationOk = true; return r; }
    preMigrationOk = false;
    return pagina(base);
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
            + '<br>' + MJ.esc([p.field_address || p.address, p.field_district || p.district].filter(Boolean).join(' - ') || 'sem endereço')
            + ' · Situação: ' + MJ.esc(p.registration_status_label || 'Ativa')
            + (p.field_updated_at ? ' · conferido na rua' : '')
            + (p.google_business_status === 'conectado' ? ' · Google conectado' : '')
            + '</span></p><div class="ag-acoes">'
            + '<button type="button" class="btn btn-sm" data-pre-ficha="' + MJ.esc(p.id) + '">'
            + (podeMexer && p.claim_status !== 'claimed' ? 'Abrir ficha do atendente' : 'Ver ficha') + '</button>'
            + '</div></div>';
        }).join('')
      : '<div class="card"><p><strong>Nenhum pré-cadastro neste filtro.</strong> '
        + 'Se a lista estiver vazia, rode a migration de pré-cadastro e importe o CSV abaixo (o arquivo fica fora do GitHub).</p></div>';
  }
  var PAG = { pix: 'Pix', card: 'Cartão', combinado: 'Combinado na confirmação' };
  var GOOGLE = { pendente: 'Pendente', conectado: 'Conectado', sem_perfil: 'Sem perfil ainda', recusou: 'Dono recusou' };
  function campo(id, rotulo, valor, extra) {
    return '<label>' + rotulo + '<input id="' + id + '" maxlength="200" value="'
      + MJ.esc(valor || '') + '"' + (extra || '') + '></label>';
  }
  function fecharFichaPre() {
    var o = document.getElementById('fichaPre'); if (o) o.remove();
    document.body.classList.remove('gm-sem-scroll');
  }
  function abrirFichaPre(p) {
    fecharFichaPre();
    var editavel = podeMexer && p.claim_status !== 'claimed' && preMigrationOk;
    var dis = editavel ? '' : ' disabled';
    var overlay = document.createElement('div');
    overlay.className = 'gm-overlay'; overlay.id = 'fichaPre';
    overlay.innerHTML = '<aside class="gm-ficha" role="dialog" aria-modal="true" aria-label="Ficha do atendente de rua">'
      + '<header class="gm-ficha-head"><div class="gm-ficha-titulo"><h2>'
      + MJ.esc(p.field_trade_name || p.trade_name || p.legal_name || p.cnpj) + '</h2>'
      + '<p><span class="gm-badge ' + (p.claim_status === 'claimed' ? 'gm-badge-aprovado' : 'gm-badge-pronto') + '">'
      + (p.claim_status === 'claimed' ? 'reivindicada' : 'aguardando dono') + '</span>'
      + '<span class="gm-presenca gm-presenca-clara">CNPJ ' + MJ.esc(p.cnpj) + '</span></p></div>'
      + '<button type="button" class="gm-fechar" data-pre-fechar aria-label="Fechar ficha">✕</button></header>'
      + '<div class="gm-ficha-corpo">'
      + (!preMigrationOk ? '<p class="gm-falta">Ficha de rua depende da migration-atendente-rua-lojas-2026-12-16.sql rodada no painel. Por enquanto é só leitura.</p>' : '')
      + '<section class="gm-bloco"><h3>Dados conferidos na rua</h3><div class="ag-grid2">'
      + campo('pfFantasia', 'Nome fantasia', p.field_trade_name || p.trade_name, dis)
      + campo('pfRazao', 'Razão social', p.field_legal_name || p.legal_name, dis)
      + campo('pfEndereco', 'Endereço', p.field_address || p.address, dis)
      + campo('pfBairro', 'Bairro', p.field_district || p.district, dis)
      + campo('pfCep', 'CEP', p.field_cep || p.cep, dis + ' inputmode="numeric"')
      + campo('pfCidade', 'Cidade', p.field_city || p.city || 'Entre Rios de Minas', dis)
      + campo('pfUf', 'UF', p.field_state || p.state || 'MG', dis)
      + campo('pfReferencia', 'Ponto de referência *', p.reference_point, dis)
      + campo('pfResponsavel', 'Responsável pela operação *', p.responsible_name, dis)
      + campo('pfTelefone', 'Telefone do responsável *', p.responsible_phone, dis + ' inputmode="tel"')
      + '<label>Forma de pagamento combinada<select id="pfPagamento"' + dis + '>'
      + Object.keys(PAG).map(function (k) {
          return '<option value="' + k + '"' + ((p.agreed_payment_method || 'combinado') === k ? ' selected' : '') + '>' + PAG[k] + '</option>';
        }).join('') + '</select></label>'
      + campo('pfNotas', 'Observação da visita', p.field_notes, dis)
      + '</div><p class="small mute">Salvar não ativa nada e não contata a empresa. '
      + 'Pagamento é só o combinado registrado; cobrança real depende do gateway.</p></section>'
      + '<section class="gm-bloco"><h3>Google da empresa (opcional)</h3>'
      + '<p><strong>Quer colocar seu Google como link aqui?</strong></p>'
      + '<p class="small">Pergunte ao dono: é <strong>sim ou não</strong>, não é obrigatório e não trava a ficha. '
      + 'O link só ativa com <strong>sim + link válido + consentimento</strong> registrado. '
      + 'Se ele disser sim, peça pra abrir o <strong>Perfil da Empresa no Google</strong> no celular dele, '
      + 'confirmar nome/endereço/horário e, se concordar, conceder acesso de gerente. '
      + '<strong>Nunca peça a senha do Google.</strong> Sem perfil? Ele cria em google.com/business e confirma pelo código que o Google mandar pra ele.</p>'
      + '<p style="display:flex;gap:18px;flex-wrap:wrap">'
      + '<label class="check"><input type="radio" name="pfGoogleOptIn" value="sim"' + dis
      + ((p.google_business_status === 'conectado' || p.google_business_status === 'sem_perfil'
          || p.google_business_url || p.google_business_consent) ? ' checked' : '')
      + '> Sim, quer colocar</label>'
      + '<label class="check"><input type="radio" name="pfGoogleOptIn" value="nao"' + dis
      + (p.google_business_status === 'recusou' ? ' checked' : '')
      + '> Não, obrigado</label></p>'
      + '<div id="pfGoogleCampos" class="ag-grid2">'
      + campo('pfGoogleUrl', 'Link do perfil no Google/Maps', p.google_business_url, dis + ' inputmode="url"')
      + campo('pfGoogleId', 'ID do perfil (se tiver)', p.google_business_id, dis)
      + '<label>Status do Google<select id="pfGoogleStatus"' + dis + '>'
      + Object.keys(GOOGLE).map(function (k) {
          return '<option value="' + k + '"' + ((p.google_business_status || 'pendente') === k ? ' selected' : '') + '>' + GOOGLE[k] + '</option>';
        }).join('') + '</select></label>'
      + '<label class="check"><input type="checkbox" id="pfGoogleConsent"' + dis
      + (p.google_business_consent ? ' checked' : '') + '> Dono concordou em colocar o link do Google aqui</label>'
      + '</div></section>'
      + '<section class="gm-bloco"><h3>Histórico</h3><div id="pfHistorico" class="small mute">Carregando…</div></section>'
      + '</div>'
      + (editavel ? '<footer class="gm-ficha-acoes">'
        + '<button type="button" class="btn btn-line" id="pfSalvar">Salvar sem ativar</button>'
        + '<button type="button" class="btn" id="pfReivindicar">Reivindicar — loja aguardando aprovação</button>'
        + '</footer>' : '')
      + '</aside>';
    document.body.appendChild(overlay);
    document.body.classList.add('gm-sem-scroll');
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay || e.target.closest('[data-pre-fechar]')) fecharFichaPre();
    });
    function googleEscolha() {
      var r = overlay.querySelector('input[name="pfGoogleOptIn"]:checked');
      return r ? r.value : '';
    }
    function atualizarGoogleFicha() {
      var box = document.getElementById('pfGoogleCampos');
      if (box) box.hidden = googleEscolha() !== 'sim';
    }
    Array.prototype.forEach.call(overlay.querySelectorAll('input[name="pfGoogleOptIn"]'), function (r) {
      r.addEventListener('change', atualizarGoogleFicha);
    });
    atualizarGoogleFicha();
    function dados() {
      var v = function (id) { return document.getElementById(id).value.trim(); };
      var escolha = googleEscolha();
      var google = escolha === 'nao'
        ? { googleUrl: '', googleId: '', googleStatus: 'recusou', googleConsent: false }
        : escolha === 'sim'
          ? { googleUrl: v('pfGoogleUrl'), googleId: v('pfGoogleId'),
              googleStatus: v('pfGoogleStatus'),
              googleConsent: document.getElementById('pfGoogleConsent').checked }
          : { googleUrl: '', googleId: '', googleStatus: 'pendente', googleConsent: false };
      return Object.assign({ tradeName: v('pfFantasia'), legalName: v('pfRazao'), address: v('pfEndereco'),
        district: v('pfBairro'), cep: v('pfCep'), city: v('pfCidade'), state: v('pfUf'),
        referencePoint: v('pfReferencia'), responsibleName: v('pfResponsavel'),
        responsiblePhone: v('pfTelefone'), paymentMethod: v('pfPagamento'), notes: v('pfNotas') }, google);
    }
    async function salvar() {
      var d = dados();
      if (d.googleStatus === 'conectado' && (!d.googleUrl || !d.googleConsent)) {
        MJ.toast('Google só ativa com sim + link + consentimento do dono.');
        return false;
      }
      var r = await MJ.adminUpdateStorePreRegistrationField(p.id, d);
      if (r.error) { MJ.toast('Não salvou: ' + MJ.errMsg(r.error)); return false; }
      return true;
    }
    if (editavel) {
      document.getElementById('pfSalvar').addEventListener('click', async function () {
        if (await salvar()) { MJ.toast('Conferência salva. Nada foi ativado.'); fecharFichaPre(); load(); }
      });
      document.getElementById('pfReivindicar').addEventListener('click', async function () {
        if (!confirm('Reivindicar esta empresa? A loja nasce aguardando aprovação e inativa.')) return;
        if (!await salvar()) return;
        var r = await MJ.adminClaimStorePreRegistrationField(p.id);
        if (r.error) { MJ.toast('Não reivindicou: ' + MJ.errMsg(r.error)); return; }
        MJ.toast('Loja criada aguardando aprovação.'); fecharFichaPre(); load();
      });
    }
    if (preMigrationOk && MJ.adminStorePreRegistrationHistory) {
      MJ.adminStorePreRegistrationHistory(p.id).then(function (r) {
        var box = document.getElementById('pfHistorico'); if (!box) return;
        if (r.error || !r.data || !r.data.length) { box.textContent = 'Sem histórico ainda.'; return; }
        box.innerHTML = '<ul class="gm-historico">' + r.data.map(function (h) {
          return '<li>' + MJ.esc(h.action) + ' · ' + MJ.esc(h.actor_name || 'admin')
            + ' · ' + MJ.when(h.created_at) + '</li>';
        }).join('') + '</ul>';
      });
    } else {
      var box2 = document.getElementById('pfHistorico');
      if (box2) box2.textContent = 'Histórico aparece depois da migration.';
    }
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-pre-ficha]'); if (!b) return;
    var p = preCadastros.filter(function (x) { return x.id === b.dataset.preFicha; })[0];
    if (p) abrirFichaPre(p);
  });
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
