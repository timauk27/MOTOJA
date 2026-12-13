# MotoJá — monitoramento e backup (plano sem custo)

> Status: **só documentação**. Nada foi contratado, nenhuma conta foi criada
> e nenhum monitor foi ativado. Escrito em 13/12/2026; limites de planos
> gratuitos mudam — reconferir na página oficial antes de decidir.

Objetivo do piloto: saber em minutos se o site caiu, e nunca perder o banco
por falta de cópia — gastando R$ 0 até o lançamento comercial justificar
plano pago (ver checklist no fim).

## 1. Monitor externo do `/api/health`

O endpoint já existe (`api/health.js`): `GET /api/health` responde
`{"ok":true,...}` sem tocar no banco e sem vazar segredo. Limitação honesta:
ele prova que a Vercel e a função serverless estão no ar — **não** prova que
o Supabase responde. Por isso são dois monitores, não um.

### Opção recomendada: UptimeRobot (grátis)

- Plano free (conferido em dez/2026): 50 monitores, checagem a cada
  **5 minutos**, alerta por e-mail e push do app. Ou seja: uma queda pode
  levar até ~5 min para ser detectada. Para o piloto, aceitável; para
  operação com motorista esperando chamada, é o primeiro upgrade a pensar.
- Criar conta com e-mail do projeto (não pessoal, para não misturar contas).
- Monitor 1 — **keyword**: URL `https://motoja.eaclique.com.br/api/health`,
  palavra-chave que deve existir: `"ok":true`. Keyword é melhor que só
  status 200: pega resposta errada com status certo.
- Monitor 2 — **keyword** na home: `https://motoja.eaclique.com.br/`,
  palavra-chave `MotoJá`. Pega página quebrada/HTML trocado.
- Alertas: e-mail + app no celular de quem opera (Tiago e Paulinha), com
  repetição do alerta se ninguém confirmar. Testar o alerta uma vez
  (pausar o monitor não testa; apontar temporariamente para uma URL
  inexistente testa).
- Não usar SMS/voz no free (são créditos pagos).

### Alternativa: Better Stack (free)

Mesma ideia (monitor HTTP + alerta), interface e limites diferentes.
Vale comparar na hora de criar a conta; não criar os dois — um monitor
bem configurado basta, dois geram alerta duplicado e fadiga.

### O que o monitor gratuito NÃO cobre (e como compensar sem custo)

| Furo | Compensação manual |
|---|---|
| Supabase fora do ar / pausado, com a Vercel de pé | Abrir o painel do Supabase 1×/semana; qualquer erro de login/pedido no site é sinal. Evolução futura: health "profundo" autenticado ou monitor do endpoint REST do Supabase — não expor checagem de banco pública sem rate limit. |
| pg_cron parado (quando `supabase/cron-expire-offers.txt` for ativado) | Consulta de conferência do próprio arquivo (`cron.job_run_details` + `dispatch_maintenance.last_run_at`) 1×/semana. |
| Certificado/domínio vencendo | Monitor de keyword já pega HTTPS quebrado; renovação é automática na Vercel/Cloudflare, mas conferir o domínio 1×/mês. |
| Queda menor que 5 min | Não detectada no free. Aceitar no piloto ou pagar intervalo menor depois. |

### Quando o alerta disparar (roteiro curto)

1. Abrir `/api/health` e a home no celular (fora do Wi-Fi de casa).
2. Vercel: último deployment está `READY`? Houve deploy recente? Rollback
   para o deployment anterior é a correção mais rápida.
3. Supabase: projeto ativo (não pausado)? Banco aceitando conexão?
4. Cloudflare/DNS: subdomínio resolve? Não mexer no apex `eaclique.com.br`.
5. Anotar hora, sintoma e causa — vira histórico para decidir upgrade.

## 2. Backup do Supabase

Fato do plano **Free**: **sem backup automático e sem PITR**
(point-in-time recovery). Se apagar tabela/dado por engano, não há botão de
restaurar: só existe a cópia que a gente fizer. O snapshot que o Supabase
tira ao pausar projeto inativo protege contra a pausa, não contra erro nosso.

### Rotina mínima (piloto)

- **Semanal**: dump completo, guardado fora do Supabase e fora do repo.
- **Antes de qualquer migration em produção**: dump extra, sempre.
- **Retenção sugerida**: 4 semanais + 3 mensais, depois apaga os velhos.
- **Onde guardar**: pasta privada com criptografia (ex.: disco externo ou
  nuvem pessoal com senha forte). **Nunca** no GitHub (mesmo repo privado)
  e nunca junto da senha do banco em texto puro.
- **Conferir cada dump**: arquivo com tamanho > 0, `sha256sum` anotado num
  registro simples (data, tamanho, checksum, quem fez).

### Como gerar (manual)

Pré-requisitos: `pg_dump` instalado (versão ≥ a do servidor) **ou** Supabase
CLI. A connection string vem do painel do Supabase (Connect → Session
pooler) e é **segredo**: usar variável de ambiente na sessão, nunca colar
em arquivo do repo, chat ou comando que fica no histórico com a senha.

```bash
# Na sessão do terminal (não salvar em arquivo versionado):
export DATABASE_URL='postgresql://...'   # colar do painel, na hora

pg_dump "$DATABASE_URL" \
  --format=custom --no-owner --no-privileges \
  --file="motoja-$(date +%F).dump"

sha256sum motoja-*.dump
```

Alternativa com a CLI do Supabase (separa papéis/schema/dados, caminho que
a própria Supabase recomenda para o Free):

```bash
supabase db dump --db-url "$DATABASE_URL" -f roles.sql --role-only
supabase db dump --db-url "$DATABASE_URL" -f schema.sql
supabase db dump --db-url "$DATABASE_URL" -f data.sql --data-only --use-copy
```

Atenções:

- Dump do banco **não inclui arquivos do Storage** (fotos/documentos de
  motorista, se/quando estiverem em bucket). Bucket precisa de cópia
  própria (download pelo painel/CLI) na mesma rotina.
- Usuários de Auth vivem no schema `auth`; restaurar isso num projeto novo
  tem particularidades (senhas hasheadas vão junto no dump completo, mas
  configurações de Auth — provedores, templates, URLs — são do painel e
  precisam ser refeitas/anotadas). Manter um print/lista das configurações
  de Auth junto do backup ajuda.
- Dump é dado pessoal (telefone, endereço, documento): tratar como dado
  sensível (LGPD) — acesso mínimo, criptografia em repouso, apagar cópias
  velhas de verdade.

### Agendar sem custo (quando o manual começar a falhar)

Opções, em ordem de simplicidade:

1. **Agendador local** (Task Scheduler/cron no computador de quem opera)
   rodando o `pg_dump` semanal. Grátis, mas só roda com o PC ligado.
2. **GitHub Actions** com cron semanal + connection string em *secret* do
   repo, enviando o dump **criptografado** para armazenamento privado.
   Não deixar dump como artifact comum do Actions (retenção e acesso não
   são lugar de dado pessoal). Requer montar e testar o workflow — não
   foi criado aqui.
3. Upgrade do Supabase (backup diário gerenciado) — ver checklist.

### Teste de restauração trimestral (obrigatório)

Backup nunca restaurado é só uma esperança. A cada 3 meses:

1. Criar destino descartável: projeto Supabase novo (free) **ou** Postgres
   local em Docker.
2. Restaurar o dump mais recente (`pg_restore` para formato custom, ou
   `psql` para os `.sql` da CLI).
3. Conferir: tabelas principais existem, contagens batem com produção
   (pedidos, motoristas, lojas), RLS/policies vieram, uma consulta de
   dispatch roda.
4. Anotar: data, dump usado, quanto tempo levou (é o RTO real), problemas.
5. **Apagar o destino de teste** ao terminar (ele contém dado pessoal).

Meta honesta do piloto: RPO de até 7 dias (dump semanal) e RTO de horas.
Se isso deixar de ser aceitável com cliente real, é sinal de upgrade —
não de rotina manual mais apertada.

## 3. Checklist de planos (documentar, não contratar)

### Vercel Hobby × Pro

- [ ] **Hobby é para uso pessoal/não comercial** (termos da Vercel).
      MotoJá cobrando de lojista/cliente é uso comercial: o plano certo
      para operar é o **Pro**. Enquanto for piloto sem receita, é uma
      decisão consciente de risco — registrar a data de migrar
      (sugestão: antes da primeira cobrança real).
- [ ] Limites do Hobby (banda, funções, deploys) são generosos para o
      piloto, mas estourar limite no Hobby **pausa** o recurso em vez de
      cobrar excedente — site fora do ar sem aviso de fatura.
- [ ] Pro também destrava: uso comercial, mais logs/retenção, proteção
      de deployment e limites maiores. Preço: conferir na página oficial
      na hora da decisão (não fixar valor aqui para não ficar velho).

### Supabase Free × Pro

- [ ] **Free pausa projeto com ~1 semana de inatividade.** No piloto com
      pouco tráfego isso é risco real: site no ar, banco dormindo, pedido
      falhando. Mitigação temporária: atividade real semanal + abrir o
      painel; mitigação de verdade: Pro (nunca pausa).
- [ ] **Free sem backup automático/PITR** → rotina de dump da seção 2 é
      obrigatória enquanto estiver no Free. Pro tem backup diário
      (retenção de dias); PITR é add-on pago à parte.
- [ ] Free: teto de tamanho de banco (500 MB) e de egress; ao passar,
      banco pode ir para somente-leitura. Monitorar tamanho 1×/mês.
- [ ] Logs no Free têm retenção curtíssima (~1 dia): incidente descoberto
      tarde = sem rastro. Mais um motivo para o monitor externo alertar
      rápido e para anotar incidentes na hora.
- [ ] Gatilhos para migrar ao Pro (qualquer um): primeira receita,
      motoristas/clientes reais dependendo do sistema todo dia, primeira
      pausa por inatividade, ou necessidade de restaurar backup de verdade.

## 4. Resumo de custos desta proposta

| Item | Custo |
|---|---|
| UptimeRobot ou Better Stack (free) | R$ 0 |
| Dump semanal manual/agendado | R$ 0 (tempo de quem opera) |
| Teste de restauração trimestral | R$ 0 |
| Vercel Pro / Supabase Pro | **Não contratado** — decidir pelos gatilhos acima |
