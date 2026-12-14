/* Gestão de Motoristas — duas filas (caminho 1 + 2 de reserva):
   "Prontos pra conferir" (completos; só eles acendem o alerta) e
   "Incompletos" (não chamam o admin; parados há 15 dias expiram das
   filas). A régua de completo é MJ.driverMissing/driverQueue (app.js),
   repetida no servidor pela migration de gestão. */
(async function () {
  var s = await MJ.guard('admin');
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email + ' (admin)';
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var drivers = [], docsByDriver = {};
  var DOC_LABEL = { photo: 'Foto', cnh: 'CNH', cpf: 'CPF', plate: 'Placa', course_certificate: 'Certificado do curso', vehicle_document: 'Documento da moto (CRLV)', inspection: 'Inspeção/Detran' };
  var MODO_LABEL = { entregador: 'Entregador', mototaxi: 'Mototaxista', ambos: 'Entregador e mototaxista' };
  var COLS = 'id,cpf,cnh_number,plate,vehicle_model,vehicle_color,vehicle_year,rating,status,is_online,last_seen_at,total_deliveries,total_rides,birth_date,cnh_category,cnh_category_a_since,cnh_ear,specialized_course_completed,reflective_vest,vehicle_rental_category,created_at,updated_at';
  async function load() {
    /* Colunas novas (service_mode, phone_verified_at, review_reason)
       só existem depois das migrations: tenta com, cai sem. */
    var r = await MJ.sb().from('drivers')
      .select(COLS + ',service_mode,phone_verified_at,review_reason')
      .order('created_at', { ascending: false });
    if (r.error) r = await MJ.sb().from('drivers').select(COLS)
      .order('created_at', { ascending: false });
    if (r.error) { MJ.toast('Não foi possível ler motoristas: ' + MJ.errMsg(r.error)); drivers = []; }
    else drivers = r.data || [];
    var ids = drivers.map(function (d) { return d.id; });
    docsByDriver = {};
    if (ids.length) {
      var dd = await MJ.sb().from('driver_documents')
        .select('id,driver_id,doc_type,file_path,status,reviewed_at')
        .in('driver_id', ids).order('created_at', { ascending: true });
      (dd.data || []).forEach(function (x) {
        (docsByDriver[x.driver_id] = docsByDriver[x.driver_id] || []).push(x);
      });
      var pr = await MJ.sb().from('profiles').select('id,full_name,phone,email').in('id', ids);
      var byId = {}; (pr.data || []).forEach(function (x) { byId[x.id] = x; });
      drivers.forEach(function (d) {
        d._nome = byId[d.id] ? byId[d.id].full_name : 'Motorista';
        d._tel = byId[d.id] ? byId[d.id].phone : '';
        d._email = byId[d.id] ? byId[d.id].email : '';
        d._falta = MJ.driverMissing(d, docsByDriver[d.id] || [], d._tel);
        d._fila = MJ.driverQueue(d, docsByDriver[d.id] || [], d._tel);
      });
    }
    render();
  }
  function docsHtml(d) {
    var docs = docsByDriver[d.id] || [];
    if (!docs.length) return '<span class="mute">Nenhum arquivo enviado</span>';
    return docs.map(function (x) {
      var st = x.status === 'approved' ? 'aprovado' : x.status === 'rejected' ? 'rejeitado' : 'aguardando conferência';
      return '<div style="margin-top:6px"><strong>' + MJ.esc(DOC_LABEL[x.doc_type] || x.doc_type) + '</strong> · ' + st + '<br>'
        + '<button class="btn btn-line btn-sm" data-doc-ver="' + MJ.esc(x.id) + '" data-path="' + MJ.esc(x.file_path) + '">Ver arquivo</button> '
        + (x.status !== 'approved' ? '<button class="btn btn-sm" data-doc-ok="' + MJ.esc(x.id) + '">Aprovar doc</button> ' : '')
        + (x.status !== 'rejected' ? '<button class="btn btn-line btn-sm" data-doc-no="' + MJ.esc(x.id) + '">Rejeitar</button>' : '')
        + '</div>';
    }).join('');
  }
  function mask(v, keep) { v = String(v || ''); return v.length > keep ? '***' + v.slice(-keep) : '***'; }
  function linha(d) {
    var acts = '';
    if (d._fila === 'pronto') acts += '<button class="btn btn-sm" data-act="aprovar" data-id="' + MJ.esc(d.id) + '">Aprovar após conferência</button> ';
    if (d._fila === 'pronto' || d._fila === 'incompleto' || d._fila === 'expirado') {
      acts += '<button class="btn btn-line btn-sm" data-act="correcao" data-id="' + MJ.esc(d.id) + '">Pedir correção</button> ';
      acts += '<button class="btn btn-line btn-sm" data-act="recusar" data-id="' + MJ.esc(d.id) + '">Recusar</button> ';
    }
    acts = '<button class="btn btn-line btn-sm" data-ficha="' + MJ.esc(d.id) + '">Ver ficha</button> ' + acts;
    if (d.status === 'approved') acts += '<button class="btn btn-line btn-sm" data-act="bloquear" data-id="' + MJ.esc(d.id) + '">Bloquear</button> ';
    if (d.status === 'suspended' || d.status === 'rejected') acts += '<button class="btn btn-sm" data-act="ativar" data-id="' + MJ.esc(d.id) + '">Ativar</button> ';
    var idade = MJ.anosDesde(d.birth_date);
    var anosA = MJ.anosDesde(d.cnh_category_a_since);
    var req = [
      idade === null ? 'idade não informada' : idade + ' anos',
      d.cnh_category ? 'CNH ' + d.cnh_category : 'sem categoria',
      anosA === null ? 'tempo de CNH não informado' : 'categoria A há ' + anosA + ' ano(s)',
      d.cnh_ear ? 'EAR' : 'sem EAR',
      d.specialized_course_completed ? 'curso ok' : 'sem curso',
      d.reflective_vest ? 'colete ok' : 'sem colete',
      d.vehicle_rental_category ? 'moto aluguel' : 'moto não aluguel',
      d.service_mode ? MODO_LABEL[d.service_mode] || d.service_mode : 'modalidade não registrada'
    ].join(' · ');
    var falta = d._falta && d._falta.length
      ? '<br><strong>Falta:</strong> ' + MJ.esc(d._falta.join('; ')) : '';
    var motivo = d.review_reason
      ? '<br><strong>Motivo registrado:</strong> ' + MJ.esc(d.review_reason) : '';
    return '<tr' + (d._fila === 'pronto' ? ' class="pending-row"' : '') + '><td><button type="button" class="link-nome" data-ficha="' + MJ.esc(d.id) + '"><strong>' + MJ.esc(d._nome) + '</strong></button><br><span class="small mute">Placa ' + MJ.esc(d.plate) + (d.vehicle_model ? ' · ' + MJ.esc(d.vehicle_model) : '') + ' · ' + (MJ.driverIsFresh(d) ? 'Online agora (chamável)' : d.is_online ? 'Online sem sinal — fora da fila' : 'Offline')
      + (d._tel ? '<br>Telefone/Zap: ' + MJ.esc(d._tel) : '<br>Sem telefone')
      + (d.last_seen_at ? '<br>Último sinal: ' + MJ.when(d.last_seen_at) : '') + '</span></td>'
      + '<td class="small">CPF ' + mask(d.cpf, 2) + '<br>CNH ' + mask(d.cnh_number, 2) + '<br>' + docsHtml(d) + '</td>'
      + '<td class="small">' + MJ.esc(req) + falta + motivo + '</td><td>' + MJ.statusBadge(d._fila === 'pronto' ? 'ready' : d._fila === 'incompleto' ? 'incomplete' : d._fila === 'expirado' ? 'expired' : d.status) + '</td>'
      + '<td>' + (d.total_deliveries || 0) + '</td><td>' + acts + '</td></tr>';
  }
  function secao(titulo, lista, vazio) {
    if (!lista.length) return '<h2>' + titulo + '</h2><div class="card"><p class="small mute">' + vazio + '</p></div>';
    return '<h2>' + titulo + ' (' + lista.length + ')</h2>'
      + '<table><tr><th>Motorista</th><th>Documentos</th><th>Requisitos</th><th>Status</th><th>Entregas</th><th>Ações</th></tr>'
      + lista.map(linha).join('') + '</table>';
  }
  function render() {
    var prontos = drivers.filter(function (d) { return d._fila === 'pronto'; });
    var incompletos = drivers.filter(function (d) { return d._fila === 'incompleto'; });
    var expirados = drivers.filter(function (d) { return d._fila === 'expirado'; });
    var outros = drivers.filter(function (d) { return ['pronto', 'incompleto', 'expirado'].indexOf(d._fila) === -1; });
    document.getElementById('nAprovados').textContent = drivers.filter(function (d) { return d.status === 'approved'; }).length;
    document.getElementById('nPendentes').textContent = prontos.length;
    var nInc = document.getElementById('nIncompletos');
    if (nInc) nInc.textContent = incompletos.length;
    var alerta = document.getElementById('alertaPendentes');
    if (alerta) {
      alerta.hidden = prontos.length === 0;
      alerta.textContent = prontos.length === 1
        ? '⚠ 1 cadastro completo aguardando sua conferência e aprovação.'
        : '⚠ ' + prontos.length + ' cadastros completos aguardando sua conferência e aprovação.';
    }
    var stat = document.getElementById('statPendentes');
    if (stat) stat.classList.toggle('alert', prontos.length > 0);
    document.getElementById('nOnline').textContent = drivers.filter(function (d) { return d.status === 'approved' && MJ.driverIsFresh(d); }).length;
    document.getElementById('nBloqueados').textContent = drivers.filter(function (d) { return d.status === 'suspended'; }).length;
    document.getElementById('list').innerHTML =
      secao('Prontos pra conferir', prontos, 'Nenhum cadastro completo aguardando. Incompleto não aparece aqui nem acende o alerta.')
      + secao('Incompletos', incompletos, 'Nenhum cadastro incompleto.')
      + (expirados.length ? secao('Expirados (incompleto parado há mais de 15 dias)', expirados, '') : '')
      + secao('Aprovados, bloqueados e recusados', outros, 'Nenhum motorista aprovado ainda.');
  }

  /* Ficha completa: clicar no motorista (aprovado ou não). */
  function fecharFicha() { var f = document.getElementById('fichaMotorista'); if (f) f.remove(); }
  async function abrirFicha(d) {
    fecharFicha();
    var idade = MJ.anosDesde(d.birth_date), anosA = MJ.anosDesde(d.cnh_category_a_since);
    var telDig = String(d._tel || '').replace(/\D/g, '');
    var telE164 = telDig ? (telDig.length <= 11 ? '55' + telDig : telDig) : '';
    var onlineTxt = MJ.driverIsFresh(d) ? 'Online agora (chamável)'
      : d.is_online ? 'Online sem sinal — fora da fila' : 'Offline';
    var reqLinha = function (rotulo, ok) {
      return '<li>' + (ok ? '✅' : '❌') + ' ' + rotulo + '</li>';
    };
    var acoes = '';
    if (telE164) {
      acoes += '<a class="btn btn-sm" href="tel:+' + telE164 + '">Ligar</a> '
        + '<a class="btn btn-sm" target="_blank" rel="noopener" href="https://wa.me/' + telE164
        + '?text=' + encodeURIComponent('Olá, ' + d._nome + '! Aqui é do MotoJá.') + '">Mandar mensagem no Zap</a> ';
    }
    if (d._fila === 'pronto') acoes += '<button class="btn btn-sm" data-act="aprovar" data-id="' + MJ.esc(d.id) + '">Aprovar</button> ';
    if (['pronto', 'incompleto', 'expirado'].indexOf(d._fila) !== -1) {
      acoes += '<button class="btn btn-line btn-sm" data-act="correcao" data-id="' + MJ.esc(d.id) + '">Pedir correção</button> '
        + '<button class="btn btn-line btn-sm" data-act="recusar" data-id="' + MJ.esc(d.id) + '">Recusar</button> ';
    }
    if (d.status === 'approved') acoes += '<button class="btn btn-line btn-sm" data-act="bloquear" data-id="' + MJ.esc(d.id) + '">Bloquear</button> ';
    if (d.status === 'suspended') acoes += '<button class="btn btn-sm" data-act="ativar" data-id="' + MJ.esc(d.id) + '">Desbloquear</button> ';
    if (d.status === 'rejected') acoes += '<button class="btn btn-sm" data-act="ativar" data-id="' + MJ.esc(d.id) + '">Reativar para conferência</button> ';
    var overlay = document.createElement('div');
    overlay.id = 'fichaMotorista'; overlay.className = 'ficha-overlay';
    overlay.innerHTML = '<div class="ficha-card" role="dialog" aria-label="Ficha do motorista">'
      + '<button type="button" class="btn btn-line btn-sm ficha-fechar" data-ficha-fechar>Fechar</button>'
      + '<h2>' + MJ.esc(d._nome) + '</h2>'
      + '<p>' + MJ.statusBadge(d._fila === 'pronto' ? 'ready' : d._fila === 'incompleto' ? 'incomplete' : d._fila === 'expirado' ? 'expired' : d.status)
      + ' <strong>' + onlineTxt + '</strong>'
      + (d.last_seen_at ? ' · último sinal ' + MJ.when(d.last_seen_at) : '') + '</p>'
      + '<h3>Dados pessoais</h3><ul class="ficha-lista">'
      + '<li>Telefone/Zap: ' + MJ.esc(d._tel || 'não informado')
      + (d.phone_verified_at ? ' (confirmado por código SMS)' : d.phone_verified_at === null ? ' (NÃO confirmado por código SMS)' : '') + '</li>'
      + '<li>E-mail: ' + MJ.esc(d._email || '—') + '</li>'
      + '<li>Idade: ' + (idade === null ? 'não informada' : idade + ' anos')
      + (d.birth_date ? ' (nasc. ' + MJ.esc(d.birth_date) + ')' : '') + '</li>'
      + '<li>CPF: ' + mask(d.cpf, 2) + ' · CNH: ' + mask(d.cnh_number, 2) + '</li>'
      + '<li>Modalidade: ' + MJ.esc(d.service_mode ? (MODO_LABEL[d.service_mode] || d.service_mode) : 'não registrada (migration pendente)')
      + (d.service_mode && d.service_mode !== 'entregador' ? ' — mototáxi só roda com autorização da Prefeitura' : '') + '</li>'
      + '<li>Cadastro desde: ' + MJ.when(d.created_at) + '</li></ul>'
      + '<h3>Requisitos</h3><ul class="ficha-lista">'
      + reqLinha('21 anos completos', idade !== null && idade >= 21)
      + reqLinha('CNH categoria ' + (d.cnh_category || '—') + ', categoria A há '
          + (anosA === null ? '?' : anosA) + ' ano(s)', anosA !== null && anosA >= 2)
      + reqLinha('EAR na CNH', !!d.cnh_ear)
      + reqLinha('Curso especializado', !!d.specialized_course_completed)
      + reqLinha('Colete refletivo', !!d.reflective_vest)
      + reqLinha('Moto categoria aluguel/inspeção', !!d.vehicle_rental_category)
      + '</ul>'
      + (d._falta && d._falta.length ? '<p><strong>Falta para entrar na fila:</strong> ' + MJ.esc(d._falta.join('; ')) + '</p>' : '')
      + (d.review_reason ? '<p><strong>Motivo registrado:</strong> ' + MJ.esc(d.review_reason) + '</p>' : '')
      + '<h3>Moto</h3><p>' + MJ.esc(d.vehicle_model || '—')
      + (d.vehicle_color ? ' · ' + MJ.esc(d.vehicle_color) : '')
      + (d.vehicle_year ? ' · ' + d.vehicle_year : '')
      + ' · placa ' + MJ.esc(d.plate || '—') + '</p>'
      + '<h3>Documentos</h3><div class="small">' + docsHtml(d) + '</div>'
      + '<h3>Histórico</h3><p class="small">Entregas: ' + (d.total_deliveries || 0)
      + ' · Corridas: ' + (d.total_rides || 0)
      + (d.rating ? ' · Avaliação: ' + d.rating : '') + '</p>'
      + '<div id="fichaHistorico" class="small mute">Carregando últimas entregas…</div>'
      + '<h3>Ações</h3><p class="ficha-acoes">' + acoes + '</p>'
      + '<p class="small mute">Mensagem pelo botão abre o WhatsApp no telefone dele (manual). '
      + 'Boas-vindas automática segue pendente do número oficial.</p>'
      + '</div>';
    document.body.appendChild(overlay);
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay || ev.target.closest('[data-ficha-fechar]')) fecharFicha();
    });
    var hist = document.getElementById('fichaHistorico');
    try {
      var ro = await MJ.sb().from('orders')
        .select('id,status,pickup_address,dropoff_address,price_total,created_at')
        .eq('driver_id', d.id).order('created_at', { ascending: false }).limit(10);
      var rr = await MJ.sb().from('rides')
        .select('id,status,origin_address,destination_address,price_total,created_at')
        .eq('driver_id', d.id).order('created_at', { ascending: false }).limit(10);
      var itens = (ro.data || []).map(function (o) {
        return '<li>Entrega ' + MJ.when(o.created_at) + ' · ' + MJ.esc(o.pickup_address || '')
          + ' → ' + MJ.esc(o.dropoff_address || '') + ' · ' + MJ.brl(o.price_total)
          + ' · ' + MJ.esc(o.status) + '</li>';
      }).concat((rr.data || []).map(function (o) {
        return '<li>Corrida ' + MJ.when(o.created_at) + ' · ' + MJ.esc(o.origin_address || '')
          + ' → ' + MJ.esc(o.destination_address || '') + ' · ' + MJ.brl(o.price_total)
          + ' · ' + MJ.esc(o.status) + '</li>';
      }));
      if (hist) hist.innerHTML = itens.length
        ? '<ul class="ficha-lista">' + itens.join('') + '</ul>'
        : 'Nenhuma entrega ou corrida registrada ainda.';
    } catch (err) {
      if (hist) hist.textContent = 'Não foi possível carregar o histórico agora.';
    }
  }

  document.addEventListener('click', async function (e) {
    var fichaBtn = e.target.closest('[data-ficha]');
    if (fichaBtn) { var fd = drivers.filter(function (x) { return x.id === fichaBtn.dataset.ficha; })[0]; if (fd) abrirFicha(fd); return; }
    var ver = e.target.closest('[data-doc-ver]');
    if (ver) {
      var sr = await MJ.sb().storage.from('driver-documents').createSignedUrl(ver.dataset.path, 300);
      if (sr.error || !sr.data) { MJ.toast('Não foi possível abrir o arquivo: ' + MJ.errMsg(sr.error)); return; }
      window.open(sr.data.signedUrl, '_blank', 'noopener'); return;
    }
    var ok = e.target.closest('[data-doc-ok]'), no = e.target.closest('[data-doc-no]');
    if (ok || no) {
      var rd = await MJ.adminReviewDocument((ok || no).dataset.docOk || (ok || no).dataset.docNo, ok ? 'approved' : 'rejected');
      if (rd.error) { MJ.toast('Não foi possível revisar: ' + MJ.errMsg(rd.error)); return; }
      MJ.toast(ok ? 'Documento aprovado.' : 'Documento rejeitado.'); fecharFicha(); load(); return;
    }
    var b = e.target.closest('[data-act]'); if (!b) return;
    var d = drivers.filter(function (x) { return x.id === b.dataset.id; })[0];
    if (b.dataset.act === 'recusar' || b.dataset.act === 'correcao') {
      var rotulo = b.dataset.act === 'recusar' ? 'recusar' : 'pedir correção';
      var motivo = prompt('Motivo para ' + rotulo + ' o cadastro de ' + (d ? d._nome : 'motorista') + ' (o motorista vê esse motivo):');
      if (motivo === null) return;
      if (!motivo.trim()) { MJ.toast('Escreva o motivo — sem motivo o motorista não sabe o que corrigir.'); return; }
      var rr = await MJ.adminReviewDriver(b.dataset.id,
        b.dataset.act === 'recusar' ? 'reject' : 'correction', motivo.trim());
      if (rr.error) {
        MJ.toast('Não foi possível registrar: ' + MJ.errMsg(rr.error)
          + ' (pedir correção com motivo depende da migration de gestão no painel).');
        return;
      }
      MJ.toast(b.dataset.act === 'recusar' ? 'Cadastro recusado com motivo registrado.'
        : 'Correção pedida. O motorista vê o motivo no painel dele.');
      load(); return;
    }
    var novo = b.dataset.act === 'bloquear' ? 'suspended' : 'approved';
    if (novo === 'approved' && !confirm('Aprovar só depois de abrir e conferir foto, CNH, certificado do curso e documento da moto. O servidor confere o checklist e recusa se faltar algo. Continuar?')) return;
    var r = await MJ.adminSetDriverStatus(b.dataset.id, novo);
    if (r.error) { MJ.toast('Não foi possível atualizar: ' + MJ.errMsg(r.error)); return; }
    if (novo === 'approved' && d) {
      /* Boas-vindas no Zap: preparada, NÃO enviada — depende do
         número oficial. Ver docs/boas-vindas-zap-motorista.md. */
      MJ.toast('Motorista aprovado. Mensagem de boas-vindas preparada (envio depende do número oficial de WhatsApp).');
    } else MJ.toast('Motorista atualizado no banco.');
    fecharFicha(); load();
  });
  load();
  setInterval(function () { MJ.expireOffers().then(load); }, 15000);
})();
