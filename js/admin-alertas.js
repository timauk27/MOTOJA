/* Alerta de cadastro de motorista aguardando aprovação.
   Roda em todas as páginas admin: conta motoristas com status
   'pending' e mostra o número no menu. Só admin lê a tabela
   (RLS no banco); se não for admin, o guard já redirecionou.
   Alerta fora do painel (push no celular) ainda não existe:
   falta VAPID + tabela de assinaturas + envio no servidor,
   ver docs/web-push.md. Não prometer esse alerta ainda. */
(async function () {
  var badge = document.getElementById('badgeMotoristas');
  if (!badge) return;
  var s = await MJ.guard('admin');
  if (!s) return;
  async function atualizar() {
    var r = await MJ.sb().from('drivers')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending');
    if (r.error) return;
    var n = r.count || 0;
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.hidden = n === 0;
    badge.title = n === 1 ? '1 motorista aguardando aprovação'
      : n + ' motoristas aguardando aprovação';
  }
  atualizar();
  setInterval(atualizar, 60000);
})();
