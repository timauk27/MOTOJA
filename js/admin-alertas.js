/* Alerta de cadastro de motorista aguardando aprovação.
   Conta só cadastros COMPLETOS (prontos pra conferir) — incompleto
   não acende alerta. Mesma régua MJ.driverQueue do cadastro/admin.
   Alerta fora do painel (push) ainda não existe: docs/web-push.md. */
(async function () {
  var badge = document.getElementById('badgeMotoristas');
  if (!badge) return;
  var s = await MJ.guard('admin');
  if (!s) return;
  var COLS = 'id,cpf,cnh_number,plate,status,birth_date,cnh_category,cnh_category_a_since,cnh_ear,specialized_course_completed,reflective_vest,vehicle_rental_category,created_at,updated_at';
  async function atualizar() {
    var r = await MJ.sb().from('drivers')
      .select(COLS + ',service_mode,phone_verified_at').eq('status', 'pending');
    if (r.error) r = await MJ.sb().from('drivers').select(COLS).eq('status', 'pending');
    if (r.error) return;
    var pendentes = r.data || [];
    var n = 0;
    if (pendentes.length) {
      var ids = pendentes.map(function (d) { return d.id; });
      var dd = await MJ.sb().from('driver_documents')
        .select('driver_id,doc_type,status').in('driver_id', ids);
      var pr = await MJ.sb().from('profiles').select('id,phone').in('id', ids);
      var docs = {}, tels = {};
      (dd.data || []).forEach(function (x) { (docs[x.driver_id] = docs[x.driver_id] || []).push(x); });
      (pr.data || []).forEach(function (x) { tels[x.id] = x.phone; });
      n = pendentes.filter(function (d) {
        return MJ.driverQueue(d, docs[d.id] || [], tels[d.id]) === 'pronto';
      }).length;
    }
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.hidden = n === 0;
    badge.title = n === 1 ? '1 cadastro completo aguardando aprovação'
      : n + ' cadastros completos aguardando aprovação';
  }
  atualizar();
  setInterval(atualizar, 60000);
})();
