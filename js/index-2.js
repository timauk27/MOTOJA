/* v9: carrossel de 6 banners lidos de public.home_banners
   (editáveis em admin/banners.html) + abas "como funciona" */
(async function () {
  'use strict';
  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var track = document.getElementById('bannerTrack');
  var dotsBox = document.getElementById('bannerDots');
  var status = document.getElementById('bannerStatus');
  var carousel = document.getElementById('bannerCarousel');
  var banners = window.MJBanners ? MJBanners.activeSorted(await MJBanners.loadRemote()) : [];
  if (track && banners.length) {
    track.innerHTML = banners.map(function (b, i) {
      var dark = b.theme === 'azul';
      var img = b.image ? ' has-image' : '';
      var bg = b.image ? (i === 0
        ? ' style="background-image:linear-gradient(90deg,rgba(11,42,74,.55),rgba(11,42,74,.18) 52%,rgba(11,42,74,0) 68%),url(' + esc(b.image) + ');background-size:cover;background-position:center right;background-repeat:no-repeat"'
        : ' data-bg="' + esc(b.image) + '"') : '';
      return '<article class="banner-slide theme-' + esc(b.theme) + img + (i === 0 ? ' is-on' : '') + '" role="group" aria-roledescription="banner" aria-label="' + (i + 1) + ' de ' + banners.length + ': ' + esc(b.audience) + '"' + (i === 0 ? '' : ' hidden') + bg + '>'
        + '<p class="banner-eyebrow">' + esc(b.eyebrow) + '</p>'
        + '<h2>' + esc(b.title) + '</h2><p>' + esc(b.subtitle) + '</p>'
        + '<a class="btn' + (dark ? '' : ' btn-dark') + '" href="' + esc(b.ctaHref) + '">' + esc(b.ctaText) + '</a></article>';
    }).join('');
  }
  var slides = track ? Array.prototype.slice.call(track.children) : [];
  var atual = 0, timer = null, pausado = false;
  var reduzMovimento = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function mostrar(i, foco) {
    if (!slides.length) return;
    atual = (i + slides.length) % slides.length;
    slides.forEach(function (slide, j) {
      var on = j === atual;
      slide.classList.toggle('is-on', on);
      slide.hidden = !on;
      /* Fundo do banner só baixa quando o slide aparece (home leve). */
      if (on && slide.getAttribute('data-bg')) {
        slide.style.backgroundImage = 'linear-gradient(90deg,rgba(11,42,74,.55),rgba(11,42,74,.18) 52%,rgba(11,42,74,0) 68%),url(' + slide.getAttribute('data-bg') + ')';
        slide.style.backgroundSize = 'cover';
        slide.style.backgroundPosition = 'center right';
        slide.style.backgroundRepeat = 'no-repeat';
        slide.removeAttribute('data-bg');
      }
    });
    Array.prototype.forEach.call(dotsBox.children, function (dot, j) {
      dot.classList.toggle('is-on', j === atual);
      dot.setAttribute('aria-selected', j === atual);
      dot.tabIndex = j === atual ? 0 : -1;
    });
    if (status) status.textContent = 'Banner ' + (atual + 1) + ' de ' + slides.length;
    if (foco && dotsBox.children[atual]) dotsBox.children[atual].focus();
  }
  function parar() { if (timer) { clearInterval(timer); timer = null; } }
  function girar() {
    parar();
    if (reduzMovimento || pausado || slides.length < 2) return;
    timer = setInterval(function () { mostrar(atual + 1); }, 5000);
  }
  if (carousel && slides.length) {
    dotsBox.innerHTML = slides.map(function (_, i) {
      return '<button type="button" class="carousel-dot" role="tab" aria-label="Ir para o banner ' + (i + 1) + '" aria-selected="' + (i === 0) + '"></button>';
    }).join('');
    dotsBox.addEventListener('click', function (e) {
      var dot = e.target.closest('.carousel-dot'); if (!dot) return;
      mostrar(Array.prototype.indexOf.call(dotsBox.children, dot)); girar();
    });
    document.getElementById('bannerPrev').addEventListener('click', function () { mostrar(atual - 1); girar(); });
    document.getElementById('bannerNext').addEventListener('click', function () { mostrar(atual + 1); girar(); });
    ['mouseenter', 'focusin', 'touchstart'].forEach(function (ev) {
      carousel.addEventListener(ev, function () { pausado = true; parar(); }, { passive: true });
    });
    ['mouseleave', 'focusout'].forEach(function (ev) {
      carousel.addEventListener(ev, function () { pausado = false; girar(); });
    });
    carousel.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { mostrar(atual - 1); girar(); }
      if (e.key === 'ArrowRight') { mostrar(atual + 1); girar(); }
    });
    document.addEventListener('visibilitychange', function () { document.hidden ? parar() : girar(); });
    mostrar(0); girar();
  }
  /* Abas como funciona: cliente / empresa / motorista */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.how-tab'));
  function ativarTab(tab, foco) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.classList.toggle('is-on', on);
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      var painel = document.getElementById(t.getAttribute('aria-controls'));
      if (painel) painel.hidden = !on;
    });
    if (foco) tab.focus();
  }
  tabs.forEach(function (tab, i) {
    tab.addEventListener('click', function () { ativarTab(tab); });
    tab.addEventListener('keydown', function (e) {
      var j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
      if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
      if (j !== null) { e.preventDefault(); ativarTab(tabs[j], true); }
    });
  });
})();
