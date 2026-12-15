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
  /* Patch auditoria 2026-12-15: até 5 candidatos, escolhe o melhor —
     endereço específico (não município/estado), dentro do raio da
     cidade, número da casa batendo com o pedido e mais perto do
     centro. Antes pegava o 1º resultado, que podia ser rua homônima
     longe ou o centro da cidade disfarçado de endereço. */
  var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5' +
    '&addressdetails=1&countrycodes=br' +
    '&viewbox=-44.45,-20.40,-43.75,-20.95&bounded=0&q=' +
    encodeURIComponent(busca);
  var r = await fetchTimeout(url, 8000, UA);
  if (!r.ok) throw erroServidor('Serviço de localização indisponível agora. Tente de novo em instantes.');
  var dados = await r.json();
  if (!dados || !dados.length) return null;
  var numeroPedido = (String(busca).match(/\b(\d{1,6})\b/) || [])[1] || null;
  var melhor = null;
  dados.forEach(function (d) {
    if (d.addresstype === 'municipality' || d.addresstype === 'state' ||
        (d.place_rank && d.place_rank < 20)) return;
    var ponto = { lat: parseFloat(d.lat), lng: parseFloat(d.lon) };
    if (!isFinite(ponto.lat) || !isFinite(ponto.lng)) return;
    var dist = haversineKm(CENTRO, ponto);
    if (dist > RAIO_MAX_KM) return;
    var nota = -dist;
    if (d.address && d.address.house_number) nota += 50;
    if (numeroPedido && d.address &&
        String(d.address.house_number) === numeroPedido) nota += 100;
    if (d.addresstype === 'house' || d.addresstype === 'building') nota += 20;
    if (!melhor || nota > melhor.nota) melhor = { ponto: ponto, nota: nota };
  });
  return melhor ? melhor.ponto : null;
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

function pontoValido(p) {
  if (!p) return null;
  var lat = Number(p.lat), lng = Number(p.lng);
  if (!isFinite(lat) || !isFinite(lng)) return null;
  var ponto = { lat: lat, lng: lng };
  return haversineKm(CENTRO, ponto) <= RAIO_MAX_KM ? ponto : null;
}

function rotuloEndereco(d) {
  var a = d.address || {};
  var rua = a.road || a.pedestrian || a.footway || d.name || '';
  var numero = a.house_number || '';
  var bairro = a.suburb || a.neighbourhood || a.city_district || '';
  var cidade = a.city || a.town || a.village || a.municipality || 'Entre Rios de Minas';
  var partes = [];
  if (rua) partes.push(numero ? rua + ', ' + numero : rua);
  if (bairro) partes.push(bairro);
  if (cidade) partes.push(cidade + ' - MG');
  var rotulo = partes.join(', ') || String(d.display_name || '').split(',').slice(0, 3).join(',');
  return rotulo.slice(0, 200);
}

/* Sugestões de endereço para a primeira tela do pedido (sem login).
   Passa pelo servidor: CSP do site continua fechada e o Nominatim
   recebe nosso User-Agent. Busca curta nem sai daqui. */
async function buscarEnderecos(busca) {
  var q = String(busca || '').trim().slice(0, 120);
  if (q.length < 4) return [];
  var chave = 'busca:' + q.toLowerCase();
  if (cacheGeo.has(chave)) return cacheGeo.get(chave);
  var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&addressdetails=1' +
    '&countrycodes=br&viewbox=-44.45,-20.40,-43.75,-20.95&bounded=0&q=' +
    encodeURIComponent(/entre rios/i.test(q) ? q : q + ', Entre Rios de Minas, MG, Brasil');
  var r = await fetchTimeout(url, 8000, UA);
  if (!r.ok) throw erroServidor('Serviço de localização indisponível agora. Digite o endereço manualmente.');
  var dados = await r.json();
  var lista = (dados || []).map(function (d) {
    var ponto = pontoValido({ lat: d.lat, lng: d.lon });
    if (!ponto || (d.place_rank && d.place_rank < 20)) return null;
    return { label: rotuloEndereco(d), lat: ponto.lat, lng: ponto.lng };
  }).filter(Boolean);
  if (cacheGeo.size > 500) cacheGeo.clear();
  cacheGeo.set(chave, lista);
  return lista;
}

/* Coordenada do aparelho -> endereço legível (botão de localização). */
async function enderecoDoPonto(lat, lng) {
  var ponto = pontoValido({ lat: lat, lng: lng });
  if (!ponto) throw erroUsuario('Sua localização ficou fora da região de Entre Rios de Minas. Digite o endereço manualmente.');
  var url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=' +
    ponto.lat + '&lon=' + ponto.lng;
  try {
    var r = await fetchTimeout(url, 8000, UA);
    if (r.ok) {
      var d = await r.json();
      if (d && (d.address || d.display_name)) {
        return { label: rotuloEndereco(d), lat: ponto.lat, lng: ponto.lng };
      }
    }
  } catch (e) { /* sem endereço legível: a coordenada ainda vale */ }
  return { label: 'Minha localização atual, Entre Rios de Minas - MG', lat: ponto.lat, lng: ponto.lng };
}

async function calcularRota(origemEndereco, destinoEndereco, destinoPonto) {
  if (String(origemEndereco || '').trim().toLowerCase() ===
      String(destinoEndereco || '').trim().toLowerCase()) {
    throw erroUsuario('Origem e destino são o mesmo endereço.');
  }
  var origem = await geocodificar(origemEndereco);
  /* Destino escolhido na busca/localização já vem com coordenada
     conferida (raio da cidade); sem ela, geocodifica o texto. */
  var destino = pontoValido(destinoPonto) || await geocodificar(destinoEndereco);
  var rota = await distanciaRota(origem, destino);
  if (rota.km > 50) {
    throw erroUsuario('Distância de ' + rota.km.toFixed(1).replace('.', ',') +
      ' km: fora da área de atendimento do piloto (até 50 km).');
  }
  return { origem: origem, destino: destino, distance_km: rota.km, fonte: rota.fonte };
}

/* Origem já é coordenada (GPS do aparelho, conferida no raio da
   cidade): só o destino é geocodificado. Usado pelo link de
   localização do Instagram. */
async function calcularRotaDoPonto(origemPonto, destinoEndereco) {
  var origem = pontoValido(origemPonto);
  if (!origem) {
    throw erroUsuario('Sua localização ficou fora da região de Entre Rios de Minas. Confira onde você está ou digite o endereço de saída.');
  }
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
  calcularRotaDoPonto: calcularRotaDoPonto,
  pontoValido: pontoValido,
  haversineKm: haversineKm,
  CENTRO: CENTRO,
  buscarEnderecos: buscarEnderecos,
  enderecoDoPonto: enderecoDoPonto,
  estimativaPreco: estimativaPreco,
  rateLimitOk: rateLimitOk,
  ipDoPedido: ipDoPedido,
  erroUsuario: erroUsuario
};
