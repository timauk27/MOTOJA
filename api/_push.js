/* MotoJá — Web Push no servidor, SEM dependência nova (só Node crypto).
   Implementa:
   - VAPID (RFC 8292): JWT ES256 assinado com a chave privada P-256.
   - Criptografia do payload aes128gcm (RFC 8291 + RFC 8188):
     ECDH P-256 efêmero + HKDF-SHA256 + AES-128-GCM, um registro só
     (payload de push é pequeno; teto imposto abaixo).
   Chaves vêm SÓ de variáveis de ambiente (VAPID_PUBLIC_KEY,
   VAPID_PRIVATE_KEY, VAPID_SUBJECT) — nenhuma chave é gerada, gravada
   ou logada aqui. Sem env válida, configFromEnv() devolve null e quem
   chama responde 503 sem quebrar nada.
   Formato das chaves (padrão web-push): base64url; pública = ponto
   não comprimido de 65 bytes (0x04||x||y); privada = escalar de 32 bytes. */
'use strict';

var crypto = require('crypto');

var RS = 4096;                 // tamanho do registro aes128gcm (RFC 8188)
var MAX_PAYLOAD = RS - 17;     // registro = payload + delimitador(1) + tag(16)
var VAPID_EXP_SEG = 12 * 60 * 60; // RFC 8292: exp no máximo 24h

function b64url(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(texto) {
  if (typeof texto !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(texto)) return null;
  var limpo = texto.replace(/=+$/, '');
  if (limpo.length % 4 === 1) return null;
  try {
    var buf = Buffer.from(limpo.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    /* Re-codifica e compara: rejeita base64url "frouxo" (bits sobrando). */
    if (b64url(buf) !== limpo) return null;
    return buf;
  } catch (e) { return null; }
}

function pontoPublicoValido(buf) {
  return Buffer.isBuffer(buf) && buf.length === 65 && buf[0] === 0x04;
}

/* Monta KeyObjects a partir do par base64url. Devolve null se inválido
   (nunca lança com material de chave na mensagem). */
function chavesVapid(publicKeyB64, privateKeyB64) {
  var pub = b64urlDecode(publicKeyB64);
  var priv = b64urlDecode(privateKeyB64);
  if (!pontoPublicoValido(pub) || !priv || priv.length !== 32) return null;
  var jwkBase = {
    kty: 'EC', crv: 'P-256',
    x: b64url(pub.subarray(1, 33)),
    y: b64url(pub.subarray(33, 65))
  };
  try {
    var publica = crypto.createPublicKey({ key: jwkBase, format: 'jwk' });
    var privada = crypto.createPrivateKey({
      key: Object.assign({}, jwkBase, { d: b64url(priv) }), format: 'jwk'
    });
    /* Confere que o par combina: assina e verifica uma amostra. */
    var amostra = Buffer.from('motoja-vapid-check');
    var assinatura = crypto.sign('sha256', amostra,
      { key: privada, dsaEncoding: 'ieee-p1363' });
    if (!crypto.verify('sha256', amostra,
      { key: publica, dsaEncoding: 'ieee-p1363' }, assinatura)) return null;
    return { publica: publica, privada: privada, publicKeyB64: b64url(pub) };
  } catch (e) { return null; }
}

function subjectValido(subject) {
  if (typeof subject !== 'string' || subject.length > 200) return false;
  if (/^mailto:[^@\s]+@[^@\s]+$/.test(subject)) return true;
  try {
    var u = new URL(subject);
    return u.protocol === 'https:' && !!u.hostname;
  } catch (e) { return false; }
}

/* Lê a configuração do ambiente. null = push não configurado (503).
   Não loga valor nenhum de chave. */
function configFromEnv(env) {
  env = env || process.env;
  var subject = env.VAPID_SUBJECT || 'https://motoja.eaclique.com.br';
  if (!subjectValido(subject)) return null;
  var chaves = chavesVapid(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  if (!chaves) return null;
  return {
    publicKeyB64: chaves.publicKeyB64,
    privada: chaves.privada,
    publica: chaves.publica,
    subject: subject
  };
}

/* Só a chave pública (para o navegador assinar). null se ausente/inválida. */
function publicKeyFromEnv(env) {
  env = env || process.env;
  var pub = b64urlDecode(env.VAPID_PUBLIC_KEY || '');
  return pontoPublicoValido(pub) ? b64url(pub) : null;
}

/* JWT VAPID (RFC 8292 §2): aud = origem do endpoint de push. */
function criarJwtVapid(config, endpoint, agoraSeg) {
  var aud = new URL(endpoint).origin;
  var agora = typeof agoraSeg === 'number' ? agoraSeg : Math.floor(Date.now() / 1000);
  var header = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  var claims = b64url(Buffer.from(JSON.stringify({
    aud: aud, exp: agora + VAPID_EXP_SEG, sub: config.subject
  })));
  var dados = header + '.' + claims;
  var assinatura = crypto.sign('sha256', Buffer.from(dados),
    { key: config.privada, dsaEncoding: 'ieee-p1363' });
  return dados + '.' + b64url(assinatura);
}

/* HKDF-Extract/Expand (RFC 5869) com SHA-256, do jeito que o RFC 8291 usa. */
function hkdfExtract(salt, ikm) {
  return crypto.createHmac('sha256', salt).update(ikm).digest();
}
function hkdfExpand(prk, info, tamanho) {
  var saida = Buffer.alloc(0);
  var bloco = Buffer.alloc(0);
  var contador = 1;
  while (saida.length < tamanho) {
    bloco = crypto.createHmac('sha256', prk)
      .update(Buffer.concat([bloco, info, Buffer.from([contador])])).digest();
    saida = Buffer.concat([saida, bloco]);
    contador += 1;
  }
  return saida.subarray(0, tamanho);
}

/* Deriva CEK/NONCE (RFC 8291 §3.3-3.4). Exportado p/ teste de roundtrip. */
function derivarChaves(uaPublic, authSecret, asPublic, ecdhSecret, salt) {
  var prkKey = hkdfExtract(authSecret, ecdhSecret);
  var keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic
  ]);
  var ikm = hkdfExpand(prkKey, keyInfo, 32);
  var prk = hkdfExtract(salt, ikm);
  var cek = hkdfExpand(prk, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  var nonce = hkdfExpand(prk, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);
  return { cek: cek, nonce: nonce };
}

/* Criptografa o payload para uma assinatura {p256dh, auth} (base64url).
   opts.salt/opts.ephemeral existem só para teste determinístico. */
function criptografarPayload(payload, p256dhB64, authB64, opts) {
  opts = opts || {};
  var uaPublic = b64urlDecode(p256dhB64);
  var authSecret = b64urlDecode(authB64);
  if (!pontoPublicoValido(uaPublic)) throw new Error('p256dh inválido');
  if (!authSecret || authSecret.length < 16) throw new Error('auth inválido');
  var texto = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  if (texto.length > MAX_PAYLOAD) throw new Error('payload de push grande demais');

  var ecdh = opts.ephemeral || crypto.createECDH('prime256v1');
  if (!opts.ephemeral) ecdh.generateKeys();
  var asPublic = ecdh.getPublicKey(null, 'uncompressed');
  var ecdhSecret = ecdh.computeSecret(uaPublic);
  var salt = opts.salt || crypto.randomBytes(16);
  var chaves = derivarChaves(uaPublic, authSecret, asPublic, ecdhSecret, salt);

  /* Registro único: payload || 0x02 (delimitador de último registro). */
  var registro = Buffer.concat([texto, Buffer.from([0x02])]);
  var cipher = crypto.createCipheriv('aes-128-gcm', chaves.cek, chaves.nonce);
  var cifrado = Buffer.concat([cipher.update(registro), cipher.final()]);
  var tag = cipher.getAuthTag();

  var cabecalho = Buffer.alloc(16 + 4 + 1);
  salt.copy(cabecalho, 0);
  cabecalho.writeUInt32BE(RS, 16);
  cabecalho[20] = asPublic.length; // keyid = chave pública efêmera (65)
  return Buffer.concat([cabecalho, asPublic, cifrado, tag]);
}

/* Descriptografa (lado do aparelho). Existe para o teste de roundtrip
   provar a criptografia sem depender de um navegador real. */
function descriptografarPayload(corpo, uaPrivateKey, authB64) {
  var authSecret = b64urlDecode(authB64);
  if (!authSecret || authSecret.length < 16) throw new Error('auth inválido');
  if (!Buffer.isBuffer(corpo) || corpo.length < 21 + 65 + 16) {
    throw new Error('corpo aes128gcm curto demais');
  }
  var salt = corpo.subarray(0, 16);
  var rs = corpo.readUInt32BE(16);
  var idlen = corpo[20];
  var asPublic = corpo.subarray(21, 21 + idlen);
  if (!pontoPublicoValido(asPublic)) throw new Error('keyid inválido');
  var cifradoETag = corpo.subarray(21 + idlen);
  if (cifradoETag.length > rs) throw new Error('registro maior que rs');

  var ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivateKey);
  var uaPublic = ecdh.getPublicKey(null, 'uncompressed');
  var ecdhSecret = ecdh.computeSecret(asPublic);
  var chaves = derivarChaves(uaPublic, authSecret, asPublic, ecdhSecret, salt);

  var tag = cifradoETag.subarray(cifradoETag.length - 16);
  var cifrado = cifradoETag.subarray(0, cifradoETag.length - 16);
  var decipher = crypto.createDecipheriv('aes-128-gcm', chaves.cek, chaves.nonce);
  decipher.setAuthTag(tag);
  var registro = Buffer.concat([decipher.update(cifrado), decipher.final()]);
  /* Remove padding (zeros) e o delimitador final 0x02. */
  var fim = registro.length;
  while (fim > 0 && registro[fim - 1] === 0x00) fim -= 1;
  if (fim === 0 || registro[fim - 1] !== 0x02) throw new Error('delimitador inválido');
  return registro.subarray(0, fim - 1);
}

/* Valida uma assinatura vinda do navegador. Devolve forma normalizada
   ou null. user_id NUNCA vem daqui — sai do JWT de quem chama. */
function validarAssinatura(entrada) {
  if (!entrada || typeof entrada !== 'object') return null;
  var endpoint = entrada.endpoint;
  var keys = entrada.keys || {};
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return null;
  var url;
  try { url = new URL(endpoint); } catch (e) { return null; }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
  var p256dh = b64urlDecode(keys.p256dh || '');
  var auth = b64urlDecode(keys.auth || '');
  if (!pontoPublicoValido(p256dh)) return null;
  if (!auth || auth.length < 16 || auth.length > 64) return null;
  return { endpoint: endpoint, p256dh: b64url(p256dh), auth: b64url(auth) };
}

/* Envia um push. Devolve {status, ok, gone} — gone (404/410) = assinatura
   morta, quem chama apaga do banco. Nunca loga endpoint nem chaves. */
async function enviarPush(config, assinatura, payload, opts) {
  opts = opts || {};
  var corpo = criptografarPayload(
    typeof payload === 'string' ? payload : JSON.stringify(payload),
    assinatura.p256dh, assinatura.auth);
  var jwt = criarJwtVapid(config, assinatura.endpoint);
  var headers = {
    Authorization: 'vapid t=' + jwt + ', k=' + config.publicKeyB64,
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(corpo.length),
    TTL: String(Math.max(0, Math.min(2419200, Math.floor(opts.ttl == null ? 60 : opts.ttl)))),
    Urgency: ['very-low', 'low', 'normal', 'high'].indexOf(opts.urgency) !== -1
      ? opts.urgency : 'normal'
  };
  if (typeof opts.topic === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(opts.topic)) {
    headers.Topic = opts.topic;
  }
  var fetchImpl = opts.fetchImpl || fetch;
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, opts.timeoutMs || 8000);
  try {
    var r = await fetchImpl(assinatura.endpoint, {
      method: 'POST', headers: headers, body: corpo, signal: ctrl.signal
    });
    return { status: r.status, ok: r.status >= 200 && r.status < 300,
      gone: r.status === 404 || r.status === 410 };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  b64url: b64url,
  b64urlDecode: b64urlDecode,
  configFromEnv: configFromEnv,
  publicKeyFromEnv: publicKeyFromEnv,
  criarJwtVapid: criarJwtVapid,
  criptografarPayload: criptografarPayload,
  descriptografarPayload: descriptografarPayload,
  validarAssinatura: validarAssinatura,
  enviarPush: enviarPush,
  MAX_PAYLOAD: MAX_PAYLOAD,
  _internals: { hkdfExtract: hkdfExtract, hkdfExpand: hkdfExpand, derivarChaves: derivarChaves }
};
