/* Lote do motorista: suporte, prazo, etapas/rascunho, extrato e Pix. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

const janela = { MOTOJA_CONFIG: {}, addEventListener() {} };
vm.runInNewContext(ler('app.js'), {
  window: janela,
  location: { hostname: 'x', pathname: '/' },
  document: { querySelector: () => null, querySelectorAll: () => [] },
  localStorage: { removeItem() {} }, Intl, console, setTimeout, clearTimeout
});
const MJ = janela.MJ;

test('prazo de conferência é 2 dias úteis e pula fim de semana', () => {
  assert.equal(MJ.DRIVER_REVIEW_BUSINESS_DAYS, 2);
  // Sexta 2026-12-18 -> segunda 21 (1) e terça 22 (2).
  const prazo = MJ.driverReviewDeadline('2026-12-18T12:00:00');
  assert.equal(prazo.getFullYear(), 2026);
  assert.equal(prazo.getMonth(), 11);
  assert.equal(prazo.getDate(), 22);
});

test('chave Pix valida formato e CPF do próprio motorista', () => {
  const cpf = MJ.pixKeyValidate('cpf', '529.982.247-25', '52998224725');
  assert.equal(cpf.ok, true);
  assert.equal(cpf.key, '52998224725');
  assert.equal(
    MJ.pixKeyValidate('cpf', '529.982.247-25', '11144477735').ok, false);
  assert.equal(MJ.pixKeyValidate('email', ' Ze@Email.com ').key,
    'ze@email.com');
  assert.equal(MJ.pixKeyValidate('phone', '(31) 99988-7766').key,
    '+5531999887766');
  assert.equal(MJ.pixKeyValidate('random',
    '123e4567-e89b-12d3-a456-426614174000').ok, true);
  assert.equal(MJ.pixKeyValidate('random', 'abc').ok, false);
  assert.equal(MJ.pixKeyValidate('email', 'sem-arroba').ok, false);
});

test('máscara Pix nunca mostra a chave completa', () => {
  assert.equal(MJ.pixKeyMask('cpf', '52998224725'), '***.***.***-25');
  assert.equal(MJ.pixKeyMask('phone', '+5531999887766'),
    '+55 (**) *****-7766');
  assert.equal(MJ.pixKeyMask('email', 'motorista@email.com'),
    'mo***@email.com');
  const aleatoria = MJ.pixKeyMask('random',
    '123e4567-e89b-12d3-a456-426614174000');
  assert.ok(!aleatoria.includes('e89b-12d3-a456'));
});

test('cadastro tem 4 etapas e rascunho sem dado sensível', () => {
  const html = ler('cadastro-motorista.html');
  const js = ler('js/cadastro-motorista.js');
  for (const etapa of [1, 2, 3, 4]) {
    assert.match(html, new RegExp('data-signup-step="' + etapa + '"'));
  }
  assert.match(html, /meta é conferir em até 2 dias úteis/i);
  assert.match(js, /mj_driver_signup_draft_v1/);
  const campos = js.match(/DRAFT_FIELDS = \[([^\]]+)\]/)[1];
  for (const proibido of ['mSenha', 'mCpf', 'mCnh', 'mNasc',
    'mFoto', 'mCnhFile', 'mCursoFile', 'mMotoFile']) {
    assert.ok(!campos.includes(proibido), proibido + ' fora do rascunho');
  }
  assert.match(js, /7 \* 24 \* 3600 \* 1000/);
  assert.match(js, /btnClearDraft/);
});

test('painel do motorista tem extrato, Pix e suporte nas ocorrências', () => {
  const html = ler('motorista.html');
  const js = ler('js/motorista.js');
  assert.match(html, /Meu extrato e chave Pix/);
  assert.match(html, /Suporte MotoJá/);
  assert.match(js, /from\('payments'\)/);
  assert.match(js, /payout_status/);
  assert.match(js, /from\('financial_adjustments'\)/);
  assert.match(js, /from\('driver_payout_accounts'\)/);
  assert.match(js, /driverSetPixKey/);
  assert.match(js, /from\('support_tickets'\)\.insert/);
  assert.match(js, /Meta de conferência: até 2 dias úteis/);
  assert.match(js, /não transfere dinheiro automaticamente/);
});

test('admin vê Pix só mascarada e ocorrências têm categorias novas', () => {
  const motoristas = ler('js/admin-motoristas.js');
  const ocorrencias = ler('js/admin-ocorrencias.js');
  assert.match(motoristas, /adminDriverPixMasked/);
  assert.match(motoristas, /pix_key_masked/);
  assert.ok(!motoristas.includes("from('driver_payout_accounts')"));
  for (const categoria of ['cadastro', 'conta', 'veiculo', 'seguranca']) {
    assert.match(ocorrencias, new RegExp(categoria + ':'));
  }
});

test('migration fecha Pix, extrato e suporte com RLS/admin_can', () => {
  const sql = ler('supabase/migration-lote-motorista-2026-12-16.sql');
  assert.match(sql, /create table if not exists public\.driver_payout_accounts/);
  assert.match(sql, /driver_payout_select_own/);
  assert.match(sql, /using \(driver_id = auth\.uid\(\)\)/);
  assert.match(sql, /revoke all on public\.driver_payout_accounts/);
  assert.match(sql, /admin_can\('financeiro', 'ver'\)/);
  assert.match(sql, /admin_can\('motoristas', 'ver'\)/);
  assert.match(sql, /titular da conta Pix precisa ser o mesmo nome/);
  assert.match(sql, /financial_adjustments_select_driver_own/);
  assert.match(sql, /support_update_admin/);
  assert.match(sql, /admin_can\('suporte', 'mexer'\)/);
  assert.match(sql, /trg_drivers_delete_pix_on_anonymize/);
  // Auditoria nunca grava a chave completa.
  assert.ok(!/audit_write\([\s\S]*?'pix_key', v_key/.test(sql));
});
