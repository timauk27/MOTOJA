/* Sanidade do repo: páginas públicas existem e nenhum HTML carrega
   texto/atributo que já foi decidido remover.
   Se este teste falhar listando arquivos, a correção é no HTML listado
   (não afrouxar o teste). */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');

const PAGINAS_PUBLICAS = [
  'index.html',
  'pedir.html',
  'entrega.html',
  'entrega-entre-rios-de-minas.html',
  'mototaxi-entre-rios-de-minas.html',
  'leva-e-traz.html',
  'login.html',
  'cadastro.html',
  'cadastro-motorista.html',
  'recuperar-senha.html',
  'dashboard.html',
  'motorista.html',
  'perfil.html',
  'historico.html',
  'ajuda.html',
  'instalar.html',
  'offline.html',
  'termos.html',
  'privacidade.html',
  'exclusao-de-dados.html',
];

function htmlsRecursivo(dir) {
  const achados = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entrada.name === 'node_modules' || entrada.name.startsWith('.')) continue;
    const caminho = path.join(dir, entrada.name);
    if (entrada.isDirectory()) achados.push(...htmlsRecursivo(caminho));
    else if (entrada.name.endsWith('.html')) achados.push(caminho);
  }
  return achados;
}

test('páginas públicas existem', () => {
  const faltando = PAGINAS_PUBLICAS.filter(
    (pagina) => !fs.existsSync(path.join(RAIZ, pagina))
  );
  assert.deepEqual(faltando, [], `páginas faltando: ${faltando.join(', ')}`);
});

test('arquivos-base do site existem (PWA, API, config)', () => {
  for (const arquivo of ['sw.js', 'manifest.json', 'vercel.json', 'package.json', 'api/health.js']) {
    assert.ok(fs.existsSync(path.join(RAIZ, arquivo)), arquivo);
  }
});

test('nenhum HTML afirma "mototáxi ativo no piloto"', () => {
  const infratores = htmlsRecursivo(RAIZ)
    .filter((arquivo) => /mototáxi ativo no piloto/i.test(fs.readFileSync(arquivo, 'utf8')))
    .map((arquivo) => path.relative(RAIZ, arquivo));
  assert.deepEqual(infratores, [], `texto proibido em: ${infratores.join(', ')}`);
});

test('nenhum HTML usa minlength="6" em senha', () => {
  const infratores = htmlsRecursivo(RAIZ)
    .filter((arquivo) => /minlength\s*=\s*["']6["']/.test(fs.readFileSync(arquivo, 'utf8')))
    .map((arquivo) => path.relative(RAIZ, arquivo));
  assert.deepEqual(infratores, [], `minlength="6" em: ${infratores.join(', ')}`);
});

test('package.json mantém a dependência pg e o script de teste', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(RAIZ, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies && pkg.dependencies.pg, 'dependência pg sumiu');
  assert.ok(pkg.scripts && pkg.scripts.test, 'script "test" sumiu');
});
