(async function () {
  var s = await MJ.guard('admin');
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email + ' (admin)';
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var drivers=[], docsByDriver={};
  var DOC_LABEL={photo:'Foto',cnh:'CNH',cpf:'CPF',plate:'Placa',course_certificate:'Certificado do curso',vehicle_document:'Documento da moto',inspection:'Inspeção/Detran'};
  async function load(){
    var r=await MJ.sb().from('drivers')
      .select('id,cpf,cnh_number,plate,vehicle_model,status,is_online,last_seen_at,current_lat,current_lng,total_deliveries,total_rides,rating,birth_date,cnh_category,cnh_category_a_since,cnh_ear,specialized_course_completed,reflective_vest,vehicle_rental_category')
      .order('created_at',{ascending:false});
    if(r.error){MJ.toast('Não foi possível ler motoristas: '+MJ.errMsg(r.error));drivers=[];}
    else drivers=r.data||[];
    var ids=drivers.map(function(d){return d.id;});
    docsByDriver={};
    if(ids.length){
      var dd=await MJ.sb().from('driver_documents')
        .select('id,driver_id,doc_type,file_path,status,reviewed_at')
        .in('driver_id',ids).order('created_at',{ascending:true});
      (dd.data||[]).forEach(function(x){
        (docsByDriver[x.driver_id]=docsByDriver[x.driver_id]||[]).push(x);
      });
    }
    if(ids.length){
      var pr=await MJ.sb().from('profiles').select('id,full_name,phone').in('id',ids);
      var byId={}; (pr.data||[]).forEach(function(x){byId[x.id]=x;});
      drivers.forEach(function(d){d._nome=byId[d.id]?byId[d.id].full_name:'Motorista';d._tel=byId[d.id]?byId[d.id].phone:'';});
    }
    render();
  }
  function docsHtml(d){
    var docs=docsByDriver[d.id]||[];
    if(!docs.length)return '<span class="mute">Nenhum arquivo enviado</span>';
    return docs.map(function(x){
      var st=x.status==='approved'?'aprovado':x.status==='rejected'?'rejeitado':'aguardando conferência';
      return '<div style="margin-top:6px"><strong>'+MJ.esc(DOC_LABEL[x.doc_type]||x.doc_type)+'</strong> · '+st+'<br>'
        +'<button class="btn btn-line btn-sm" data-doc-ver="'+MJ.esc(x.id)+'" data-path="'+MJ.esc(x.file_path)+'">Ver arquivo</button> '
        +(x.status!=='approved'?'<button class="btn btn-sm" data-doc-ok="'+MJ.esc(x.id)+'">Aprovar doc</button> ':'')
        +(x.status!=='rejected'?'<button class="btn btn-line btn-sm" data-doc-no="'+MJ.esc(x.id)+'">Rejeitar</button>':'')
        +'</div>';
    }).join('');
  }
  function mask(v,keep){ v=String(v||''); return v.length>keep?'***'+v.slice(-keep):'***'; }
  function render(){
    document.getElementById('nAprovados').textContent=drivers.filter(function(d){return d.status==='approved';}).length;
    var pendentes=drivers.filter(function(d){return d.status==='pending';}).length;
    document.getElementById('nPendentes').textContent=pendentes;
    var alerta=document.getElementById('alertaPendentes');
    if(alerta){
      alerta.hidden=pendentes===0;
      alerta.textContent=pendentes===1
        ?'⚠ 1 cadastro de motorista aguardando sua conferência e aprovação.'
        :'⚠ '+pendentes+' cadastros de motorista aguardando sua conferência e aprovação.';
    }
    var stat=document.getElementById('statPendentes');
    if(stat)stat.classList.toggle('alert',pendentes>0);
    document.getElementById('nOnline').textContent=drivers.filter(function(d){return d.status==='approved'&&MJ.driverIsFresh(d);}).length;
    document.getElementById('nBloqueados').textContent=drivers.filter(function(d){return d.status==='suspended';}).length;
    document.getElementById('list').innerHTML=drivers.length?'<table><tr><th>Motorista</th><th>Documentos</th><th>Requisitos</th><th>Status</th><th>Entregas</th><th>Ações</th></tr>'+
      drivers.map(function(d){
        var acts='';
        if(d.status==='pending')acts+='<button class="btn btn-sm" data-act="aprovar" data-id="'+MJ.esc(d.id)+'">Aprovar após conferência</button> ';
        if(d.status==='approved')acts+='<button class="btn btn-line btn-sm" data-act="bloquear" data-id="'+MJ.esc(d.id)+'">Bloquear</button> ';
        if(d.status==='suspended'||d.status==='rejected')acts+='<button class="btn btn-sm" data-act="ativar" data-id="'+MJ.esc(d.id)+'">Ativar</button> ';
        var req=[d.cnh_category?'CNH '+d.cnh_category:'',d.cnh_ear?'EAR':'sem EAR',
          d.specialized_course_completed?'curso ok':'sem curso',
          d.reflective_vest?'colete ok':'sem colete',
          d.vehicle_rental_category?'moto aluguel':'moto não aluguel'].filter(Boolean).join(' · ');
        return '<tr'+(d.status==='pending'?' class="pending-row"':'')+'><td><strong>'+MJ.esc(d._nome)+'</strong><br><span class="small mute">Placa '+MJ.esc(d.plate)+(d.vehicle_model?' · '+MJ.esc(d.vehicle_model):'')+' · '+(MJ.driverIsFresh(d)?'Online agora (chamável)':d.is_online?'Online sem sinal — fora da fila':'Offline')+(d.last_seen_at?'<br>Último sinal: '+MJ.when(d.last_seen_at):'')+(d._tel?'<br>'+MJ.esc(d._tel):'')+'</span></td>'
          +'<td class="small">CPF '+mask(d.cpf,2)+'<br>CNH '+mask(d.cnh_number,2)+'<br>'+docsHtml(d)+'</td>'
          +'<td class="small">'+MJ.esc(req)+'</td><td>'+MJ.statusBadge(d.status)+'</td>'
          +'<td>'+(d.total_deliveries||0)+'</td><td>'+acts+'</td></tr>';
      }).join('')+'</table>'
      :'<div class="card"><p><strong>Nenhum motorista cadastrado ainda.</strong></p><p class="small mute">Cadastros reais aparecem aqui para conferência.</p></div>';
  }
  document.addEventListener('click',async function(e){
    var ver=e.target.closest('[data-doc-ver]');
    if(ver){
      var sr=await MJ.sb().storage.from('driver-documents')
        .createSignedUrl(ver.dataset.path,300);
      if(sr.error||!sr.data){MJ.toast('Não foi possível abrir o arquivo: '+MJ.errMsg(sr.error));return;}
      window.open(sr.data.signedUrl,'_blank','noopener'); return;
    }
    var ok=e.target.closest('[data-doc-ok]'), no=e.target.closest('[data-doc-no]');
    if(ok||no){
      var rd=await MJ.adminReviewDocument((ok||no).dataset.docOk||(ok||no).dataset.docNo,
        ok?'approved':'rejected');
      if(rd.error){MJ.toast('Não foi possível revisar: '+MJ.errMsg(rd.error));return;}
      MJ.toast(ok?'Documento aprovado.':'Documento rejeitado.'); load(); return;
    }
    var b=e.target.closest('[data-act]'); if(!b)return;
    var novo=b.dataset.act==='bloquear'?'suspended':'approved';
    if(novo==='approved'&&!confirm('Aprovar só depois de abrir e conferir foto, CNH e certificado do curso. O servidor confere o checklist e recusa se faltar algo. Continuar?'))return;
    var r=await MJ.adminSetDriverStatus(b.dataset.id,novo);
    if(r.error){MJ.toast('Não foi possível atualizar: '+MJ.errMsg(r.error));return;}
    MJ.toast('Motorista atualizado no banco.'); load();
  });
  load();
  /* Online honesto: expira sumidos e atualiza a lista a cada 15s. */
  setInterval(function(){ MJ.expireOffers().then(load); },15000);
})();
