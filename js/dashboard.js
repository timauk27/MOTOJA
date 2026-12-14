(async function () {
  var s = await MJ.guard();
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  if (window.MJMap) MJMap.init('mapaDashboard', {origem:'Loja / origem', destino:'Cliente / destino'});
  var OPEN=['created','waiting_driver','accepted','preparing','picked_up','on_way'];
  async function render() {
    var results=await Promise.all([
      MJ.sb().from('drivers_public').select('id,is_online'),
      MJ.sb().from('orders').select('id,dropoff_address,status,driver_id,price_total,created_at,delivered_at,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng').order('created_at',{ascending:false}).limit(200)
    ]);
    var drivers=results[0].data||[], orders=results[1].data||[];
    if(results[1].error) MJ.toast('Não foi possível ler as entregas: '+MJ.errMsg(results[1].error));
    var open=orders.filter(function(o){return OPEN.indexOf(o.status)>=0;});
    var today=new Date().toDateString();
    var doneToday=orders.filter(function(o){return o.status==='delivered'&&o.delivered_at&&new Date(o.delivered_at).toDateString()===today;});
    var spent=orders.filter(function(o){return o.status==='delivered';}).reduce(function(a,o){return a+(+o.price_total||0);},0);
    document.getElementById('stOnline').textContent=drivers.filter(function(d){return d.is_online;}).length;
    document.getElementById('stOpen').textContent=open.length;
    document.getElementById('stDone').textContent=doneToday.length;
    document.getElementById('stSpent').textContent=MJ.brl(spent);
    document.getElementById('openList').innerHTML=open.length?'<table><tr><th>Pedido</th><th>Destino</th><th>Status</th><th>Motorista</th><th>Valor</th><th></th></tr>'+
      open.map(function(o){return '<tr><td><strong>'+MJ.esc(MJ.shortId(o.id))+'</strong><br><span class="small mute">'+MJ.when(o.created_at)+'</span></td><td>'+MJ.esc(o.dropoff_address)+'</td><td>'+MJ.statusBadge(o.status)+'</td><td>'+(o.driver_id?'Atribuído':'Aguardando aceite')+'</td><td>'+MJ.brl(o.price_total)+'</td><td><a href="entrega.html?id='+MJ.esc(o.id)+'">Ver detalhes</a></td></tr>';}).join('')+'</table>'
      :'<div class="card"><p><strong>Nenhum pedido ainda em andamento.</strong></p><p class="small mute">Crie uma nova entrega acima — ela entra na fila e chama o motorista online.</p></div>';
    var first=open[0];
    if(first&&window.MJMap&&(first.pickup_lat||first.dropoff_lat)){
      MJMap.init('mapaDashboard',{origem:'Coleta',destino:'Entrega'},
        {origem:first.pickup_lat?[first.pickup_lat,first.pickup_lng]:null,
         destino:first.dropoff_lat?[first.dropoff_lat,first.dropoff_lng]:null});
    }
  }
  function quote(){
    var origem=document.getElementById('nOrigem').value.trim();
    var destino=document.getElementById('nDestino').value.trim();
    var q=document.getElementById('nQ'),info=document.getElementById('nInfo');
    if(origem.length<5||destino.length<5){q.textContent='—';info.textContent='Informe coleta e entrega completos e toque em calcular.';return;}
    info.textContent='Localizando endereços e calculando a rota…';
    MJ.quoteRoute(origem,destino).then(function(r){
      if(r.error){q.textContent='—';info.textContent=MJ.errMsg(r.error);return;}
      q.textContent=MJ.brl(r.data.price_total);
      info.textContent=String(r.data.distance_km).replace('.',',')+' km de rota calculada no servidor'
        +(r.data.counter_offer_required?' · fora da tabela: negociação antes de chamar motorista':'');
    });
  }
  document.getElementById('nCotar').addEventListener('click',quote);
  document.getElementById('fNova').addEventListener('submit',async function(e){
    e.preventDefault();
    var origem=document.getElementById('nOrigem').value.trim();
    var destino=document.getElementById('nDestino').value.trim();
    if(origem.length<5||destino.length<5){MJ.toast('Informe coleta e entrega completos (rua, número, bairro).');return;}
    var obs=document.getElementById('nObs').value.trim();
    var tel=document.getElementById('nTel').value.trim();
    var notes=[tel?'Destinatário: '+tel:'',obs].filter(Boolean).join(' · ')||null;
    var btn=e.target.querySelector('button.btn:not(.btn-line)'); if(btn)btn.disabled=true;
    var r=await MJ.createStoreOrder({origem:origem,destino:destino,
      pagamento:document.getElementById('nPag').value,obs:notes});
    if(btn)btn.disabled=false;
    if(r.error||!r.data||!r.data.length){MJ.toast('Não foi possível criar a entrega: '+MJ.errMsg(r.error));return;}
    var rec=r.data[0];
    MJ.toast('Entrega criada por '+MJ.brl(rec.price_total)+' ('+String(rec.distance_km).replace('.',',')+' km calculados no servidor).'
      +(rec.counter_offer_required?' Fora da tabela: negociação antes de chamar motorista.':' Aguardando motorista.'));
    location.href='entrega.html?id='+rec.order_id;
  });
  render();
  /* Polling mantém o dispatch andando e o contador de online honesto. */
  setInterval(function(){ MJ.expireOffers().then(render); },15000);
})();
