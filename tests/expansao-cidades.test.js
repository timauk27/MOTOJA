/* Chip "Entre Rios de Minas MG" clicável sem mudar o layout:
   pergunta se quer levar o MotoJá pra cidade dela; se sim,
   formulário nome + telefone + cidade -> lead de expansão. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');
const index = ler('index.html');
const styles = ler('styles.css');
const js = ler('js/expansao.js');
const api = require('../api/_expansao.js');
const sql = ler('supabase/migration-expansao-cidades-2026-12-15.sql');
const app = ler('app.js');
const adminHtml = ler('admin/expansao.html');
const adminJs = ler('js/admin-expansao.js');

test('chip da cidade vira botão clicável com o mesmo visual/layout', () => {
  assert.ok(index.includes('<button type="button" class="loc-pill" data-mj-expansao'));
  assert.ok(index.includes('Entre Rios de Minas&nbsp;<strong>MG</strong>'));
  assert.ok(styles.includes('.loc-pill{display:inline-flex'));
  assert.ok(styles.includes('cursor:pointer'));
  /* badge do hero também abre (chip some no mobile) */
  assert.ok(index.includes('class="hero4-badge" data-mj-expansao'));
});

test('modal pergunta e, se sim, abre formulário nome/telefone/cidade', () => {
  assert.ok(index.includes('Quer levar o MotoJá pra sua cidade?'));
  assert.ok(index.includes('id="expSim"'));
  assert.ok(index.includes('id="expNome"'));
  assert.ok(index.includes('id="expTelefone"'));
  assert.ok(index.includes('id="expCidade"'));
  assert.ok(index.includes('maxlength="80"'));
  assert.ok(index.includes('Obrigado pelo interesse'));
  assert.ok(js.includes("fetch('/api/expansao'"));
  assert.ok(!index.includes('onclick='), 'script inline no modal');
});

test('api valida nome, telefone BR e cidade; honeypot barra robô', () => {
  const v = api._internals.validar;
  assert.deepStrictEqual(
    v({ nome: 'Maria Silva', telefone: '(31) 99999-9999', cidade: 'Lafaiete - MG' }),
    { nome: 'Maria Silva', telefone: '31999999999', cidade: 'Lafaiete - MG' });
  assert.ok(v({ nome: 'M', telefone: '31999999999', cidade: 'Lafaiete' }).erro);
  assert.ok(v({ nome: 'Maria', telefone: '123', cidade: 'Lafaiete' }).erro);
  assert.ok(v({ nome: 'Maria', telefone: '(31) 89999-9999', cidade: 'Lafaiete' }).erro,
    'celular sem 9 aceito');
  assert.ok(v({ nome: 'Maria', telefone: '31999999999', cidade: '' }).erro);
  assert.strictEqual(v({ nome: 'Robo', telefone: '31999999999',
    cidade: 'X', site: 'http://spam' }).robo, true);
  assert.strictEqual(api._internals.telefoneValido('+55 31 99999-9999'), '31999999999');
  assert.strictEqual(api._internals.telefoneValido('(31) 3333-4444'), '3133334444');
});

test('migration: tabela de leads com RLS admin_can, sem is_admin()', () => {
  assert.ok(sql.includes('create table if not exists public.expansion_leads'));
  assert.ok(sql.includes('enable row level security'));
  assert.ok(sql.includes("admin_can('suporte', 'ver')"));
  assert.ok(sql.includes("admin_can('suporte', 'mexer')"));
  assert.ok(sql.includes('revoke all on public.expansion_leads from public, anon, authenticated'));
  assert.ok(sql.includes('on public.expansion_leads (telefone, lower(cidade))'));
  assert.ok(!sql.includes('is_admin()'), 'migration nova usando is_admin()');
});

test('admin vê leads de expansão e menu injeta o link', () => {
  assert.ok(adminHtml.includes('Expansão — levar o MotoJá pra outra cidade'));
  assert.ok(adminJs.includes("from('expansion_leads')"));
  assert.ok(app.includes("exLink.href = 'expansao.html'"));
});
