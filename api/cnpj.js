/* MotoJá — consulta pública de CNPJ pra adiantar o cadastro da empresa:
   GET /api/cnpj?cnpj=00000000000000
   Fonte: BrasilAPI (base pública da Receita Federal). Não grava nada,
   não cria loja. Serve de reserva quando o CNPJ não está no
   pré-cadastro da cidade (store_pre_registrations). */
'use strict';

var rota = require('./_rota');

function limpa(v, max) {
  var s = String(v == null ? '' : v).trim();
  return s ? s.slice(0, max || 200) : null;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  }
  if (!rota.rateLimitOk(rota.ipDoPedido(req), 30, 60000)) {
    return res.status(429).json({ ok: false, error: 'Muitas consultas seguidas. Aguarde um minuto ou digite os dados manualmente.' });
  }
  var cnpj = String((req.query || {}).cnpj || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  if (!/^[0-9A-Z]{14}$/.test(cnpj)) {
    return res.status(400).json({ ok: false, error: 'CNPJ inválido (14 caracteres).' });
  }
  try {
    var r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + cnpj, {
      headers: { accept: 'application/json' }
    });
    if (r.status === 404) {
      return res.status(404).json({ ok: false, error: 'CNPJ não encontrado na base pública da Receita.' });
    }
    if (!r.ok) throw new Error('brasilapi ' + r.status);
    var d = await r.json();
    var endereco = [limpa(d.descricao_tipo_de_logradouro, 40), limpa(d.logradouro, 120),
      limpa(d.numero, 20), limpa(d.complemento, 80)].filter(Boolean).join(' ');
    return res.status(200).json({
      ok: true,
      fonte: 'Receita Federal via BrasilAPI',
      empresa: {
        cnpj: cnpj,
        legal_name: limpa(d.razao_social, 160),
        trade_name: limpa(d.nome_fantasia, 160),
        cnae_primary: d.cnae_fiscal ? String(d.cnae_fiscal) : null,
        cnae_description: limpa(d.cnae_fiscal_descricao, 200),
        address: endereco || null,
        district: limpa(d.bairro, 80),
        cep: limpa(d.cep, 12),
        city: limpa(d.municipio, 80),
        state: limpa(d.uf, 2),
        phone: limpa(d.ddd_telefone_1, 20),
        email: limpa(d.email, 160),
        registration_status_label: limpa(d.descricao_situacao_cadastral, 40)
      }
    });
  } catch (e) {
    return res.status(502).json({
      ok: false,
      error: 'Não foi possível consultar a base da Receita agora. Digite os dados manualmente.'
    });
  }
};
