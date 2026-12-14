/* Usuários e níveis — só admin (guard aqui, RLS + guard de
   perfil no banco são a trava real). Valores de role são os do
   schema: customer, driver, store_owner, admin. */
(async function () {
  var s = await MJ.guard('admin');
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email + ' (admin)';
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });

  var NIVEIS = [
    ['customer', 'Cliente'],
    ['driver', 'Motorista'],
    ['store_owner', 'Loja/empresa'],
    ['admin', 'Admin']
  ];
  var rotulo = {};
  NIVEIS.forEach(function (n) { rotulo[n[0]] = n[1]; });
  var usuarios = [];

  function adminsAtivos() {
    return usuarios.filter(function (u) { return u.role === 'admin' && u.is_active !== false; }).length;
  }

  async function load() {
    var r = await MJ.sb().from('profiles')
      .select('id,full_name,email,phone,role,is_active,created_at')
      .order('created_at', { ascending: false })
      .limit(500);
    if (r.error) { MJ.toast('Não foi possível ler usuários: ' + MJ.errMsg(r.error)); usuarios = []; }
    else usuarios = r.data || [];
    render();
  }

  function render() {
    document.getElementById('nTotal').textContent = usuarios.length;
    document.getElementById('nClientes').textContent = usuarios.filter(function (u) { return u.role === 'customer'; }).length;
    document.getElementById('nMotoristas').textContent = usuarios.filter(function (u) { return u.role === 'driver'; }).length;
    document.getElementById('nAdmins').textContent = adminsAtivos();

    var termo = document.getElementById('busca').value.trim().toLowerCase();
    var nivel = document.getElementById('filtroNivel').value;
    var lista = usuarios.filter(function (u) {
      if (nivel && u.role !== nivel) return false;
      if (!termo) return true;
      return String(u.full_name || '').toLowerCase().indexOf(termo) >= 0
        || String(u.email || '').toLowerCase().indexOf(termo) >= 0;
    });

    if (!lista.length) {
      document.getElementById('list').innerHTML =
        '<div class="card"><p><strong>Nenhum usuário encontrado.</strong></p>'
        + '<p class="small mute">Ajuste a busca ou o filtro de nível.</p></div>';
      return;
    }

    document.getElementById('list').innerHTML =
      '<table><tr><th>Usuário</th><th>Contato</th><th>Nível atual</th><th>Cadastro</th><th>Trocar nível</th></tr>'
      + lista.map(function (u) {
        var eu = u.id === s.user.id;
        var opcoes = NIVEIS.map(function (n) {
          return '<option value="' + n[0] + '"' + (u.role === n[0] ? ' selected' : '') + '>' + n[1] + '</option>';
        }).join('');
        return '<tr><td><strong>' + MJ.esc(u.full_name || 'Sem nome') + '</strong>'
          + (eu ? ' <span class="badge">você</span>' : '')
          + (u.is_active === false ? ' <span class="badge suspended">inativo</span>' : '')
          + '</td>'
          + '<td class="small">' + MJ.esc(u.email || 'sem e-mail')
          + (u.phone ? '<br>' + MJ.esc(u.phone) : '') + '</td>'
          + '<td><span class="badge' + (u.role === 'admin' ? ' approved' : '') + '">'
          + MJ.esc(rotulo[u.role] || u.role) + '</span></td>'
          + '<td class="small">' + (u.created_at ? MJ.when(u.created_at) : '—') + '</td>'
          + '<td><div class="role-change"><select data-role-for="' + MJ.esc(u.id) + '" aria-label="Novo nível de '
          + MJ.esc(u.full_name || 'usuário') + '">' + opcoes + '</select>'
          + '<button class="btn btn-sm" data-save-role="' + MJ.esc(u.id) + '">Salvar</button></div></td></tr>';
      }).join('') + '</table>';
  }

  document.getElementById('busca').addEventListener('input', render);
  document.getElementById('filtroNivel').addEventListener('change', render);

  document.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-save-role]');
    if (!b) return;
    var u = usuarios.filter(function (x) { return x.id === b.dataset.saveRole; })[0];
    var sel = document.querySelector('[data-role-for="' + b.dataset.saveRole + '"]');
    if (!u || !sel) return;
    var novo = sel.value;
    if (novo === u.role) { MJ.toast('Esse já é o nível atual.'); return; }
    if (u.id === s.user.id && novo !== 'admin') {
      MJ.toast('Você não pode rebaixar o próprio usuário e se trancar fora do admin.');
      sel.value = u.role; return;
    }
    if (u.role === 'admin' && novo !== 'admin' && adminsAtivos() <= 1) {
      MJ.toast('Não dá pra ficar sem nenhum admin. Promova outra pessoa antes.');
      sel.value = u.role; return;
    }
    var aviso = 'Trocar o nível de ' + (u.full_name || u.email || 'usuário')
      + ' de ' + (rotulo[u.role] || u.role) + ' para ' + (rotulo[novo] || novo) + '?';
    if (novo === 'admin') aviso += '\n\nAdmin vê e mexe em tudo: motoristas, entregas, financeiro e usuários.';
    if (!confirm(aviso)) { sel.value = u.role; return; }
    b.disabled = true;
    var r = await MJ.sb().from('profiles').update({ role: novo }).eq('id', u.id);
    b.disabled = false;
    if (r.error) { MJ.toast('Não foi possível trocar: ' + MJ.errMsg(r.error)); sel.value = u.role; return; }
    MJ.toast('Nível atualizado no banco.');
    load();
  });

  load();
})();
