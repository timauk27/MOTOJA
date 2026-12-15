/* Expansão: leads de "quer levar o MotoJá pra sua cidade?"
   (chip da home). Permissão: área 'ocorrencias' na tela;
   servidor usa admin_can('suporte'). Contato manual, um por um. */
(async function () {
  var s = await MJ.guardAdmin('ocorrencias');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) {
    e.preventDefault(); MJ.logout();
  });
  var podeMexer = MJ.canAdmin(s, 'ocorrencias', 'mexer');
  var leads = [];
  var ST = { novo: ['Novo', 'pending'], conversando: ['Conversando', 'transit'],
    arquivado: ['Arquivado', 'blocked'] };

  function normaliza(t) {
    return String(t || '').toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
  function foneFmt(d) {
    d = String(d || '');
    if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
    if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
    return d;
  }

  function render() {
    var busca = normaliza(document.getElementById('busca').value);
    var filtro = document.getElementById('filtroStatus').value;
    document.getElementById('nTotal').textContent = leads.length;
    document.getElementById('nNovos').textContent =
      leads.filter(function (l) { return l.status === 'novo'; }).length;
    document.getElementById('nConversando').textContent =
      leads.filter(function (l) { return l.status === 'conversando'; }).length;
    document.getElementById('nCidades').textContent =
      new Set(leads.map(function (l) { return normaliza(l.cidade); })).size;

    var visiveis = leads.filter(function (l) {
      if (filtro && l.status !== filtro) return false;
      if (!busca) return true;
      return normaliza(l.nome + ' ' + l.telefone + ' ' + l.cidade)
        .indexOf(busca) !== -1;
    });
    var box = document.getElementById('list');
    if (!visiveis.length) {
      box.innerHTML = '<div class="card"><p class="mute">Nenhum lead aqui ainda. '
        + 'Quem clicar no chip da cidade na home e deixar contato aparece nesta lista.</p></div>';
      return;
    }
    box.innerHTML = visiveis.map(function (l) {
      var st = ST[l.status] || [l.status, 'pending'];
      var zap = 'https://wa.me/55' + String(l.telefone).replace(/\D/g, '');
      var acoes = '<a class="btn btn-line btn-sm" href="' + zap
        + '" target="_blank" rel="noopener">Chamar no Zap</a>';
      if (podeMexer && l.status !== 'conversando') {
        acoes += ' <button type="button" class="btn btn-line btn-sm" data-status="conversando" data-id="'
          + MJ.esc(l.id) + '">Conversando</button>';
      }
      if (podeMexer && l.status !== 'arquivado') {
        acoes += ' <button type="button" class="btn btn-line btn-sm" data-status="arquivado" data-id="'
          + MJ.esc(l.id) + '">Arquivar</button>';
      }
      if (podeMexer && l.status === 'arquivado') {
        acoes += ' <button type="button" class="btn btn-line btn-sm" data-status="novo" data-id="'
          + MJ.esc(l.id) + '">Reabrir</button>';
      }
      return '<div class="card"><p><strong>' + MJ.esc(l.nome) + '</strong> '
        + '<span class="badge ' + st[1] + '">' + st[0] + '</span></p>'
        + '<p class="mute">Quer o MotoJá em <strong>' + MJ.esc(l.cidade)
        + '</strong> · ' + MJ.esc(foneFmt(l.telefone)) + ' · '
        + MJ.when(l.created_at) + '</p>'
        + '<div class="ag-acoes">' + acoes + '</div></div>';
    }).join('');

    box.querySelectorAll('[data-status]').forEach(function (b) {
      b.addEventListener('click', async function () {
        b.disabled = true;
        var r = await MJ.sb().from('expansion_leads')
          .update({ status: b.dataset.status, updated_at: new Date().toISOString() })
          .eq('id', b.dataset.id);
        if (r.error) { MJ.toast(MJ.errMsg(r.error)); b.disabled = false; return; }
        MJ.toast('Lead atualizado.');
        carregar();
      });
    });
  }

  async function carregar() {
    var r = await MJ.sb().from('expansion_leads')
      .select('id,nome,telefone,cidade,status,created_at')
      .order('created_at', { ascending: false }).limit(500);
    if (r.error) {
      document.getElementById('avisoMigration').innerHTML =
        '<div class="card"><p><strong>Falta rodar a migration.</strong> '
        + 'Rode <code>supabase/migration-expansao-cidades-2026-12-15.sql</code> '
        + 'no SQL Editor do Supabase. Até lá, os leads ficam no log da Vercel '
        + '(<code>mj_expansao_lead</code>).</p></div>';
      leads = [];
    } else {
      document.getElementById('avisoMigration').innerHTML = '';
      leads = r.data || [];
    }
    render();
  }

  document.getElementById('busca').addEventListener('input', render);
  document.getElementById('filtroStatus').addEventListener('change', render);
  document.getElementById('btnAtualizar').addEventListener('click', carregar);
  carregar();
})();
