/* MotoJá — rota no servidor (geocodificação + distância).
   O cliente NUNCA informa km: informa endereços. O servidor localiza
   origem/destino no OpenStreetMap (Nominatim), calcula a rota de rua
   (OSRM) e só então o preço nasce — no banco, a partir de
   pricing_config. Sem endereço localizável, não há pedido com preço
   fechado: devolvemos erro pedindo endereço mais completo. */
'use strict';

var CENTRO = { lat: -20.67, lng: -44.06 }; // Entre Rios de Minas - MG
var RAIO_MAX_KM = 120;
var cacheGeo = new Map();
var cacheRota = new Map();

function haversineKm(a, b) {
  var R = 6371, rad = Math.PI / 180;
  var dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(s));
}

function fetchTimeout(url, ms, headers) {
  var ctrl = new AbortController();
  var t = setTimeout(function () { ctrl.abort(); }, ms || 8000);
  return fetch(url, { signal: ctrl.signal, headers: headers || {} })
    .finally(function () { clearTimeout(t); });
}

var UA = { 'User-Agent': 'MotoJa/1.0 (motoja.eaclique.com.br; entrega e mototaxi Entre Rios de Minas MG)' };

async function nominatim(busca) {
  var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1' +
    '&countrycodes=br&viewbox=-44.45,-20.40,-43.75,-20.95&bounded=0&q=' +
    encodeURIComponent(busca);
  var r = await fetchTimeout(url, 8000, UA);
  if (!r.ok) throw erroServidor('Serviço de localização indisponível agora. Tente de novo em instantes.');
  var dados = await r.json();
  if (!dados || !dados.length) return null;
  var d = dados[0];
  /* Resultado genérico (município/estado) não é endereço: rejeita. */
  if (d.addresstype === 'municipality' || d.addresstype === 'state' ||
      (d.place_rank && d.place_rank < 20)) return null;
  return { lat: parseFloat(d.lat), lng: parseFloat(d.lon) };
}

async function geocodificar(endereco) {
  var q = String(endereco || '').trim();
  if (q.length < 5) throw erroUsuario('Endereço muito curto: informe rua, número e bairro.');
  var chave = q.toLowerCase();
  if (cacheGeo.has(chave)) return cacheGeo.get(chave);
  var cidade = ', Entre Rios de Minas, MG, Brasil';
  var partes = q.split(',').map(function (p) { return p.trim(); }).filter(Boolean);
  var candidatos = [];
  function add(c) { if (c && candidatos.indexOf(c) === -1) candidatos.push(c); }
  add(/entre rios/i.test(q) ? q : q + cidade);
  if (partes.length > 1) add(partes[0] + cidade);              // rua + número
  if (partes.length > 1) {
    add(partes[0].replace(/\b\d+[a-z]?\b/i, '').trim() + cidade); // só a rua
  }
  var ponto = null;
  for (var i = 0; i < candidatos.length && !ponto; i++) {
    ponto = await nominatim(candidatos[i]);
  }
  if (!ponto) {
    throw erroUsuario('Não localizamos "' + q + '". Confira rua, número e bairro de Entre Rios de Minas e tente de novo.');
  }
  if (!isFinite(ponto.lat) || !isFinite(ponto.lng) ||
      haversineKm(CENTRO, ponto) > RAIO_MAX_KM) {
    throw erroUsuario('"' + q + '" ficou fora da região de Entre Rios de Minas. Confira o endereço.');
  }
  if (cacheGeo.size > 500) cacheGeo.clear();
  cacheGeo.set(chave, ponto);
  return ponto;
}

async function distanciaRota(origem, destino) {
  var chave = [origem.lat, origem.lng, destino.lat, destino.lng]
    .map(function (n) { return n.toFixed(5); }).join('|');
  if (cacheRota.has(chave)) return cacheRota.get(chave);
  var resultado = null;
  try {
    var url = 'https://router.project-osrm.org/route/v1/driving/' +
      origem.lng + ',' + origem.lat + ';' + destino.lng + ',' + destino.lat +
      '?overview=false';
    var r = await fetchTimeout(url, 8000, UA);
    if (r.ok) {
      var dados = await r.json();
      if (dados && dados.routes && dados.routes[0] && dados.routes[0].distance > 0) {
        resultado = { km: Math.round(dados.routes[0].distance / 10) / 100, fonte: 'osrm' };
      }
    }
  } catch (e) { /* cai para estimativa por coordenadas */ }
  if (!resultado) {
    var reta = haversineKm(origem, destino);
    resultado = { km: Math.max(0.5, Math.round(reta * 1.3 * 100) / 100), fonte: 'haversine' };
  }
  if (resultado.km < 0.1) resultado.km = 0.5;
  if (cacheRota.size > 500) cacheRota.clear();
  cacheRota.set(chave, resultado);
  return resultado;
}

async function calcularRota(origemEndereco, destinoEndereco) {
  if (String(origemEndereco || '').trim().toLowerCase() ===
      String(destinoEndereco || '').trim().toLowerCase()) {
    throw erroUsuario('Origem e destino são o mesmo endereço.');
  }
  var origem = await geocodificar(origemEndereco);
  var destino = await geocodificar(destinoEndereco);
  var rota = await distanciaRota(origem, destino);
  if (rota.km > 50) {
    throw erroUsuario('Distância de ' + rota.km.toFixed(1).replace('.', ',') +
      ' km: fora da área de atendimento do piloto (até 50 km).');
  }
  return { origem: origem, destino: destino, distance_km: rota.km, fonte: rota.fonte };
}

function erroUsuario(msg) { var e = new Error(msg); e.status = 400; e.publica = true; return e; }
function erroServidor(msg) { var e = new Error(msg); e.status = 502; e.publica = true; return e; }

/* Preço só para ESTIMATIVA da cotação (a criação recalcula no banco). */
function estimativaPreco(km) {
  var base = 10, baseKm = 2.5, extra = 2;
  var total = km <= baseKm ? base : Math.round((base + (km - baseKm) * extra) * 100) / 100;
  return { price_total: total, counter_offer_required: km > 10 };
}

/* Rate limit simples por IP (melhor esforço por instância; o limite
   que vale mesmo está no banco, por telefone/IP hasheado). */
var janelas = new Map();
function rateLimitOk(ip, limite, janelaMs) {
  var agora = Date.now();
  var chave = ip + '|' + limite;
  var lista = (janelas.get(chave) || []).filter(function (t) { return agora - t < janelaMs; });
  if (lista.length >= limite) { janelas.set(chave, lista); return false; }
  lista.push(agora);
  if (janelas.size > 2000) janelas.clear();
  janelas.set(chave, lista);
  return true;
}

function ipDoPedido(req) {
  var xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'desconhecido';
}

module.exports = {
  calcularRota: calcularRota,
  estimativaPreco: estimativaPreco,
  rateLimitOk: rateLimitOk,
  ipDoPedido: ipDoPedido,
  erroUsuario: erroUsuario
};
