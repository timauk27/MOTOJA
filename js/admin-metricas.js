/* MotoJá — Métricas de tráfego e funil (admin).
   Fonte única: public.analytics_events (medição própria, só com
   aceite no banner). Nada é inventado: sem evento, a tela diz que
   ainda não há dado. Horários sempre em America/Sao_Paulo.
   Leitura no banco: policy admin_can('metricas','ver') — admin
   total, cargo suporte ou cargo financeiro (migration
   migration-metricas-2026-12-15.sql). */
(function () {
  'use strict';

  var DIAS = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
  var DIAS_CURTO = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
  var fmt = null;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short'
    });
  } catch (e) { fmt = null; }
  var SEMANA_EN = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

  /* Data/hora do evento no fuso da cidade: {dia:'2026-12-15', hora:0-23, semana:0-6 seg-dom} */
  function partesSP(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    if (fmt) {
      var p = {};
      fmt.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
      return {
        dia: p.year + '-' + p.month + '-' + p.day,
        hora: (+p.hour) % 24,
        semana: SEMANA_EN[p.weekday] == null ? 0 : SEMANA_EN[p.weekday]
      };
    }
    return {
      dia: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
        '-' + String(d.getDate()).padStart(2, '0'),
      hora: d.getHours(), semana: (d.getDay() + 6) % 7
    };
  }
  function diaSP(agora) { return partesSP((agora || new Date()).toISOString()).dia; }
  function somaDias(dia, n) {
    var p = dia.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
    return d.toISOString().slice(0, 10);
  }
  function semanaDeDia(dia) {
    var p = dia.split('-').map(Number);
    return (new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() + 6) % 7;
  }
  function pct(parte, todo) {
    return todo > 0 ? Math.round((parte / todo) * 1000) / 10 : null;
  }
  function origemDe(ev) {
    var props = ev.props || {};
    if (props.utm_source) {
      return 'campanha: ' + props.utm_source +
        (props.utm_medium ? ' / ' + props.utm_medium : '') +
        (props.utm_campaign ? ' / ' + props.utm_campaign : '');
    }
    var r = ev.referrer_path;
    if (!r) return 'direto / sem origem';
    if (r.indexOf('//') === 0) return r.replace(/^\/\//, '').replace(/\/$/, '');
    return 'interno: ' + r;
  }

  /* Agrega eventos já filtrados pelo período (exceto previsão, que
     usa o histórico completo recebido). */
  function agregar(eventos, diasPeriodo, agora) {
    var hoje = diaSP(agora);
    var inicio = somaDias(hoje, -(diasPeriodo - 1));
    var out = {
      inicio: inicio, hoje: hoje, totalEventos: 0,
      visitas: 0, sessoes: 0, inicios: 0, pedidos: 0,
      convVisitaPedido: null, convInicioPedido: null,
      porHora: [], porSemana: [], calor: [], paginas: [], origens: [],
      horaQuente: null, horaFria: null, diaQuente: null, previsao: []
    };
    var sessoes = {}, paginas = {}, origens = {};
    for (var h = 0; h < 24; h++) out.porHora.push({ hora: h, visitas: 0, pedidos: 0 });
    for (var s = 0; s < 7; s++) {
      out.porSemana.push({ semana: s, dia: DIAS[s], visitas: 0, pedidos: 0 });
      var linha = [];
      for (var hh = 0; hh < 24; hh++) linha.push({ visitas: 0, pedidos: 0 });
      out.calor.push(linha);
    }
    /* Histórico diário completo p/ previsão (dias fechados). */
    var diario = {};
    (eventos || []).forEach(function (ev) {
      var p = partesSP(ev.created_at);
      if (!p) return;
      diario[p.dia] = diario[p.dia] || { visitas: 0, pedidos: 0 };
      if (ev.event_name === 'page_view') diario[p.dia].visitas++;
      if (ev.event_name === 'pedido_criado') diario[p.dia].pedidos++;
      if (p.dia < inicio || p.dia > hoje) return;
      out.totalEventos++;
      if (ev.session_id) sessoes[ev.session_id] = true;
      if (ev.event_name === 'page_view') {
        out.visitas++;
        out.porHora[p.hora].visitas++;
        out.porSemana[p.semana].visitas++;
        out.calor[p.semana][p.hora].visitas++;
        paginas[ev.path || '/'] = (paginas[ev.path || '/'] || 0) + 1;
        var o = origemDe(ev);
        origens[o] = (origens[o] || 0) + 1;
      } else if (ev.event_name === 'pedido_inicio') {
        out.inicios++;
      } else if (ev.event_name === 'pedido_criado') {
        out.pedidos++;
        out.porHora[p.hora].pedidos++;
        out.porSemana[p.semana].pedidos++;
        out.calor[p.semana][p.hora].pedidos++;
      }
    });
    out.sessoes = Object.keys(sessoes).length;
    out.convVisitaPedido = pct(out.pedidos, out.visitas);
    out.convInicioPedido = pct(out.pedidos, out.inicios);
    out.paginas = Object.keys(paginas).map(function (k) {
      return { pagina: k, visitas: paginas[k] };
    }).sort(function (a, b) { return b.visitas - a.visitas; }).slice(0, 15);
    out.origens = Object.keys(origens).map(function (k) {
      return { origem: k, visitas: origens[k] };
    }).sort(function (a, b) { return b.visitas - a.visitas; }).slice(0, 15);

    if (out.visitas > 0 || out.pedidos > 0) {
      out.horaQuente = out.porHora.slice().sort(function (a, b) {
        return (b.visitas + b.pedidos * 5) - (a.visitas + a.pedidos * 5);
      })[0];
      /* Hora fria só no horário comercial/útil (6h–23h): 3h da manhã
         zerada não ajuda a decidir nada. */
      out.horaFria = out.porHora.slice(6, 24).sort(function (a, b) {
        return (a.visitas + a.pedidos * 5) - (b.visitas + b.pedidos * 5);
      })[0];
      out.diaQuente = out.porSemana.slice().sort(function (a, b) {
        return (b.visitas + b.pedidos * 5) - (a.visitas + a.pedidos * 5);
      })[0];
    }

    /* Previsão simples e honesta: média do mesmo dia da semana nas
       últimas até 8 semanas fechadas. Sem amostra, diz que não sabe. */
    for (var i = 1; i <= 7; i++) {
      var dia = somaDias(hoje, i);
      var sem = semanaDeDia(dia);
      var amostras = [];
      for (var w = 1; w <= 8; w++) {
        var passado = somaDias(dia, -7 * w);
        if (passado >= hoje) continue;
        if (diario[passado]) amostras.push(diario[passado]);
        else if (Object.keys(diario).length && passado >= Object.keys(diario).sort()[0]) {
          amostras.push({ visitas: 0, pedidos: 0 });
        }
      }
      function media(campo) {
        if (!amostras.length) return null;
        var soma = amostras.reduce(function (a, x) { return a + x[campo]; }, 0);
        return Math.round((soma / amostras.length) * 10) / 10;
      }
      out.previsao.push({
        dia: dia, semana: sem, diaSemana: DIAS[sem],
        visitas: media('visitas'), pedidos: media('pedidos'),
        amostras: amostras.length
      });
    }
    return out;
  }

  function csvDe(r, diasPeriodo) {
    function cel(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
    function num(v) { return v == null ? '' : String(v).replace('.', ','); }
    var linhas = [['secao', 'dimensao', 'visitas', 'pedidos', 'extra'].join(';')];
    linhas.push(['resumo', cel('periodo_dias_' + diasPeriodo), r.visitas, r.pedidos,
      cel('sessoes=' + r.sessoes + ';inicios=' + r.inicios +
        ';conversao_visita_pedido_pct=' + num(r.convVisitaPedido))].join(';'));
    r.porHora.forEach(function (x) {
      linhas.push(['por_hora', x.hora + 'h', x.visitas, x.pedidos, ''].join(';'));
    });
    r.porSemana.forEach(function (x) {
      linhas.push(['por_dia_semana', cel(x.dia), x.visitas, x.pedidos, ''].join(';'));
    });
    r.calor.forEach(function (linha, s) {
      linha.forEach(function (c, h) {
        if (c.visitas || c.pedidos) {
          linhas.push(['mapa_calor', cel(DIAS[s] + ' ' + h + 'h'),
            c.visitas, c.pedidos, ''].join(';'));
        }
      });
    });
    r.paginas.forEach(function (x) {
      linhas.push(['pagina', cel(x.pagina), x.visitas, '', ''].join(';'));
    });
    r.origens.forEach(function (x) {
      linhas.push(['origem', cel(x.origem), x.visitas, '', ''].join(';'));
    });
    r.previsao.forEach(function (x) {
      linhas.push(['previsao', cel(x.dia + ' ' + x.diaSemana),
        num(x.visitas), num(x.pedidos), cel('amostras=' + x.amostras)].join(';'));
    });
    return '\uFEFF' + linhas.join('\r\n');
  }

  var calc = { agregar: agregar, csvDe: csvDe, partesSP: partesSP,
    origemDe: origemDe, DIAS: DIAS, DIAS_CURTO: DIAS_CURTO };
  if (typeof module !== 'undefined' && module.exports) module.exports = calc;
  if (typeof window === 'undefined' || !window.MJ) return;
  window.MJMetricasCalc = calc;

  /* ---------------- Tela ---------------- */
  (async function () {
    var s = await MJ.guardAdmin('metricas');
    if (!s) return;
    document.getElementById('logoutLink').addEventListener('click', function (e) {
      e.preventDefault(); MJ.logout();
    });
    var eventos = [], truncado = false, resultado = null;

    function el(id) { return document.getElementById(id); }
    function fmtPct(v) { return v == null ? '—' : String(v).replace('.', ',') + '%'; }
    function fmtNum(v) { return v == null ? 'sem amostra' : String(v).replace('.', ','); }
    function barras(linhas, rotulo, maxV, maxP) {
      return '<div class="mt-barras">' + linhas.map(function (x) {
        var pv = maxV ? Math.round((x.visitas / maxV) * 100) : 0;
        var pp = maxP ? Math.round((x.pedidos / maxP) * 100) : 0;
        return '<div class="mt-barra-linha"><span class="mt-barra-rot">' +
          MJ.esc(rotulo(x)) + '</span><span class="mt-barra-trilho">' +
          '<span class="mt-barra visitas" style="width:' + pv + '%"></span>' +
          '<span class="mt-barra pedidos" style="width:' + pp + '%"></span></span>' +
          '<span class="mt-barra-num">' + x.visitas + ' visitas · ' +
          x.pedidos + ' pedidos</span></div>';
      }).join('') + '</div>';
    }
    function tabelaSimples(cab, linhas) {
      if (!linhas.length) return '<p class="small mute">Nada ainda no período.</p>';
      return '<table><tr>' + cab.map(function (c) {
        return '<th>' + MJ.esc(c) + '</th>';
      }).join('') + '</tr>' + linhas.join('') + '</table>';
    }

    function render() {
      var dias = +el('periodo').value;
      var r = agregar(eventos, dias);
      resultado = r;
      el('mVisitas').textContent = r.visitas;
      el('mSessoes').textContent = r.sessoes;
      el('mInicios').textContent = r.inicios;
      el('mPedidos').textContent = r.pedidos;
      el('mConversao').textContent = fmtPct(r.convVisitaPedido);
      el('mConversaoInicio').textContent = fmtPct(r.convInicioPedido);
      el('mQuente').textContent = r.horaQuente
        ? r.horaQuente.hora + 'h (' + r.horaQuente.visitas + ' visitas, ' +
          r.horaQuente.pedidos + ' pedidos)' : '—';
      el('mFria').textContent = r.horaFria
        ? r.horaFria.hora + 'h (' + r.horaFria.visitas + ' visitas, ' +
          r.horaFria.pedidos + ' pedidos)' : '—';
      el('mDiaQuente').textContent = r.diaQuente
        ? r.diaQuente.dia + ' (' + r.diaQuente.visitas + ' visitas)' : '—';
      el('vazio').hidden = r.totalEventos > 0;
      el('avisoTruncado').hidden = !truncado;

      var maxV = Math.max.apply(null, r.porHora.map(function (x) { return x.visitas; }).concat([0]));
      var maxP = Math.max.apply(null, r.porHora.map(function (x) { return x.pedidos; }).concat([0]));
      el('porHora').innerHTML = barras(r.porHora, function (x) { return x.hora + 'h'; }, maxV, maxP);
      var maxSV = Math.max.apply(null, r.porSemana.map(function (x) { return x.visitas; }).concat([0]));
      var maxSP = Math.max.apply(null, r.porSemana.map(function (x) { return x.pedidos; }).concat([0]));
      el('porSemana').innerHTML = barras(r.porSemana, function (x) { return x.dia; }, maxSV, maxSP);

      var maxCalor = 0;
      r.calor.forEach(function (l) { l.forEach(function (c) {
        if (c.visitas > maxCalor) maxCalor = c.visitas;
      }); });
      var calorHtml = '<div class="mt-calor-wrap"><table class="mt-calor"><tr><th></th>' +
        r.porHora.map(function (x) { return '<th>' + x.hora + '</th>'; }).join('') + '</tr>';
      r.calor.forEach(function (linha, si) {
        calorHtml += '<tr><th>' + DIAS_CURTO[si] + '</th>' + linha.map(function (c, h) {
          var nivel = maxCalor ? Math.round((c.visitas / maxCalor) * 4) : 0;
          return '<td class="mt-nivel-' + nivel + '" title="' + DIAS[si] + ' ' + h +
            'h: ' + c.visitas + ' visitas, ' + c.pedidos + ' pedidos">' +
            (c.visitas || '') + '</td>';
        }).join('') + '</tr>';
      });
      el('mapaCalor').innerHTML = calorHtml + '</table></div>' +
        '<p class="small mute">Número = visitas naquela hora/dia. Passe o dedo ou o mouse para ver pedidos também.</p>';

      el('funil').innerHTML = tabelaSimples(['Etapa', 'Quantidade', 'Conversão'], [
        '<tr><td>Visitas (page_view)</td><td>' + r.visitas + '</td><td>100%</td></tr>',
        '<tr><td>Começou pedido</td><td>' + r.inicios + '</td><td>' +
          fmtPct(pct(r.inicios, r.visitas)) + ' das visitas</td></tr>',
        '<tr><td>Pedido criado</td><td>' + r.pedidos + '</td><td>' +
          fmtPct(r.convVisitaPedido) + ' das visitas · ' +
          fmtPct(r.convInicioPedido) + ' dos inícios</td></tr>'
      ]);
      el('paginas').innerHTML = tabelaSimples(['Página', 'Visitas'],
        r.paginas.map(function (x) {
          return '<tr><td>' + MJ.esc(x.pagina) + '</td><td>' + x.visitas + '</td></tr>';
        }));
      el('origens').innerHTML = tabelaSimples(['Origem', 'Visitas'],
        r.origens.map(function (x) {
          return '<tr><td>' + MJ.esc(x.origem) + '</td><td>' + x.visitas + '</td></tr>';
        }));
      el('previsao').innerHTML = tabelaSimples(
        ['Dia', 'Visitas esperadas', 'Pedidos esperados', 'Base'],
        r.previsao.map(function (x) {
          return '<tr><td>' + MJ.esc(x.dia.split('-').reverse().join('/') +
            ' (' + x.diaSemana + ')') + '</td><td>' + fmtNum(x.visitas) +
            '</td><td>' + fmtNum(x.pedidos) + '</td><td>' +
            (x.amostras ? x.amostras + ' semana(s) igual(is)' : 'sem histórico ainda') +
            '</td></tr>';
        })) + '<p class="small mute">Previsão simples: média do mesmo dia da ' +
        'semana nas últimas até 8 semanas fechadas. Com pouca amostra ela erra — ' +
        'serve para preparar escala, não é promessa.</p>';
    }

    el('periodo').addEventListener('change', render);
    el('csvMetricas').addEventListener('click', function () {
      if (!resultado) return;
      var blob = new Blob([csvDe(resultado, +el('periodo').value)],
        { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'motoja-metricas-' + diaSP() + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    });

    async function load() {
      /* 90 dias p/ previsão; páginas de 1000 (teto do PostgREST). */
      var desde = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
      eventos = []; truncado = false;
      for (var pagina = 0; pagina < 10; pagina++) {
        var r = await MJ.sb().from('analytics_events')
          .select('event_name,path,referrer_path,session_id,props,created_at')
          .gte('created_at', desde)
          .order('created_at', { ascending: false })
          .range(pagina * 1000, pagina * 1000 + 999);
        if (r.error) {
          el('erro').hidden = false;
          el('erro').textContent = 'Não consegui ler as métricas: ' +
            (r.error.message || 'erro no banco') +
            '. Se a migration de métricas ainda não rodou no painel, é isso.';
          render();
          return;
        }
        eventos = eventos.concat(r.data || []);
        if (!r.data || r.data.length < 1000) break;
        if (pagina === 9) truncado = true;
      }
      render();
    }
    load();
  })();
})();
