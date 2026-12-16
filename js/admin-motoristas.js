/* Gestão de Motoristas — lista limpa, ficha ao clicar (2026-12-14)
   + Pacote 1 de poderes manuais do admin (2026-12-15): cadastrar
   presencial vinculado a conta existente, editar, substituir
   documento, suspender por prazo, notas/advertências, forçar
   offline, arquivar, anonimizar (LGPD) e excluir sem histórico.
   A lista mostra só nome, modalidade, status, presença e alerta de
   CNH: nenhum CPF, CNH, telefone, placa ou documento exposto. Dado
   completo só dentro da ficha. Quem só vê (sem motoristas/mexer)
   não vê botão de mexer; documento exige documentos/mexer.
   Sem a migration-poderes-motoristas rodada, as colunas novas não
   existem: a tela avisa e as RPCs novas recusam no servidor —
   nada grava pela metade. */
(async function () {
  var s = await MJ.guardAdmin('motoristas');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });

  var drivers = [], docsByDriver = {};
  var filtro = { q: '', status: 'todos', modo: 'todos' };
  var fichaAbertaId = null;
  var migrationP1 = true;
  var podeMexer = MJ.canAdmin(s, 'motoristas', 'mexer');
  var podeDocumentos = MJ.canAdmin(s, 'documentos', 'mexer');

  var DOC_LABEL = { photo: 'Foto', cnh: 'CNH', cpf: 'CPF', plate: 'Placa', course_certificate: 'Certificado do curso', vehicle_document: 'Documento da moto (CRLV)', inspection: 'Inspeção/Detran' };
  var MODO_LABEL = { entregador: 'Entregador', mototaxi: 'Mototaxista', ambos: 'Entregador e mototaxista' };
  var FILA_LABEL = { pronto: 'Pronto pra conferir', incompleto: 'Incompleto', expirado: 'Expirado', aprovado: 'Aprovado', bloqueado: 'Bloqueado', recusado: 'Recusado', 'suspenso-prazo': 'Suspenso por prazo', arquivado: 'Arquivado', anonimizado: 'Anonimizado' };
  var COLS = 'id,cpf,cnh_number,plate,vehicle_model,vehicle_color,vehicle_year,rating,status,is_online,last_seen_at,total_deliveries,total_rides,birth_date,cnh_category,cnh_category_a_since,cnh_ear,specialized_course_completed,reflective_vest,vehicle_rental_category,created_at,updated_at';
  var COLS_EXTRA = ',service_mode,phone_verified_at,review_reason,registration_state';
  var COLS_P1 = ',cnh_expires_at,suspended_until,suspension_reason,archived_at,archive_reason,anonymized_at';
  var MAX_DOC = 8 * 1024 * 1024;
  var TIPOS_DOC = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

  function suspensoPrazo(d) {
    return !!(d.suspended_until && Date.parse(d.suspended_until) > Date.now());
  }
  function cnhEstado(d) {
    if (!d.cnh_expires_at) return null;
    var hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    var venc = new Date(d.cnh_expires_at + 'T00:00:00');
    if (isNaN(venc)) return null;
    var dias = Math.round((venc - hoje) / 86400000);
    if (dias < 0) return { tipo: 'vencida', dias: dias, rotulo: 'CNH vencida' };
    if (dias <= 30) return { tipo: 'vencendo', dias: dias, rotulo: dias === 0 ? 'CNH vence hoje' : 'CNH vence em ' + dias + 'd' };
    return { tipo: 'ok', dias: dias, rotulo: '' };
  }
  function estadoExtra(d) {
    if (d.anonymized_at) return 'anonimizado';
    if (d.archived_at) return 'arquivado';
    if (suspensoPrazo(d)) return 'suspenso-prazo';
    return null;
  }
  function dataHoraBR(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '—';
    return d.toLocaleDateString('pt-BR') + ' às '
      + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  function erroTexto(error) {
    var msg = MJ.errMsg(error);
    if (/could not find the function|does not exist|PGRST202|schema cache/i.test(msg)) {
      msg += ' — os poderes manuais dependem da migration-poderes-motoristas-2026-12-15.sql ainda não rodada no Supabase.';
    }
    return msg;
  }

  async function load(reabrirFichaId) {
    /* Colunas novas só existem depois das migrations: tenta com
       tudo, cai sem o Pacote 1 (avisando na tela), depois sem nada. */
    var r = await MJ.sb().from('drivers')
      .select(COLS + COLS_EXTRA + COLS_P1)
      .order('created_at', { ascending: false });
    migrationP1 = !r.error;
    if (r.error) r = await MJ.sb().from('drivers').select(COLS + COLS_EXTRA)
      .order('created_at', { ascending: false });
    if (r.error) r = await MJ.sb().from('drivers').select(COLS)
      .order('created_at', { ascending: false });
    if (r.error) { MJ.toast('Não foi possível ler motoristas: ' + MJ.errMsg(r.error)); drivers = []; }
    else drivers = r.data || [];
    var aviso = document.getElementById('gmAvisoMigration');
    aviso.hidden = migrationP1;
    if (!migrationP1) {
      aviso.textContent = '⚠ Poderes manuais novos (cadastro presencial, suspensão por prazo, arquivar, anonimizar, validade da CNH) dependem da migration-poderes-motoristas-2026-12-15.sql, ainda não rodada no Supabase. Até lá, esses botões recusam no servidor e nada grava pela metade.';
    }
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
        d._extra = estadoExtra(d);
        d._cnh = cnhEstado(d);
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
  function dataBR(iso) {
    if (!iso) return '—';
    var p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(iso);
  }

  /* Linha da lista: SÓ nome, modalidade, status, presença e o
     alerta de CNH vencida/vencendo (sem número de documento). */
  function linha(d) {
    var p = presenca(d);
    var modo = d.service_mode ? (MODO_LABEL[d.service_mode] || d.service_mode) : 'Modalidade não registrada';
    var estado = d._extra || d._fila;
    return '<button type="button" class="gm-row' + (d._fila === 'pronto' && !d._extra ? ' gm-row-pronto' : '') + '" data-ficha="' + MJ.esc(d.id) + '" aria-label="Abrir ficha de ' + MJ.esc(d._nome) + '">'
      + '<span class="gm-avatar" aria-hidden="true">' + MJ.esc(iniciais(d._nome)) + '</span>'
      + '<span class="gm-row-main"><strong>' + MJ.esc(d._nome) + '</strong>'
      + '<span class="gm-row-sub">' + MJ.esc(modo) + '</span></span>'
      + (d._fila === 'pronto' && !d._extra ? '<span class="gm-alerta" title="Cadastro completo aguardando conferência" aria-label="Aguardando conferência">!</span>' : '')
      + (d._cnh && d._cnh.tipo !== 'ok' && !d.anonymized_at
          ? '<span class="gm-badge gm-badge-cnh-' + d._cnh.tipo + '">' + MJ.esc(d._cnh.rotulo) + '</span>' : '')
      + '<span class="gm-badge gm-badge-' + MJ.esc(estado) + '">' + MJ.esc(FILA_LABEL[estado] || estado) + '</span>'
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
      if (filtro.status === 'suspenso-prazo') { if (!suspensoPrazo(d)) return false; }
      else if (filtro.status === 'arquivado') { if (!d.archived_at && !d.anonymized_at) return false; }
      else if (filtro.status === 'cnh-vencida') { if (!d._cnh || d._cnh.tipo !== 'vencida') return false; }
      else if (filtro.status === 'cnh-vencendo') { if (!d._cnh || d._cnh.tipo !== 'vencendo') return false; }
      else if (filtro.status !== 'todos' && d._fila !== filtro.status) return false;
      if (filtro.modo !== 'todos') {
        if (filtro.modo === 'sem') { if (d.service_mode) return false; }
        else if (d.service_mode !== filtro.modo) return false;
      }
      return true;
    });
  }

  function render() {
    var ativos = drivers.filter(function (d) { return !d.archived_at && !d.anonymized_at; });
    var prontos = ativos.filter(function (d) { return d._fila === 'pronto'; });
    document.getElementById('nAprovados').textContent = ativos.filter(function (d) { return d.status === 'approved'; }).length;
    document.getElementById('nPendentes').textContent = prontos.length;
    document.getElementById('nIncompletos').textContent = ativos.filter(function (d) { return d._fila === 'incompleto'; }).length;
    document.getElementById('nOnline').textContent = ativos.filter(function (d) { return d.status === 'approved' && MJ.driverIsFresh(d); }).length;
    document.getElementById('nBloqueados').textContent = ativos.filter(function (d) { return d.status === 'suspended'; }).length;
    var alerta = document.getElementById('alertaPendentes');
    alerta.hidden = prontos.length === 0;
    alerta.textContent = prontos.length === 1
      ? '⚠ 1 cadastro completo aguardando sua conferência e aprovação.'
      : '⚠ ' + prontos.length + ' cadastros completos aguardando sua conferência e aprovação.';
    document.getElementById('statPendentes').classList.toggle('alert', prontos.length > 0);
    var cnhRuim = ativos.filter(function (d) { return d._cnh && d._cnh.tipo !== 'ok'; });
    var alertaCnh = document.getElementById('gmAlertaCnh');
    alertaCnh.hidden = cnhRuim.length === 0;
    if (cnhRuim.length) {
      var vencidas = cnhRuim.filter(function (d) { return d._cnh.tipo === 'vencida'; }).length;
      alertaCnh.textContent = '⚠ CNH: ' + vencidas + ' vencida(s) e '
        + (cnhRuim.length - vencidas) + ' vencendo em até 30 dias. '
        + 'CNH vencida não aprova, não recebe chamada e não fica online.';
    }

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
    var por = function (fila) {
      return vis.filter(function (d) {
        return d._fila === fila && d._extra !== 'arquivado' && d._extra !== 'anonimizado';
      });
    };
    var arquivados = vis.filter(function (d) {
      return d._extra === 'arquivado' || d._extra === 'anonimizado';
    });
    var filtrando = filtro.status !== 'todos' || filtro.modo !== 'todos' || filtro.q.trim() !== '';
    document.getElementById('list').innerHTML =
      secao('Prontos pra conferir', por('pronto'), filtrando ? '' : 'Nenhum cadastro completo aguardando. Incompleto não aparece aqui nem acende o alerta.')
      + secao('Aprovados', por('aprovado'), filtrando ? '' : 'Nenhum motorista aprovado ainda.')
      + secao('Incompletos', por('incompleto'), filtrando ? '' : 'Nenhum cadastro incompleto.')
      + secao('Bloqueados e recusados', por('bloqueado').concat(por('recusado')), '')
      + secao('Expirados — incompleto parado há mais de 15 dias', por('expirado'), '')
      + secao('Arquivados e anonimizados', arquivados, '');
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
        + (podeDocumentos && x.status !== 'approved' ? '<button class="btn btn-sm" data-doc-ok="' + MJ.esc(x.id) + '">Aprovar</button>' : '')
        + (podeDocumentos && x.status !== 'rejected' ? '<button class="btn btn-line btn-sm" data-doc-no="' + MJ.esc(x.id) + '">Rejeitar</button>' : '')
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

  function poderesHtml(d) {
    if (!podeMexer) {
      return '<section class="gm-bloco"><h3>Poderes manuais</h3>'
        + '<p class="small mute">Seu cargo só vê esta área: editar, suspender, arquivar e demais poderes ficam com quem tem motoristas/mexer.</p></section>';
    }
    if (d.anonymized_at) {
      return '<section class="gm-bloco"><h3>Poderes manuais</h3>'
        + '<p class="small mute">Motorista anonimizado (LGPD): cadastro encerrado, sem edição nem liberação. Histórico financeiro agregado foi preservado.</p></section>';
    }
    var b = '';
    if (!d.archived_at) b += '<button class="btn btn-line btn-sm" data-manual="editar">Editar dados/veículo</button>';
    if (d.is_online) b += '<button class="btn btn-line btn-sm" data-manual="offline">Forçar offline</button>';
    if (suspensoPrazo(d)) b += '<button class="btn btn-sm" data-manual="encerrar-suspensao">Encerrar suspensão</button>';
    if (d.archived_at) b += '<button class="btn btn-sm" data-manual="desarquivar">Desarquivar</button>';
    else b += '<button class="btn btn-line btn-sm" data-manual="arquivar">Arquivar</button>';
    b += '<button class="btn btn-line btn-sm gm-btn-perigo" data-manual="anonimizar">Anonimizar (LGPD)</button>'
      + '<button class="btn btn-line btn-sm gm-btn-perigo" data-manual="excluir">Excluir sem histórico</button>';
    var suspender = '';
    if (!d.archived_at) {
      suspender = '<div class="gm-manual-suspender">'
        + '<label>Suspender até <input type="datetime-local" id="gmSuspenderAte" maxlength="30"></label>'
        + '<button class="btn btn-line btn-sm" data-manual="suspender">Suspender por prazo</button></div>'
        + '<p class="small mute">Suspenso por prazo fica offline, a chamada ativa expira e aprovar/reatribuir recusam até o prazo ou até você encerrar com motivo.</p>';
    }
    return '<section class="gm-bloco"><h3>Poderes manuais</h3>'
      + suspender
      + '<div class="gm-manual-acoes">' + b + '</div>'
      + '<p class="small mute">Toda ação pede motivo e fica registrada na auditoria. Editar dado sensível de aprovado volta para conferência. Excluir só funciona sem nenhum histórico; com histórico, arquive ou anonimize.</p></section>';
  }

  function substituirDocHtml(d) {
    if (d.anonymized_at) return '';
    if (!podeDocumentos) {
      return '<p class="small mute">Substituir documento exige documentos/mexer (admin total ou operador).</p>';
    }
    var opcoes = Object.keys(DOC_LABEL).map(function (k) {
      return '<option value="' + k + '">' + MJ.esc(DOC_LABEL[k]) + '</option>';
    }).join('');
    return '<div class="gm-trocar-doc">'
      + '<label>Substituir documento <select id="gmDocTipo">' + opcoes + '</select></label>'
      + '<label>Arquivo (JPG, PNG, WebP ou PDF, até 8 MB) <input type="file" id="gmDocArquivo" accept="image/jpeg,image/png,image/webp,application/pdf"></label>'
      + '<label>Motivo <input type="text" id="gmDocMotivo" maxlength="240" placeholder="Ex.: CNH renovada conferida presencialmente"></label>'
      + '<button class="btn btn-line btn-sm" data-manual="trocar-doc">Enviar substituição</button>'
      + '<p class="small mute">O documento novo nasce aguardando conferência; se estava aprovado, volta pendente e offline até aprovar de novo.</p></div>';
  }

  async function abrirFicha(d) {
    fecharFicha();
    fichaAbertaId = d.id;
    var idade = MJ.anosDesde(d.birth_date), anosA = MJ.anosDesde(d.cnh_category_a_since);
    var telDig = String(d._tel || '').replace(/\D/g, '');
    var telE164 = telDig ? (telDig.length <= 11 ? '55' + telDig : telDig) : '';
    var p = presenca(d);
    var estado = d._extra || d._fila;
    var reqLinha = function (rotulo, ok) {
      return '<li class="' + (ok ? 'gm-req-ok' : 'gm-req-falta') + '"><span aria-hidden="true">' + (ok ? '✓' : '✕') + '</span> ' + rotulo + '</li>';
    };
    var contato = '';
    if (telE164 && !d.anonymized_at) {
      contato = '<div class="gm-contato-acoes">'
        + '<a class="btn btn-sm" href="tel:+' + telE164 + '">Ligar</a>'
        + '<a class="btn btn-dark btn-sm" target="_blank" rel="noopener" href="https://wa.me/' + telE164
        + '?text=' + encodeURIComponent('Olá, ' + d._nome + '! Aqui é do MotoJá.') + '">Mandar mensagem no Zap</a></div>';
    }
    var liberavel = !d.archived_at && !d.anonymized_at && !suspensoPrazo(d)
      && !(d._cnh && d._cnh.tipo === 'vencida');
    var acoes = '';
    if (!podeMexer) acoes = '<p class="small mute">Seu cargo só vê esta área: aprovar, recusar e bloquear ficam com quem tem permissão de mexer.</p>';
    else if (!d.anonymized_at) {
      if (d._fila === 'pronto' && liberavel) acoes += '<button class="btn" data-act="aprovar" data-id="' + MJ.esc(d.id) + '">Aprovar motorista</button>';
      if (['pronto', 'incompleto', 'expirado'].indexOf(d._fila) !== -1 && !d.archived_at) {
        acoes += '<button class="btn btn-line" data-act="correcao" data-id="' + MJ.esc(d.id) + '">Pedir correção</button>'
          + '<button class="btn btn-line" data-act="recusar" data-id="' + MJ.esc(d.id) + '">Recusar</button>';
      }
      if (d.status === 'approved' && !d.archived_at) acoes += '<button class="btn btn-line" data-act="bloquear" data-id="' + MJ.esc(d.id) + '">Bloquear</button>';
      if (d.status === 'suspended' && !suspensoPrazo(d) && liberavel) acoes += '<button class="btn" data-act="ativar" data-id="' + MJ.esc(d.id) + '">Desbloquear</button>';
      if (d.status === 'rejected' && liberavel) acoes += '<button class="btn" data-act="ativar" data-id="' + MJ.esc(d.id) + '">Reativar para conferência</button>';
    }

    var avisos = '';
    if (d.anonymized_at) avisos += '<div class="gm-falta"><strong>Anonimizado (LGPD)</strong> em ' + MJ.when(d.anonymized_at) + '. Dados identificáveis apagados; histórico financeiro agregado preservado.</div>';
    if (d.archived_at && !d.anonymized_at) avisos += '<div class="gm-falta"><strong>Arquivado</strong> em ' + MJ.when(d.archived_at) + (d.archive_reason ? ' — ' + MJ.esc(d.archive_reason) : '') + '. Fora de operação até desarquivar.</div>';
    if (suspensoPrazo(d)) avisos += '<div class="gm-falta"><strong>Suspenso até ' + dataHoraBR(d.suspended_until) + '</strong>' + (d.suspension_reason ? ' — ' + MJ.esc(d.suspension_reason) : '') + '. Aprovar e reatribuir recusam durante o prazo.</div>';
    if (d._cnh && d._cnh.tipo === 'vencida') avisos += '<div class="gm-falta"><strong>CNH vencida em ' + dataBR(d.cnh_expires_at) + '.</strong> Não aprova, não recebe chamada e não fica online até registrar a renovada.</div>';
    else if (d._cnh && d._cnh.tipo === 'vencendo') avisos += '<div class="gm-falta"><strong>' + MJ.esc(d._cnh.rotulo) + '</strong> (' + dataBR(d.cnh_expires_at) + '). Avise o motorista para renovar.</div>';
    else if (migrationP1 && !d.cnh_expires_at && !d.anonymized_at) avisos += '<div class="gm-falta"><strong>Validade da CNH não registrada.</strong> Edite o cadastro e informe a validade para o alerta funcionar.</div>';

    var overlay = document.createElement('div');
    overlay.id = 'fichaMotorista';
    overlay.className = 'gm-overlay';
    overlay.innerHTML = '<aside class="gm-ficha" role="dialog" aria-modal="true" aria-label="Ficha de ' + MJ.esc(d._nome) + '">'
      + '<header class="gm-ficha-head">'
      + '<span class="gm-avatar gm-avatar-grande" aria-hidden="true">' + MJ.esc(iniciais(d._nome)) + '</span>'
      + '<div class="gm-ficha-titulo"><h2>' + MJ.esc(d._nome) + '</h2>'
      + '<p><span class="gm-badge gm-badge-' + MJ.esc(estado) + '">' + MJ.esc(FILA_LABEL[estado] || estado) + '</span> '
      + '<span class="gm-presenca gm-presenca-clara"><span class="gm-dot gm-dot-' + p.cls + '" aria-hidden="true"></span>' + p.txt + '</span></p></div>'
      + '<button type="button" class="gm-fechar" data-ficha-fechar aria-label="Fechar ficha">✕</button>'
      + '</header>'
      + '<div class="gm-ficha-corpo">'
      + (d.last_seen_at ? '<p class="small mute">Último sinal: ' + MJ.when(d.last_seen_at) + ' · cadastro desde ' + MJ.when(d.created_at) + '</p>' : '<p class="small mute">Cadastro desde ' + MJ.when(d.created_at) + '</p>')
      + avisos
      + (d._falta && d._falta.length && !d.anonymized_at ? '<div class="gm-falta"><strong>Falta para entrar na fila:</strong> ' + MJ.esc(d._falta.join('; ')) + '</div>' : '')
      + (d.review_reason ? '<div class="gm-falta"><strong>Motivo registrado:</strong> ' + MJ.esc(d.review_reason) + '</div>' : '')

      + '<section class="gm-bloco"><h3>Contato</h3>'
      + campo('Telefone / Zap', MJ.esc(d._tel || 'não informado')
          + (d.phone_verified_at ? ' · confirmado por código SMS' : d.phone_verified_at === null ? ' · NÃO confirmado por código SMS' : ''))
      + campo('E-mail', MJ.esc(d._email || '—'))
      + contato
      + '<p class="small mute">Mensagem pelo botão abre o WhatsApp no telefone dele (manual). Boas-vindas automática segue pendente do número oficial.</p></section>'

      + '<section class="gm-bloco"><h3>Dados pessoais</h3>'
      + campo('Idade', idade === null ? 'não informada' : idade + ' anos' + (d.birth_date ? ' (nasc. ' + dataBR(d.birth_date) + ')' : ''))
      + campo('CPF', mask(d.cpf, 2))
      + campo('CNH', mask(d.cnh_number, 2) + (d.cnh_category ? ' · categoria ' + MJ.esc(d.cnh_category) : ''))
      + campo('Validade da CNH', d.cnh_expires_at ? dataBR(d.cnh_expires_at) + (d._cnh && d._cnh.tipo !== 'ok' ? ' · ' + MJ.esc(d._cnh.rotulo) : '') : 'não registrada')
      + campo('Modalidade', MJ.esc(d.service_mode ? (MODO_LABEL[d.service_mode] || d.service_mode) : 'não registrada')
          + (d.service_mode && d.service_mode !== 'entregador' ? ' — mototáxi só roda com autorização da Prefeitura' : ''))
      + '</section>'

      + '<section class="gm-bloco"><h3>Requisitos</h3><ul class="gm-req">'
      + reqLinha('21 anos completos', idade !== null && idade >= 21)
      + reqLinha('CNH categoria A há ' + (anosA === null ? '?' : anosA) + ' ano(s) (mínimo 2)', anosA !== null && anosA >= 2)
      + reqLinha('CNH dentro da validade', !!(d._cnh && d._cnh.tipo !== 'vencida'))
      + reqLinha('EAR na CNH', !!d.cnh_ear)
      + reqLinha('Curso especializado', !!d.specialized_course_completed)
      + reqLinha('Colete refletivo', !!d.reflective_vest)
      + reqLinha('Moto categoria aluguel/inspeção', !!d.vehicle_rental_category)
      + '</ul></section>'

      + '<section class="gm-bloco"><h3>Documentos</h3>' + docsHtml(d) + substituirDocHtml(d) + '</section>'

      + '<section class="gm-bloco"><h3>Moto</h3>'
      + campo('Modelo', MJ.esc(d.vehicle_model || '—'))
      + campo('Cor / ano', MJ.esc([d.vehicle_color, d.vehicle_year].filter(Boolean).join(' · ') || '—'))
      + campo('Placa', MJ.esc(d.plate || '—'))
      + '</section>'

      + '<section class="gm-bloco"><h3>Repasse Pix</h3>'
      + '<div id="fichaPix" class="small mute">Carregando chave mascarada…</div>'
      + '<p class="small mute">O admin só vê a chave mascarada. Acerto continua manual; registrar a chave não transfere dinheiro.</p></section>'

      + '<section class="gm-bloco"><h3>Notas e advertências</h3>'
      + '<div id="fichaNotas" class="small mute">Carregando notas…</div>'
      + (podeMexer && !d.anonymized_at
          ? '<div class="gm-nota-form">'
            + '<label>Tipo <select id="gmNotaTipo"><option value="note">Nota interna</option><option value="warning">Advertência</option></select></label>'
            + '<label>Texto <textarea id="gmNotaTexto" maxlength="2000" rows="3" placeholder="O que aconteceu (fica só para o admin)"></textarea></label>'
            + '<label>Motivo (obrigatório na advertência) <input type="text" id="gmNotaMotivo" maxlength="240"></label>'
            + '<button class="btn btn-line btn-sm" data-manual="nota">Registrar</button></div>'
          : '')
      + '</section>'

      + '<section class="gm-bloco"><h3>Histórico</h3>'
      + campo('Entregas', String(d.total_deliveries || 0))
      + campo('Corridas', String(d.total_rides || 0))
      + campo('Avaliação', d.rating ? String(d.rating) : 'sem avaliação ainda')
      + '<div id="fichaHistorico" class="small mute">Carregando últimas entregas…</div>'
      + '<div id="fichaRecusas" class="small mute">Carregando recusas e chamadas expiradas…</div></section>'

      + poderesHtml(d)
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
    carregarNotas(d);
    carregarPix(d);
    carregarHistorico(d);
  }

  async function carregarPix(d) {
    var box = document.getElementById('fichaPix');
    if (!box) return;
    var r = await MJ.adminDriverPixMasked(d.id);
    if (fichaAbertaId !== d.id || !document.getElementById('fichaPix')) return;
    if (r.error) {
      box.textContent = 'Chave Pix indisponível: depende da migration-lote-motorista-2026-12-16.sql ou de permissão financeiro/motoristas.';
      return;
    }
    var conta = r.data && r.data[0];
    if (!conta) {
      box.textContent = 'Nenhuma chave Pix registrada pelo motorista.';
      return;
    }
    var rotulo = { cpf: 'CPF', email: 'E-mail', phone: 'Telefone',
      random: 'Chave aleatória' }[conta.pix_key_type] || conta.pix_key_type;
    box.innerHTML = campo('Chave', MJ.esc(rotulo + ' ' + conta.pix_key_masked))
      + campo('Titular', MJ.esc(conta.holder_name || '—'))
      + campo('Atualizada em', MJ.when(conta.updated_at));
  }

  async function carregarNotas(d) {
    var box = document.getElementById('fichaNotas');
    if (!box) return;
    var r = await MJ.sb().from('driver_admin_notes')
      .select('id,kind,body,reason,created_at,author_id')
      .eq('driver_id', d.id).order('created_at', { ascending: false }).limit(50);
    if (fichaAbertaId !== d.id || !document.getElementById('fichaNotas')) return;
    if (r.error) {
      box.textContent = 'Notas indisponíveis: dependem da migration-poderes-motoristas-2026-12-15.sql ainda não rodada.';
      return;
    }
    var notas = r.data || [];
    if (!notas.length) { box.textContent = 'Nenhuma nota ou advertência registrada.'; return; }
    var autores = {};
    var ids = notas.map(function (n) { return n.author_id; }).filter(Boolean);
    if (ids.length) {
      var pr = await MJ.sb().from('profiles').select('id,full_name').in('id', ids);
      (pr.data || []).forEach(function (x) { autores[x.id] = x.full_name; });
    }
    if (fichaAbertaId !== d.id || !document.getElementById('fichaNotas')) return;
    box.innerHTML = '<ul class="gm-notas">' + notas.map(function (n) {
      return '<li class="' + (n.kind === 'warning' ? 'gm-nota-advertencia' : '') + '">'
        + '<strong>' + (n.kind === 'warning' ? 'Advertência' : 'Nota') + '</strong> · '
        + MJ.when(n.created_at)
        + (autores[n.author_id] ? ' · ' + MJ.esc(autores[n.author_id]) : '')
        + '<br>' + MJ.esc(n.body)
        + (n.reason ? '<br><span class="mute">Motivo: ' + MJ.esc(n.reason) + '</span>' : '')
        + '</li>';
    }).join('') + '</ul>';
  }

  async function carregarHistorico(d) {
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
    var rec = document.getElementById('fichaRecusas');
    if (!rec) return;
    var ro2 = await MJ.sb().from('dispatch_offers')
      .select('id,status,created_at,responded_at')
      .eq('driver_id', d.id).in('status', ['declined', 'expired'])
      .order('created_at', { ascending: false }).limit(20);
    if (fichaAbertaId !== d.id || !document.getElementById('fichaRecusas')) return;
    if (ro2.error) {
      rec.textContent = 'Recusas/chamadas expiradas indisponíveis para o seu cargo (leitura é de entregas/ver).';
      return;
    }
    var ofertas = ro2.data || [];
    var recusadas = ofertas.filter(function (o) { return o.status === 'declined'; }).length;
    rec.innerHTML = ofertas.length
      ? '<p><strong>Chamadas recusadas/expiradas (últimas ' + ofertas.length + '):</strong> '
        + recusadas + ' recusa(s), ' + (ofertas.length - recusadas) + ' expirada(s).</p>'
        + '<ul class="gm-historico">' + ofertas.map(function (o) {
            return '<li>' + MJ.when(o.created_at) + ' · '
              + (o.status === 'declined' ? 'recusou a chamada' : 'chamada expirou sem aceite') + '</li>';
          }).join('') + '</ul>'
      : 'Nenhuma chamada recusada ou expirada registrada.';
  }

  /* ---------- Formulário presencial / edição ---------- */
  function fecharForm() {
    var f = document.getElementById('formMotoristaManual');
    if (f) f.remove();
    if (!fichaAbertaId) document.body.classList.remove('gm-sem-scroll');
  }
  function campoForm(rotulo, id, tipo, valor, extra) {
    return '<label class="gm-form-campo">' + rotulo
      + '<input id="' + id + '" type="' + tipo + '" value="' + MJ.esc(valor == null ? '' : valor) + '" ' + (extra || '') + '></label>';
  }
  function abrirForm(d) {
    fecharForm();
    var editar = !!d;
    var overlay = document.createElement('div');
    overlay.id = 'formMotoristaManual';
    overlay.className = 'gm-overlay gm-overlay-form';
    overlay.innerHTML = '<aside class="gm-ficha gm-ficha-form" role="dialog" aria-modal="true" aria-label="'
      + (editar ? 'Editar motorista' : 'Cadastrar motorista presencial') + '">'
      + '<header class="gm-ficha-head"><div class="gm-ficha-titulo"><h2>'
      + (editar ? 'Editar dados/veículo' : 'Cadastrar motorista presencial') + '</h2>'
      + '<p class="gm-presenca-clara">' + (editar
          ? 'Mudança sensível em aprovado volta para conferência e sai de online.'
          : 'Vincula uma conta já existente e nasce pendente/incompleto — nunca aprovado automático.')
      + '</p></div>'
      + '<button type="button" class="gm-fechar" data-form-fechar aria-label="Fechar formulário">✕</button></header>'
      + '<div class="gm-ficha-corpo"><form id="gmFormManual" novalidate>'
      + (editar ? '' : campoForm('Conta existente (e-mail ou UUID) *', 'mfConta', 'text', '', 'maxlength="120" autocomplete="off" placeholder="motorista@exemplo.com"')
          + '<p class="small mute">A pessoa precisa já ter conta no MotoJá. O admin não cria login nem senha; sem conta, peça para ela se cadastrar primeiro.</p>')
      + campoForm('Nome completo *', 'mfNome', 'text', editar ? d._nome : '', 'maxlength="120"')
      + campoForm('Telefone / WhatsApp com DDD *', 'mfTel', 'tel', editar ? d._tel : '', 'maxlength="20"')
      + campoForm('CPF *', 'mfCpf', 'text', editar ? d.cpf : '', 'maxlength="14" inputmode="numeric"')
      + campoForm('Número da CNH *', 'mfCnh', 'text', editar ? d.cnh_number : '', 'maxlength="11" inputmode="numeric"')
      + '<label class="gm-form-campo">Categoria da CNH *<select id="mfCategoria">'
      + '<option value="A"' + (editar && d.cnh_category === 'A' ? ' selected' : '') + '>A</option>'
      + '<option value="AB"' + (editar && d.cnh_category === 'AB' ? ' selected' : '') + '>AB</option></select></label>'
      + campoForm('Categoria A desde *', 'mfCnhDesde', 'date', editar ? d.cnh_category_a_since : '')
      + campoForm('Validade da CNH *', 'mfCnhValidade', 'date', editar ? d.cnh_expires_at : '')
      + campoForm('Data de nascimento *', 'mfNasc', 'date', editar ? d.birth_date : '')
      + '<label class="gm-form-campo">Modalidade *<select id="mfModo">'
      + '<option value="entregador"' + (editar && d.service_mode === 'entregador' ? ' selected' : '') + '>Entregador</option>'
      + '<option value="mototaxi"' + (editar && d.service_mode === 'mototaxi' ? ' selected' : '') + '>Mototaxista (aguarda Prefeitura)</option>'
      + '<option value="ambos"' + (editar && d.service_mode === 'ambos' ? ' selected' : '') + '>Os dois</option></select></label>'
      + campoForm('Placa da moto *', 'mfPlaca', 'text', editar ? d.plate : '', 'maxlength="8"')
      + campoForm('Modelo da moto', 'mfModelo', 'text', editar ? d.vehicle_model : '', 'maxlength="80"')
      + campoForm('Cor da moto', 'mfCor', 'text', editar ? d.vehicle_color : '', 'maxlength="80"')
      + campoForm('Ano da moto', 'mfAno', 'number', editar ? d.vehicle_year : '', 'min="1990" max="2100"')
      + '<fieldset class="gm-form-req"><legend>Requisitos conferidos</legend>'
      + '<label><input type="checkbox" id="mfEar"' + (editar && d.cnh_ear ? ' checked' : '') + '> EAR na CNH</label>'
      + '<label><input type="checkbox" id="mfCurso"' + (editar && d.specialized_course_completed ? ' checked' : '') + '> Curso especializado concluído</label>'
      + '<label><input type="checkbox" id="mfColete"' + (editar && d.reflective_vest ? ' checked' : '') + '> Colete refletivo</label>'
      + '<label><input type="checkbox" id="mfAluguel"' + (editar && d.vehicle_rental_category ? ' checked' : '') + '> Moto categoria aluguel com inspeção em dia</label>'
      + '</fieldset>'
      + '<label class="gm-form-campo">Motivo *<textarea id="mfMotivo" maxlength="500" rows="3" placeholder="'
      + (editar ? 'Ex.: CNH renovada conferida presencialmente' : 'Ex.: cadastro feito presencialmente na loja, documentos conferidos') + '"></textarea></label>'
      + '<p class="small mute">Telefone só conta como confirmado se o código SMS já confirmou esse número na conta. Documentos continuam sendo conferidos um a um na ficha antes de aprovar.</p>'
      + '<div class="gm-manual-acoes"><button type="submit" class="btn" id="mfSalvar">'
      + (editar ? 'Salvar edição' : 'Cadastrar (nasce pendente)') + '</button>'
      + '<button type="button" class="btn btn-line" data-form-fechar>Cancelar</button></div>'
      + '</form></div></aside>';
    document.body.appendChild(overlay);
    document.body.classList.add('gm-sem-scroll');
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay || ev.target.closest('[data-form-fechar]')) fecharForm();
    });
    var primeiro = overlay.querySelector(editar ? '#mfNome' : '#mfConta');
    if (primeiro) primeiro.focus();
    document.getElementById('gmFormManual').addEventListener('submit', function (ev) {
      ev.preventDefault();
      salvarForm(d);
    });
  }

  function valForm(id) {
    var el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }
  async function salvarForm(d) {
    var dados = {
      conta: d ? '' : valForm('mfConta'),
      nome: valForm('mfNome'), tel: valForm('mfTel'), cpf: valForm('mfCpf'),
      cnh: valForm('mfCnh'), categoria: valForm('mfCategoria'),
      cnhDesde: valForm('mfCnhDesde'), cnhValidade: valForm('mfCnhValidade'),
      nascimento: valForm('mfNasc'), modo: valForm('mfModo'),
      placa: valForm('mfPlaca'), modelo: valForm('mfModelo'),
      cor: valForm('mfCor'),
      ano: parseInt(valForm('mfAno'), 10) || null,
      ear: document.getElementById('mfEar').checked,
      curso: document.getElementById('mfCurso').checked,
      colete: document.getElementById('mfColete').checked,
      aluguel: document.getElementById('mfAluguel').checked,
      motivo: valForm('mfMotivo')
    };
    var falta = [];
    if (!d && !dados.conta) falta.push('conta existente (e-mail ou UUID)');
    if (dados.nome.split(/\s+/).filter(Boolean).length < 2) falta.push('nome completo');
    if (!MJ.telefoneValido(dados.tel)) falta.push('telefone válido com DDD');
    if (!MJ.cpfValido(dados.cpf)) falta.push('CPF válido');
    if (!MJ.cnhValida(dados.cnh)) falta.push('número da CNH válido');
    var idade = MJ.anosDesde(dados.nascimento);
    if (idade === null || idade < 21) falta.push('21 anos completos');
    var anosA = MJ.anosDesde(dados.cnhDesde);
    if (anosA === null || anosA < 2) falta.push('categoria A há pelo menos 2 anos');
    if (!dados.cnhValidade) falta.push('validade da CNH');
    if (!MJ.placaValida(dados.placa)) falta.push('placa válida');
    if (dados.motivo.length < 3) falta.push('motivo');
    if (falta.length) { MJ.toast('Confira: ' + falta.join('; ') + '.'); return; }
    var btn = document.getElementById('mfSalvar');
    btn.disabled = true;
    var r;
    try {
      r = d ? await MJ.adminUpdateDriverManual(d.id, dados)
            : await MJ.adminCreateDriverManual(dados);
    } catch (err) {
      btn.disabled = false;
      MJ.toast('Não foi possível salvar: ' + MJ.errMsg(err));
      return;
    }
    btn.disabled = false;
    if (r.error) { MJ.toast('Não foi possível salvar: ' + erroTexto(r.error)); return; }
    var linhaRpc = (r.data && r.data[0]) || {};
    fecharForm();
    if (d) {
      MJ.toast(linhaRpc.sensitive_change && d.status === 'approved'
        ? 'Cadastro editado. Como a mudança é sensível, ele voltou pendente/offline para nova conferência.'
        : 'Cadastro editado com motivo registrado.');
      load(d.id);
    } else {
      MJ.toast('Motorista cadastrado presencialmente: nasceu pendente/incompleto. Confira os documentos na ficha antes de aprovar.');
      load(linhaRpc.driver_id || null);
    }
  }

  function pedirMotivo(rotulo, nome) {
    var motivo = prompt('Motivo para ' + rotulo + ' ' + nome + ' (fica registrado na auditoria):');
    if (motivo === null) return null;
    if (!motivo.trim() || motivo.trim().length < 3) {
      MJ.toast('Escreva o motivo — sem motivo a ação não é registrada.');
      return null;
    }
    return motivo.trim();
  }

  async function acaoManual(acao, d) {
    if (!d) return;
    if (acao === 'editar') { abrirForm(d); return; }
    if (acao === 'nota') {
      var tipo = document.getElementById('gmNotaTipo').value;
      var texto = document.getElementById('gmNotaTexto').value.trim();
      var motivoNota = document.getElementById('gmNotaMotivo').value.trim();
      if (texto.length < 3) { MJ.toast('Escreva o texto da nota/advertência.'); return; }
      if (tipo === 'warning' && motivoNota.length < 3) { MJ.toast('Advertência exige motivo.'); return; }
      var rn = await MJ.adminAddDriverNote(d.id, tipo, texto, motivoNota || null);
      if (rn.error) { MJ.toast('Não foi possível registrar: ' + erroTexto(rn.error)); return; }
      MJ.toast(tipo === 'warning' ? 'Advertência registrada.' : 'Nota registrada.');
      load(d.id); return;
    }
    if (acao === 'trocar-doc') {
      var docTipo = document.getElementById('gmDocTipo').value;
      var arquivo = document.getElementById('gmDocArquivo').files[0];
      var motivoDoc = document.getElementById('gmDocMotivo').value.trim();
      if (!arquivo) { MJ.toast('Escolha o arquivo do documento novo.'); return; }
      if (arquivo.size > MAX_DOC) { MJ.toast('Arquivo maior que 8 MB.'); return; }
      if (TIPOS_DOC.indexOf(arquivo.type) === -1) { MJ.toast('Use JPG, PNG, WebP ou PDF.'); return; }
      if (motivoDoc.length < 3) { MJ.toast('Escreva o motivo da substituição.'); return; }
      var ext = (arquivo.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (['jpg', 'jpeg', 'png', 'webp', 'pdf'].indexOf(ext) === -1) { MJ.toast('Extensão não aceita: use JPG, PNG, WebP ou PDF.'); return; }
      var caminho = d.id + '/' + docTipo + '-manual-' + Date.now() + '.' + ext;
      var up = await MJ.sb().storage.from('driver-documents')
        .upload(caminho, arquivo, { upsert: false, contentType: arquivo.type || undefined });
      if (up.error) { MJ.toast('Não foi possível enviar o arquivo: ' + MJ.errMsg(up.error)); return; }
      var rd = await MJ.adminReplaceDriverDocument(d.id, docTipo, caminho, motivoDoc);
      if (rd.error) {
        await MJ.sb().storage.from('driver-documents').remove([caminho]).catch(function () { return null; });
        MJ.toast('Arquivo enviado mas não registrado (removido): ' + erroTexto(rd.error));
        return;
      }
      MJ.toast('Documento substituído: nasce aguardando conferência'
        + (d.status === 'approved' ? ' e o motorista voltou pendente/offline.' : '.'));
      load(d.id); return;
    }
    if (acao === 'suspender') {
      var ate = document.getElementById('gmSuspenderAte').value;
      if (!ate) { MJ.toast('Informe até quando vai a suspensão.'); return; }
      var ateDate = new Date(ate);
      if (isNaN(ateDate) || ateDate <= new Date()) { MJ.toast('O prazo precisa ser no futuro.'); return; }
      var motivoS = pedirMotivo('suspender', d._nome);
      if (!motivoS) return;
      var rs = await MJ.adminSuspendDriverUntil(d.id, ateDate.toISOString(), motivoS);
      if (rs.error) { MJ.toast('Não foi possível suspender: ' + erroTexto(rs.error)); return; }
      MJ.toast('Motorista suspenso até ' + dataHoraBR(ateDate.toISOString()) + ', offline e sem chamadas.');
      fecharFicha(); load(); return;
    }
    if (acao === 'encerrar-suspensao') {
      var motivoE = pedirMotivo('encerrar a suspensão de', d._nome);
      if (!motivoE) return;
      var re = await MJ.adminSuspendDriverUntil(d.id, null, motivoE);
      if (re.error) { MJ.toast('Não foi possível encerrar: ' + erroTexto(re.error)); return; }
      MJ.toast('Suspensão encerrada com motivo registrado.');
      fecharFicha(); load(); return;
    }
    if (acao === 'offline') {
      var motivoO = pedirMotivo('forçar offline de', d._nome);
      if (!motivoO) return;
      var ro3 = await MJ.adminForceDriverOffline(d.id, motivoO);
      if (ro3.error) { MJ.toast('Não foi possível tirar de online: ' + erroTexto(ro3.error)); return; }
      MJ.toast('Motorista tirado de online; chamada ativa expirada.');
      load(d.id); return;
    }
    if (acao === 'arquivar' || acao === 'desarquivar') {
      var arquivar = acao === 'arquivar';
      var motivoA = pedirMotivo(arquivar ? 'arquivar' : 'desarquivar', d._nome);
      if (!motivoA) return;
      var ra = await MJ.adminArchiveDriver(d.id, arquivar, motivoA);
      if (ra.error) { MJ.toast('Não foi possível ' + acao + ': ' + erroTexto(ra.error)); return; }
      MJ.toast(arquivar ? 'Motorista arquivado e fora de operação.' : 'Motorista desarquivado.');
      fecharFicha(); load(); return;
    }
    if (acao === 'anonimizar') {
      if (!confirm('Anonimizar ' + d._nome + ' apaga nome, telefone, e-mail, CPF, CNH, placa e documentos registrados, desativa a conta e preserva só o histórico financeiro agregado. Não dá para desfazer pela tela. Continuar?')) return;
      var motivoAn = pedirMotivo('anonimizar (LGPD)', d._nome);
      if (!motivoAn) return;
      var confAn = prompt('Confirmação forte: digite ANONIMIZAR para continuar.');
      if (confAn !== 'ANONIMIZAR') { MJ.toast('Anonimização cancelada: confirmação não confere.'); return; }
      var caminhos = (docsByDriver[d.id] || []).map(function (x) { return x.file_path; })
        .filter(function (x) { return x && x.indexOf('anonimizado/') !== 0; });
      var ran = await MJ.adminAnonymizeDriver(d.id, motivoAn, confAn);
      if (ran.error) { MJ.toast('Não foi possível anonimizar: ' + erroTexto(ran.error)); return; }
      var msgAn = 'Motorista anonimizado (LGPD) e conta desativada.';
      if (caminhos.length && podeDocumentos) {
        var rem = await MJ.sb().storage.from('driver-documents').remove(caminhos)
          .catch(function () { return { error: true }; });
        msgAn += rem && rem.error
          ? ' Atenção: não consegui remover os arquivos do bucket — remova manualmente no Storage.'
          : ' Arquivos de documento removidos do bucket.';
      } else if (caminhos.length) {
        msgAn += ' Atenção: arquivos no bucket precisam ser removidos por quem tem documentos/mexer.';
      }
      MJ.toast(msgAn);
      fecharFicha(); load(); return;
    }
    if (acao === 'excluir') {
      if (!confirm('Excluir ' + d._nome + ' só funciona se não houver nenhum histórico (entregas, corridas, chamadas, documentos, notas, pagamentos). Com histórico, o servidor recusa e o caminho é arquivar ou anonimizar. Continuar?')) return;
      var motivoEx = pedirMotivo('excluir', d._nome);
      if (!motivoEx) return;
      var confEx = prompt('Confirmação forte: digite EXCLUIR para continuar.');
      if (confEx !== 'EXCLUIR') { MJ.toast('Exclusão cancelada: confirmação não confere.'); return; }
      var rex = await MJ.adminDeleteDriverNoHistory(d.id, motivoEx, confEx);
      if (rex.error) { MJ.toast('Não foi possível excluir: ' + erroTexto(rex.error)); return; }
      MJ.toast('Cadastro e perfil excluídos (sem histórico). O login no Supabase Auth, se existir, é removido no painel Auth.');
      fecharFicha(); load(); return;
    }
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (document.getElementById('formMotoristaManual')) fecharForm();
      else if (fichaAbertaId) fecharFicha();
    }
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
  var btnCadastrar = document.getElementById('btnCadastrarPresencial');
  btnCadastrar.hidden = !podeMexer;
  btnCadastrar.addEventListener('click', function () { abrirForm(null); });

  document.addEventListener('click', async function (e) {
    var manual = e.target.closest('[data-manual]');
    if (manual) {
      var dm = drivers.filter(function (x) { return x.id === fichaAbertaId; })[0];
      acaoManual(manual.dataset.manual, dm).catch(function (err) {
        MJ.toast('Não foi possível concluir: ' + MJ.errMsg(err));
      });
      return;
    }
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
      var rd2 = await MJ.adminReviewDocument((ok || no).dataset.docOk || (ok || no).dataset.docNo, ok ? 'approved' : 'rejected');
      if (rd2.error) { MJ.toast('Não foi possível revisar: ' + MJ.errMsg(rd2.error)); return; }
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
    if (r.error) { MJ.toast('Não foi possível atualizar: ' + erroTexto(r.error)); return; }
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
