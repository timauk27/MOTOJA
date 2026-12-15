/* MotoJá — avisa no direct do Instagram a mudança de status da
   corrida (procurando / aceitou com nome e placa / a caminho /
   concluída / cancelada). Chamado pelo pg_cron do Supabase a cada
   minuto (mesmo caminho do push), com o CRON_SECRET que já existe:
     POST /api/instagram-status   Authorization: Bearer <CRON_SECRET>
   Sem o segredo certo, 401. Nada é enviado sem INSTAGRAM_ACCESS_TOKEN. */
'use strict';

var srv = require('./_instagram-server');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  }
  var segredo = process.env.CRON_SECRET;
  var auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  var cabecalho = req.headers['x-cron-secret'];
  if (!segredo || (auth !== segredo && cabecalho !== segredo)) {
    return res.status(401).json({ ok: false, error: 'não autorizado' });
  }
  var cliente = srv.db();
  if (!cliente) {
    return res.status(503).json({ ok: false, error: 'banco indisponível' });
  }
  try {
    var r = await srv.sincronizarStatus(cliente);
    return res.status(200).json({ ok: true, pendentes: r.pendentes,
      avisados: r.avisados });
  } catch (e) {
    console.error('instagram-status:', e && e.message);
    return res.status(500).json({ ok: false, error: 'falha ao sincronizar' });
  }
};
