/* Segurança / MFA do admin + padrão seguro de poder:
   admin_level vazio/null/desconhecido = limitado, nunca total.
   Tela de MFA usa TOTP do Supabase Auth (enroll/challenge/verify),
   lista fatores, remove com confirmação e mostra o AAL da sessão.
   QR/chave secreta só na tela: nada de storage/console/URL. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const raiz = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(raiz, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(raiz, 'admin/mfa.html'), 'utf8');
const js = fs.readFileSync(path.join(raiz, 'js/admin-mfa.js'), 'utf8');

/* Carrega o app.js num contexto mínimo só para exercitar as
   funções puras de nível/permissão (window.MJ). */
function carregarMJ() {
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(app, sandbox);
  return sandbox.window.MJ;
}

test('padrão seguro: só admin_level total explícito é admin total', () => {
  const MJ = carregarMJ();
  assert.equal(MJ.adminTotal({ role: 'admin', admin_level: 'total' }), true);
  for (const nivel of ['limitado', '', null, undefined, 'TOTAL', 'qualquer']) {
    assert.equal(
      MJ.adminTotal({ role: 'admin', admin_level: nivel }), false,
      'admin_level ' + JSON.stringify(nivel) + ' virou total');
    assert.equal(
      MJ.adminTotal({ role: 'admin', admin_level: nivel, admin_role: null }),
      false, 'sem cargo e sem nível virou total');
  }
  assert.equal(MJ.adminTotal({ role: 'admin' }), false, 'sem coluna virou total');
  assert.equal(MJ.adminTotal({ role: 'customer', admin_level: 'total' }), false);
  assert.equal(MJ.adminTotal(null), false);
  assert.ok(!app.includes('return !profile.admin_role'),
    'fallback antigo (sem cargo = total) ainda existe');
});

test('admin sem nível cai em limitado assistente, sem usuários/financeiro', () => {
  const MJ = carregarMJ();
  for (const perfil of [
    { role: 'admin', admin_level: null, is_active: true },
    { role: 'admin', admin_level: '', is_active: true },
    { role: 'admin', is_active: true },
  ]) {
    const perms = MJ.adminPermissions(perfil);
    assert.equal(perms.usuarios, 'nenhum');
    assert.equal(perms.financeiro, 'nenhum');
    assert.notEqual(perms.motoristas, 'mexer');
    assert.equal(MJ.adminCargoRotulo(perfil), 'Admin · Assistente');
  }
  const total = MJ.adminPermissions(
    { role: 'admin', admin_level: 'total', is_active: true });
  for (const area of ['motoristas', 'entregas', 'financeiro', 'banners', 'usuarios']) {
    assert.equal(total[area], 'mexer', 'total sem mexer em ' + area);
  }
});

test('menu admin ganha link Segurança / MFA para todo admin', () => {
  assert.ok(app.includes("'Segurança / MFA'"), 'app.js sem o link de MFA');
  assert.ok(app.includes("mfaLink.href = 'mfa.html'"), 'link sem destino mfa.html');
  assert.ok(app.includes('a[href="mfa.html"]'), 'sem trava contra link duplicado');
  assert.ok(html.includes('<a href="mfa.html" class="on">Segurança / MFA</a>'),
    'tela de MFA sem o link ativo no menu');
});

test('tela de MFA: enroll TOTP, challenge+verify, fatores, AAL', () => {
  for (const trecho of ['auth.mfa', "enroll({ factorType: 'totp'",
    'api.challenge({ factorId:', 'api.verify({', 'challengeId: desafio.data.id',
    'api.listFactors()', 'api.unenroll({ factorId:',
    'api.getAuthenticatorAssuranceLevel()', 'currentLevel', 'nextLevel',
    'aal2', 'MJ.guardAdmin()']) {
    assert.ok(js.includes(trecho), 'admin-mfa.js sem: ' + trecho);
  }
  /* Remover pede confirmação, com aviso do único fator ativo. */
  assert.ok(js.includes('confirm(aviso)'), 'remover sem confirmação');
  assert.ok(js.includes('ÚNICO fator ativo'), 'sem aviso do único fator');
  /* Código validado como 6 dígitos antes de ir ao servidor. */
  assert.ok(js.includes('/^\\d{6}$/'), 'sem validação do código');
});

test('QR e chave secreta só na tela, apagados ao sair do fluxo', () => {
  for (const proibido of ['localStorage.', 'sessionStorage.', 'console.',
    'document.cookie', 'location.href =', 'history.']) {
    assert.ok(!js.includes(proibido), 'admin-mfa.js usa ' + proibido);
  }
  /* Chave por textContent (nunca innerHTML) e QR só data:image. */
  assert.ok(js.includes('segredoTexto.textContent = r.data.totp.secret'),
    'chave não vai por textContent');
  assert.ok(!js.includes('innerHTML = r.data'), 'segredo via innerHTML');
  assert.ok(js.includes('data:image\\/(svg\\+xml|png);'),
    'QR sem trava de formato data:image');
  assert.ok(js.includes("qrImg.removeAttribute('src')"), 'QR não é apagado');
  assert.ok(js.includes("segredoTexto.textContent = ''"), 'chave não é apagada');
  /* Nome do fator (dado do banco) sempre escapado na lista. */
  assert.ok(js.includes('MJ.esc(nome)'), 'nome do fator sem escape');
  assert.ok(js.includes('MJ.esc(f.id)'), 'id do fator sem escape');
});

test('sem script inline na página e ids batem com o JS', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), 'script inline encontrado');
  assert.ok(!/\son\w+=/.test(html), 'handler inline encontrado');
  assert.ok(html.includes('../js/admin-mfa.js'), 'página sem admin-mfa.js');
  assert.ok(html.includes('content="noindex"'), 'página sem noindex');
  for (const id of ['aalEstado', 'aalDetalhe', 'listaFatores', 'nomeFator',
    'btnNovoFator', 'enrollBox', 'qrImg', 'segredoTexto', 'codigoMfa',
    'btnConfirmarCodigo', 'btnCancelarEnroll', 'mfaStatus', 'logoutLink']) {
    assert.ok(html.includes('id="' + id + '"'), 'html sem #' + id);
    assert.ok(js.includes("getElementById('" + id + "')"), 'js não usa #' + id);
  }
});
