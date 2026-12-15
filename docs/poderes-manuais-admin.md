# Poderes manuais do admin — Pacote 1: Motoristas (2026-12-15)

Rótulos: **pronto** (testado), **escrito** (no código, não provado
contra o banco real), **pendente** (dizendo de quem depende).

Este pacote é só o de **motoristas**. Pacotes 2 e 3 não foram
mexidos aqui.

## Escrito (código publicado; servidor depende da migration)

Tela `admin/motoristas.html` + `js/admin-motoristas.js`, helpers em
`app.js` e migration
`supabase/migration-poderes-motoristas-2026-12-15.sql`. Toda escrita
é por RPC `security definer` com `admin_can('motoristas','mexer')`
(documento: `admin_can('documentos','mexer')`), motivo obrigatório
onde aplicável e `audit_write` em `audit_log`. Quem só vê
(`motoristas/ver`) não vê botão de mexer; substituir documento
exige `documentos/mexer` (admin total ou operador com
motoristas/mexer — mesma regra do servidor em `admin_can`).

- **Cadastrar motorista presencial**: vincula conta **já existente**
  localizada por e-mail ou UUID (`profiles.id` é FK de
  `auth.users`; o admin nunca cria login nem senha). Se a conta
  existe no Auth mas nunca entrou (sem perfil), a RPC tenta criar o
  perfil vinculado; se não der, avisa para a pessoa entrar uma vez.
  Valida CPF (dígito verificador), CNH/categoria/2 anos/validade,
  placa, telefone, idade 21+, modalidade e requisitos declarados.
  Nasce `pending`/`incomplete`, offline, **nunca aprovado
  automático**. Se a conta já tem motorista, recusa e manda editar.
  Conta de admin, bloqueada ou anonimizada é recusada. Telefone só
  conta confirmado se o SMS já confirmou aquele número no Auth.
- **Editar dados/veículo/requisitos** com motivo. Mudança sensível
  (identidade, CNH, validade, placa, veículo, requisito,
  modalidade, telefone) em aprovado volta `pending`/offline, limpa
  a conferência legal e expira a chamada ativa. Só trocar o nome
  não derruba a aprovação. Telefone trocado perde a confirmação
  SMS, salvo se o Auth já confirmou o número novo.
- **Substituir documento** por upload no bucket privado
  `driver-documents`, caminho `<driver_id>/<tipo>-manual-<timestamp>.<ext>`,
  JPG/PNG/WebP/PDF até 8 MB. O registro novo nasce `pending`; se
  estava aprovado, volta `pending`/offline. Se a RPC recusar, a
  tela tenta remover o arquivo recém-enviado.
- **Suspender por prazo** (data/hora + motivo): fica `suspended`,
  offline, chamada ativa expira. Encerrar antes do prazo é pela
  mesma RPC com prazo vazio + motivo e volta ao status anterior.
  Bloquear sem prazo continua no botão Bloquear da ficha.
- **Nota/advertência** interna (`driver_admin_notes`, leitura só
  `motoristas/ver`, sem escrita direta). Advertência exige motivo.
  Não aparece para o motorista.
- **Forçar offline** com motivo (não muda status; chamada expira).
- **Arquivar/desarquivar** com motivo: fora das filas e de
  operação, sem apagar nada. Desarquivar volta ao status que já
  tinha (se estava suspenso, continua suspenso). Arquivar o
  motorista **não** arquiva a conta/perfil — a pessoa pode seguir
  cliente/loja; por isso `profiles` não ganhou `archived_*`, só
  `anonymized_at/by`.
- **Anonimizar (LGPD)** com motivo + confirmação digitada
  `ANONIMIZAR` (a tela e o servidor conferem): apaga nome,
  telefone, e-mail, CPF, CNH, placa, nascimento, veículo, registro
  dos documentos e texto das notas; desativa a conta; preserva
  histórico operacional/financeiro agregado (entregas, corridas,
  pagamentos e totais) sem dado identificável ligado. Recusa com
  entrega/corrida ativa, conta de admin ou a própria conta.
- **Excluir sem histórico** com motivo + confirmação digitada
  `EXCLUIR`: só apaga `drivers` + `profiles` se não houver
  entregas, corridas, chamadas, documentos, notas, pagamentos nem
  qualquer outra tabela referenciando a conta. Com histórico,
  recusa explicando e manda arquivar ou anonimizar.
- **Validade da CNH** (`drivers.cnh_expires_at`): alerta na lista
  e na ficha (vencida / vencendo em 30 dias), filtros novos
  (suspensos por prazo, arquivados, CNH vencida, CNH vencendo),
  histórico com recusas/chamadas expiradas e avaliação na ficha.
  A lista continua limpa: sem CPF, CNH, telefone ou placa.

## Como suspensão/arquivo/CNH vencida valem no servidor

- Trigger `trg_drivers_availability_p1`: suspenso por prazo,
  arquivado, anonimizado ou com CNH vencida nunca fica online —
  nem pelo botão do motorista, nem por heartbeat (o update cai no
  trigger e desliga, sem quebrar o heartbeat).
- `dispatch_next_internal`: patch cirúrgico na definição atual
  (não reescreve o dispatch) filtrando arquivado, anonimizado,
  suspenso por prazo e CNH vencida. Se o padrão não for encontrado
  no banco, a migration avisa no log em vez de fingir — confira
  manualmente nesse caso (a consulta de verificação está no fim
  da migration).
- `admin_set_driver_status` (aprovar/desbloquear) e
  `admin_reassign_driver` (reatribuir) recusam suspenso por prazo,
  arquivado, anonimizado e CNH vencida via `driver_block_reason`.
  Aprovar durante o prazo é recusado: encerre a suspensão com
  motivo ou espere. `admin_set_driver_status` passou a exigir
  `motoristas/mexer` (antes `documentos/mexer`, pela troca da
  migration de permissões).
- `guard_profile_update` ganhou uma exceção estreita: as RPCs
  deste pacote ligam a flag local `motoja.admin_driver_rpc` para
  mexer em role/bloqueio **do motorista** sem serem admin total.
  Cliente via PostgREST não consegue ligar essa flag. Poder de
  admin continua só por admin total.

## Limites honestos

- **CNH sem validade registrada** (cadastro antigo, `NULL`) não
  bloqueia aprovação/dispatch sozinha — só alerta na tela. Cadastro
  e edição manuais exigem a validade. Se quiser travar também o
  `NULL`, é decisão do Tiago + ajuste na aprovação.
- **Anonimizar/excluir não apaga o login no Supabase Auth** (SQL
  não faz isso com segurança): a conta fica desativada no perfil;
  remover o usuário no painel Auth é passo manual se for o caso.
- **Arquivo no bucket**: anonimizar apaga o registro do documento;
  a tela tenta remover os arquivos conhecidos depois (precisa
  `documentos/mexer`) e avisa se não conseguir — remoção manual no
  Storage continua sendo o caminho garantido.
- Endereços de entregas/corridas antigas permanecem no histórico
  operacional (é o registro do serviço/financeiro); o que some é o
  vínculo identificável do motorista.
- Recusas/chamadas expiradas na ficha leem `dispatch_offers`, cuja
  leitura é de `entregas/ver`: cargo só de motoristas vê o aviso
  honesto em vez da lista.
- Nada aqui foi executado no Supabase: sem a migration, a tela
  mostra o aviso e as RPCs novas recusam — **escrito**, não pronto.

## Pendente (de quem depende)

- **Tiago presente no painel Supabase**: rodar as migrations na
  ordem abaixo (as que ainda não rodaram) e conferir o log do
  patch do dispatch + as consultas de verificação do fim do
  arquivo. Depois, testar com motorista de teste: cadastrar
  presencial, editar aprovado, trocar documento, suspender,
  arquivar, anonimizar e excluir sem histórico.
- **Controlador LGPD / advogado**: validar o texto e o alcance da
  anonimização (o que preservar e por quanto tempo) antes de usar
  com pessoa real.

## Ordem das migrations

1. `migration-subdominios-publico.sql` (service_mode)
2. `migration-gestao-motoristas-2026-12-14.sql`
   (registration_state, validações, dispatch por modalidade)
3. `migration-admin-permissoes-mfa-2026-12-14.sql` (admin_can)
4. `migration-gestao-admin-2026-12-14.sql` (reatribuir, gestão)
5. `migration-poderes-motoristas-2026-12-15.sql` (este pacote)

A base P0 (`audit_write`/`audit_log`) precisa existir antes. O
pré-voo da migration do Pacote 1 aborta sem aplicar nada se
`admin_can` ou `audit_write` faltarem. Ela é idempotente onde dá:
rodar de novo não apaga dado nem desfaz suspensão/arquivo/
anonimização já registrados.
