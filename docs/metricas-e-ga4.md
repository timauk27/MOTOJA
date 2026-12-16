# MotoJá — Métricas e Google Analytics 4

## Painel de Métricas (pronto no código)
`admin.motoja.eaclique.com.br/metricas.html` — menu **Métricas**
(admin total, cargo suporte ou financeiro).

Mostra, do período escolhido (7/30/90 dias), sempre no fuso
America/Sao_Paulo e só de quem aceitou a medição no banner:

- visitas (page_view), sessões, inícios e pedidos criados;
- conversão visita→pedido e início→pedido;
- **hora quente** e **hora fria** (6h–23h) e dia mais forte;
- funil page_view → pedido_inicio → pedido_criado;
- **mapa de calor** dia da semana × hora;
- barras por hora e por dia da semana;
- páginas mais visitadas e **origem** (direto, domínio anterior,
  campanha utm);
- **previsão dos próximos 7 dias**: média do mesmo dia da semana
  nas últimas até 8 semanas fechadas, com o tamanho da amostra
  ao lado. Sem histórico, escreve "sem amostra" — não inventa;
- export **CSV** (separador `;`, abre no Excel).

Fonte: tabela `analytics_events` (migration bastidores, já
rodada). Sem eventos, a tela avisa que ainda não há dado.

### Pendente no painel (Tiago presente)
Rodar `supabase/migration-metricas-2026-12-15.sql` no SQL Editor:
aperta a leitura de `analytics_events` de "qualquer admin" para
`admin_can('metricas','ver')` (total/suporte/financeiro). Até
rodar, a tela já restringe por cargo, mas o banco ainda aceita
leitura de outro admin limitado via API.

### Medir mídia (Instagram, grupos, QR)
Use link com utm, que a origem separa sozinha:
`https://motoja.eaclique.com.br/?utm_source=instagram&utm_medium=story&utm_campaign=natal`
Troque source/medium/campaign por canal. Sem utm, visita de app
(Instagram/WhatsApp) costuma cair em "direto / sem origem".

## Google Analytics 4 (preparado, desligado)
Integração pronta e **desligada**: nenhum script do Google carrega
enquanto não houver ID. Para ligar, falta só o ID de medição:

1. Tiago cria a propriedade GA4 em analytics.google.com (conta do
   projeto, não pessoal) para `motoja.eaclique.com.br`.
2. Copia o **ID de medição** (formato `G-XXXXXXXXXX`) em
   Admin → Fluxos de dados → Web.
3. Colar em `config.js`, campo `GA4_MEASUREMENT_ID: "G-..."`,
   e publicar (push). É ID público, não é segredo; não vai em
   variável de ambiente porque o site é estático no navegador.

Comportamento ao ligar: GA4 só carrega **depois do aceite** no
banner de cookies (banner e privacidade já avisam), com
`anonymize_ip`, sem query string no page_path, e espelha os
eventos `page_view`, `pedido_inicio`, `pedido_criado`. CSP já
libera só `googletagmanager.com` (script) e
`google-analytics.com`/`analytics.google.com` (coleta).
