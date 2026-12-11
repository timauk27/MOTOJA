/* MotoJá v6 — mapa embutido (Leaflet + OpenStreetMap, sem chave de API).
   Posições são de DEMONSTRAÇÃO até o GPS real + Supabase ligarem.
   Se o CDN do Leaflet não carregar (offline), mostra fallback honesto. */
(function () {
  'use strict';
  var CENTER = [-20.6700, -44.0600]; // Entre Rios de Minas - MG (aprox.)
  function demoPoints() {
    return {
      origem:  [CENTER[0] + 0.004, CENTER[1] - 0.005],
      destino: [CENTER[0] - 0.005, CENTER[1] + 0.006],
      motorista: [CENTER[0] + 0.001, CENTER[1] + 0.001]
    };
  }
  function fallback(el) {
    el.innerHTML = '<div class="map-fallback"><strong>Mapa não carregou</strong>' +
      '<span class="small">Sem internet para o mapa agora. A rota continua aqui: loja/origem → cliente/destino, em Entre Rios de Minas. Tente recarregar; o pedido e os botões abaixo seguem funcionando nesta tela.</span></div>';
  }
  function init(elId, labels) {
    var el = document.getElementById(elId);
    if (!el) return null;
    labels = labels || {};
    if (!window.L) { fallback(el); return null; }
    try {
      var p = demoPoints();
      var map = L.map(elId, { scrollWheelZoom: false }).setView(CENTER, 14);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
      }).addTo(map);
      L.marker(p.origem).addTo(map).bindPopup('<strong>' + (labels.origem || 'Loja / origem') + '</strong><br>Posição de demonstração');
      L.marker(p.destino).addTo(map).bindPopup('<strong>' + (labels.destino || 'Cliente / destino') + '</strong><br>Posição de demonstração');
      L.circleMarker(p.motorista, { radius: 9, color: '#0B2A4A', fillColor: '#FFC400', fillOpacity: 1 })
        .addTo(map).bindPopup('<strong>Motorista</strong><br>GPS de demonstração até ligar o Supabase');
      L.polyline([p.origem, p.motorista, p.destino], { color: '#0B2A4A', weight: 4, dashArray: '6 6' }).addTo(map);
      map.fitBounds([p.origem, p.destino, p.motorista], { padding: [30, 30] });
      setTimeout(function () { map.invalidateSize(); }, 200);
      return map;
    } catch (e) { fallback(el); return null; }
  }
  window.MJMap = { init: init, CENTER: CENTER };
})();
