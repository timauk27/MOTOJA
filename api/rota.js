/* MotoJá — cotação por endereço: POST /api/rota {origem, destino}
   Devolve distância calculada no servidor + estimativa pela tabela.
   Não cria pedido e não grava nada. */
'use strict';

var rota = require('./_rota');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  }
  if (!rota.rateLimitOk(rota.ipDoPedido(req), 30, 60000)) {
    return res.status(429).json({ ok: false, error: 'Muitas cotações seguidas. Aguarde um minuto.' });
  }
  try {
    var corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    var r = await rota.calcularRota(corpo.origem, corpo.destino, { lat: corpo.destino_lat, lng: corpo.destino_lng });
    var est = rota.estimativaPreco(r.distance_km);
    return res.status(200).json({
      ok: true,
      distance_km: r.distance_km,
      price_total: est.price_total,
      counter_offer_required: est.counter_offer_required,
      fonte: r.fonte
    });
  } catch (e) {
    return res.status(e.status || 500).json({
      ok: false,
      error: e.publica ? e.message : 'Não foi possível calcular a distância agora.'
    });
  }
};
