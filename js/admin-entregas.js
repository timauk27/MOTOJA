(async function () {
  var s = await MJ.guardAdmin('entregas');
  if (!s) return;
    document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var orders=[], rides=[], payments={};
  var podeMexer = MJ.canAdmin(s, 'entregas', 'mexer');
  async function load(){
    var rs=await Promise.all([
      MJ.sb().from('orders').select('id,status,pickup_address,dropoff_address,driver_id,price_total,counter_offer_required,created_at,delivered_at').order('created_at',{ascending:false}).limit(200),
      MJ.sb().from('rides').select('id,status,origin_address,destination_address,driver_id,price_total,counter_offer_required,created_at').order('created_at',{ascending:false}).limit(200),
      MJ.sb().from('payments').select('order_id,ride_id,status').order('created_at',{ascending:false}).limit(500)
    ]);
    orders=rs[0].data||[]; rides=rs[1].data||[];
    (rs[2].data||[]).forEach(function(p){var k=p.order_id||p.ride_id; if(k&&!payments[k])payments[k]=p.status;});
    render();
  }
  function row(kind,d){
    var acts='<a href="../entrega.html?id='+MJ.esc(d.id)+'">Ver</a>';
    if(podeMexer&&d.counter_offer_required&&!d.driver_id&&['created','requested','waiting_driver'].indexOf(d.status)>=0)
      acts+=' · <button class="btn btn-sm" data-act="liberar" data-kind="'+kind+'" data-id="'+MJ.esc(d.id)+'">Liberar pelo valor da tabela</button>';
    if(podeMexer&&kind==='order'&&d.status!=='delivered'&&d.status!=='cancelled')
      acts+=' · <button class="btn btn-line btn-sm" data-act="cancelar" data-kind="order" data-id="'+MJ.esc(d.id)+'">Cancelar</button>';
    if(podeMexer&&kind==='ride'&&d.status!=='completed'&&d.status!=='cancelled')
      acts+=' · <button class="btn btn-line btn-sm" data-act="cancelar" data-kind="ride" data-id="'+MJ.esc(d.id)+'">Cancelar</button>';
    var destino=d.dropoff_address||d.destination_address;
    var origem=d.pickup_address||d.origin_address;
    return '<tr><td><strong>'+MJ.esc(MJ.shortId(d.id))+'</strong><br><span class="small mute">'+(kind==='order'?'Entrega':'Mototáxi')+' · '+MJ.when(d.created_at)+'</span></td>'
      +'<td>'+MJ.esc(origem)+'<br><span class="small mute">→ '+MJ.esc(destino)+'</span></td>'
      +'<td>'+MJ.statusBadge(d.status)+(d.counter_offer_required?'<br><span class="small">fora da tabela</span>':'')+'</td>'
      +'<td>'+(payments[d.id]?MJ.payBadge(payments[d.id]):'<span class="badge waiting">A gerar</span>')+'</td>'
      +'<td>'+(d.driver_id?'Atribuído':'—')+'<br><span class="small mute">'+MJ.brl(d.price_total)+'</span></td><td>'+acts+'</td></tr>';
  }
  function render(){
    var OPEN=['created','waiting_driver','accepted','preparing','picked_up','on_way','requested','in_progress'];
    var all=orders.map(function(d){return{kind:'order',d:d};}).concat(rides.map(function(d){return{kind:'ride',d:d};}))
      .sort(function(a,b){return new Date(b.d.created_at)-new Date(a.d.created_at);});
    document.getElementById('nAbertas').textContent=all.filter(function(x){return OPEN.indexOf(x.d.status)>=0;}).length;
    document.getElementById('nContra').textContent=all.filter(function(x){return x.d.counter_offer_required&&OPEN.indexOf(x.d.status)>=0;}).length;
    document.getElementById('nAguardPix').textContent=all.filter(function(x){return payments[x.d.id]==='pending';}).length;
    var today=new Date().toDateString();
    document.getElementById('nHoje').textContent=orders.filter(function(d){return d.status==='delivered'&&d.delivered_at&&new Date(d.delivered_at).toDateString()===today;}).length;
    document.getElementById('list').innerHTML=all.length?'<table><tr><th>Pedido</th><th>Rota</th><th>Status</th><th>Pagamento</th><th>Motorista / valor</th><th>Ações</th></tr>'
      +all.map(function(x){return row(x.kind,x.d);}).join('')+'</table>'
      :'<div class="card"><p><strong>Nenhum pedido ainda.</strong></p><p class="small mute">Pedidos e corridas reais do banco aparecem aqui.</p></div>';
  }
  document.addEventListener('click',async function(e){
    var b=e.target.closest('[data-act]'); if(!b)return;
    if(b.dataset.act==='liberar'){
      if(!confirm('Liberar pelo valor da tabela já calculado e chamar motorista?'))return;
      var rl=await MJ.adminReleaseCounterOffer(b.dataset.kind,b.dataset.id);
      if(rl.error){MJ.toast('Não foi possível liberar: '+MJ.errMsg(rl.error));return;}
      MJ.toast('Liberado. Dispatch: '+((rl.data&&rl.data[0]&&rl.data[0].dispatch_status)||'ok')); load(); return;
    }
    if(b.dataset.act!=='cancelar')return;
    if(!confirm('Cancelar este registro?'))return;
    var r=b.dataset.kind==='order'?await MJ.cancelOrder(b.dataset.id):await MJ.cancelRide(b.dataset.id);
    if(r.error){MJ.toast('Não foi possível cancelar: '+MJ.errMsg(r.error));return;}
    MJ.toast('Cancelado no banco.'); load();
  });
  load();
})();
