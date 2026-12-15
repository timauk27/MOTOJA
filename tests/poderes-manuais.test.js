/* Pacote 1 — poderes manuais do admin sobre motoristas:
   migration com admin_can/audit/motivo, UI completa na ficha,
   lista limpa, quem só vê não mexe, sem script inline. */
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
    'Supabase Auth', 'escrito', 'pendente', 'Pacotes 2 e 3']) {
    assert.ok(doc.includes(trecho), 'doc sem: ' + trecho);
  }
});
