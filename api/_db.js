/* MotoJá — conexão direta com o Postgres (Supabase), compartilhada.
   BUG 2026-12-16: a URL da Vercel traz sslmode=require; nas versões
   novas do pg, 'require' vira verify-full e atropela o ssl explícito,
   derrubando a conexão com "self-signed certificate in certificate
   chain" (pedido do cliente falhava com erro genérico).
   Correção: remover sslmode/uselibpqcompat da URL e mandar no ssl
   aqui — com SUPABASE_DB_CA valida de verdade; sem ela, mantém
   rejectUnauthorized:false (CA do Supabase fora da store do Node). */
'use strict';

function limpaUrl(url) {
  try {
    var u = new URL(url);
    u.searchParams.delete('sslmode');
    u.searchParams.delete('uselibpqcompat');
    u.searchParams.delete('sslcert');
    u.searchParams.delete('sslkey');
    u.searchParams.delete('sslrootcert');
    return u.toString();
  } catch (e) {
    return url;
  }
}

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
  pool = new PgPool({
    connectionString: limpaUrl(url),
    ssl: ssl,
    max: 2,
    connectionTimeoutMillis: 8000
  });
  return pool;
}

module.exports = { db: db, limpaUrl: limpaUrl };
