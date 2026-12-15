/* Pacote 1 — poderes manuais do admin sobre motoristas +
   Pacote 2 — pedido manual do gestor:
   migrations com admin_can/audit/motivo, UI completa, lista limpa,
   quem só vê não mexe, sem script inline. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');
const sql = ler('supabase/migration-poderes-motoristas-2026-12-15.sql');
const js = ler('js/admin-motoristas.js');
const html = ler('admin/motoristas.html');
const app = ler('app.js');
const css = ler('styles.css');
const doc = ler('docs/poderes-manuais-admin.md');

const RPCS = [
  'admin_create_driver_manual', 'admin_update_driver_manual',
  'admin_replace_driver_document', 'admin_suspend_driver_until',
  'admin_add_driver_note', 'admin_force_driver_offline',
  'admin_archive_driver', 'admin_anonymize_driver',
  'admin_delete_driver_no_history',
];

test('migration: pré-voo admin_can/audit_write e colunas do Pacote 1', () => {
  assert.ok(sql.includes("to_regprocedure('public.admin_can(text,text)')"), 'sem pré-voo admin_can');
  assert.ok(sql.includes('audit_write'), 'sem pré-voo audit_write');
  for (const col of ['cnh_expires_at', 'suspended_until', 'suspension_reason',
    'archived_at', 'archived_by', 'archive_reason',
    'anonymized_at', 'anonymized_by']) {
    assert.ok(sql.includes('add column if not exists ' + col), 'drivers sem ' + col);
  }
  assert.ok(sql.includes('alter table public.profiles'), 'profiles sem anonimização');
  assert.ok(sql.includes('create table if not exists public.driver_admin_notes'), 'sem driver_admin_notes');
  assert.ok(sql.includes("admin_can('motoristas', 'ver')"), 'notas sem leitura motoristas/ver');
  assert.ok(sql.includes('revoke all on public.driver_admin_notes'), 'notas com escrita direta');
  assert.ok(!sql.includes('is_admin()'), 'migration nova usando is_admin()');
});

test('migration: toda RPC com admin_can, motivo e auditoria', () => {
  for (const rpc of RPCS) {
    assert.ok(sql.includes('function public.' + rpc), 'migration sem ' + rpc);
    assert.ok(app.includes("sb().rpc('" + rpc + "'"), 'app.js sem helper ' + rpc);
  }
  const mexer = sql.split("admin_can('motoristas', 'mexer')").length - 1;
  assert.ok(mexer >= 8, 'poucas travas motoristas/mexer: ' + mexer);
  assert.ok(sql.includes("admin_can('documentos', 'mexer')"), 'documento sem documentos/mexer');
  const motivos = sql.split('motivo obrigatório').length - 1;
  assert.ok(motivos >= 8, 'motivo obrigatório em poucas RPCs: ' + motivos);
  const auditorias = sql.split('audit_write(auth.uid()').length - 1;
  assert.ok(auditorias >= 9, 'audit_write em poucas RPCs: ' + auditorias);
  for (const trecho of ['security definer', 'grant execute on function public.admin_create_driver_manual',
    'revoke all on function public.admin_anonymize_driver']) {
    assert.ok(sql.includes(trecho), 'migration sem: ' + trecho);
  }
});

test('cadastro presencial: conta existente, nasce pendente, sem inventar login', () => {
  for (const trecho of ['conta já tem cadastro de motorista: abra a ficha e edite',
    'o admin não cria login nem senha', "'pending', false",
    'cpf_valido', 'telefone_valido', 'placa_valida',
    '21 anos completos', 'categoria A há pelo menos 2 anos']) {
    assert.ok(sql.includes(trecho), 'create manual sem: ' + trecho);
  }
  assert.ok(!/insert into auth\.users/i.test(sql), 'migration inventa auth user');
  assert.ok(js.includes('Cadastrar motorista presencial'), 'tela sem botão presencial');
  assert.ok(html.includes('id="btnCadastrarPresencial"'), 'html sem botão presencial');
  assert.ok(js.includes("btnCadastrar.hidden = !podeMexer"), 'botão presencial visível para quem só vê');
});

test('edição/documento sensível em aprovado volta pendente e offline', () => {
  for (const trecho of ['v_sensitive', 'legal_requirements_checked_at = case',
    'Documento substituído pelo admin', "status = 'pending', is_online = false",
    'split_part(p_file_path,']) {
    assert.ok(sql.includes(trecho), 'migration sem: ' + trecho);
  }
  assert.ok(js.includes("'-manual-'"), 'upload sem caminho manual na pasta do motorista');
  assert.ok(js.includes('8 * 1024 * 1024'), 'upload sem trava de 8 MB');
  assert.ok(js.includes('image/jpeg'), 'upload sem trava de tipo');
});

test('suspensão/arquivo/anonimização/CNH valem em dispatch, aprovar e reatribuir', () => {
  for (const trecho of ['driver_block_reason', 'guard_driver_availability',
    'trg_drivers_availability_p1', 'dispatch_next_internal',
    'd.archived_at is null', 'd.cnh_expires_at is null or d.cnh_expires_at >= current_date',
    'não dá para aprovar', 'não dá para reatribuir',
    'encerrar a suspensão']) {
    assert.ok(sql.includes(trecho), 'migration sem trava: ' + trecho);
  }
});

test('anonimizar/excluir: confirmação forte e histórico barra exclusão', () => {
  for (const trecho of ["<> 'ANONIMIZAR'", "<> 'EXCLUIR'",
    'arquive ou anonimize', 'Motorista anonimizado',
    'pg_constraint', 'delete from public.drivers', 'delete from public.profiles']) {
    assert.ok(sql.includes(trecho), 'migration sem: ' + trecho);
  }
  assert.ok(js.includes("prompt('Confirmação forte: digite ANONIMIZAR"), 'tela sem confirmação ANONIMIZAR');
  assert.ok(js.includes("prompt('Confirmação forte: digite EXCLUIR"), 'tela sem confirmação EXCLUIR');
});

test('UI: filtros novos, alerta de CNH, ficha com poderes e notas', () => {
  for (const trecho of ['suspenso-prazo', 'arquivado', 'cnh-vencida', 'cnh-vencendo']) {
    assert.ok(html.includes('value="' + trecho + '"'), 'html sem filtro ' + trecho);
    assert.ok(js.includes(trecho), 'js sem filtro ' + trecho);
  }
  for (const trecho of ['gmAlertaCnh', 'CNH vencida', 'vencendo em até 30 dias',
    'Poderes manuais', 'Suspender por prazo', 'Forçar offline',
    'Arquivar', 'Anonimizar (LGPD)', 'Excluir sem histórico',
    'Notas e advertências', 'Advertência', 'driver_admin_notes',
    'dispatch_offers', 'recusou a chamada', 'Avaliação',
    'Editar dados/veículo', 'Substituir documento', 'gmAvisoMigration',
    'ainda não rodada']) {
    assert.ok(js.includes(trecho) || html.includes(trecho), 'UI sem: ' + trecho);
  }
  assert.ok(css.includes('.gm-badge-suspenso-prazo'), 'css sem badge de suspenso');
  assert.ok(css.includes('.gm-badge-cnh-vencida'), 'css sem badge de CNH vencida');
});

test('quem só vê não vê botão de mexer; documento exige documentos/mexer', () => {
  assert.ok(js.includes("MJ.canAdmin(s, 'motoristas', 'mexer')"), 'sem podeMexer');
  assert.ok(js.includes("MJ.canAdmin(s, 'documentos', 'mexer')"), 'sem podeDocumentos');
  assert.ok(js.includes('Seu cargo só vê esta área'), 'sem aviso de só-ver');
  assert.ok(app.includes('out.documentos'), 'app.js sem área documentos derivada');
  const poderes = js.slice(js.indexOf('function poderesHtml'), js.indexOf('function substituirDocHtml'));
  assert.ok(poderes.includes('if (!podeMexer)'), 'poderes sem trava de só-ver');
});

test('lista continua limpa e página sem script inline', () => {
  const inicio = js.indexOf('function linha(d)');
  const fim = js.indexOf('function secao(');
  const linha = js.slice(inicio, fim);
  for (const proibido of ['d.cpf', 'cnh_number', 'd._tel', 'd.plate', 'd._email']) {
    assert.ok(!linha.includes(proibido), 'linha expõe ' + proibido);
  }
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), 'script inline encontrado');
  assert.ok(!/\son\w+=/.test(html), 'handler inline encontrado');
  assert.ok(html.includes('styles.css?v=28'), 'styles sem bump');
  assert.ok(html.includes('app.js?v=32'), 'app.js sem bump');
  assert.ok(html.includes('admin-motoristas.js?v=27'), 'admin-motoristas sem bump');
});

test('doc registra ordem das migrations e limites', () => {
  for (const trecho of ['migration-poderes-motoristas-2026-12-15.sql',
    'migration-admin-permissoes-mfa-2026-12-14.sql',
    'Supabase Auth', 'escrito', 'pendente', 'Pacote 3']) {
    assert.ok(doc.includes(trecho), 'doc sem: ' + trecho);
  }
});

/* ---------------- Pacote 2: pedido manual ---------------- */

const sqlP2 = ler('supabase/migration-poderes-pedido-manual-2026-12-15.sql');
const jsEntregas = ler('js/admin-entregas.js');
const htmlEntregas = ler('admin/entregas.html');

const RPCS_P2 = [
  'admin_create_manual_job', 'admin_force_job_status',
  'admin_correct_job', 'admin_register_job_adjustment',
  'admin_reassign_driver_manual',
];

test('P2 migration: pré-voo, colunas manuais e financial_adjustments', () => {
  assert.ok(sqlP2.includes("to_regprocedure('public.admin_can(text,text)')"), 'sem pré-voo admin_can');
  assert.ok(sqlP2.includes("to_regprocedure('public.audit_write(uuid,text,text,uuid,jsonb,jsonb)')"), 'sem pré-voo audit_write');
  assert.ok(sqlP2.includes("to_regprocedure('public.driver_block_reason(uuid)')"), 'sem pré-voo driver_block_reason');
  assert.ok(sqlP2.includes("to_regprocedure('public.calculate_price(numeric)')"), 'sem pré-voo calculate_price');
  for (const col of ['manual_source', 'manual_created_by', 'manual_reason',
    'discount_amount', 'refund_amount']) {
    const vezes = sqlP2.split('add column if not exists ' + col).length - 1;
    assert.ok(vezes >= 2, 'orders/rides sem ' + col + ' (' + vezes + ')');
  }
  for (const fonte of ['ligacao', 'whatsapp', 'presencial', 'outro']) {
    assert.ok(sqlP2.includes("'" + fonte + "'"), 'fonte sem: ' + fonte);
  }
  assert.ok(sqlP2.includes('create table if not exists public.financial_adjustments'),
    'sem financial_adjustments');
  for (const trecho of ['driver_id', 'order_id', 'ride_id', 'kind', 'amount',
    'reason', 'created_by', 'payout_status', 'settled_at', 'settled_by',
    "'bonus'", "'penalty'", "'adjustment'", "'discount'", "'refund'",
    "admin_can('financeiro', 'ver')",
    'revoke all on public.financial_adjustments']) {
    assert.ok(sqlP2.includes(trecho), 'financial_adjustments sem: ' + trecho);
  }
  assert.ok(!sqlP2.includes('is_admin()'), 'migration nova usando is_admin()');
});

test('P2 migration: toda RPC com entregas/mexer, motivo e auditoria', () => {
  for (const rpc of RPCS_P2) {
    assert.ok(sqlP2.includes('function public.' + rpc), 'migration sem ' + rpc);
    assert.ok(app.includes("sb().rpc('" + rpc + "'"), 'app.js sem helper ' + rpc);
    assert.ok(sqlP2.includes('grant execute on function public.' + rpc),
      'sem grant ' + rpc);
    assert.ok(sqlP2.includes('revoke all on function public.' + rpc),
      'sem revoke ' + rpc);
  }
  const mexer = sqlP2.split("admin_can('entregas', 'mexer')").length - 1;
  assert.ok(mexer >= 5, 'poucas travas entregas/mexer: ' + mexer);
  assert.ok(sqlP2.includes('motivo obrigatório'), 'sem motivo obrigatório');
  const motivos = sqlP2.split('admin_manual_reason(p_reason)').length - 1;
  assert.ok(motivos >= 5, 'motivo conferido em poucas RPCs: ' + motivos);
  const auditorias = sqlP2.split('audit_write(auth.uid()').length - 1;
  assert.ok(auditorias >= 5, 'audit_write em poucas RPCs: ' + auditorias);
  assert.ok(sqlP2.includes('security definer'), 'sem security definer');
});

test('P2 criar manual: preço no servidor, pausa furada com motivo, mototáxi barrado', () => {
  for (const trecho of ['calculate_price(round(p_distance_km, 2))',
    'admin_manual_split', '0.78', 'manual_total', 'distance_table',
    'motoja.manual_job_bypass_pause', 'orders_paused_bypassed',
    'mototaxi_authorized()', 'mototáxi aguarda autorização da Prefeitura',
    'nunca dinheiro vivo', "'pix', 'card'",
    'driver_block_reason', 'admin_manual_driver_check',
    'dispatch_next_internal', 'counter_offer_required',
    'gen_random_bytes(32)', "digest(v_token, 'sha256')",
    'Token bruto NÃO vai para o audit']) {
    assert.ok(sqlP2.includes(trecho), 'create manual sem: ' + trecho);
  }
  assert.ok(!/cash|dinheiro'/.test(sqlP2.replace('nunca dinheiro vivo', '')),
    'pagamento em dinheiro vivo liberado');
});

test('P2 forçar/corrigir/ajuste/reatribuir: regras e travas', () => {
  for (const trecho of ['admin_force_job_status', 'waiting_driver',
    'admin_manual_recount_driver', 'total_deliveries', 'total_rides',
    'reabra antes', 'há reembolso registrado',
    'admin_correct_job', 'pagamento já confirmado',
    'motorista + empresa tem que somar o total',
    'admin_corrected_job',
    'admin_register_job_adjustment',
    'desconto acumulado passaria do total',
    'reembolso acumulado passaria do valor pago',
    'devolução manual pendente',
    'admin_reassign_driver_manual', 'admin_reassigned_driver_manual',
    'este já é o motorista']) {
    assert.ok(sqlP2.includes(trecho), 'migration P2 sem: ' + trecho);
  }
  /* Reatribuir antigo continua existindo na gestao-admin (compatível),
     mas a tela usa o novo com motivo. */
  const gestao = ler('supabase/migration-gestao-admin-2026-12-14.sql');
  assert.ok(gestao.includes('function public.admin_reassign_driver('),
    'reatribuir antigo sumiu');
  assert.ok(jsEntregas.includes('adminReassignDriverManual'),
    'tela não usa reatribuir com motivo');
  assert.ok(!jsEntregas.includes('MJ.adminReassignDriver('),
    'tela ainda usa reatribuir sem motivo');
});

test('P2 UI: botão manual, filtro, detalhe e ações; quem só vê não mexe', () => {
  assert.ok(htmlEntregas.includes('id="btnPedidoManual"'), 'html sem botão manual');
  assert.ok(htmlEntregas.includes('Novo pedido manual'), 'html sem rótulo manual');
  assert.ok(htmlEntregas.includes('id="filtroOrigem"'), 'html sem filtro de origem');
  assert.ok(htmlEntregas.includes('value="manual"'), 'filtro sem opção manual');
  assert.ok(jsEntregas.includes('btnManual.hidden = !podeMexer'),
    'botão manual visível para quem só vê');
  assert.ok(jsEntregas.includes("MJ.canAdmin(s, 'entregas', 'mexer')"), 'sem podeMexer');
  assert.ok(jsEntregas.includes('Seu cargo só vê esta área'), 'sem aviso de só-ver');
  for (const trecho of ['abrirFormManual', 'mFonte', 'mDistancia', 'mValor',
    'mMotivo', 'mMotorista', 'pedir.html?token=',
    'Enviar link no Zap do cliente', 'badge manual', 'filtroOrigem',
    'Forçar status', 'Corrigir endereço / valor', 'Desconto / reembolso',
    'Reatribuir com motivo', 'Reabrir (aguardando motorista)',
    'migration-poderes-pedido-manual-2026-12-15.sql',
    'ainda não rodada', 'nada grava']) {
    assert.ok(jsEntregas.includes(trecho) || htmlEntregas.includes(trecho),
      'UI P2 sem: ' + trecho);
  }
  const poderes = jsEntregas.slice(jsEntregas.indexOf('function poderesHtml'),
    jsEntregas.indexOf('async function abrirDetalhe'));
  assert.ok(poderes.includes('if (!podeMexer)'), 'poderes sem trava de só-ver');
  assert.ok(css.includes('.badge.manual'), 'css sem badge manual');
  assert.ok(css.includes('.ag-btn-manual'), 'css sem botão manual');
});

test('P2 página sem script inline e assets com bump', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(htmlEntregas), 'script inline encontrado');
  assert.ok(!/\son\w+=/.test(htmlEntregas), 'handler inline encontrado');
  assert.ok(htmlEntregas.includes('styles.css?v=29'), 'styles sem bump P2');
  assert.ok(htmlEntregas.includes('app.js?v=33'), 'app.js sem bump P2');
  assert.ok(htmlEntregas.includes('admin-entregas.js?v=28'), 'admin-entregas sem bump P2');
});

test('P2 doc registra ordem completa e decisões', () => {
  for (const trecho of ['migration-poderes-pedido-manual-2026-12-15.sql',
    'migration-bastidores-2026-12-14.sql',
    'financial_adjustments', 'fura a pausa', 'nunca dinheiro vivo',
    '78/22', 'Pacote 2', 'devolução manual']) {
    assert.ok(doc.includes(trecho), 'doc sem: ' + trecho);
  }
  const ordem = [
    'migration-admin-permissoes-mfa-2026-12-14.sql',
    'migration-gestao-admin-2026-12-14.sql',
    'migration-bastidores-2026-12-14.sql',
    'migration-poderes-motoristas-2026-12-15.sql',
    'migration-poderes-pedido-manual-2026-12-15.sql',
  ].map((m) => doc.lastIndexOf(m));
  for (let i = 1; i < ordem.length; i++) {
    assert.ok(ordem[i] > ordem[i - 1], 'ordem das migrations fora do lugar');
  }
});
