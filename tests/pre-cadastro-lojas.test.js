/* Pré-cadastro de lojas pela base pública da Receita: cidade inteira,
   todas as atividades, SOMENTE CNPJ ativo, inativo/sem dono/invisível
   pro cliente; busca por CNPJ preenche o cadastro e a loja só ativa
   pela aprovação normal. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');
const sql = ler('supabase/migration-pre-cadastro-lojas-receita-2026-12-15.sql');
const app = ler('app.js');
const cadastroHtml = ler('cadastro.html');
const cadastroJs = ler('js/cadastro.js');
const lojasHtml = ler('admin/lojas.html');
const lojasJs = ler('js/admin-lojas.js');
const apiCnpj = ler('api/cnpj.js');

test('migration: tabela de pré-cadastro inativa, sem dono, só ativa', () => {
  assert.ok(sql.includes('create table if not exists public.store_pre_registrations'));
  assert.ok(sql.includes("check (registration_status = '02')"), 'aceita inativo');
  assert.ok(sql.includes("claim_status in ('pre_cadastro', 'claimed')"));
  const tabela = sql.split('create table if not exists public.store_pre_registrations')[1]
    .split(');')[0];
  assert.ok(!tabela.includes('owner_id'), 'pré-cadastro com dono inventado');
  assert.ok(sql.includes('enable row level security'));
  assert.ok(sql.includes("admin_can('motoristas', 'ver')"), 'leitura admin sem admin_can');
  assert.ok(sql.includes('revoke all on public.store_pre_registrations from public, anon, authenticated'));
  assert.ok(!sql.includes('is_admin()'), 'migration nova usando is_admin()');
});

test('migration: importação com admin_can, upsert por CNPJ e auditoria', () => {
  assert.ok(sql.includes('function public.admin_import_store_pre_registrations'));
  assert.ok(sql.includes("admin_can('motoristas', 'mexer')"));
  assert.ok(sql.includes('on conflict (cnpj) do update'));
  assert.ok(sql.includes("= '02'"), 'importação sem trava de ativa');
  assert.ok(sql.includes('audit_write(auth.uid(), \'store_pre_registrations_imported\''));
  assert.ok(app.includes("sb().rpc('admin_import_store_pre_registrations'"));
});

test('migration: busca por CNPJ exato e reivindicação sem aprovar', () => {
  assert.ok(sql.includes('function public.lookup_store_pre_registration'));
  assert.ok(sql.includes('grant execute on function public.lookup_store_pre_registration(text)\n  to anon, authenticated'));
  assert.ok(sql.includes('function public.claim_store_pre_registration'));
  assert.ok(sql.includes('receita_checked_at = now()'));
  assert.ok(sql.includes('já foi reivindicado'));
  assert.ok(!/claim_store_pre_registration[\s\S]*approval_status = 'approved'/.test(sql),
    'reivindicar aprovou a loja');
  assert.ok(app.includes("sb().rpc('lookup_store_pre_registration'"));
  assert.ok(app.includes("sb().rpc('claim_store_pre_registration'"));
});

test('cadastro da empresa: busca preenche, dono confere, nasce pendente', () => {
  assert.ok(cadastroHtml.includes('btnBuscarCnpj'));
  assert.ok(cadastroHtml.includes('Consultar CNPJ'));
  assert.ok(!cadastroHtml.includes('pré-cadastro'), 'revelou pré-cadastro pro lojista');
  assert.ok(cadastroHtml.includes('Ponto de referência da loja'));
  assert.ok(cadastroHtml.includes('Responsável pela operação'));
  assert.ok(cadastroJs.includes('MJ.lookupStorePreRegistration(cnpj)'));
  assert.ok(cadastroJs.includes("fetch('api/cnpj?cnpj='"), 'sem reserva BrasilAPI');
  assert.ok(cadastroJs.includes('MJ.claimStorePreRegistration(d.doc, r.data.id)'));
  assert.ok(cadastroJs.includes("approval_status:'pending',is_active:false"),
    'loja nova não nasce pendente/inativa');
  assert.ok(cadastroJs.includes('Aguardando aprovação do MotoJá'));
});

test('admin lojas: seção de pré-cadastros com busca, categoria e importação', () => {
  assert.ok(lojasHtml.includes('Pré-cadastros da Receita Federal'));
  assert.ok(lojasHtml.includes('invisível pro cliente'));
  assert.ok(lojasHtml.includes('Ninguém é contatado'));
  assert.ok(lojasJs.includes("from('store_pre_registrations')"));
  assert.ok(lojasJs.includes('MJ.adminImportStorePreRegistrations'));
  assert.ok(lojasJs.includes('aguardando dono'));
  assert.ok(!lojasJs.includes('waPersonLink(p.phone'), 'Zap pra pré-cadastro (contato não autorizado)');
});

test('admin lojas: pré-cadastros paginados além do teto de 1000 do PostgREST', () => {
  assert.ok(lojasJs.includes("select(colunas, { count: 'exact' })"), 'sem contagem exata do servidor');
  assert.ok(lojasJs.includes('.range(pagina * 1000, pagina * 1000 + 999)'), 'sem paginação range');
  assert.ok(lojasJs.includes('preTotalServidor'), 'contador não usa total do servidor');
  assert.ok(!lojasJs.includes("from('store_pre_registrations').select('*')"),
    'select * em pré-cadastro (exporia coluna sensível se existisse)');
  const colunas = lojasJs.split('var base =')[1].split('async function pagina')[0];
  assert.ok(!/email/.test(colunas), 'consulta pedindo email da base');
  assert.ok(!/(^|[^_])phone/.test(colunas.replace('responsible_phone','')),
    'telefone da base na consulta (só o do responsável informado na rua)');
});

test('api/cnpj: valida, limita e não grava nada', () => {
  assert.ok(apiCnpj.includes('brasilapi.com.br/api/cnpj/v1/'));
  assert.ok(apiCnpj.includes('rateLimitOk'));
  assert.ok(apiCnpj.includes('^[0-9A-Z]{14}$'));
  assert.ok(!apiCnpj.includes('insert'), 'api gravando dado');
});

test('sem script inline novo nas páginas alteradas', () => {
  for (const html of [cadastroHtml, lojasHtml]) {
    const scripts = html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || [];
    assert.deepStrictEqual(scripts, []);
  }
});

test('fluxo Tiago: Consultando ~1s, Os dados conferem?, dois lados claros', () => {
  assert.ok(cadastroJs.includes("abrirModal('Consultando…'"));
  assert.ok(cadastroJs.includes('1000 - (Date.now() - inicio)'), 'sem espera de ~1s');
  assert.ok(cadastroJs.includes("abrirModal('Os dados conferem?'"));
  assert.ok(cadastroJs.includes('reference_point:d.referencia'));
  assert.ok(cadastroJs.includes('responsible_name:d.responsavel'));
  assert.ok(sql.includes('trg_orders_fill_store_pickup'), 'snapshot no pedido');
  assert.ok(sql.includes('pickup_reference text'));
  assert.ok(sql.includes('function public.store_order_driver_info'));
  const motorista = ler('js/motorista.js');
  assert.ok(motorista.includes('o.pickup_reference'), 'chamada sem referência');
  assert.ok(motorista.includes('order.pickup_responsible_phone'), 'entrega sem telefone do responsável');
  const dashboard = ler('js/dashboard.js');
  assert.ok(dashboard.includes('Quem vem buscar'));
  assert.ok(dashboard.includes('MJ.storeOrderDriverInfo(o.id)'));
  assert.ok(dashboard.includes('Placa '), 'lojista sem placa de quem vem');
});
