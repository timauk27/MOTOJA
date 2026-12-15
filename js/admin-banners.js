(async function () {
  'use strict';
  var s = await MJ.guardAdmin('banners');
  if (!s) return;
    document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });

  var AUDIENCE = { empresa: 'Empresa / lojista', motorista: 'Motorista', cliente: 'Cliente (aviso)', 'cliente como funciona 1/3': 'Cliente como funciona 1/3', 'cliente como funciona 2/3': 'Cliente como funciona 2/3', 'cliente como funciona 3/3': 'Cliente como funciona 3/3' };
  var fieldsBox = document.getElementById('bannerFields');
  var previewBox = document.getElementById('bannerPreview');
  var note = document.getElementById('saveNote');
  var banners = MJBanners.DEFAULTS;
  var podeMexer = MJ.canAdmin(s, 'banners', 'mexer');
  if (!podeMexer) {
    /* Cargo só de ver: campos travados, sem salvar/restaurar. */
    var travar = function () {
      document.querySelectorAll('#bannerFields input, #bannerFields textarea, #bannerFields select')
        .forEach(function (el) { el.disabled = true; });
      ['saveBtn', 'restoreBtn'].forEach(function (id) {
        var b = document.getElementById(id); if (b) b.remove();
      });
      if (note) note.textContent = 'Seu cargo só vê os banners: editar fica com quem tem permissão de mexer.';
    };
    travar();
    new MutationObserver(travar).observe(fieldsBox, { childList: true });
  }

  function imgSrc(src) {
    if (!src) return '';
    return /^(https?:|data:|\/)/.test(src) ? src : '../' + src.replace(/^\.\.\//, '');
  }
  function field(i, name, label, value, attrs) {
    return '<label for="b' + i + '-' + name + '">' + label + '</label>'
      + '<input id="b' + i + '-' + name + '" data-i="' + i + '" data-field="' + name + '" value="' + MJ.esc(value) + '" ' + (attrs || '') + '>';
  }
  function renderFields() {
    fieldsBox.innerHTML = banners.map(function (b, i) {
      return '<fieldset class="card banner-edit"><legend><strong>Banner ' + (i + 1) + ' — ' + MJ.esc(AUDIENCE[b.audience] || b.audience) + '</strong></legend>'
        + field(i, 'eyebrow', 'Etiqueta (texto pequeno acima do título)', b.eyebrow, 'maxlength="60"')
        + field(i, 'title', 'Título', b.title, 'required maxlength="90"')
        + '<label for="b' + i + '-subtitle">Subtítulo</label>'
        + '<textarea id="b' + i + '-subtitle" data-i="' + i + '" data-field="subtitle" maxlength="260">' + MJ.esc(b.subtitle) + '</textarea>'
        + field(i, 'ctaText', 'Texto do botão', b.ctaText, 'required maxlength="40"')
        + field(i, 'ctaHref', 'Link do botão (ex.: pedir.html, cadastro.html, #mototaxi)', b.ctaHref, 'required maxlength="300"')
        + '<div class="row2"><div><label for="b' + i + '-theme">Cor de fundo</label>'
        + '<select id="b' + i + '-theme" data-i="' + i + '" data-field="theme">'
        + ['azul', 'amarelo', 'branco'].map(function (t) {
            return '<option value="' + t + '"' + (b.theme === t ? ' selected' : '') + '>' + t[0].toUpperCase() + t.slice(1) + '</option>';
          }).join('') + '</select></div>'
        + '<div>' + field(i, 'order', 'Ordem (1 aparece primeiro)', b.order, 'type="number" min="1" max="9" step="1"') + '</div></div>'
        + '<div class="banner-img-field"><label for="b' + i + '-image">Imagem do banner (URL ou caminho, ex.: assets/banners/banner-1-empresa-v15.svg)</label>'
        + '<input id="b' + i + '-image" data-i="' + i + '" data-field="image" maxlength="2000000" value="' + MJ.esc(b.image || '') + '" placeholder="https://… ou assets/banners/…">'
        + (b.image ? '<img src="' + MJ.esc(imgSrc(b.image)) + '" alt="Imagem atual do banner ' + (i + 1) + '">' : '<p class="mute small">Sem imagem: vale a cor de fundo.</p>')
        + '<div class="banner-img-actions"><label class="btn btn-line btn-sm" for="b' + i + '-upload">Enviar imagem do aparelho</label>'
        + '<input id="b' + i + '-upload" type="file" accept="image/*" data-upload="' + i + '" hidden>'
        + '<button class="btn btn-line btn-sm" type="button" data-remove-img="' + i + '">Remover imagem</button></div>'
        + '<p class="mute small">O envio redimensiona para 1600×900 no navegador antes de salvar.</p></div>'
        + '<label class="check-inline"><input type="checkbox" data-i="' + i + '" data-field="active"' + (b.active ? ' checked' : '') + '> Banner ativo na home</label>'
        + '</fieldset>';
    }).join('');
  }
  function readForm() {
    return banners.map(function (b, i) {
      var out = Object.assign({}, b);
      fieldsBox.querySelectorAll('[data-i="' + i + '"]').forEach(function (el) {
        var f = el.getAttribute('data-field');
        out[f] = f === 'active' ? el.checked : f === 'order' ? (+el.value || b.order) : el.value.trim();
      });
      return out;
    });
  }
  function renderPreview(list) {
    var ativos = MJBanners.activeSorted(list);
    previewBox.innerHTML = ativos.length ? ativos.map(function (b) {
      return '<article class="banner-slide theme-' + MJ.esc(b.theme) + (b.image ? ' has-image' : '') + ' is-on"'
        + (b.image ? ' style="background-image:linear-gradient(90deg,rgba(11,42,74,.82),rgba(11,42,74,.35) 55%,rgba(11,42,74,.08)),url(' + MJ.esc(imgSrc(b.image)) + ');background-size:cover;background-position:center right;background-repeat:no-repeat"' : '') + '>'
        + '<p class="banner-eyebrow">' + MJ.esc(b.eyebrow) + '</p>'
        + '<h2>' + MJ.esc(b.title) + '</h2><p>' + MJ.esc(b.subtitle) + '</p>'
        + '<a class="btn' + (b.theme === 'azul' ? '' : ' btn-dark') + '" href="../' + MJ.esc(b.ctaHref.replace(/^\.\.\//, '')) + '">' + MJ.esc(b.ctaText) + '</a></article>';
    }).join('') : '<div class="card"><p><strong>Nenhum banner ativo.</strong> A home mostra os banners padrão se nada estiver salvo; com tudo desativado no banco, a home volta aos padrões.</p></div>';
  }
  fieldsBox.addEventListener('input', function () { renderPreview(readForm()); });
  fieldsBox.addEventListener('change', function () { renderPreview(readForm()); });
  fieldsBox.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-remove-img]'); if (!btn) return;
    var list = readForm();
    list[+btn.getAttribute('data-remove-img')].image = '';
    banners = list; renderFields(); renderPreview(banners);
  });
  fieldsBox.addEventListener('change', function (e) {
    var input = e.target.closest('[data-upload]'); if (!input || !input.files[0]) return;
    var arquivo = input.files[0];
    if (arquivo.size > 8 * 1024 * 1024) { MJ.toast('Imagem maior que 8 MB. Envie uma menor.'); input.value=''; return; }
    if (['image/jpeg','image/png','image/webp'].indexOf(arquivo.type) === -1) { MJ.toast('Envie imagem JPG, PNG ou WebP.'); input.value=''; return; }
    var i = +input.getAttribute('data-upload');
    var url = URL.createObjectURL(input.files[0]);
    var img = new Image();
    img.onload = function () {
      var canvas = document.createElement('canvas');
      canvas.width = 1600; canvas.height = 900;
      var ctx = canvas.getContext('2d');
      var scale = Math.max(1600 / img.width, 900 / img.height);
      var w = img.width * scale, h = img.height * scale;
      ctx.drawImage(img, (1600 - w) / 2, (900 - h) / 2, w, h);
      URL.revokeObjectURL(url);
      var list = readForm();
      list[i].image = canvas.toDataURL('image/jpeg', 0.82);
      banners = list; renderFields(); renderPreview(banners);
      MJ.toast('Imagem pronta na pré-visualização. Clique em Salvar banners.');
    };
    img.onerror = function () { URL.revokeObjectURL(url); MJ.toast('Não consegui ler essa imagem.'); };
    img.src = url;
  });
  document.getElementById('bannersForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var list = readForm();
    var invalido = list.some(function (b) { return !b.title || !b.ctaText || !b.ctaHref; });
    if (invalido) { MJ.toast('Confira título, texto e link do botão de cada banner.'); return; }
    MJBanners.saveRemote(list).then(function (r) {
      if (r.error) { MJ.toast('Não foi possível salvar no banco: ' + MJ.errMsg(r.error)); return; }
      banners = list; renderFields(); renderPreview(banners);
      note.textContent = r.imageNotSaved ? 'Banners salvos, mas a imagem ainda não: rode supabase/migration-banners-imagem.sql no Supabase e salve de novo.' : 'Banners salvos no banco. A home já lê os ativos de lá.';
      MJ.toast('Banners salvos no banco.');
    });
  });
  document.getElementById('restoreBtn').addEventListener('click', function () {
    MJBanners.resetRemote().then(function (r) {
      if (r.error) { MJ.toast('Não foi possível restaurar: ' + MJ.errMsg(r.error)); return; }
      banners = MJBanners.DEFAULTS; renderFields(); renderPreview(banners);
      note.textContent = 'Banners padrão restaurados: cliente, cliente como funciona 1/3, 2/3 e 3/3, empresa e motorista.';
      MJ.toast('Padrão restaurado no banco.');
    });
  });
  renderFields(); renderPreview(banners);
  MJBanners.loadForAdmin().then(function (list) { banners = list; renderFields(); renderPreview(banners); });
})();
