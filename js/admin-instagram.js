/* Instagram @motojaapp: conversas do direct e fila de humano.
   Permissão: área 'ocorrencias' na tela; servidor usa
   admin_can('suporte') nas policies de instagram_conversations. */
(async function () {
  var s = await MJ.guardAdmin('ocorrencias');
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) {
    e.preventDefault(); MJ.logout();
  });
  var podeMexer = MJ.canAdmin(s, 'ocorrencias', 'mexer');
  var conversas = [], mensagens = {};

  var ESTADO = {
    inicio: ['Começando', 'pending'], origem: ['Pedindo origem', 'pending'],
    destino: ['Pedindo destino', 'pending'],
    referencia: ['Pedindo referência', 'pending'],
    nome: ['Pedindo nome', 'pending'], telefone: ['Pedindo telefone', 'pending'],
    aguardando_gps: ['Aguardando GPS no link', 'transit'],
    confirmacao: ['Confirmando preço', 'transit'],
    buscando: ['Procurando motorista', 'transit'],
    humano: ['Esperando humano', 'blocked'],
    aguardando_autorizacao: ['Aguardando autorização', 'pending'],
    encerrada: ['Encerrada', 'approved']
  };

  function normaliza(t) {
    return String(t || '').toLowerCase().normalize('NFD')
      .replace(/[̀-ͯ]/g, '');
  }

  function render() {
    document.getElementById('nConversas').textContent = conversas.length;
    document.getElementById('nHumano').textContent =
      conversas.filter(function (c) { return c.humano; }).length;
    document.getElementById('nAguardando').textContent =
      conversas.filter(function (c) {
        return c.estado === 'aguardando_autorizacao';
      }).length;
    document.getElementById('nCorrida').textContent =
      conversas.filter(function (c) { return c.ride_id; }).length;

    var q = normaliza(document.getElementById('busca').value);
    var fila = document.getElementById('filtroFila').value;
    var lista = conversas.filter(function (c) {
      var d = c.dados || {};
      if (fila === 'humano' && !c.humano) return false;
      if (fila === 'ativas' && (c.humano || c.estado === 'encerrada')) return false;
      if (fila && fila !== 'humano' && fila !== 'ativas' &&
          c.estado !== fila) return false;
      if (q && normaliza([d.nome, d.telefone, d.origem, d.destino,
          c.username, c.igsid].join(' ')).indexOf(q) === -1) return false;
      return true;
    });

    document.getElementById('list').innerHTML = lista.length
      ? lista.map(function (c) {
        var d = c.dados || {};
        var rot = ESTADO[c.estado] || [c.estado, 'pending'];
        var historico = (mensagens[c.id] || []).map(function (m) {
          return '<p class="small"><strong>' +
            (m.direction === 'in' ? 'Cliente' : 'MotoJá') + ':</strong> ' +
            MJ.esc(m.body) + ' <span class="mute">' + MJ.when(m.created_at) +
            '</span></p>';
        }).join('');
        return '<div class="card"><p><strong>' +
          MJ.esc(d.nome || c.username || 'Cliente do Instagram') + '</strong> ' +
          '<span class="badge ' + rot[1] + '">' + MJ.esc(rot[0]) + '</span>' +
          (c.humano ? ' <span class="badge blocked">automação pausada</span>' : '') +
          ' <span class="small mute">última mensagem ' + MJ.when(c.last_message_at) +
          '</span></p>' +
          (d.origem ? '<p class="small">📍 ' + MJ.esc(d.origem) +
            ' → 🏁 ' + MJ.esc(d.destino || '—') +
            (d.referencia ? ' · referência: ' + MJ.esc(d.referencia) : '') +
            (d.telefone ? ' · 📱 ' + MJ.esc(d.telefone) : '') + '</p>' : '') +
          (c.ride_id ? '<p class="small">Corrida <a href="entregas.html?pedido=' +
            MJ.esc(c.ride_id) + '">' + MJ.esc(MJ.shortId(c.ride_id)) +
            '</a></p>' : '') +
          (historico ? '<details><summary class="small">Ver conversa</summary>' +
            historico + '</details>' : '') +
          (podeMexer
            ? '<div class="ag-acoes">' +
              (c.humano
                ? '<button type="button" class="btn btn-sm" data-acao="retomar:' +
                  MJ.esc(c.id) + '">Retomar automação</button>'
                : '<button type="button" class="btn btn-line btn-sm" data-acao="humano:' +
                  MJ.esc(c.id) + '">Assumir conversa</button>') +
              (c.estado !== 'encerrada'
                ? '<button type="button" class="btn btn-line btn-sm" data-acao="encerrar:' +
                  MJ.esc(c.id) + '">Encerrar</button>' : '') +
              '</div>'
            : '') +
          '</div>';
      }).join('')
      : '<div class="card"><p><strong>Nenhuma conversa nesta fila.</strong></p>' +
        '<p class="small mute">Quando alguém chamar no direct do @motojaapp, ' +
        'a conversa aparece aqui.</p></div>';
  }

  ['busca', 'filtroFila'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', render);
    document.getElementById(id).addEventListener('change', render);
  });
  document.getElementById('btnAtualizar').addEventListener('click', load);

  document.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-acao]');
    if (!b) return;
    var partes = b.dataset.acao.split(':');
    var patch = partes[0] === 'retomar'
      ? { humano: false, estado: 'inicio', dados: {}, updated_at: new Date().toISOString() }
      : partes[0] === 'humano'
        ? { humano: true, estado: 'humano', updated_at: new Date().toISOString() }
        : { humano: false, estado: 'encerrada', updated_at: new Date().toISOString() };
    var r = await MJ.sb().from('instagram_conversations')
      .update(patch).eq('id', partes[1]);
    if (r.error) { MJ.toast('Não atualizou: ' + MJ.errMsg(r.error)); return; }
    MJ.toast('Conversa atualizada.');
    load();
  });

  async function load() {
    var r = await MJ.sb().from('instagram_conversations')
      .select('*').order('updated_at', { ascending: false }).limit(200);
    conversas = r.data || [];
    document.getElementById('avisoMigration').innerHTML = r.error
      ? '<div class="ag-pausado">Não foi possível ler as conversas: ' +
        MJ.esc(MJ.errMsg(r.error)) + '<br>Se a tabela ainda não existe, rode ' +
        '<strong>migration-instagram-mototaxi-2026-12-15.sql</strong> no ' +
        'SQL Editor do Supabase.</div>'
      : '';
    mensagens = {};
    if (conversas.length) {
      var rm = await MJ.sb().from('instagram_messages')
        .select('conversation_id,direction,body,created_at')
        .in('conversation_id', conversas.map(function (c) { return c.id; }))
        .order('created_at', { ascending: true }).limit(1000);
      (rm.data || []).forEach(function (m) {
        (mensagens[m.conversation_id] = mensagens[m.conversation_id] || [])
          .push(m);
      });
    }
    render();
  }
  load();
  setInterval(load, 30000);
})();
