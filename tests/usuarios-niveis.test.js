/* Usuários e níveis: lista limpa, ficha com ferramentas, cargos
   limitados com permissão por aba e confirmação forte p/ admin total. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(raiz, 'js/admin-usuarios.js'), 'utf8');
const app = fs.readFileSync(path.join(raiz, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(raiz, 'admin/usuarios.html'), 'utf8');
const sql = fs.readFileSync(
  path.join(raiz, 'supabase/migration-usuarios-niveis-2026-12-14.sql'), 'utf8');

test('linha da lista não expõe e-mail nem telefone', () => {
  const inicio = js.indexOf('function linha(u)');
  const fim = js.indexOf('function render()');
  assert.ok(inicio > -1 && fim > inicio);
  const linha = js.slice(inicio, fim);
  for (const proibido of ['u.email', 'u.phone', 'blocked_reason', 'created_at']) {
    assert.ok(!linha.includes(proibido), 'linha expõe ' + proibido);
  }
  /* Pacote 3: badge de status vem de statusDe(u)
     (Ativo/Bloqueado/Arquivado/Anonimizado). */
  for (const esperado of ['u.full_name', 'cargoDe(u)', 'data-ficha', 'statusDe(u)']) {
    assert.ok(linha.includes(esperado), 'linha sem ' + esperado);
  }
});

test('ficha tem ferramentas ativas completas', () => {
  for (const trecho of ['Aviso no Zap', 'Aviso por e-mail', 'Bloquear com motivo',
    'Desbloquear', 'Forçar logout', 'Enviar link de senha nova', 'Nota interna',
    'Histórico de gestão', 'Vínculo e atividade', 'O que este admin pode',
    'adminSetUserBlocked', 'adminForceLogout', 'adminAddUserNote',
    'resetPasswordForEmail', 'captchaToken']) {
    assert.ok(js.includes(trecho), 'ficha sem: ' + trecho);
  }
});

test('cargos limitados com permissão por aba', () => {
  for (const cargo of ['operador', 'suporte', 'financeiro', 'assistente']) {
    assert.ok(app.includes(cargo + ':'), 'app.js sem cargo ' + cargo);
    assert.ok(sql.includes("'" + cargo + "'"), 'migration sem cargo ' + cargo);
  }
  for (const area of ['motoristas', 'entregas', 'financeiro', 'banners', 'usuarios']) {
    assert.ok(app.includes("'" + area + "'"), 'app.js sem área ' + area);
  }
  assert.ok(app.includes("out.usuarios = 'nenhum'"),
    'limitado poderia gerenciar usuários');
  assert.ok(app.includes('guardAdmin'), 'sem guard por área');
  for (const pagina of ['motoristas', 'entregas', 'financeiro', 'banners']) {
    const tela = fs.readFileSync(path.join(raiz, 'js/admin-' + pagina + '.js'), 'utf8');
    assert.ok(tela.includes("guardAdmin('" + pagina + "')"),
      pagina + ' sem guardAdmin da área');
  }
});

test('admin total pede confirmação digitada e limitado nunca vira total no fallback', () => {
  assert.ok(js.includes("digitado !== 'ADMIN TOTAL'"), 'sem confirmação forte');
  assert.ok(js.includes('NÃO virou admin total'), 'fallback perigoso');
  assert.ok(js.includes('adminsTotaisAtivos() <= 1'), 'sem trava do último total');
});

test('migration trava no servidor', () => {
  for (const trecho of ['is_admin_total()', 'admin_can(', 'admin_set_user_access',
    'admin_set_user_blocked', 'admin_force_logout', 'admin_add_user_note',
    'admin_user_notes', 'enable row level security', 'audit_log',
    'guard_profile_update', 'auth.sessions', 'auth.refresh_tokens']) {
    assert.ok(sql.includes(trecho), 'migration sem: ' + trecho);
  }
});

test('sem script inline na página', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), 'script inline encontrado');
  assert.ok(!/\son\w+=/.test(html), 'handler inline encontrado');
  for (const id of ['unBusca', 'unFiltroNivel', 'unFiltroStatus', 'unContagem']) {
    assert.ok(html.includes('id="' + id + '"'), 'html sem #' + id);
    assert.ok(js.includes("getElementById('" + id + "')"), 'js não usa #' + id);
  }
});
