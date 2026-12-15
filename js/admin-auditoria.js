/* Admin — Auditoria: registro geral (audit_log). Só admin total;
   RLS no banco é a trava. Tela só lê/exporta, nunca edita log. */
(function () {
  var registros = [], atores = {};
  function normaliza(s) {
    return String(s || '').toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
  function motivo(r) {
    var d = r.new_data || {};
    return d.motivo || d.reason || d.motivo_recusa || '';
  }
  function filtrados() {
    var q = normaliza(document.getElementById('busca').value);
    var fa = document.getElementById('filtroAcao').value;
    var ft = document.getElementById('filtroTabela').value;
    return registros.filter(function (r) {
      if (fa && r.action !== fa) return false;
      if (ft && r.table_name !== ft) return false;
      if (q && normaliza([r.action, r.table_name, atores[r.actor_id],
        motivo(r), r.record_id].join(' ')).indexOf(q) === -1) return false;
      return true;
    });
  }
  function opcoes(id, valores) {
    var sel = document.getElementById(id), atual = sel.value;
    sel.innerHTML = '<option value="">Todas</option>' + valores.sort()
      .map(function (v) {
        return '<option value="' + MJ.esc(v) + '">' + MJ.esc(v) + '</option>';
      }).join('');
    sel.value = atual;
  }
  function render() {
    var lista = filtrados();
    document.getElementById('lista').innerHTML = lista.length
      ? lista.slice(0, 200).map(function (r) {
          var det = JSON.stringify({ antes: r.old_data, depois: r.new_data }, null, 1);
          return '<div class="card"><p><strong>' + MJ.esc(r.action) + '</strong> '
            + '<span class="badge">' + MJ.esc(r.table_name) + '</span><br>'
            + '<span class="small mute">' + MJ.when(r.created_at)
            + ' · por ' + MJ.esc(atores[r.actor_id] || 'sistema')
            + (r.record_id ? ' · registro ' + MJ.esc(MJ.shortId(r.record_id)) : '')
            + (motivo(r) ? ' · motivo: ' + MJ.esc(motivo(r)) : '')
            + '</span></p><details><summary class="small">Antes / depois</summary>'
            + '<pre class="small" style="white-space:pre-wrap;word-break:break-word">'
            + MJ.esc(det.slice(0, 4000)) + '</pre></details></div>';
        }).join('')
      : '<div class="card"><p><strong>Nenhum registro neste filtro.</strong></p></div>';
  }
  document.getElementById('btnCsv').addEventListener('click', function () {
    var linhas = [['quando', 'acao', 'tabela', 'registro', 'ator', 'motivo']];
    filtrados().forEach(function (r) {
      linhas.push([r.created_at, r.action, r.table_name, r.record_id || '',
        atores[r.actor_id] || 'sistema', motivo(r)]);
    });
    var csv = linhas.map(function (l) {
      return l.map(function (c) {
        return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"';
      }).join(';');
    }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv],
      { type: 'text/csv;charset=utf-8' }));
    a.download = 'auditoria-motoja.csv'; a.click();
    URL.revokeObjectURL(a.href);
  });
  ['busca', 'filtroAcao', 'filtroTabela'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', render);
    document.getElementById(id).addEventListener('change', render);
  });
  MJ.guardAdmin('usuarios').then(async function (s) {
    if (!s) return;
    if (!s.adminTotal) {
      document.getElementById('aviso').innerHTML =
        '<div class="ag-pausado">Auditoria geral é só do admin total.</div>';
      return;
    }
    var rs = await Promise.all([
      MJ.sb().from('audit_log')
        .select('id,actor_id,action,table_name,record_id,old_data,new_data,created_at')
        .order('created_at', { ascending: false }).limit(500),
      MJ.sb().from('profiles').select('id,full_name,email').limit(1000)
    ]);
    if (rs[0].error) {
      document.getElementById('aviso').innerHTML =
        '<div class="ag-pausado">Não foi possível ler a auditoria: '
        + MJ.esc(MJ.errMsg(rs[0].error)) + '</div>';
      return;
    }
    registros = rs[0].data || [];
    (rs[1].data || []).forEach(function (p) {
      atores[p.id] = p.full_name || p.email;
    });
    var hoje = new Date().toDateString();
    document.getElementById('nTotal').textContent = registros.length;
    document.getElementById('nHoje').textContent = registros.filter(function (r) {
      return new Date(r.created_at).toDateString() === hoje;
    }).length;
    document.getElementById('nAtores').textContent =
      new Set(registros.map(function (r) { return r.actor_id; })).size;
    document.getElementById('nAcoes').textContent =
      new Set(registros.map(function (r) { return r.action; })).size;
    opcoes('filtroAcao',
      Array.from(new Set(registros.map(function (r) { return r.action; }))));
    opcoes('filtroTabela',
      Array.from(new Set(registros.map(function (r) { return r.table_name; }))));
    render();
  });
})();
