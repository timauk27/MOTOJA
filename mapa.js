/* MotoJá v9 — mapa embutido (Leaflet + OpenStreetMap, sem chave de API).
   Só mostra marcador quando há coordenada real vinda do banco
   (origem/destino/motorista). Sem coordenada, mostra a cidade e diz
   honestamente que a posição ainda não foi registrada — nada de
   posição inventada. */
(function () {
  'use strict';
  var CENTER = [-20.6708, -44.0658]; // Entre Rios de Minas - MG
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function point(p) {
    if (!p) return null;
    var lat = parseFloat(p[0]), lng = parseFloat(p[1]);
    if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) return null;
    return [lat, lng];
  }
  function fallback(el, labels) {
    el.innerHTML = '<div class="map-fallback"><strong>Mapa não carregou</strong>' +
      '<span class="small">Sem internet para o mapa agora. ' +
      esc(labels.origem || 'Origem') + ' → ' + esc(labels.destino || 'Destino') +
      ', em Entre Rios de Minas. Tente recarregar; o pedido e os botões seguem funcionando nesta tela.</span></div>';
  }
  /* labels: {origem, destino, motorista}
     points: {origem:[lat,lng], destino:[lat,lng], motorista:[lat,lng]} (reais) */
  function init(elId, labels, points) {
    var el = document.getElementById(elId);
    if (!el) return null;
    labels = labels || {}; points = points || {};
    if (!window.L) { fallback(el, labels); return null; }
    try {
      if (el._mjMap) { el._mjMap.remove(); el._mjMap = null; }
      var map = L.map(elId, { scrollWheelZoom: false }).setView(CENTER, 15);
      el._mjMap = map;
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
      }).addTo(map);
      var pts = [];
      var origem = point(points.origem), destino = point(points.destino), motorista = point(points.motorista);
      if (origem) { L.marker(origem).addTo(map).bindPopup('<strong>' + esc(labels.origem || 'Loja / origem') + '</strong>'); pts.push(origem); }
      if (destino) { L.marker(destino).addTo(map).bindPopup('<strong>' + esc(labels.destino || 'Cliente / destino') + '</strong>'); pts.push(destino); }
      if (motorista) {
        L.circleMarker(motorista, { radius: 9, color: '#0B2A4A', fillColor: '#FFC400', fillOpacity: 1 })
          .addTo(map).bindPopup('<strong>' + esc(labels.motorista || 'Motorista') + '</strong>');
        pts.push(motorista);
      }
      if (origem && destino) {
        L.polyline(motorista ? [origem, motorista, destino] : [origem, destino],
          { color: '#0B2A4A', weight: 4, dashArray: '6 6' }).addTo(map);
      }
      if (pts.length > 1) map.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
      else if (pts.length === 1) map.setView(pts[0], 15);
      setTimeout(function () { map.invalidateSize(); }, 200);
      return map;
    } catch (e) { fallback(el, labels); return null; }
  }
  window.MJMap = { init: init, CENTER: CENTER };
})();
