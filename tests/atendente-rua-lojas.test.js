/* Atendente de rua: ficha editável do pré-cadastro, salvar sem
   ativar, reivindicar pending, Google Empresa com consentimento. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');
const sql = ler('supabase/migration-atendente-rua-lojas-2026-12-16.sql');
const app = ler('app.js');
const lojas = ler('js/admin-lojas.js');
const html = ler('admin/lojas.html');

test('migration: campos de rua e Google sem senha', () => {
  for (const c of ['field_address', 'reference_point', 'responsible_name',
    'responsible_phone', 'agreed_payment_method', 'google_business_url',
    'google_business_id', 'google_business_status', 'google_business_consent']) {
    assert.ok(sql.includes(c), 'falta ' + c);
  }
  assert.ok(sql.includes('Nunca pedir senha Google'));
  assert.ok(sql.includes("google_business_status in ('pendente','conectado','sem_perfil','recusou')"));
  assert.ok(sql.includes('Google só ativa com sim + link + consentimento do dono'));
});

test('migration: salvar não ativa e reivindicar nasce pending/inativa', () => {
  assert.ok(sql.includes('admin_update_store_pre_registration_field'));
  assert.ok(sql.includes("'ativou', false"));
  assert.ok(sql.includes('admin_claim_store_pre_registration_field'));
  assert.ok(sql.includes("'pending', v_pre.reference_point"));
  assert.ok(sql.includes('false, false,'), 'loja reivindicada não nasce fechada/inativa');
  assert.ok(!sql.includes("approval_status = 'approved'"));
  assert.ok(sql.includes('complete referência, responsável e telefone'));
});

test('migration: permissão limitada e auditoria/histórico', () => {
  assert.ok((sql.match(/admin_can\('motoristas', 'mexer'\)/g) || []).length >= 2);
  assert.ok(sql.includes("admin_can('motoristas', 'ver')"));
  assert.ok(!sql.includes("admin_can('financeiro'"), 'atendente com financeiro');
  assert.ok(!sql.includes("admin_can('precos'"), 'atendente com preço');
  assert.ok(!sql.includes("admin_can('usuarios'"), 'atendente com usuários');
  assert.ok(sql.includes('store_pre_registration_field_updated'));
  assert.ok(sql.includes('admin_store_pre_registration_history'));
  assert.ok(sql.includes('responsible_phone_last4'), 'telefone inteiro na auditoria');
});

test('tela: clicar abre ficha, pergunta Google opt-in e ações', () => {
  assert.ok(lojas.includes('data-pre-ficha'));
  assert.ok(lojas.includes('Abrir ficha do atendente'));
  assert.ok(lojas.includes('Salvar sem ativar'));
  assert.ok(lojas.includes('Reivindicar — loja aguardando aprovação'));
  assert.ok(lojas.includes('Quer colocar seu Google como link aqui?'));
  assert.ok(lojas.includes('Nunca peça a senha do Google'));
  assert.ok(lojas.includes('Dono concordou em colocar o link do Google aqui'));
  assert.ok(lojas.includes('gm-ficha'), 'ficha mobile lateral');
  assert.ok(html.includes('atendente de rua clica'));
  assert.ok(app.includes("sb().rpc('admin_update_store_pre_registration_field'"));
  assert.ok(app.includes("sb().rpc('admin_claim_store_pre_registration_field'"));
  assert.ok(!lojas.includes('waPersonLink(p.'), 'contato automático com pré-cadastro');
});
