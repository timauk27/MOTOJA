/* MotoJá — lead de expansão: "Quer levar o MotoJá pra sua cidade?"
   POST /api/expansao (rewrite p/ api/monitor.js: limite de 12 funções do Hobby) {nome, telefone, cidade, site (honeypot)}
   Valida nome/telefone BR/cidade, limita frequência por IP e grava
   em public.expansion_leads via pg. Sem tabela (migration ainda não
   rodada), registra log estruturado e responde 202 stored:false —
   o lead não se perde, fica no log da Vercel até a migration rodar.
   Ninguém é contatado automaticamente a partir daqui. */
'use strict';

var crypto = require('crypto');
var rota = require('./_rota');

var MAX_CORPO = 2048;

var pool = null;
function db() {
  if (pool) return pool;
  var url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
  if (!url) return null;
  var PgPool = require('pg').Pool;
  var ssl = /localhost|127\.0\.0\.1/.test(url) ? false
    : process.env.SUPABASE_DB_CA
      ? { ca: process.env.SUPABASE_DB_CA, rejectUnauthorized: true }
      : { rejectUnauthorized: false };
  pool = new PgPool({ connectionString: url, ssl: ssl, max: 2, connectionTimeoutMillis: 8000 });
  return pool;
}

function hashIp(ip, agora) {
  var dia = (agora || new Date()).toISOString().slice(0, 10);
  return crypto.createHash('sha256')
    .update('motoja-expansao|' + dia + '|' + ip).digest('hex');
}

/* Telefone BR: 10 ou 11 dígitos com DDD válido; celular de 11
   dígitos começa com 9 depois do DDD. Devolve só dígitos ou null. */
function telefoneValido(valor) {
  if (typeof valor !== 'string') return null;
  var d = valor.replace(/\D/g, '');
  if (d.length === 13 && d.slice(0, 2) === '55') d = d.slice(2);
  if (d.length === 12 && d.slice(0, 2) === '55') d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  var ddd = Number(d.slice(0, 2));
  if (!(ddd >= 11 && ddd <= 99)) return null;
  if (d.length === 11 && d.charAt(2) !== '9') return null;
  if (/^(\d)\1+$/.test(d)) return null;
  return d;
}

function textoValido(valor, min, max) {
  if (typeof valor !== 'string') return null;
  var limpo = valor.replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (limpo.length < min || limpo.length > max) return null;
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(limpo)) return null;
  return limpo;
}

/* Valida e normaliza. {erro} = recusar com mensagem pro usuário. */
function validar(corpo) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) {
    return { erro: 'Dados inválidos. Confira e tente de novo.' };
  }
  /* Honeypot: campo escondido que só robô preenche. */
  if (typeof corpo.site === 'string' && corpo.site.trim()) {
    return { robo: true };
  }
  var nome = textoValido(corpo.nome, 2, 80);
  if (!nome) return { erro: 'Escreva seu nome pra gente saber com quem falar.' };
  var telefone = telefoneValido(corpo.telefone);
  if (!telefone) {
    return { erro: 'Confira o telefone: DDD + número, ex.: (31) 99999-9999.' };
  }
  var cidade = textoValido(corpo.cidade, 2, 80);
  if (!cidade) return { erro: 'Escreva a cidade pra onde você quer levar o MotoJá.' };
  return { nome: nome, telefone: telefone, cidade: cidade };
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'metodo_nao_permitido' });
  }
  var ip = rota.ipDoPedido(req);
  if (!rota.rateLimitOk('expansao|' + ip, 5, 600000)) {
    return res.status(429).json({ ok: false,
      error: 'Muitas tentativas seguidas. Espera um pouquinho e tenta de novo.' });
  }
  var bruto = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (bruto.length > MAX_CORPO) {
    return res.status(413).json({ ok: false, error: 'Dados grandes demais.' });
  }
  var corpo;
  try { corpo = JSON.parse(bruto || '{}'); } catch (e) {
    return res.status(400).json({ ok: false, error: 'Dados inválidos.' });
  }
  var dado = validar(corpo);
  if (dado.robo) return res.status(202).json({ ok: true, stored: false });
  if (dado.erro) return res.status(400).json({ ok: false, error: dado.erro });

  var ipHash = hashIp(ip);
  var cliente = db();
  if (cliente) {
    try {
      var r = await cliente.query(
        'insert into public.expansion_leads (nome, telefone, cidade, ip_hash) ' +
        'values ($1,$2,$3,$4) ' +
        'on conflict (telefone, lower(cidade)) do update ' +
        'set nome = excluded.nome, updated_at = now() ' +
        'returning id',
        [dado.nome, dado.telefone, dado.cidade, ipHash]);
      return res.status(201).json({ ok: true, stored: true, id: r.rows[0].id });
    } catch (e) {
      if (e.code !== '42P01' && e.code !== '42703') {
        console.error('expansao:', e && e.message);
      }
      /* Tabela ainda não existe (migration pendente): cai no log. */
    }
  }
  console.log(JSON.stringify({ tipo: 'mj_expansao_lead', ip_hash: ipHash,
    nome: dado.nome, telefone: dado.telefone, cidade: dado.cidade }));
  return res.status(202).json({ ok: true, stored: false });
}

module.exports = handler;
module.exports._internals = {
  validar: validar, telefoneValido: telefoneValido,
  textoValido: textoValido, hashIp: hashIp
};
