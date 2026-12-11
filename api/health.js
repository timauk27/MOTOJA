/* MotoJá — health check serverless (Vercel Functions).
   Não lê banco, não devolve segredo nem valor de variável de ambiente.
   Serve para confirmar que a parte dinâmica da Vercel está no ar e
   para monitoramento externo simples: GET /api/health */
'use strict';

module.exports = function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  return res.status(200).json({
    ok: true,
    service: 'motoja',
    check: 'health',
    environment: process.env.VERCEL_ENV || 'local',
    region: process.env.VERCEL_REGION || null,
    timestamp: new Date().toISOString()
  });
};
