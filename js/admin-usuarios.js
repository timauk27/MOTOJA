/* Usuários e níveis com escalabilidade (2026-12-14) + poderes de
   cliente do Pacote 3 (2026-12-15): na ficha do cliente, editar
   nome/telefone, arquivar/desarquivar e anonimizar (LGPD), sempre
   com motivo e só admin total no servidor
   (admin_can('usuarios','mexer');
   migration-poderes-financeiro-2026-12-15.sql). Sem a migration,
   a lista abre com os dados antigos e as ações novas recusam.
   Motorista usa o fluxo do Pacote 1 (tela Motoristas).
   Lista limpa (nome, nível/cargo, status); dado de contato só na
   ficha. Admin total cria admin limitado por cargo com permissão
   ver/mexer por aba. Trava real no servidor:
   supabase/migration-usuarios-niveis-2026-12-14.sql — até rodar,
   cargo/permissão/nota/auditoria avisam que dependem dela e NUNCA
   promovem limitado como se fosse total. */
(async function () {
  var s = await MJ.guardAdmin('usuarios');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });

  var NIVEIS = { customer: 'Cliente', driver: 'Motorista', store_owner: 'Loja/empresa', admin: 'Admin' };
  var usuarios = [], fichaId = null, migrationOk = true, p3Ok = true;
  var filtro = { q: '', nivel: '', status: '' };
  var COLS = 'id,full_name,email,phone,role,is_active,created_at,updated_at';
  var COLS_NOVAS = ',admin_level,admin_role,admin_permissions,blocked_reason,blocked_at,last_activity_at';
  var COLS_P3 = ',archived_at,archived_by,archive_reason,anonymized_at,anonymized_by';

  function semAcento(t) {
    return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  function iniciais(nome) {
    var p = String(nome || '?').trim().split(/\s+/);
    return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  }
  function cargoDe(u) {
    if (u.role !== 'admin') return NIVEIS[u.role] || u.role;
    return MJ.adminCargoRotulo(u);
  }
  function adminsTotaisAtivos() {
    return usuarios.filter(function (u) {
      return u.is_active !== false && MJ.adminTotal(u);
    }).length;
  }

  async function load(reabrirId) {
    var r = await MJ.sb().from('profiles').select(COLS + COLS_NOVAS + COLS_P3)
      .order('created_at', { ascending: false }).limit(500);
    p3Ok = !r.error;
    if (r.error) {
      /* Sem Pacote 3 (ou sem Pacote 1): tenta sem as colunas novas. */
      r = await MJ.sb().from('profiles').select(COLS + COLS_NOVAS)
        .order('created_at', { ascending: false }).limit(500);
    }
    if (r.error) {
      migrationOk = false;
      r = await MJ.sb().from('profiles').select(COLS)
        .order('created_at', { ascending: false }).limit(500);
    } else migrationOk = true;
    if (r.error) { MJ.toast('Não foi possível ler usuários: ' + MJ.errMsg(r.error)); usuarios = []; }
    else usuarios = r.data || [];
    var aviso = document.getElementById('avisoMigration');
    var textosAviso = [];
    if (!migrationOk) textosAviso.push('⚠ Cargos limitados, nota interna, histórico e forçar logout dependem da migration de usuários no painel do Supabase. Até rodar, pelo padrão seguro todo admin sem admin_level total explícito entra como limitado no painel (sem Usuários nem Financeiro) e bloquear grava sem o motivo.');
    if (!p3Ok) textosAviso.push('⚠ Editar/arquivar/anonimizar cliente depende da migration-poderes-financeiro-2026-12-15.sql (Pacote 3) rodada no painel, depois dos Pacotes 1 e 2. Até lá a lista abre normal e essas ações são recusadas pelo servidor.');
    aviso.hidden = !textosAviso.length;
    aviso.textContent = textosAviso.join(' ');
    render();
    if (reabrirId) {
      var u = usuarios.filter(function (x) { return x.id === reabrirId; })[0];
      if (u) abrirFicha(u);
    }
  }

  /* Linha da lista: SÓ nome, nível/cargo e status. */
  function statusDe(u) {
    if (u.anonymized_at) return ['Anonimizado', 'gm-badge-anonimizado'];
    if (u.archived_at) return ['Arquivado', 'gm-badge-arquivado'];
    if (u.is_active === false) return ['Bloqueado', 'gm-badge-bloqueado'];
    return ['Ativo', 'gm-badge-aprovado'];
  }
  function linha(u) {
    var st = statusDe(u);
    return '<button type="button" class="gm-row" data-ficha="' + MJ.esc(u.id)
      + '" aria-label="Abrir ficha de ' + MJ.esc(u.full_name || 'usuário') + '">'
      + '<span class="gm-avatar" aria-hidden="true">' + MJ.esc(iniciais(u.full_name)) + '</span>'
      + '<span class="gm-row-main"><strong>' + MJ.esc(u.full_name || 'Sem nome')
      + (u.id === s.user.id ? ' (você)' : '') + '</strong>'
      + '<span class="gm-row-sub">' + MJ.esc(cargoDe(u)) + '</span></span>'
      + '<span class="gm-badge ' + st[1] + '">' + st[0] + '</span>'
      + '<span class="gm-chevron" aria-hidden="true">›</span></button>';
  }

  function render() {
    document.getElementById('nTotal').textContent = usuarios.length;
    document.getElementById('nClientes').textContent = usuarios.filter(function (u) { return u.role === 'customer'; }).length;
    document.getElementById('nMotoristas').textContent = usuarios.filter(function (u) { return u.role === 'driver'; }).length;
    document.getElementById('nLojas').textContent = usuarios.filter(function (u) { return u.role === 'store_owner'; }).length;
    document.getElementById('nAdmins').textContent = usuarios.filter(function (u) { return u.role === 'admin' && u.is_active !== false; }).length;
    var q = semAcento(filtro.q.trim());
    var vis = usuarios.filter(function (u) {
      if (q && semAcento(u.full_name).indexOf(q) === -1) return false;
      if (filtro.nivel && u.role !== filtro.nivel) return false;
      if (filtro.status === 'ativo' && u.is_active === false) return false;
      if (filtro.status === 'bloqueado'
          && (u.is_active !== false || u.archived_at || u.anonymized_at)) return false;
      if (filtro.status === 'arquivado' && !u.archived_at) return false;
      if (filtro.status === 'anonimizado' && !u.anonymized_at) return false;
      return true;
    });
    document.getElementById('unContagem').textContent = vis.length === usuarios.length
      ? usuarios.length + (usuarios.length === 1 ? ' usuário' : ' usuários')
      : vis.length + ' de ' + usuarios.length + ' usuários (filtro ativo)';
    document.getElementById('list').innerHTML = vis.length
      ? '<div class="gm-lista">' + vis.map(linha).join('') + '</div>'
      : '<div class="gm-vazio">Nenhum usuário encontrado com essa busca/filtro.</div>';
  }

  function campo(rotulo, valor) {
    return '<div class="gm-campo"><span>' + rotulo + '</span><strong>' + valor + '</strong></div>';
  }
  function fecharFicha() {
    fichaId = null;
    var f = document.getElementById('fichaUsuario');
    if (f) f.remove();
    document.body.classList.remove('gm-sem-scroll');
  }

  function permissoesHtml(u) {
    var perms = MJ.adminPermissions(u);
    return MJ.ADMIN_AREAS.map(function (a) {
      var v = perms[a[0]];
      var rot = v === 'mexer' ? 'vê e mexe' : v === 'ver' ? 'só vê' : 'sem acesso';
      return '<li class="' + (v === 'nenhum' ? 'gm-req-falta' : 'gm-req-ok') + '">'
        + '<span aria-hidden="true">' + (v === 'nenhum' ? '✕' : '✓') + '</span> '
        + MJ.esc(a[1]) + ' — ' + rot + '</li>';
    }).join('');
  }

  function editorAcessoHtml(u) {
    var cargoAtual = u.role === 'admin' && !MJ.adminTotal(u) ? (u.admin_role || 'assistente') : '';
    var opNivel = Object.keys(NIVEIS).map(function (k) {
      return '<option value="' + k + '"' + (u.role === k ? ' selected' : '') + '>' + NIVEIS[k] + '</option>';
    }).join('');
    var opCargo = '<option value="total"' + (u.role === 'admin' && MJ.adminTotal(u) ? ' selected' : '')
      + '>Admin total (vê e mexe em tudo)</option>'
      + Object.keys(MJ.ADMIN_CARGOS).map(function (k) {
        return '<option value="' + k + '"' + (cargoAtual === k ? ' selected' : '') + '>'
          + MJ.esc(MJ.ADMIN_CARGOS[k].rotulo) + ' — ' + MJ.esc(MJ.ADMIN_CARGOS[k].descricao) + '</option>';
      }).join('');
    var perms = MJ.adminPermissions(u.role === 'admin' && !MJ.adminTotal(u)
      ? u : { role: 'admin', admin_level: 'limitado', admin_role: 'assistente', is_active: true });
    var grade = MJ.ADMIN_AREAS.map(function (a) {
      var travado = a[0] === 'usuarios';
      return '<div class="un-perm-linha"><span>' + MJ.esc(a[1])
        + (travado ? ' <span class="small mute">(limitado nunca gerencia)</span>' : '') + '</span>'
        + '<select data-perm="' + a[0] + '"' + (travado ? ' disabled' : '') + ' aria-label="Permissão em ' + MJ.esc(a[1]) + '">'
        + ['nenhum', 'ver', 'mexer'].map(function (v) {
          var rot = v === 'nenhum' ? 'Sem acesso' : v === 'ver' ? 'Só ver' : 'Ver e mexer';
          var sel = travado ? v === 'nenhum' : perms[a[0]] === v;
          return '<option value="' + v + '"' + (sel ? ' selected' : '') + '>' + rot + '</option>';
        }).join('') + '</select></div>';
    }).join('');
    return '<section class="gm-bloco"><h3>Nível e cargo</h3>'
      + '<label class="un-label">Nível<select id="unNivel">' + opNivel + '</select></label>'
      + '<div id="unCargoBox"><label class="un-label">Cargo de admin<select id="unCargo">' + opCargo + '</select></label>'
      + '<div id="unPermBox"><p class="small mute">Permissão por aba (vale para Assistente; os outros cargos já vêm montados):</p>'
      + grade + '</div></div>'
      + '<button class="btn" type="button" data-act="salvar-acesso">Salvar nível/cargo</button>'
      + '<p class="small mute">Promover a admin total pede confirmação digitada. Rebaixar o último admin total é barrado.</p></section>';
  }

  /* Poderes de cliente (Pacote 3): só na ficha de quem é cliente.
     Servidor repete tudo: usuarios/mexer (só admin total), motivo,
     motorista/admin recusados, ANONIMIZAR conferido lá também. */
  function clienteHtml(u) {
    if (u.role !== 'customer') return '';
    if (u.anonymized_at) {
      return '<section class="gm-bloco"><h3>Cliente — poderes manuais</h3>'
        + '<p class="small mute">Cliente anonimizado (LGPD) em '
        + MJ.esc(MJ.when(u.anonymized_at))
        + '. Nome, telefone e e-mail foram apagados; o histórico financeiro agregado ficou. Não há o que editar, arquivar ou desarquivar.</p></section>';
    }
    var arquivado = !!u.archived_at;
    return '<section class="gm-bloco"><h3>Cliente — poderes manuais</h3>'
      + (arquivado
          ? '<div class="gm-falta"><strong>Cliente arquivado</strong> em '
            + MJ.esc(MJ.when(u.archived_at))
            + (u.archive_reason ? ' · ' + MJ.esc(u.archive_reason) : '')
            + '. Conta inativa, histórico preservado.</div>' : '')
      + '<label class="un-label">Nome<input id="cliNome" maxlength="120" value="'
      + MJ.esc(u.full_name || '') + '"></label>'
      + '<label class="un-label">Telefone / Zap (DDD + número; vazio limpa)'
      + '<input id="cliTelefone" maxlength="20" inputmode="tel" value="'
      + MJ.esc(u.phone || '') + '"></label>'
      + '<label class="un-label">Motivo da edição (obrigatório, fica no histórico)'
      + '<input id="cliMotivo" maxlength="500" placeholder="Ex.: cliente pediu correção pelo Zap"></label>'
      + '<button class="btn" type="button" data-act="cliente-salvar">Salvar nome/telefone</button>'
      + '<p class="small mute">E-mail e nível não mudam por aqui. Se esta conta tiver cadastro de motorista, o servidor recusa e manda para a tela Motoristas.</p>'
      + '<div class="un-ferramentas">'
      + (arquivado
          ? '<button class="btn" type="button" data-act="cliente-desarquivar">Desarquivar cliente</button>'
          : '<button class="btn btn-line" type="button" data-act="cliente-arquivar">Arquivar cliente</button>')
      + '<button class="btn btn-line gm-btn-perigo" type="button" data-act="cliente-anonimizar">Anonimizar (LGPD)</button>'
      + '</div>'
      + '<p class="small mute">Arquivar desativa a conta sem apagar nada; desarquivar reativa (salvo bloqueio separado). '
      + 'Anonimizar apaga nome/telefone/e-mail, contato dos pedidos e chamados, preserva valores e histórico financeiro, e pede confirmação digitada. '
      + 'O login no Supabase Auth não é apagado por aqui.'
      + (p3Ok ? '' : ' Depende da migration do Pacote 3 ainda não rodada: o servidor recusa até lá.')
      + '</p></section>';
  }

  async function abrirFicha(u) {
    fecharFicha();
    fichaId = u.id;
    var bloqueado = u.is_active === false;
    var telDig = String(u.phone || '').replace(/\D/g, '');
    var telE164 = telDig ? (telDig.length <= 11 ? '55' + telDig : telDig) : '';
    var avisoTexto = 'Olá, ' + (u.full_name || '') + '! Aqui é do MotoJá.';
    var contato = '<div class="gm-contato-acoes">';
    if (telE164) {
      contato += '<a class="btn btn-sm" href="tel:+' + telE164 + '">Ligar</a>'
        + '<a class="btn btn-dark btn-sm" target="_blank" rel="noopener" href="https://wa.me/'
        + telE164 + '?text=' + encodeURIComponent(avisoTexto) + '">Aviso no Zap</a>';
    }
    if (u.email) {
      contato += '<a class="btn btn-line btn-sm" href="mailto:' + MJ.esc(u.email)
        + '?subject=' + encodeURIComponent('MotoJá — aviso') + '&body='
        + encodeURIComponent(avisoTexto) + '">Aviso por e-mail</a>';
    }
    contato += '</div>';

    var overlay = document.createElement('div');
    overlay.id = 'fichaUsuario';
    overlay.className = 'gm-overlay';
    overlay.innerHTML = '<aside class="gm-ficha" role="dialog" aria-modal="true" aria-label="Ficha de '
      + MJ.esc(u.full_name || 'usuário') + '">'
      + '<header class="gm-ficha-head">'
      + '<span class="gm-avatar gm-avatar-grande" aria-hidden="true">' + MJ.esc(iniciais(u.full_name)) + '</span>'
      + '<div class="gm-ficha-titulo"><h2>' + MJ.esc(u.full_name || 'Sem nome') + '</h2>'
      + '<p><span class="gm-badge ' + statusDe(u)[1] + '">'
      + statusDe(u)[0] + '</span> <span class="gm-presenca gm-presenca-clara">'
      + MJ.esc(cargoDe(u)) + '</span></p></div>'
      + '<button type="button" class="gm-fechar" data-ficha-fechar aria-label="Fechar ficha">✕</button>'
      + '</header><div class="gm-ficha-corpo">'
      + (bloqueado && u.blocked_reason
          ? '<div class="gm-falta"><strong>Motivo do bloqueio:</strong> ' + MJ.esc(u.blocked_reason) + '</div>' : '')

      + '<section class="gm-bloco"><h3>Contato</h3>'
      + campo('E-mail', MJ.esc(u.email || '—'))
      + campo('Telefone / Zap', MJ.esc(u.phone || 'não informado'))
      + contato + '</section>'

      + '<section class="gm-bloco"><h3>Vínculo e atividade</h3>'
      + campo('Cadastro desde', u.created_at ? MJ.when(u.created_at) : '—')
      + campo('Última atividade', u.last_activity_at ? MJ.when(u.last_activity_at)
          : u.updated_at ? MJ.when(u.updated_at) + ' (última alteração do perfil)' : 'sem registro')
      + '<div id="unVinculo" class="small mute">Carregando vínculo motorista/empresa…</div></section>'

      + (u.role === 'admin'
          ? '<section class="gm-bloco"><h3>O que este admin pode</h3><ul class="gm-req">'
            + permissoesHtml(u) + '</ul></section>' : '')

      + clienteHtml(u)

      + editorAcessoHtml(u)

      + '<section class="gm-bloco"><h3>Ferramentas de gestão</h3>'
      + '<div class="un-ferramentas">'
      + (bloqueado
          ? '<button class="btn" type="button" data-act="desbloquear">Desbloquear</button>'
          : '<button class="btn btn-line" type="button" data-act="bloquear">Bloquear com motivo</button>')
      + '<button class="btn btn-line" type="button" data-act="forcar-logout">Forçar logout</button>'
      + (u.email ? '<button class="btn btn-line" type="button" data-act="reset-senha">Enviar link de senha nova</button>' : '')
      + '</div>'
      + (u.email ? '<div class="mj-turnstile-wrap"><div class="mj-turnstile" data-action="admin-reset"></div>'
          + '<p class="small mute mj-turnstile-status" role="status">Carregando verificação de segurança…</p></div>' : '')
      + '<p class="small mute">Bloquear corta o acesso na hora. Forçar logout derruba as sessões abertas'
      + (migrationOk ? '.' : ' (depende da migration no painel).')
      + ' O link de senha vai para o e-mail da pessoa; você não vê a senha dela.</p></section>'

      + '<section class="gm-bloco"><h3>Nota interna</h3>'
      + '<div id="unNotas" class="small mute">Carregando notas…</div>'
      + '<label class="un-label">Nova nota (a pessoa não vê)'
      + '<textarea id="unNovaNota" maxlength="500" rows="3" placeholder="Ex.: pediu pra trocar o telefone em 14/12"></textarea></label>'
      + '<button class="btn btn-line btn-sm" type="button" data-act="nota">Guardar nota</button></section>'

      + '<section class="gm-bloco"><h3>Histórico de gestão</h3>'
      + '<div id="unHistorico" class="small mute">Carregando histórico…</div></section>'
      + '</div></aside>';
    document.body.appendChild(overlay);
    document.body.classList.add('gm-sem-scroll');
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay || ev.target.closest('[data-ficha-fechar]')) fecharFicha();
    });
    var fecharBtn = overlay.querySelector('[data-ficha-fechar]');
    if (fecharBtn) fecharBtn.focus();
    var cap = overlay.querySelector('.mj-turnstile');
    if (cap && window.MJCaptcha) MJCaptcha.mount(cap);
    sincronizarEditor();

    /* Vínculo motorista/empresa + notas + histórico (fallback honesto). */
    var vinc = document.getElementById('unVinculo');
    try {
      var partes = [];
      var rd = await MJ.sb().from('drivers').select('status,service_mode,total_deliveries,total_rides')
        .eq('id', u.id).maybeSingle();
      if (rd.data) partes.push('Motorista: ' + rd.data.status
        + (rd.data.service_mode ? ' · ' + rd.data.service_mode : '')
        + ' · ' + (rd.data.total_deliveries || 0) + ' entregas · '
        + (rd.data.total_rides || 0) + ' corridas');
      var rl = await MJ.sb().from('stores').select('name,segment,is_active')
        .eq('owner_id', u.id).limit(5);
      (rl.data || []).forEach(function (loja) {
        partes.push('Loja: ' + loja.name + (loja.segment ? ' (' + loja.segment + ')' : '')
          + (loja.is_active === false ? ' · inativa' : ''));
      });
      if (fichaId === u.id && vinc) {
        vinc.textContent = partes.length ? partes.join(' · ') : 'Sem cadastro de motorista nem de loja vinculado.';
      }
    } catch (err) {
      if (fichaId === u.id && vinc) vinc.textContent = 'Não foi possível carregar o vínculo agora.';
    }
    carregarNotasHistorico(u);
  }

  async function carregarNotasHistorico(u) {
    var notas = document.getElementById('unNotas');
    var hist = document.getElementById('unHistorico');
    var rn = await MJ.sb().from('admin_user_notes')
      .select('note,created_at,author_id').eq('user_id', u.id)
      .order('created_at', { ascending: false }).limit(20);
    if (fichaId !== u.id) return;
    if (notas) {
      if (rn.error) notas.textContent = 'Notas dependem da migration de usuários no painel do Supabase.';
      else if (!rn.data.length) notas.textContent = 'Nenhuma nota ainda.';
      else notas.innerHTML = '<ul class="gm-historico">' + rn.data.map(function (n) {
        return '<li>' + MJ.when(n.created_at) + ' · ' + MJ.esc(n.note) + '</li>';
      }).join('') + '</ul>';
    }
    var rh = await MJ.sb().from('audit_log')
      .select('action,old_data,new_data,created_at,actor_id')
      .eq('table_name', 'profiles').eq('record_id', u.id)
      .order('created_at', { ascending: false }).limit(30);
    if (fichaId !== u.id || !hist) return;
    if (rh.error || !rh.data || !rh.data.length) {
      hist.textContent = rh.error
        ? 'Histórico depende da migration de usuários no painel do Supabase.'
        : 'Nenhuma ação de gestão registrada ainda.';
      return;
    }
    var atores = {};
    usuarios.forEach(function (x) { atores[x.id] = x.full_name; });
    hist.innerHTML = '<ul class="gm-historico">' + rh.data.map(function (h) {
      var detalhe = h.new_data && h.new_data.motivo ? ' · ' + h.new_data.motivo : '';
      return '<li>' + MJ.when(h.created_at) + ' · ' + MJ.esc(h.action)
        + (atores[h.actor_id] ? ' por ' + MJ.esc(atores[h.actor_id]) : '')
        + MJ.esc(detalhe) + '</li>';
    }).join('') + '</ul>';
  }

  function sincronizarEditor() {
    var nivel = document.getElementById('unNivel');
    var cargoBox = document.getElementById('unCargoBox');
    var cargo = document.getElementById('unCargo');
    var permBox = document.getElementById('unPermBox');
    if (!nivel || !cargoBox) return;
    cargoBox.hidden = nivel.value !== 'admin';
    if (permBox && cargo) permBox.hidden = cargo.value !== 'assistente';
  }
  document.addEventListener('change', function (e) {
    if (e.target.id === 'unNivel' || e.target.id === 'unCargo') sincronizarEditor();
    if (e.target.id === 'unCargo' && MJ.ADMIN_CARGOS[e.target.value]) {
      /* Trocar o cargo preenche a grade com o preset dele. */
      var preset = MJ.ADMIN_CARGOS[e.target.value].permissoes;
      document.querySelectorAll('[data-perm]').forEach(function (sel) {
        if (!sel.disabled) sel.value = preset[sel.dataset.perm] || 'nenhum';
      });
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && fichaId) fecharFicha();
  });

  async function salvarAcesso(u) {
    var nivel = document.getElementById('unNivel').value;
    var cargo = document.getElementById('unCargo').value;
    var ehTotal = nivel === 'admin' && cargo === 'total';
    var eraTotal = MJ.adminTotal(u);
    if (u.id === s.user.id && !ehTotal) {
      MJ.toast('Você não pode rebaixar o próprio usuário e se trancar fora do admin total.');
      return;
    }
    if (eraTotal && !ehTotal && adminsTotaisAtivos() <= 1) {
      MJ.toast('Não dá pra ficar sem nenhum admin total. Promova outra pessoa antes.');
      return;
    }
    if (ehTotal && !eraTotal) {
      var digitado = prompt('Admin TOTAL vê e mexe em tudo, inclusive criar outros admins.\n'
        + 'Para promover ' + (u.full_name || 'esta pessoa') + ', digite ADMIN TOTAL:');
      if (digitado !== 'ADMIN TOTAL') { MJ.toast('Promoção cancelada: confirmação não bateu.'); return; }
    } else if (!confirm('Salvar nível/cargo de ' + (u.full_name || 'usuário') + ' como '
        + (nivel === 'admin' ? (ehTotal ? 'Admin total' : 'Admin · ' + MJ.ADMIN_CARGOS[cargo].rotulo)
                             : NIVEIS[nivel]) + '?')) return;

    var permissions = null;
    if (nivel === 'admin' && !ehTotal) {
      permissions = {};
      document.querySelectorAll('[data-perm]').forEach(function (sel) {
        permissions[sel.dataset.perm] = sel.disabled ? 'nenhum' : sel.value;
      });
      permissions.usuarios = 'nenhum';
    }
    var r = await MJ.adminSetUserAccess(u.id, nivel,
      nivel === 'admin' ? (ehTotal ? 'total' : 'limitado') : null,
      nivel === 'admin' && !ehTotal ? cargo : null, permissions);
    if (r.error) {
      /* Sem migration: só nível simples/total pelo caminho antigo.
         Limitado NUNCA cai para admin total por acidente. */
      if (nivel === 'admin' && !ehTotal) {
        MJ.toast('Cargo limitado depende da migration de usuários no painel. Nada foi alterado — a pessoa NÃO virou admin total.');
        return;
      }
      var r2 = await MJ.sb().from('profiles').update({ role: nivel }).eq('id', u.id);
      if (r2.error) { MJ.toast('Não foi possível salvar: ' + MJ.errMsg(r2.error)); return; }
      MJ.toast('Nível salvo (sem registro de auditoria até a migration rodar).');
    } else MJ.toast('Nível/cargo salvo e registrado no histórico.');
    fecharFicha(); load();
  }

  document.addEventListener('click', async function (e) {
    var fichaBtn = e.target.closest('[data-ficha]');
    if (fichaBtn) {
      var fu = usuarios.filter(function (x) { return x.id === fichaBtn.dataset.ficha; })[0];
      if (fu) abrirFicha(fu);
      return;
    }
    var b = e.target.closest('[data-act]');
    if (!b || !fichaId) return;
    var u = usuarios.filter(function (x) { return x.id === fichaId; })[0];
    if (!u) return;
    var act = b.dataset.act;

    if (act === 'salvar-acesso') { salvarAcesso(u); return; }

    if (act === 'bloquear' || act === 'desbloquear') {
      var bloquear = act === 'bloquear';
      if (bloquear && u.id === s.user.id) { MJ.toast('Você não pode bloquear a si mesmo.'); return; }
      if (bloquear && MJ.adminTotal(u) && adminsTotaisAtivos() <= 1) {
        MJ.toast('Não dá pra bloquear o último admin total.'); return;
      }
      var motivo = null;
      if (bloquear) {
        motivo = prompt('Motivo do bloqueio de ' + (u.full_name || 'usuário') + ' (fica no histórico):');
        if (motivo === null) return;
        if (!motivo.trim()) { MJ.toast('Escreva o motivo do bloqueio.'); return; }
        motivo = motivo.trim();
      } else if (!confirm('Desbloquear ' + (u.full_name || 'usuário') + '?')) return;
      b.disabled = true;
      var rb = await MJ.adminSetUserBlocked(u.id, bloquear, motivo);
      b.disabled = false;
      if (rb.error) { MJ.toast('Não foi possível: ' + MJ.errMsg(rb.error)); return; }
      MJ.toast(bloquear
        ? 'Usuário bloqueado.' + (rb._semMotivo ? ' Motivo não gravou: depende da migration.' : '')
        : 'Usuário desbloqueado.');
      load(u.id); return;
    }

    if (act === 'forcar-logout') {
      if (!confirm('Derrubar todas as sessões de ' + (u.full_name || 'usuário') + '? Ele terá que entrar de novo.')) return;
      b.disabled = true;
      var rf = await MJ.adminForceLogout(u.id);
      b.disabled = false;
      if (rf.error) {
        MJ.toast('Forçar logout depende da migration de usuários no painel: ' + MJ.errMsg(rf.error));
        return;
      }
      MJ.toast('Sessões derrubadas. A pessoa entra de novo com a senha dela.');
      carregarNotasHistorico(u); return;
    }

    if (act === 'reset-senha') {
      if (!u.email) { MJ.toast('Esta conta não tem e-mail para receber o link.'); return; }
      var token = window.MJCaptcha ? MJCaptcha.require() : null;
      if (!token) return;
      b.disabled = true;
      var rr = await MJ.sb().auth.resetPasswordForEmail(u.email, {
        redirectTo: 'https://motoja.eaclique.com.br/recuperar-senha.html?type=recovery',
        captchaToken: token
      });
      if (window.MJCaptcha) MJCaptcha.reset();
      b.disabled = false;
      if (rr.error) { MJ.toast('Não foi possível enviar: ' + MJ.errMsg(rr.error)); return; }
      MJ.toast('Link de senha nova enviado para o e-mail da pessoa.');
      return;
    }

    if (act === 'cliente-salvar') {
      var nome = document.getElementById('cliNome').value.trim();
      var telefone = document.getElementById('cliTelefone').value.trim();
      var motivoCli = document.getElementById('cliMotivo').value.trim();
      if (nome.length < 2) { MJ.toast('Confira o nome do cliente.'); return; }
      if (telefone && !MJ.telefoneValido(telefone)) {
        MJ.toast('Telefone inválido: informe DDD + número.'); return;
      }
      if (motivoCli.length < 3) { MJ.toast('Escreva o motivo da edição (fica no histórico).'); return; }
      b.disabled = true;
      var rcli = await MJ.adminUpdateCustomer(u.id, nome, telefone || null, motivoCli);
      b.disabled = false;
      if (rcli.error) {
        MJ.toast('Não salvou (migration do Pacote 3 ainda não rodada?): ' + MJ.errMsg(rcli.error));
        return;
      }
      MJ.toast('Nome/telefone do cliente salvos e registrados.');
      load(u.id); return;
    }

    if (act === 'cliente-arquivar' || act === 'cliente-desarquivar') {
      var arquivar = act === 'cliente-arquivar';
      var motivoArq = prompt(arquivar
        ? 'Motivo de arquivar ' + (u.full_name || 'este cliente')
          + ' (conta inativa, histórico preservado; fica no histórico):'
        : 'Motivo de desarquivar ' + (u.full_name || 'este cliente')
          + ' (reativa a conta, salvo bloqueio separado):');
      if (motivoArq === null) return;
      if (motivoArq.trim().length < 3) { MJ.toast('Escreva o motivo.'); return; }
      b.disabled = true;
      var rarq = await MJ.adminArchiveCustomer(u.id, arquivar, motivoArq.trim());
      b.disabled = false;
      if (rarq.error) { MJ.toast('Não foi possível: ' + MJ.errMsg(rarq.error)); return; }
      MJ.toast(arquivar ? 'Cliente arquivado.' : 'Cliente desarquivado.');
      load(u.id); return;
    }

    if (act === 'cliente-anonimizar') {
      var motivoAnon = prompt('Motivo de anonimizar ' + (u.full_name || 'este cliente')
        + ' (LGPD; fica no histórico, sem o dado apagado):');
      if (motivoAnon === null) return;
      if (motivoAnon.trim().length < 3) { MJ.toast('Escreva o motivo.'); return; }
      var digitadoAnon = prompt('Anonimizar apaga nome, telefone e e-mail, o contato dos pedidos '
        + 'e os chamados, e desativa a conta. Valores e histórico financeiro ficam.\n'
        + 'Confirmação forte: digite ANONIMIZAR');
      if (digitadoAnon !== 'ANONIMIZAR') {
        MJ.toast('Anonimização cancelada: confirmação não bateu.'); return;
      }
      b.disabled = true;
      var ranon = await MJ.adminAnonymizeCustomer(u.id, motivoAnon.trim(), digitadoAnon);
      b.disabled = false;
      if (ranon.error) { MJ.toast('Não anonimizou: ' + MJ.errMsg(ranon.error)); return; }
      MJ.toast('Cliente anonimizado (LGPD). O login no Auth continua desativado no perfil.');
      load(u.id); return;
    }

    if (act === 'nota') {
      var texto = document.getElementById('unNovaNota').value.trim();
      if (!texto) { MJ.toast('Escreva a nota antes de guardar.'); return; }
      b.disabled = true;
      var rn = await MJ.adminAddUserNote(u.id, texto);
      b.disabled = false;
      if (rn.error) {
        MJ.toast('Nota interna depende da migration de usuários no painel: ' + MJ.errMsg(rn.error));
        return;
      }
      MJ.toast('Nota guardada.');
      document.getElementById('unNovaNota').value = '';
      carregarNotasHistorico(u);
    }
  });

  document.getElementById('unBusca').addEventListener('input', function (e) {
    filtro.q = e.target.value; render();
  });
  document.getElementById('unFiltroNivel').addEventListener('change', function (e) {
    filtro.nivel = e.target.value; render();
  });
  document.getElementById('unFiltroStatus').addEventListener('change', function (e) {
    filtro.status = e.target.value; render();
  });

  load();
})();
