/* Turnstile nas telas de autenticação: widget presente, token enviado
   nas options do Supabase Auth, CSP liberando a Cloudflare e nenhum
   script inline novo. A secret key nunca entra no repo. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');

const TELAS = ['login.html', 'cadastro.html', 'cadastro-motorista.html', 'recuperar-senha.html'];

test('site key pública está no config e secret não está no repo', () => {
  assert.match(ler('config.js'), /TURNSTILE_SITE_KEY:\s*"0x4AAAAAAGv5CI275EI_n_v-"/);
  for (const f of ['config.js', 'app.js', 'js/captcha.js']) {
    assert.doesNotMatch(ler(f), /TURNSTILE_SECRET|secret[_-]?key\s*[:=]\s*["']0x/i, f);
  }
});

test('widget Turnstile presente nas telas de login/cadastro/recuperar', () => {
  for (const tela of TELAS) {
    const html = ler(tela);
    assert.match(html, /class="mj-turnstile"/, tela);
    assert.match(html, /mj-turnstile-status/, tela);
    assert.match(html, /js\/captcha\.js\?v=1/, tela);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, tela + ' sem script inline');
  }
});

test('captchaToken vai nas options de signIn/signUp/OTP/reset', () => {
  const app = ler('app.js');
  assert.match(app, /signInWithOtp\(phone, captchaToken\)/);
  assert.match(app, /signInPassword\(email, password, captchaToken\)/);
  assert.match(app, /signUp\(email, password, fullName, phone, captchaToken\)/);
  assert.ok((app.match(/options\.captchaToken = captchaToken/g) || []).length >= 3);
  assert.match(ler('js/recuperar-senha.js'), /captchaToken:token/);
  for (const f of ['js/login.js', 'js/cadastro.js', 'js/cadastro-motorista.js', 'js/recuperar-senha.js']) {
    assert.match(ler(f), /MJCaptcha\.require\(\)/, f);
    assert.match(ler(f), /MJCaptcha\.reset\(\)/, f);
  }
});

test('CSP libera challenges.cloudflare.com em script/frame/connect sem unsafe-inline', () => {
  const vercel = JSON.parse(ler('vercel.json'));
  const csp = vercel.headers
    .flatMap((h) => h.headers)
    .find((h) => h.key === 'Content-Security-Policy').value;
  assert.match(csp, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /connect-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
});

test('helper carrega a API oficial com fallback claro', () => {
  const captcha = ler('js/captcha.js');
  assert.match(captcha, /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js\?render=explicit/);
  assert.match(captcha, /não carregou/);
  assert.match(captcha, /expired-callback/);
  assert.match(captcha, /error-callback/);
});
