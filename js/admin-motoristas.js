/* Gestão de Motoristas — lista limpa, ficha ao clicar (2026-12-14).
   A lista mostra só nome, modalidade, status e presença: nenhum CPF,
   CNH, telefone, placa ou documento exposto. Dado completo só dentro
   da ficha. Filas: "Prontos pra conferir" (completos; só eles acendem
   o alerta), "Incompletos" (não chamam o admin; parados há 15 dias
   expiram), aprovados/bloqueados/recusados. A régua de completo é
   MJ.driverMissing/driverQueue (app.js), repetida no servidor. */
(async function () {
  var s = await MJ.guardAdmin('motoristas');
  if (!s) return;
    document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });

  var drivers = [], docsByDriver = {};
  var filtro = { q: '', status: 'todos', modo: 'todos' };
  var fichaAbertaId = null;
  var podeMexer = MJ.canAdmin(s, 'motoristas', 'mexer');

  var DOC_LABEL = { photo: 'Foto', cnh: 'CNH', cpf: 'CPF', plate: 'Placa', course_certificate: 'Certificado do curso', vehicle_document: 'Documento da moto (CRLV)', inspection: 'Inspeção/Detran' };
  var MODO_LABEL = { entregador: 'Entregador', mototaxi: 'Mototaxista', ambos: 'Entregador e mototaxista' };
  var FILA_LABEL = { pronto: 'Pronto pra conferir', incompleto: 'Incompleto', expirado: 'Expirado', aprovado: 'Aprovado', bloqueado: 'Bloqueado', recusado: 'Recusado' };
  var COLS = 'id,cpf,cnh_number,plate,vehicle_model,vehicle_color,vehicle_year,rating,status,is_online,last_seen_at,total_deliveries,total_rides,birth_date,cnh_category,cnh_category_a_since,cnh_ear,specialized_course_completed,reflective_vest,vehicle_rental_category,created_at,updated_at';

  async function load(reabrirFichaId) {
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
    if (reabrirFichaId) {
      var d = drivers.filter(function (x) { return x.id === reabrirFichaId; })[0];
      if (d) abrirFicha(d);
    }
  }

  function mask(v, keep) { v = String(v || ''); return v.length > keep ? '***' + v.slice(-keep) : '***'; }
  function iniciais(nome) {
    var p = String(nome || '?').trim().split(/\s+/);
    return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  }
  function semAcento(t) {
    return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  function presenca(d) {
    if (MJ.driverIsFresh(d)) return { cls: 'on', txt: 'Online agora' };
    if (d.is_online) return { cls: 'sem-sinal', txt: 'Online sem sinal' };
    return { cls: 'off', txt: 'Offline' };
  }

  /* Linha da lista: SÓ nome, modalidade, status e presença. */
  function linha(d) {
    var p = presenca(d);
    var modo = d.service_mode ? (MODO_LABEL[d.service_mode] || d.service_mode) : 'Modalidade não registrada';
    return '<button type="button" class="gm-row' + (d._fila === 'pronto' ? ' gm-row-pronto' : '') + '" data-ficha="' + MJ.esc(d.id) + '" aria-label="Abrir ficha de ' + MJ.esc(d._nome) + '">'
      + '<span class="gm-avatar" aria-hidden="true">' + MJ.esc(iniciais(d._nome)) + '</span>'
      + '<span class="gm-row-main"><strong>' + MJ.esc(d._nome) + '</strong>'
      + '<span class="gm-row-sub">' + MJ.esc(modo) + '</span></span>'
      + (d._fila === 'pronto' ? '<span class="gm-alerta" title="Cadastro completo aguardando conferência" aria-label="Aguardando conferência">!</span>' : '')
      + '<span class="gm-badge gm-badge-' + MJ.esc(d._fila) + '">' + MJ.esc(FILA_LABEL[d._fila] || d._fila) + '</span>'
      + '<span class="gm-presenca"><span class="gm-dot gm-dot-' + p.cls + '" aria-hidden="true"></span>' + p.txt + '</span>'
      + '<span class="gm-chevron" aria-hidden="true">›</span></button>';
  }

  function secao(titulo, lista, vazio) {
    if (!lista.length) {
      return vazio ? '<section class="gm-secao"><h2>' + titulo + '</h2><div class="gm-vazio">' + vazio + '</div></section>' : '';
    }
    return '<section class="gm-secao"><h2>' + titulo + ' <span class="gm-count">' + lista.length + '</span></h2>'
      + '<div class="gm-lista">' + lista.map(linha).join('') + '</div></section>';
  }

  function filtrados() {
    var q = semAcento(filtro.q.trim());
    return drivers.filter(function (d) {
      if (q && semAcento(d._nome).indexOf(q) === -1) return false;
      if (filtro.status !== 'todos' && d._fila !== filtro.status) return false;
      if (filtro.modo !== 'todos') {
        if (filtro.modo === 'sem') { if (d.service_mode) return false; }
        else if (d.service_mode !== filtro.modo) return false;
      }
      return true;
    });
  }

  function render() {
    var prontos = drivers.filter(function (d) { return d._fila === 'pronto'; });
    document.getElementById('nAprovados').textContent = drivers.filter(function (d) { return d.status === 'approved'; }).length;
    document.getElementById('nPendentes').textContent = prontos.length;
    document.getElementById('nIncompletos').textContent = drivers.filter(function (d) { return d._fila === 'incompleto'; }).length;
    document.getElementById('nOnline').textContent = drivers.filter(function (d) { return d.status === 'approved' && MJ.driverIsFresh(d); }).length;
    document.getElementById('nBloqueados').textContent = drivers.filter(function (d) { return d.status === 'suspended'; }).length;
    var alerta = document.getElementById('alertaPendentes');
    alerta.hidden = prontos.length === 0;
    alerta.textContent = prontos.length === 1
      ? '⚠ 1 cadastro completo aguardando sua conferência e aprovação.'
      : '⚠ ' + prontos.length + ' cadastros completos aguardando sua conferência e aprovação.';
    document.getElementById('statPendentes').classList.toggle('alert', prontos.length > 0);

    var vis = filtrados();
    var cont = document.getElementById('gmContagem');
    cont.textContent = vis.length === drivers.length
      ? drivers.length + (drivers.length === 1 ? ' motorista' : ' motoristas')
      : vis.length + ' de ' + drivers.length + ' motoristas (filtro ativo)';

    if (!vis.length) {
      document.getElementById('list').innerHTML =
        '<div class="gm-vazio">Nenhum motorista encontrado com essa busca/filtro.</div>';
      return;
    }
    var por = function (fila) { return vis.filter(function (d) { return d._fila === fila; }); };
    var filtrando = filtro.status !== 'todos' || filtro.modo !== 'todos' || filtro.q.trim() !== '';
    document.getElementById('list').innerHTML =
      secao('Prontos pra conferir', por('pronto'), filtrando ? '' : 'Nenhum cadastro completo aguardando. Incompleto não aparece aqui nem acende o alerta.')
      + secao('Aprovados', por('aprovado'), filtrando ? '' : 'Nenhum motorista aprovado ainda.')
      + secao('Incompletos', por('incompleto'), filtrando ? '' : 'Nenhum cadastro incompleto.')
      + secao('Bloqueados e recusados', por('bloqueado').concat(por('recusado')), '')
      + secao('Expirados — incompleto parado há mais de 15 dias', por('expirado'), '');
  }

  /* ---------- Ficha completa (painel lateral) ---------- */
  function docsHtml(d) {
    var docs = docsByDriver[d.id] || [];
    if (!docs.length) return '<p class="small mute">Nenhum arquivo enviado.</p>';
    return docs.map(function (x) {
      var st = x.status === 'approved' ? ['Aprovado', 'ok']
        : x.status === 'rejected' ? ['Rejeitado', 'bad'] : ['Aguardando conferência', 'wait'];
      return '<div class="gm-doc"><div class="gm-doc-main"><strong>' + MJ.esc(DOC_LABEL[x.doc_type] || x.doc_type) + '</strong>'
        + '<span class="gm-doc-status gm-doc-' + st[1] + '">' + st[0] + '</span></div>'
        + '<div class="gm-doc-acoes">'
        + '<button class="btn btn-line btn-sm" data-doc-ver="' + MJ.esc(x.id) + '" data-path="' + MJ.esc(x.file_path) + '">Ver arquivo</button>'
        + (podeMexer && x.status !== 'approved' ? '<button class="btn btn-sm" data-doc-ok="' + MJ.esc(x.id) + '">Aprovar</button>' : '')
        + (podeMexer && x.status !== 'rejected' ? '<button class="btn btn-line btn-sm" data-doc-no="' + MJ.esc(x.id) + '">Rejeitar</button>' : '')
        + '</div></div>';
    }).join('');
  }

  function fecharFicha() {
    fichaAbertaId = null;
    var f = document.getElementById('fichaMotorista');
    if (f) f.remove();
    document.body.classList.remove('gm-sem-scroll');
  }

  function campo(rotulo, valor) {
    return '<div class="gm-campo"><span>' + rotulo + '</span><strong>' + valor + '</strong></div>';
  }

  async function abrirFicha(d) {
    fecharFicha();
    fichaAbertaId = d.id;
    var idade = MJ.anosDesde(d.birth_date), anosA = MJ.anosDesde(d.cnh_category_a_since);
    var telDig = String(d._tel || '').replace(/\D/g, '');
    var telE164 = telDig ? (telDig.length <= 11 ? '55' + telDig : telDig) : '';
    var p = presenca(d);
    var reqLinha = function (rotulo, ok) {
      return '<li class="' + (ok ? 'gm-req-ok' : 'gm-req-falta') + '"><span aria-hidden="true">' + (ok ? '✓' : '✕') + '</span> ' + rotulo + '</li>';
    };
    var contato = '';
    if (telE164) {
      contato = '<div class="gm-contato-acoes">'
        + '<a class="btn btn-sm" href="tel:+' + telE164 + '">Ligar</a>'
        + '<a class="btn btn-dark btn-sm" target="_blank" rel="noopener" href="https://wa.me/' + telE164
        + '?text=' + encodeURIComponent('Olá, ' + d._nome + '! Aqui é do MotoJá.') + '">Mandar mensagem no Zap</a></div>';
    }
    var acoes = '';
    if (!podeMexer) acoes = '<p class="small mute">Seu cargo só vê esta área: aprovar, recusar e bloquear ficam com quem tem permissão de mexer.</p>';
    else {
    if (d._fila === 'pronto') acoes += '<button class="btn" data-act="aprovar" data-id="' + MJ.esc(d.id) + '">Aprovar motorista</button>';
    if (['pronto', 'incompleto', 'expirado'].indexOf(d._fila) !== -1) {
      acoes += '<button class="btn btn-line" data-act="correcao" data-id="' + MJ.esc(d.id) + '">Pedir correção</button>'
        + '<button class="btn btn-line" data-act="recusar" data-id="' + MJ.esc(d.id) + '">Recusar</button>';
    }
    if (d.status === 'approved') acoes += '<button class="btn btn-line" data-act="bloquear" data-id="' + MJ.esc(d.id) + '">Bloquear</button>';
    if (d.status === 'suspended') acoes += '<button class="btn" data-act="ativar" data-id="' + MJ.esc(d.id) + '">Desbloquear</button>';
    if (d.status === 'rejected') acoes += '<button class="btn" data-act="ativar" data-id="' + MJ.esc(d.id) + '">Reativar para conferência</button>';
    }

    var overlay = document.createElement('div');
    overlay.id = 'fichaMotorista';
    overlay.className = 'gm-overlay';
    overlay.innerHTML = '<aside class="gm-ficha" role="dialog" aria-modal="true" aria-label="Ficha de ' + MJ.esc(d._nome) + '">'
      + '<header class="gm-ficha-head">'
      + '<span class="gm-avatar gm-avatar-grande" aria-hidden="true">' + MJ.esc(iniciais(d._nome)) + '</span>'
      + '<div class="gm-ficha-titulo"><h2>' + MJ.esc(d._nome) + '</h2>'
      + '<p><span class="gm-badge gm-badge-' + MJ.esc(d._fila) + '">' + MJ.esc(FILA_LABEL[d._fila] || d._fila) + '</span> '
      + '<span class="gm-presenca gm-presenca-clara"><span class="gm-dot gm-dot-' + p.cls + '" aria-hidden="true"></span>' + p.txt + '</span></p></div>'
      + '<button type="button" class="gm-fechar" data-ficha-fechar aria-label="Fechar ficha">✕</button>'
      + '</header>'
      + '<div class="gm-ficha-corpo">'
      + (d.last_seen_at ? '<p class="small mute">Último sinal: ' + MJ.when(d.last_seen_at) + ' · cadastro desde ' + MJ.when(d.created_at) + '</p>' : '<p class="small mute">Cadastro desde ' + MJ.when(d.created_at) + '</p>')
      + (d._falta && d._falta.length ? '<div class="gm-falta"><strong>Falta para entrar na fila:</strong> ' + MJ.esc(d._falta.join('; ')) + '</div>' : '')
      + (d.review_reason ? '<div class="gm-falta"><strong>Motivo registrado:</strong> ' + MJ.esc(d.review_reason) + '</div>' : '')

      + '<section class="gm-bloco"><h3>Contato</h3>'
      + campo('Telefone / Zap', MJ.esc(d._tel || 'não informado')
          + (d.phone_verified_at ? ' · confirmado por código SMS' : d.phone_verified_at === null ? ' · NÃO confirmado por código SMS' : ''))
      + campo('E-mail', MJ.esc(d._email || '—'))
      + contato
      + '<p class="small mute">Mensagem pelo botão abre o WhatsApp no telefone dele (manual). Boas-vindas automática segue pendente do número oficial.</p></section>'

      + '<section class="gm-bloco"><h3>Dados pessoais</h3>'
      + campo('Idade', idade === null ? 'não informada' : idade + ' anos' + (d.birth_date ? ' (nasc. ' + MJ.esc(d.birth_date) + ')' : ''))
      + campo('CPF', mask(d.cpf, 2))
      + campo('CNH', mask(d.cnh_number, 2) + (d.cnh_category ? ' · categoria ' + MJ.esc(d.cnh_category) : ''))
      + campo('Modalidade', MJ.esc(d.service_mode ? (MODO_LABEL[d.service_mode] || d.service_mode) : 'não registrada')
          + (d.service_mode && d.service_mode !== 'entregador' ? ' — mototáxi só roda com autorização da Prefeitura' : ''))
      + '</section>'

      + '<section class="gm-bloco"><h3>Requisitos</h3><ul class="gm-req">'
      + reqLinha('21 anos completos', idade !== null && idade >= 21)
      + reqLinha('CNH categoria A há ' + (anosA === null ? '?' : anosA) + ' ano(s) (mínimo 2)', anosA !== null && anosA >= 2)
      + reqLinha('EAR na CNH', !!d.cnh_ear)
      + reqLinha('Curso especializado', !!d.specialized_course_completed)
      + reqLinha('Colete refletivo', !!d.reflective_vest)
      + reqLinha('Moto categoria aluguel/inspeção', !!d.vehicle_rental_category)
      + '</ul></section>'

      + '<section class="gm-bloco"><h3>Documentos</h3>' + docsHtml(d) + '</section>'

      + '<section class="gm-bloco"><h3>Moto</h3>'
      + campo('Modelo', MJ.esc(d.vehicle_model || '—'))
      + campo('Cor / ano', MJ.esc([d.vehicle_color, d.vehicle_year].filter(Boolean).join(' · ') || '—'))
      + campo('Placa', MJ.esc(d.plate || '—'))
      + '</section>'

      + '<section class="gm-bloco"><h3>Histórico</h3>'
      + campo('Entregas', String(d.total_deliveries || 0))
      + campo('Corridas', String(d.total_rides || 0))
      + (d.rating ? campo('Avaliação', String(d.rating)) : '')
      + '<div id="fichaHistorico" class="small mute">Carregando últimas entregas…</div></section>'
      + '</div>'
      + (acoes ? '<footer class="gm-ficha-acoes">' + acoes + '</footer>' : '')
      + '</aside>';
    document.body.appendChild(overlay);
    document.body.classList.add('gm-sem-scroll');
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay || ev.target.closest('[data-ficha-fechar]')) fecharFicha();
    });
    var fecharBtn = overlay.querySelector('[data-ficha-fechar]');
    if (fecharBtn) fecharBtn.focus();

    var hist = document.getElementById('fichaHistorico');
    try {
      var ro = await MJ.sb().from('orders')
        .select('id,status,pickup_address,dropoff_address,price_total,created_at')
        .eq('driver_id', d.id).order('created_at', { ascending: false }).limit(10);
      var rr = await MJ.sb().from('rides')
        .select('id,status,origin_address,destination_address,price_total,created_at')
        .eq('driver_id', d.id).order('created_at', { ascending: false }).limit(10);
      if (fichaAbertaId !== d.id) return;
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
        ? '<ul class="gm-historico">' + itens.join('') + '</ul>'
        : 'Nenhuma entrega ou corrida registrada ainda.';
    } catch (err) {
      if (hist && fichaAbertaId === d.id) hist.textContent = 'Não foi possível carregar o histórico agora.';
    }
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && fichaAbertaId) fecharFicha();
  });

  document.getElementById('gmBusca').addEventListener('input', function (e) {
    filtro.q = e.target.value; render();
  });
  document.getElementById('gmFiltroStatus').addEventListener('change', function (e) {
    filtro.status = e.target.value; render();
  });
  document.getElementById('gmFiltroModo').addEventListener('change', function (e) {
    filtro.modo = e.target.value; render();
  });

  document.addEventListener('click', async function (e) {
    var fichaBtn = e.target.closest('[data-ficha]');
    if (fichaBtn) {
      var fd = drivers.filter(function (x) { return x.id === fichaBtn.dataset.ficha; })[0];
      if (fd) abrirFicha(fd);
      return;
    }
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
      MJ.toast(ok ? 'Documento aprovado.' : 'Documento rejeitado.');
      load(fichaAbertaId); return;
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
      fecharFicha(); load(); return;
    }
    var novo = b.dataset.act === 'bloquear' ? 'suspended' : 'approved';
    if (novo === 'approved' && d && d._fila === 'pronto'
        && !confirm('Aprovar só depois de abrir e conferir foto, CNH, certificado do curso e documento da moto. O servidor confere o checklist e recusa se faltar algo. Continuar?')) return;
    var r = await MJ.adminSetDriverStatus(b.dataset.id, novo);
    if (r.error) { MJ.toast('Não foi possível atualizar: ' + MJ.errMsg(r.error)); return; }
    if (novo === 'approved' && d && d._fila === 'pronto') {
      /* Boas-vindas no Zap: preparada, NÃO enviada — depende do
         número oficial. Ver docs/boas-vindas-zap-motorista.md. */
      MJ.toast('Motorista aprovado. Mensagem de boas-vindas preparada (envio depende do número oficial de WhatsApp).');
    } else MJ.toast('Motorista atualizado no banco.');
    fecharFicha(); load();
  });

  load();
  setInterval(function () {
    if (fichaAbertaId) return; /* não mexe na tela com a ficha aberta */
    MJ.expireOffers().then(function () { load(); });
  }, 15000);
})();
