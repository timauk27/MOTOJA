/* Trava do limite do plano Hobby da Vercel: no máximo 12 Serverless
   Functions por deploy. Em 15/12/2026 o deploy do chip de expansão
   falhou duas vezes por isso (13ª função e, depois, entrada órfã
   "api/expansao.js" no vercel.json) antes de subir por rewrite.
   Rota nova entra por rewrite para função existente ou arquivo
   auxiliar com "_" na frente — nunca como função nova sem conferir. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const apiDir = path.join(raiz, 'api');

function funcoes() {
  return fs.readdirSync(apiDir)
    .filter((f) => f.endsWith('.js') && !f.startsWith('_'))
    .sort();
}

test('no máximo 12 funções serverless (limite do Hobby)', () => {
  const lista = funcoes();
  assert.ok(
    lista.length <= 12,
    `são ${lista.length} funções (${lista.join(', ')}); ` +
    'o Hobby aceita 12 — use rewrite para uma função existente ' +
    'ou auxiliar com "_" antes de publicar'
  );
});

test('toda entrada de "functions" no vercel.json existe em api/', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(raiz, 'vercel.json'), 'utf8'));
  for (const chave of Object.keys(cfg.functions || {})) {
    assert.ok(
      fs.existsSync(path.join(raiz, chave)),
      `"${chave}" está em functions mas o arquivo não existe — ` +
      'a Vercel recusa o deploy inteiro por entrada órfã'
    );
  }
});

test('rewrite para /api/... aponta para função existente', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(raiz, 'vercel.json'), 'utf8'));
  const existentes = new Set(funcoes().map((f) => '/api/' + f.replace(/\.js$/, '')));
  for (const rw of cfg.rewrites || []) {
    const destino = String(rw.destination || '').split('?')[0];
    if (destino.startsWith('/api/')) {
      assert.ok(
        existentes.has(destino),
        `rewrite ${rw.source} -> ${destino}, mas essa função não existe em api/`
      );
    }
  }
});
