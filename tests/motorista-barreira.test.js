/* Barreira do cadastro de motorista: régua de completo/fila (app.js). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const codigo = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const janela = { MOTOJA_CONFIG: {}, addEventListener() {} };
vm.runInNewContext(codigo, { window: janela, location: { hostname: 'x', pathname: '/' },
  document: { querySelector: () => null, querySelectorAll: () => [] },
  localStorage: { removeItem() {} }, Intl, console, setTimeout, clearTimeout });
const MJ = janela.MJ;

const completo = {
  status: 'pending', cpf: '529.982.247-25', cnh_number: '12345678901',
  plate: 'ABC1D23', birth_date: '1990-01-01', cnh_category: 'AB',
  cnh_category_a_since: '2015-01-01', cnh_ear: true,
  specialized_course_completed: true, reflective_vest: true,
  vehicle_rental_category: true, service_mode: 'entregador',
  phone_verified_at: '2026-12-14T00:00:00Z',
  created_at: new Date().toISOString(), updated_at: new Date().toISOString()
};
const docs = ['photo', 'cnh', 'course_certificate', 'vehicle_document']
  .map((doc_type) => ({ doc_type, status: 'pending' }));

test('telefone, CPF, placa e CNH válidos/inválidos', () => {
  assert.equal(MJ.telefoneValido('(31) 99988-7766'), true);
  assert.equal(MJ.telefoneValido('99988-7766'), false);
  assert.equal(MJ.telefoneValido('(31) 8888-7766'), true);
  assert.equal(MJ.telefoneE164('(31) 99988-7766'), '+5531999887766');
  assert.equal(MJ.cpfValido('529.982.247-25'), true);
  assert.equal(MJ.cpfValido('111.111.111-11'), false);
  assert.equal(MJ.cpfValido('529.982.247-24'), false);
  assert.equal(MJ.placaValida('ABC-1234'), true);
  assert.equal(MJ.placaValida('ABC1D23'), true);
  assert.equal(MJ.placaValida('TESTE01'), false);
  assert.equal(MJ.cnhValida('12345678901'), true);
  assert.equal(MJ.cnhValida('123'), false);
});

test('cadastro completo entra na fila de prontos', () => {
  assert.equal(MJ.driverMissing(completo, docs, '(31) 99988-7766').length, 0);
  assert.equal(MJ.driverQueue(completo, docs, '(31) 99988-7766'), 'pronto');
});

test('incompleto não entra na fila e lista o que falta', () => {
  const ze = { ...completo, cnh_ear: false, reflective_vest: false,
    vehicle_rental_category: false, phone_verified_at: null };
  const falta = MJ.driverMissing(ze, [], '');
  assert.ok(falta.some((f) => f.includes('telefone')));
  assert.ok(falta.some((f) => f.includes('EAR')));
  assert.ok(falta.some((f) => f.includes('CRLV')));
  assert.equal(MJ.driverQueue(ze, [], ''), 'incompleto');
});

test('incompleto parado há mais de 15 dias expira das filas', () => {
  const velho = { ...completo, cnh_ear: false,
    updated_at: new Date(Date.now() - 16 * 24 * 3600 * 1000).toISOString() };
  assert.equal(MJ.driverQueue(velho, docs, '(31) 99988-7766'), 'expirado');
});

test('boas-vindas preparada com nome e painel', () => {
  const msg = MJ.driverWelcomeMessage('João Silva');
  assert.ok(msg.includes('João'));
  assert.ok(msg.includes('motorista.motoja.eaclique.com.br'));
});
