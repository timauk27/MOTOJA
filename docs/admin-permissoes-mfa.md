# Admin: permissões por área + MFA — 2026-12-14

Fecha o passo que `docs/usuarios-niveis.md` deixou pendente: a trava
fina por aba **no banco**, não só na tela. Migration:
`supabase/migration-admin-permissoes-mfa-2026-12-14.sql`.

## Estado honesto

- **Escrito, não executado, não provado**: a migration não rodou no
  Supabase. Nada muda no banco até rodar no SQL Editor com o Tiago
  presente, arquivo inteiro de uma vez.
- **MFA nasce desligado**: `admin_security_config.admin_mfa_required
  = false`. Rodar a migration não pede código de ninguém.
- **Front do TOTP é pendente**: cadastrar/challengar/verificar o
  código na tela do admin não faz parte destes dois arquivos. Sem
  essa tela (ou cadastro via API do Supabase Auth), não ligue a flag.

## Padrão seguro: vazio não é total

Inverte o desenho anterior (`coalesce(admin_level, 'total')`):

- Só é admin total quem tiver `admin_level = 'total'`
  **explicitamente**, ativo.
- `admin_level` NULL, vazio ou inválido = **limitado sem permissão
  nenhuma**. A migration normaliza NULL/vazio para `'limitado'`
  (para a tela enxergar igual ao banco) e **não promove ninguém**:
  quem já era `'total'` explícito continua total, e só.
- `admin_set_user_access` passa a exigir `admin_level` explícito ao
  criar admin; vazio levanta erro em vez de virar total.
- **Trava anti-lockout**: se não existir nenhum admin ativo com
  `'total'` explícito, a migration aborta na transação e não aplica
  nada. Antes de rodar, confira e promova o Tiago à mão:

```sql
select id, email, role, admin_level, admin_role, is_active
  from public.profiles where role = 'admin' order by email;

-- Só se o Tiago ainda não estiver admin_level='total' acima.
-- Confira o e-mail caractere a caractere; tem que afetar 1 linha.
update public.profiles
   set role = 'admin', admin_level = 'total', is_active = true
 where email = '<e-mail de login do Tiago>';
```

## Matriz de permissão (banco)

`admin_can(area, acao)`, acao `ver`/`mexer`. Para limitado vale o
**menor** entre o JSON `admin_permissions` e o teto do cargo —
JSON não fura o teto.

| Área | Total | Operador | Suporte | Financeiro | Assistente |
|---|---|---|---|---|---|
| motoristas (`drivers`) | tudo | ver/mexer* | só ver* | — | ver/mexer* |
| documentos (`driver_documents` + bucket `driver-documents`) | tudo | igual a motoristas | **nunca** | — | **nunca** |
| entregas (`orders`, `rides`, `deliveries`, `dispatch_offers`) | tudo | ver/mexer* | só ver* | só ver* | ver/mexer* |
| financeiro (`payments`) | tudo | — | **nunca** | ver/mexer* | **nunca** |
| banners (`home_banners` inativos/escrita) | tudo | — | — | — | ver/mexer* |
| usuários (`profiles` de todos, notas, gestão) | tudo | — | — | — | — |
| preço (`pricing_config` inativa / mexer) | tudo | — | **nunca** | só ver a inativa | **nunca** |
| auditoria (`audit_log`) | tudo | — | — | — | — |
| chamados (`support_tickets`) | tudo | segue entregas | ver/mexer | segue entregas | segue entregas |

\* conforme o JSON (`nenhum`/`ver`/`mexer`) até o teto da tabela.
Sem cargo ou cargo desconhecido: nada. Área/ação inválida: nega,
até para total.

Consequências práticas:

- **Suporte e assistente não leem e-mail/telefone de todos**:
  `profiles` é só o próprio ou admin total (idem `customers`).
  Também não leem `payments`, documentos (tabela e arquivos do
  bucket, inclusive gerar URL assinada) nem preço inativo, e não
  mexem em preço — mesmo se o JSON disser o contrário. A migration
  ainda limpa `financeiro` do JSON deles e força `usuarios: nenhum`
  em todo limitado.
- **Aprovar/recusar motorista e revisar documento** exige
  `documentos/mexer` (`admin_set_driver_status`,
  `admin_review_driver_registration`,
  `admin_review_driver_document`): na prática total ou operador
  com `motoristas: mexer`. Assistente com `motoristas: mexer` vê a
  fila, mas não aprova — é o preço de "assistente sem documentos".
  Se a tela mostrar botão de aprovar para assistente, a RPC vai
  recusar; esconder o botão é ajuste de front pendente.
- **Cancelar entrega/corrida, chamar motorista e liberar
  fora-da-tabela** exigem `entregas/mexer`
  (`cancel_order`, `cancel_ride`, `dispatch_next`,
  `admin_release_counter_offer`). Suporte (só ver) não cancela.
  Assistente/operador com `entregas: mexer` liberam fora-da-tabela
  pelo valor já calculado — não mudam preço.
- **Lojas/produtos**: leitura operacional com `entregas/ver`;
  escrita de admin só total (não há área de lojistas ainda).
  `menu_enabled`/`is_active`/dono da loja: só total
  (`guard_store_update`).
- **Preço ativo continua legível** por qualquer usuário logado,
  como já era — é o preço público (R$ 10 até 2,5 km). O que fica
  fechado é a configuração inativa e qualquer escrita.
- Banner ativo continua público; inativo e escrita seguem a matriz.
- Escrita direta do cliente em `drivers`, `driver_documents`,
  `orders`, `rides`, `deliveries` continua proibida (só RPC), e
  `payments`/`audit_log` continuam sem escrita para `authenticated`.
- `is_admin()` sobra só como compatibilidade de tela ("é admin?").
  Não autoriza dado. Policy/função nova usa `admin_can()` ou
  `is_admin_total()`.

As funções existentes são migradas lendo a definição atual do
banco e trocando só a chamada `is_admin()` pela área certa, sem
reescrever o corpo — a versão que estiver no painel não regride.
Se uma migration antiga for re-rodada depois, ela reintroduz
`is_admin()`: rode esta de novo por último (é idempotente e não
desliga a flag do MFA).

## Ordem para rodar

Pré-requisitos já rodados no painel, nesta ordem: `schema-v2.sql`,
`migration-dispatch.sql`, `migration-p0-auditoria.sql`,
`migration-subdominios-publico.sql`,
`migration-gestao-motoristas-2026-12-14.sql`,
`migration-seguranca-2026-12-14.sql`,
`migration-usuarios-niveis-2026-12-14.sql`. O pré-voo da migration
aborta nomeando tabela/função que faltar.

1. Conferir quem é admin e garantir o Tiago `'total'` explícito
   (SQL acima).
2. Rodar a migration inteira no SQL Editor. Ler os `NOTICE`:
   função pulada ou "nada para trocar" fora do esperado é sinal
   para parar e conferir, não para seguir.
3. Rodar as verificações comentadas no fim da migration: ninguém
   com `admin_level` NULL, flag `false`, nenhum resíduo de
   `is_admin()` em policy/função (fora a própria definição).
4. Testar logado no app/API como cada cargo de teste (no SQL
   Editor `auth.uid()` é NULL e tudo volta `false`): total,
   operador, suporte, financeiro, assistente e um admin limitado
   sem cargo. Conferir a matriz acima, principalmente suporte/
   assistente sem `profiles` de todos, `payments`, documentos e
   preço; e que o fluxo normal de cliente/motorista/lojista não
   quebrou (pedir, acompanhar, ficar online, aceitar).

## MFA (TOTP): ordem segura

A flag é **global**: ligada, todo admin (total e limitado) precisa
de sessão `aal2` para qualquer `admin_can`/`is_admin_total`/
`is_admin`. `mfa_ok()` lê o claim `aal` do JWT;
`admin_mfa_required()` expõe a flag para a tela (só logado).

1. **Não ligue a flag ao rodar a migration.** Ela nasce `false`.
2. Conferir no painel do Supabase Auth que MFA/TOTP está
   habilitado no projeto e implementar/testar na tela do admin:
   cadastrar fator TOTP, desafio no login e verificação que eleva
   a sessão para `aal2`. Quando `admin_mfa_required()` for `true`
   e `mfa_ok()` for `false`, a tela tem que pedir o código — não
   tratar como "não é admin" e expulsar.
3. Tiago cadastra o TOTP na conta dele, guarda os códigos de
   recuperação fora do celular e testa: sair, entrar, passar pelo
   código e confirmar `select public.mfa_ok();` = `true` logado
   como ele (via app/API). Repetir com cada admin limitado que já
   existir.
4. Só então, com uma sessão do SQL Editor aberta e à mão, ligar:

```sql
update public.admin_security_config
   set admin_mfa_required = true, updated_at = now()
 where id = 1;
```

5. Testar na hora: sessão `aal1` de admin não abre área nenhuma;
   depois do código (`aal2`), abre. Cliente/motorista/lojista não
   são afetados (a trava é só nas funções de admin).

**Se trancar**: no SQL Editor (que não depende de `aal`), desligar
e investigar antes de religar:

```sql
update public.admin_security_config
   set admin_mfa_required = false, updated_at = now()
 where id = 1;
```

Perder o autenticador sem código de recuperação exige remover o
fator pelo painel do Supabase Auth — por isso o passo 3 vem antes
do 4, nunca o contrário.

## Riscos e limites conhecidos

- **RLS é por linha, não por coluna.** Quem tem `motoristas/ver`
  (suporte, assistente) lê a linha inteira de `drivers`, incluindo
  `cpf`, `cnh_number`, `birth_date` e localização atual, pela API
  mesmo se a tela esconder. Quem tem `entregas/ver` lê
  `guest_phone` e os valores (`price_total`, split) da linha de
  `orders`/`rides` — "sem financeiro" fecha `payments`, não o
  preço do pedido. Fechar isso pede view/RPC mascarada por cargo
  e ajuste de front; não está nesta migration.
- **URL assinada já emitida** de documento continua válida até
  expirar, mesmo depois de revogar permissão ou ligar o MFA.
  Manter expiração curta.
- **`service_role` ignora RLS** e `auth.uid()` NULL passa nos
  guards: rota de servidor que usa `service_role` precisa conferir
  `admin_can()` em nome do usuário logado, senão ela fura a matriz
  inteira. Idem SQL Editor: quem tem o painel tem tudo.
- **Troca dinâmica de função**: se o corpo no painel tiver um
  padrão diferente do esperado, o `NOTICE` avisa "nada para
  trocar" e aquela função continua com a regra antiga. A
  verificação de resíduo do passo 3 é obrigatória, não opcional.
- **Operador e documentos são inseparáveis** nesta etapa:
  documentos deriva de `motoristas`. Operador que só deveria ver
  a fila sem abrir documento não existe aqui — usar suporte.
- **Flag global sem exceção por pessoa**: não dá para exigir MFA
  só do total. Admin limitado sem TOTP cadastrado fica sem área
  quando a flag ligar (o perfil próprio continua acessível).
- Nada aqui cria TOTP, muda tela, ou prova segurança: é
  **escrito**, aguardando rodar e testar com usuários de teste
  antes de qualquer dado real de admin limitado.
