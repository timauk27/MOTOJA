'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

test('gitignore trava CSV/seed de pré-cadastro fora do GitHub', () => {
  const gi = ler('.gitignore');
  assert.ok(gi.includes('seed-pre-cadastro-*.sql'));
  assert.ok(gi.includes('lojas-entre-rios-receita'));
  assert.ok(!fs.existsSync(path.join(raiz,
    'supabase/seed-pre-cadastro-lojas-entre-rios-2026-12-15.sql')));
});

test('pré-cadastro minimizado: sem phone/email na migration e na API', () => {
  const sql = ler('supabase/migration-pre-cadastro-lojas-receita-2026-12-15.sql');
  const tabela = sql.split('create table if not exists public.store_pre_registrations')[1]
    .split(');')[0];
  assert.ok(!/^\s*phone text/m.test(tabela));
  assert.ok(!/^\s*email text/m.test(tabela));
  assert.ok(sql.includes('admin_delete_store_pre_registration'));
  assert.ok(!/phone: limpa|email: limpa/.test(ler('api/cnpj.js')));
  assert.ok(ler('js/cadastro.js').includes('Dados públicos da Receita Federal'));
  assert.ok(ler('privacidade.html').includes('Pré-cadastro de empresas'));
});

test('assistente virtual se apresenta e oferece humano; GPS avisa privacidade', () => {
  const ig = require('../api/_instagram');
  assert.ok(ig.saudacao().includes('assistente virtual do MotoJá'));
  assert.ok(ig.saudacao().includes('"atendente"'));
  const cc = ler('confirmar-corrida.html');
  assert.ok(cc.includes('só pra esta corrida'));
  assert.ok(cc.includes('href="privacidade.html"'));
});

test('tela de auditoria geral só admin total, rota no vercel', () => {
  assert.ok(fs.existsSync(path.join(raiz, 'admin/auditoria.html')));
  const js = ler('js/admin-auditoria.js');
  assert.ok(js.includes("from('audit_log')"));
  assert.ok(js.includes('adminTotal'));
  assert.ok(ler('vercel.json').includes('auditoria'));
  assert.ok(ler('app.js').includes('auditoria.html'));
});

test('geocodificação escolhe melhor candidato, não o primeiro', () => {
  const rota = ler('api/_rota.js');
  assert.ok(rota.includes('limit=5'));
  assert.ok(rota.includes('house_number'));
  assert.ok(rota.includes('RAIO_MAX_KM'));
});
