# MotoJá — monitoramento e backup

> Atualizado em 14/12/2026 com o estado real do piloto. Limites de planos
> gratuitos mudam — reconferir na página oficial antes de decidir pagar.
> Nada aqui contrata serviço: UptimeRobot e branch protection são
> roteiros para o Tiago executar nas contas dele.

Objetivo do piloto: saber em minutos se o site caiu, conseguir pausar a
operação sem mexer em código, e nunca perder o banco por falta de cópia —
gastando R$ 0 até o lançamento comercial justificar plano pago.

## 0. Estado real (14/12/2026)

| Peça | Estado | Onde conferir |
|---|---|---|
| Health check | **Pronto**: `GET /api/health` (`api/health.js`) responde `{"ok":true,...}`, sem tocar no banco e sem vazar segredo | Abrir `https://motoja.eaclique.com.br/api/health` |
| Cron do dispatch | **Rodando**: pg_cron `motoja-expire-offers` chama `public.expire_offers()` a cada 1 minuto (expira oferta vencida, chama o próximo motorista, marca sumido >90s offline, cancela guest esperando 2h+) | Consultas da seção 1.3 |
| Pausar pedidos | **Pronto**: botão no admin (tela Agora) grava `public.operation_settings` via RPC `admin_set_orders_paused` (permissão `entregas/mexer`); trigger `guard_orders_paused` barra pedido/corrida novo com a mensagem configurada; pedido já aberto continua | Admin → Agora; `select orders_paused, pause_message, paused_at from public.operation_settings;` |
| Analytics/erros próprios | **Em implantação por outra frente** — ainda não contar como pronto. Quando entregar, esta seção ganha: onde olhar, o que é coletado e retenção. Até lá, erro se descobre pelo monitor externo, pelo relato de quem usa e pelos logs da Vercel/Supabase | — |
| CI de testes | **Pronto no repo**: `.github/workflows/testes.yml` roda `npm test` (Node 24, sem segredos) em push e pull request | GitHub → Actions |
| Monitor externo | **Pendente**: nenhum monitor ativado ainda — roteiro na seção 2 | — |
| Backup do banco | **Manual e obrigatório**: Supabase Free **não tem backup automático nem PITR** — roteiro na seção 3 | Registro de dumps (data/tamanho/checksum) |
| Branch protection | **Pendente**: roteiro na seção 4 (muda o fluxo de push direto — ler o aviso lá) | GitHub → Settings → Branches |

### Pausar pedidos na prática (chuva, sem motorista, feriado)

1. Admin → **Agora** → pausar, escrevendo a mensagem que o cliente vê
   (máx. 240 caracteres; ex.: "Pausamos por causa da chuva. Voltamos já!").
2. Cliente que tentar pedir vê a mensagem; a trava é no banco (trigger),
   então vale para guest, loja e painel — não é só esconder botão.
3. Pedido/corrida **já aberto continua** normal até concluir/cancelar.
4. Retomar no mesmo lugar. Quem pausou/retomou fica em auditoria
   (`orders_paused` / `orders_resumed`).

Pausar **não** é manutenção de site: home, login e acompanhamento seguem
no ar. Para queda de verdade, o roteiro é o da seção 2.3.

## 1. O que já vigia sozinho

### 1.1 `/api/health` — o que ele prova e o que não prova

Prova: Vercel no ar, função serverless respondendo, domínio/HTTPS ok.
**Não** prova: Supabase respondendo, login funcionando, pedido gravando.
Por isso o monitor externo (seção 2) usa dois alvos, e a conferência
semanal (1.3) cobre o banco.

### 1.2 Cron `motoja-expire-offers` (1 minuto)

Com o cron rodando, a fila anda mesmo sem nenhuma tela aberta (antes
dependia de polling). Latência honesta: oferta de 30s pode ficar vencida
até ~60s além do prazo antes de passar ao próximo; tela aberta encurta
isso via polling. A trava de frequência interna (5s, em
`dispatch_maintenance`) impede manutenção duplicada — cron e polling
convivem sem conflito.

### 1.3 Conferência semanal (5 minutos, no SQL Editor do Supabase)

```sql
-- Cron existe, ativo, dono esperado (postgres)?
select jobid, jobname, schedule, command, username, active
  from cron.job where jobname = 'motoja-expire-offers';

-- Últimas execuções: status 'succeeded' (return_message 0 é normal).
-- 'failed' com "permission denied": ver plano B em
-- supabase/cron-expire-offers.txt — nunca liberar grant para anon.
select jobid, status, return_message, start_time, end_time
  from cron.job_run_details
 where jobid in (select jobid from cron.job
                  where jobname = 'motoja-expire-offers')
 order by start_time desc limit 20;

-- A manutenção está andando? idade deve ficar abaixo de ~1 minuto
-- (ou menos, se houver tela aberta fazendo polling).
select id, last_run_at, now() - last_run_at as idade
  from public.dispatch_maintenance where id = 1;

-- Operação pausada sem querer? (orders_paused deve ser false no dia a dia)
select orders_paused, pause_message, paused_at
  from public.operation_settings where id = 1;
```

Na mesma passada semanal: abrir o painel do Supabase (projeto ativo, não
pausado por inatividade do Free) e conferir o tamanho do banco
(1×/mês basta para o tamanho).

## 2. Monitor externo (UptimeRobot, grátis) — passo a passo

Plano free (conferido em dez/2026): 50 monitores, checagem a cada
**5 minutos**, alerta por e-mail e push do app. Uma queda pode levar até
~5 min para ser detectada: aceitável no piloto; é o primeiro upgrade a
pensar quando houver motorista esperando chamada. Não usar SMS/voz no
free (são créditos pagos). Alternativa equivalente: Better Stack —
escolher **um**; dois geram alerta duplicado e fadiga.

### 2.1 Criar a conta e os monitores

1. Criar conta no UptimeRobot com **e-mail do projeto** (não pessoal,
   para não misturar contas). Confirmar o e-mail.
2. **Add New Monitor** → tipo **Keyword** (melhor que só status 200:
   pega resposta errada com status certo):
   - Friendly Name: `MotoJá health`
   - URL: `https://motoja.eaclique.com.br/api/health`
   - Keyword: `"ok":true` — opção **Alert when keyword does not exist**
   - Monitoring Interval: 5 minutos (o mínimo do free)
3. **Add New Monitor** → tipo **Keyword**:
   - Friendly Name: `MotoJá home`
   - URL: `https://motoja.eaclique.com.br/`
   - Keyword: `MotoJá` — **Alert when keyword does not exist**
   - Intervalo: 5 minutos
4. Em **My Settings → Alert Contacts**: e-mail de quem opera (Tiago e
   Paulinha) e o app do UptimeRobot no celular com push ativado.
   Nos dois monitores, marcar esses contatos e, se houver a opção,
   repetir o alerta até alguém confirmar.
5. **Testar o alerta de verdade**: criar um terceiro monitor temporário
   apontando para `https://motoja.eaclique.com.br/pagina-que-nao-existe`
   (keyword `MotoJá`), esperar o alerta chegar no e-mail/celular,
   confirmar que chegou para os dois, e **apagar** o monitor de teste.
   Pausar monitor não testa alerta; URL quebrada testa.
6. Anotar aqui (ou no registro do projeto) a data em que os monitores
   foram ativados e quem recebe alerta.

### 2.2 O que o monitor gratuito NÃO cobre

| Furo | Compensação |
|---|---|
| Supabase fora/pausado com a Vercel de pé (health continua `ok`) | Conferência semanal (1.3); erro de login/pedido relatado é sinal. Não expor checagem de banco pública sem rate limit |
| Cron parado | Consulta `cron.job_run_details` + `dispatch_maintenance` (1.3) |
| Certificado/domínio vencendo | Keyword já pega HTTPS quebrado; renovação é automática (Vercel/Cloudflare), conferir domínio 1×/mês |
| Queda menor que 5 min | Não detectada no free. Aceitar no piloto ou pagar intervalo menor depois |
| Erro só numa tela (ex.: pedir quebra, home ok) | Analytics/erros próprios (em implantação); até lá, relato de quem usa + testar o fluxo após cada deploy grande |

### 2.3 Quando o alerta disparar (roteiro curto)

1. Abrir `/api/health` e a home no celular, fora do Wi-Fi de casa.
2. Vercel: último deployment está `READY`? Houve deploy recente?
   Rollback para o deployment anterior é a correção mais rápida.
3. Supabase: projeto ativo (não pausado)? Banco aceitando conexão?
   Cron rodando (consultas 1.3)?
4. Cloudflare/DNS: subdomínio resolve? Não mexer no apex `eaclique.com.br`.
5. Se a operação precisar parar enquanto resolve: **pausar pedidos**
   no admin (seção 0) com mensagem honesta ao cliente.
6. Anotar hora, sintoma e causa — vira histórico para decidir upgrade.

## 3. Backup do Supabase (Free = sem automático)

Fato do plano **Free**: **sem backup automático e sem PITR**
(point-in-time recovery). Se apagar tabela/dado por engano, não há botão
de restaurar: só existe a cópia que a gente fizer. O snapshot que o
Supabase tira ao pausar projeto inativo protege contra a pausa, não
contra erro nosso.

### 3.1 Rotina mínima (piloto)

- **Semanal**: dump completo + cópia do Storage + lista de config de
  Auth (3.2), guardados fora do Supabase e fora do repo.
- **Antes de qualquer migration em produção**: dump extra, sempre.
- **Retenção sugerida**: 4 semanais + 3 mensais, depois apaga os velhos.
- **Onde guardar**: pasta privada com criptografia (disco externo ou
  nuvem com senha forte). **Nunca** no GitHub (mesmo repo privado) e
  nunca junto da senha do banco em texto puro.
- **Conferir cada dump**: tamanho > 0, `sha256sum` anotado num registro
  simples (data, tamanho, checksum, quem fez).
- Dump é dado pessoal (telefone, endereço, documento): tratar como dado
  sensível (LGPD) — acesso mínimo, criptografia em repouso, apagar
  cópias velhas de verdade.

### 3.2 Roteiro completo: banco + Storage + Auth

Pré-requisitos: `pg_dump` instalado (versão ≥ a do servidor) **ou**
Supabase CLI. A connection string vem do painel do Supabase
(Connect → Session pooler) e é **segredo**: variável de ambiente na
sessão, nunca em arquivo do repo, chat ou histórico com a senha.

```bash
# Na sessão do terminal (não salvar em arquivo versionado):
export DATABASE_URL='postgresql://...'   # colar do painel, na hora
mkdir -p "motoja-backup-$(date +%F)" && cd "motoja-backup-$(date +%F)"

# 1) Banco completo (schema + dados + schema auth com usuários):
pg_dump "$DATABASE_URL" \
  --format=custom --no-owner --no-privileges \
  --file="motoja-$(date +%F).dump"

# Alternativa com a CLI (papéis/schema/dados separados, caminho que a
# própria Supabase recomenda para o Free) — usar UMA das duas formas:
# supabase db dump --db-url "$DATABASE_URL" -f roles.sql --role-only
# supabase db dump --db-url "$DATABASE_URL" -f schema.sql
# supabase db dump --db-url "$DATABASE_URL" -f data.sql --data-only --use-copy

sha256sum motoja-*.dump   # anotar no registro
```

2. **Storage** (dump do banco **não** inclui arquivo de bucket — fotos/
   documentos de motorista moram lá):
   - Listar os buckets: painel Supabase → Storage (ou
     `select id, name, public from storage.buckets;` no SQL Editor).
   - Baixar cada bucket inteiro para dentro da pasta do backup
     (`storage/<bucket>/...`), pelo painel ou pela CLI
     (`supabase storage --help` mostra os comandos da versão instalada;
     conferir a sintaxe lá antes de rodar).
   - Conferir: contagem de arquivos baixados × contagem no painel.
3. **Auth** (configuração não vai no dump): anotar/printar numa nota
   junto do backup, **sem senhas nem chaves**:
   - Authentication → URL Configuration: Site URL e Redirect URLs
     (cliente, empresas, motorista, admin).
   - Provedores ativos (e-mail, Google, Facebook, telefone) e quais
     estão configurados — sem colar client secret.
   - Templates de e-mail alterados, SMTP próprio (se houver),
     senha mínima, CAPTCHA/Turnstile, MFA de admin, expiração de sessão.
   - Os **usuários** (schema `auth`, senhas hasheadas) já vão no dump
     completo do passo 1; restaurar num projeto novo tem
     particularidades — por isso o teste de restauração (3.4).
4. **Inventário de segredos** (só os nomes, nunca os valores): lista das
   variáveis de ambiente da Vercel e dos segredos de integração, para
   saber o que recriar num desastre. Valores ficam nos painéis/cofre.
5. Fechar a pasta, criptografar, guardar no destino escolhido e anotar
   no registro: data, tamanho, checksum, quem fez.

### 3.3 Agendar sem custo (quando o manual começar a falhar)

1. **Agendador local** (Task Scheduler/cron no PC de quem opera) rodando
   o roteiro semanal. Grátis, mas só roda com o PC ligado.
2. **GitHub Actions** com cron semanal + connection string em *secret*
   do repo, enviando o dump **criptografado** para armazenamento
   privado. Nunca dump como artifact comum do Actions (retenção e
   acesso não são lugar de dado pessoal). Não foi criado aqui.
3. Upgrade do Supabase (backup diário gerenciado) — ver seção 5.

### 3.4 Teste de restauração trimestral (obrigatório)

Backup nunca restaurado é só uma esperança. A cada 3 meses:

1. Criar destino descartável: projeto Supabase novo (free) **ou**
   Postgres local em Docker.
2. Restaurar o dump mais recente (`pg_restore` para formato custom, ou
   `psql` para os `.sql` da CLI) e subir os arquivos do Storage.
3. Conferir: tabelas principais existem, contagens batem com produção
   (pedidos, motoristas, lojas), RLS/policies vieram, login de um
   usuário de teste funciona, uma consulta de dispatch roda.
4. Anotar: data, dump usado, quanto tempo levou (é o RTO real), problemas.
5. **Apagar o destino de teste** ao terminar (ele contém dado pessoal).

Meta honesta do piloto: RPO de até 7 dias (dump semanal) e RTO de horas.
Se isso deixar de ser aceitável com cliente real, é sinal de upgrade —
não de rotina manual mais apertada.

## 4. Branch protection no GitHub — passo a passo

O CI (`.github/workflows/testes.yml`) já roda `npm test` em push e PR.
Branch protection é o que transforma "teste rodou" em "teste **barra**
código quebrado".

> **Aviso de fluxo**: hoje o combinado é push direto na branch principal
> (Vercel publica do push). Exigir pull request **bloqueia esse push
> direto** — todo mundo passa a abrir PR e esperar o teste. É a opção
> mais segura, mas é mudança de hábito: decidir antes, não ativar no
> susto. Alternativa intermediária: proteger só contra force-push e
> exclusão da branch, mantendo push direto (passos 1–3 + 6, sem 4–5).

1. GitHub → repositório do MotoJá → **Settings** → **Branches**
   (em contas novas pode estar em **Settings → Rules → Rulesets**;
   o caminho clássico abaixo e o ruleset pedem as mesmas opções).
2. **Add branch protection rule** → Branch name pattern: o nome da
   branch principal (ex.: `main`).
3. Marcar **Block force pushes** e **Restrict deletions** (no clássico,
   force push e exclusão já vêm bloqueados por padrão com a regra ativa).
4. Marcar **Require a pull request before merging** (aprovações: 0 ou 1;
   com equipe pequena, 0 mantém o PR como portão sem travar em pessoa).
5. Marcar **Require status checks to pass before merging** → buscar e
   selecionar o check **`npm test (Node 24)`** (ele só aparece na lista
   depois que o workflow rodou pelo menos uma vez — se não aparecer,
   fazer um push qualquer, esperar o Actions terminar e voltar aqui).
   Opcional: **Require branches to be up to date before merging**.
6. **Create/Save**. Testar: abrir um PR de teste e confirmar que o merge
   só libera com o check verde; fechar o PR sem mergear.
7. Lembrar: admin do repo pode furar a regra se "Do not allow bypassing"
   não estiver marcado — para valer para todos, marcar essa opção
   também (aí nem o dono mergeia com teste vermelho).

## 5. Checklist de planos (documentar, não contratar)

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
- [ ] **Free sem backup automático/PITR** → rotina da seção 3 é
      obrigatória enquanto estiver no Free. Pro tem backup diário
      (retenção de dias); PITR é add-on pago à parte.
- [ ] Free: teto de tamanho de banco (500 MB) e de egress; ao passar,
      banco pode ir para somente-leitura. Monitorar tamanho 1×/mês.
- [ ] Logs no Free têm retenção curtíssima (~1 dia): incidente descoberto
      tarde = sem rastro. Mais um motivo para o monitor externo alertar
      rápido, para o analytics/erros próprio (em implantação) e para
      anotar incidentes na hora.
- [ ] Gatilhos para migrar ao Pro (qualquer um): primeira receita,
      motoristas/clientes reais dependendo do sistema todo dia, primeira
      pausa por inatividade, ou necessidade de restaurar backup de verdade.

## 6. Resumo de custos desta proposta

| Item | Custo |
|---|---|
| Cron pg_cron + pausar pedidos + health + CI | R$ 0 (já prontos) |
| UptimeRobot ou Better Stack (free) | R$ 0 |
| Branch protection | R$ 0 (repo privado pode exigir plano — conferir na hora) |
| Dump semanal manual/agendado | R$ 0 (tempo de quem opera) |
| Teste de restauração trimestral | R$ 0 |
| Vercel Pro / Supabase Pro | **Não contratado** — decidir pelos gatilhos da seção 5 |
