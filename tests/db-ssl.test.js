'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { limpaUrl } = require('../api/_db.js');

test('limpaUrl remove sslmode que atropelava o ssl explícito (bug 2026-12-16)', () => {
  const u = limpaUrl('postgres://u:p@host:5432/db?sslmode=require&uselibpqcompat=true&sslcert=x');
  assert.ok(!u.includes('sslmode'));
  assert.ok(!u.includes('uselibpqcompat'));
  assert.ok(!u.includes('sslcert'));
});

test('toda API com banco usa o _db compartilhado', () => {
  for (const f of ['criar-pedido.js', 'monitor.js', 'push.js', '_expansao.js', '_instagram-server.js']) {
    const s = fs.readFileSync(path.join(__dirname, '..', 'api', f), 'utf8');
    assert.ok(s.includes("require('./_db').db"), f);
    assert.ok(!s.includes('rejectUnauthorized'), f);
  }
});
