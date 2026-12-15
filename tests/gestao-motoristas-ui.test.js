/* Gestão de Motoristas redesenhada: lista limpa, sem dado sensível
   exposto; ficha completa só ao clicar; busca e filtros presentes. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(raiz, 'js/admin-motoristas.js'), 'utf8');
const html = fs.readFileSync(path.join(raiz, 'admin/motoristas.html'), 'utf8');
const css = fs.readFileSync(path.join(raiz, 'styles.css'), 'utf8');

test('linha da lista não expõe CPF, CNH, telefone, placa nem documento', () => {
  const inicio = js.indexOf('function linha(d)');
  const fim = js.indexOf('function secao(');
  assert.ok(inicio > -1 && fim > inicio);
  const linha = js.slice(inicio, fim);
  for (const proibido of ['d.cpf', 'cnh_number', 'd._tel', 'd.plate', 'docsHtml', 'd._email', 'birth_date', '_falta']) {
    assert.ok(!linha.includes(proibido), 'linha expõe ' + proibido);
  }
  for (const esperado of ['d._nome', 'MODO_LABEL', 'FILA_LABEL', 'presenca(d)', 'data-ficha']) {
    assert.ok(linha.includes(esperado), 'linha sem ' + esperado);
  }
});

test('busca e filtros por status e modalidade existem e ligam no JS', () => {
  for (const id of ['gmBusca', 'gmFiltroStatus', 'gmFiltroModo', 'gmContagem']) {
    assert.ok(html.includes('id="' + id + '"'), 'html sem #' + id);
    assert.ok(js.includes("getElementById('" + id + "')"), 'js não usa #' + id);
  }
  assert.ok(html.includes('maxlength="80"'), 'busca sem maxlength');
});

test('ficha lateral tem seções e ações completas', () => {
  for (const trecho of ['Contato', 'Dados pessoais', 'Requisitos', 'Documentos', 'Moto', 'Histórico',
    'Ligar', 'Mandar mensagem no Zap', 'Aprovar motorista', 'Pedir correção', 'Recusar',
    'Bloquear', 'Desbloquear', 'data-doc-ver', 'data-doc-ok', 'data-doc-no', 'gm-ficha']) {
    assert.ok(js.includes(trecho), 'ficha sem: ' + trecho);
  }
  assert.ok(css.includes('.gm-ficha{'), 'css sem painel lateral');
  assert.ok(css.includes('#0B2A4A') || css.includes('var(--navy)'), 'css sem azul marinho');
});

test('filas e alerta só de completo continuam', () => {
  assert.ok(js.includes("d._fila === 'pronto'"), 'fila de prontos sumiu');
  assert.ok(js.includes('alerta.hidden = prontos.length === 0'), 'alerta não é só de completo');
  assert.ok(js.includes('MJ.driverQueue'), 'régua de fila não usada');
});

test('sem script inline na página', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), 'script inline encontrado');
  assert.ok(!/\son\w+=/.test(html), 'handler inline encontrado');
});
