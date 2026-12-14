(async function () {
  var s = await MJ.guard();
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var id = new URLSearchParams(location.search).get('id');
  var box = document.getElementById('content');
  async function load(){
    var r=await MJ.sb().from('orders')
      .select('id,status,pickup_address,dropoff_address,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,distance_km,price_total,driver_amount,company_amount,payment_method,notes,created_at,driver_id,store_id,counter_offer_required')
      .eq('id',id).maybeSingle();
    if(r.error||!r.data){
      document.getElementById('title').textContent='Entrega não encontrada';
      box.innerHTML='<div class="card"><p>Não encontramos esta entrega para a sua conta.</p><p><a class="btn btn-dark" href="dashboard.html">Voltar para o dashboard</a></p></div>';
      return null;
    }
    return r.data;
  }
  var d=await load(); if(!d) return;
  document.getElementById('title').textContent='Entrega '+MJ.shortId(d.id);
  async function render(){
    var pay=await MJ.sb().from('payments').select('status,method,amount').eq('order_id',d.id).order('created_at',{ascending:false}).limit(1).maybeSingle();
    var payStatus=pay.data?pay.data.status:null;
    var driverName=null;
    if(d.driver_id){
      var dv=await MJ.sb().from('drivers_public').select('full_name,vehicle_model,vehicle_color').eq('id',d.driver_id).maybeSingle();
      if(dv.data) driverName=dv.data.full_name+(dv.data.vehicle_model?' · '+dv.data.vehicle_model:'')+(dv.data.vehicle_color?' '+dv.data.vehicle_color:'');
    }
    var isDriver=d.driver_id===s.user.id;
    var h='<div class="card"><p>'+MJ.statusBadge(d.status)+' '+(payStatus?MJ.payBadge(payStatus):'<span class="badge waiting">Pagamento a gerar</span>')+'</p>'
      +'<p><strong>Coleta:</strong> '+MJ.esc(d.pickup_address)+'<br><strong>Entrega:</strong> '+MJ.esc(d.dropoff_address)
      +'<br><strong>Distância:</strong> '+MJ.esc(String(d.distance_km==null?'—':d.distance_km).replace('.',','))+' km'
      +'<br><strong>Motorista:</strong> '+MJ.esc(driverName||(d.driver_id?'Atribuído':'Aguardando aceite'))+' &middot; <strong>Criada:</strong> '+MJ.when(d.created_at)+'</p>'
      +'<p><strong>Valor:</strong> '+MJ.brl(d.price_total)+' &middot; '+(d.payment_method==='pix'?'Pix':'Cartão')+'</p>'
      +(d.counter_offer_required?'<p class="note">Fora da tabela (acima de 10 km): negociação necessária antes de seguir.</p>':'')
      +(d.notes?'<p class="small mute">Obs.: '+MJ.esc(d.notes)+'</p>':'')
      +'<div id="mapaEntrega" class="map-embed" role="img" aria-label="Mapa da entrega dentro do MotoJá"></div>'
      +'<p class="map-note">Mapa dentro do MotoJá. Marcadores só com coordenada registrada; <a href="https://www.google.com/maps/dir/?api=1&travelmode=driving&origin='+encodeURIComponent(d.pickup_address)+'&destination='+encodeURIComponent(d.dropoff_address)+'" target="_blank" rel="noopener">abrir rota no Google Maps (opcional)</a>.</p>'
      +(isDriver?'<div class="map-actions">'
        +((d.status==='accepted'||d.status==='preparing')?'<button class="btn btn-sm" id="actPeguei">Peguei</button>':'')
        +(d.status==='picked_up'?'<button class="btn btn-sm" id="actSair">Sair para entrega</button>':'')
        +((d.status==='picked_up'||d.status==='on_way')?'<button class="btn btn-dark btn-sm" id="actEntreguei">Entreguei</button>':'')
        +'</div>'
        :'<p class="small mute">Os botões Peguei / Entreguei aparecem para o motorista atribuído, logado na conta dele.</p>')
      +'</div>';
    if(!payStatus&&d.status!=='cancelled'){
      h+='<div class="card"><h3>Pagamento '+(d.payment_method==='pix'?'Pix':'cartão')+'</h3><p class="small mute">A cobrança ainda não foi gerada pelo servidor de pagamentos. Nenhum QR Code é mostrado até o gateway estar ligado — o pedido já está registrado com o valor acima.</p></div>';
    }else if(payStatus==='paid'){
      h+='<div class="card"><h3>Pagamento confirmado</h3><p>'+MJ.brl(pay.data.amount)+' recebido.</p></div>';
    }
    if(['created','waiting_driver','accepted','preparing'].indexOf(d.status)>=0){
      h+='<p><button class="btn btn-line" id="cancelBtn">Cancelar entrega</button></p>';
    }
    box.innerHTML=h;
    if(window.MJMap)MJMap.init('mapaEntrega',{origem:d.pickup_address,destino:d.dropoff_address},
      {origem:d.pickup_lat?[d.pickup_lat,d.pickup_lng]:null,destino:d.dropoff_lat?[d.dropoff_lat,d.dropoff_lng]:null});
    async function setStatus(status){
      var r=await MJ.driverAdvanceOrder(d.id,status);
      if(r.error){MJ.toast('Não foi possível atualizar: '+MJ.errMsg(r.error));return;}
      d=await load(); render(); MJ.toast('Entrega atualizada.');
    }
    var b;
    b=document.getElementById('actPeguei'); if(b)b.addEventListener('click',function(){setStatus('picked_up');});
    b=document.getElementById('actSair'); if(b)b.addEventListener('click',function(){setStatus('on_way');});
    b=document.getElementById('actEntreguei'); if(b)b.addEventListener('click',function(){setStatus('delivered');});
    b=document.getElementById('cancelBtn'); if(b)b.addEventListener('click',async function(){
      if(!confirm('Cancelar esta entrega?'))return;
      var r=await MJ.cancelOrder(d.id);
      if(r.error){MJ.toast('Não foi possível cancelar: '+MJ.errMsg(r.error));return;}
      d=await load(); render(); MJ.toast('Entrega cancelada.');
    });
  }
  render();
  /* Polling: expira chamada vencida/chama próximo e atualiza a tela
     quando o motorista aceita (sem redesenhar o mapa à toa). */
  setInterval(async function(){
    if(['delivered','cancelled'].indexOf(d.status)>=0) return;
    await MJ.expireOffers();
    var fresh=await load();
    if(fresh&&(fresh.status!==d.status||fresh.driver_id!==d.driver_id)){
      d=fresh; render();
      if(d.driver_id) MJ.toast('Motorista aceitou e está a caminho!');
    }
  },5000);
})();
