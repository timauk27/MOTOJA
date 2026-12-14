/* MotoJá — sugestões de endereço e localização atual, sem login:
   GET /api/enderecos?q=rua...        -> [{label, lat, lng}]
   GET /api/enderecos?lat=..&lng=..   -> {label, lat, lng}
   Não cria pedido e não grava nada. */
'use strict';

var rota = require('./_rota');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  }
  if (!rota.rateLimitOk(rota.ipDoPedido(req), 60, 60000)) {
    return res.status(429).json({ ok: false, error: 'Muitas buscas seguidas. Aguarde um minuto ou digite o endereço manualmente.' });
  }
  try {
    var q = req.query || {};
    if (q.lat != null && q.lng != null) {
      var atual = await rota.enderecoDoPonto(q.lat, q.lng);
      return res.status(200).json({ ok: true, endereco: atual });
    }
    var lista = await rota.buscarEnderecos(q.q);
    return res.status(200).json({ ok: true, enderecos: lista });
  } catch (e) {
    return res.status(e.status || 500).json({
      ok: false,
      error: e.publica ? e.message : 'Não foi possível buscar endereços agora. Digite manualmente.'
    });
  }
};
