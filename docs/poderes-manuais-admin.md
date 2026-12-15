# Poderes manuais do admin — Pacote 1: Motoristas + Pacote 2: Pedido manual (2026-12-15)

Rótulos: **pronto** (testado), **escrito** (no código, não provado
contra o banco real), **pendente** (dizendo de quem depende).

Pacote 1 é o de **motoristas**; Pacote 2 é o de **pedido manual**
(entregas/corridas criadas e corrigidas na mão pelo gestor). O
Pacote 3 (financeiro) ainda não foi mexido.

## Pacote 1 — Motoristas: escrito (código publicado; servidor depende da migration)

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


## Pacote 2 — Pedido manual: escrito (código publicado; servidor depende da migration)

Tela `admin/entregas.html` + `js/admin-entregas.js`, helpers em
`app.js` e migration
`supabase/migration-poderes-pedido-manual-2026-12-15.sql`. Toda
escrita é por RPC `security definer` com
`admin_can('entregas','mexer')`, motivo obrigatório e `audit_write`.
Quem só vê (`entregas/ver`) não vê botão de mexer. Sem a migration,
a tela avisa, a lista continua abrindo (colunas novas são opcionais
na leitura) e as ações novas recusam no servidor.

- **Novo pedido manual** (botão na tela de Entregas, só quem mexe):
  entrega ou mototáxi, fonte (ligação/WhatsApp/presencial/outro),
  cliente nome/telefone, origem/destino, coordenadas opcionais,
  observações, pagamento Pix ou cartão (**nunca dinheiro vivo**),
  motivo obrigatório, motorista opcional já atribuído e desconto
  opcional. Colunas novas em `orders`/`rides`: `manual_source`,
  `manual_created_by`, `manual_reason`, `discount_amount`,
  `refund_amount` (defaults 0). Lista ganha selo "manual · fonte" e
  filtro de origem (manuais/fluxo normal).
- **Preço no servidor**: com distância informada, quem calcula é
  `calculate_price`/`pricing_config`. Sem distância, exige **valor
  total manual** justificado no motivo, com split proporcional
  motorista/empresa da tabela ativa (hoje 78/22). Se os dois
  vierem, o valor manual manda e a distância fica só como registro
  (`distance_source = 'manual_admin'`). Manual nasce sem
  contraproposta (`counter_offer_required = false`): o gestor já
  negociou no telefone/Zap, então o dispatch chama normalmente.
- **Pausa de pedidos**: o manual do gestor **fura a pausa**, porque
  o motivo é obrigatório e o audit marca
  `orders_paused_bypassed`. A tela avisa quando está pausado. Quem
  não quer furar não cria manual durante a pausa; cliente/loja
  continuam barrados. A exceção é uma flag local da transação que
  só a RPC liga (`motoja.manual_job_bypass_pause`); PostgREST não
  consegue ligar.
- **Mototáxi manual continua barrado** sem `mototaxi_authorized()`
  (autorização da Prefeitura), igual ao fluxo do cliente — criar,
  reatribuir e reabrir não furam isso.
- **Motorista já atribuído**: validado aprovado, conta ativa,
  modalidade compatível, livre e sem trava do Pacote 1
  (`driver_block_reason`: suspenso por prazo, arquivado,
  anonimizado, CNH vencida); nasce `accepted` com linha em
  `deliveries`. Sem motorista: nasce `created`/`requested` e o
  dispatch é chamado (trigger de insert + chamada explícita
  idempotente; sem a função interna, não quebra).
- **Token de acompanhamento**: gerado igual ao guest (32 bytes, só
  o hash SHA-256 grava, expira em 24h). O token bruto volta **uma
  vez** na resposta para a tela mostrar o link
  `pedir.html?token=…` e o botão de enviar no Zap do cliente; não
  vai para o audit nem fica salvo. Quem tem o link acompanha o
  pedido: tratar como senha do cliente.
- **Forçar status** (`admin_force_job_status`): entregue/concluído
  (marca `delivered_at`/`completed_at`, expira chamadas, atualiza
  `deliveries` e **recalcula** o total do motorista por contagem,
  sem duplicar), cancelado com motivo (grava
  `cancel_reason`/`cancelled_by`, igual ao cancelar antigo) e
  **reabrir** para `waiting_driver` só de entregue/concluído/
  cancelado e sem reembolso registrado: limpa motorista e datas,
  apaga a linha de `deliveries` (histórico fica no audit), renova o
  token guest por 24h e chama o dispatch de novo. Cancelado não
  vira entregue direto (reabra antes) e entregue não cancela
  direto (reabra antes).
- **Corrigir endereço/valor** (`admin_correct_job`): justificativa
  obrigatória, antes/depois no audit. Split explícito só os dois
  juntos somando o total; sem ele, proporcional da tabela ativa.
  **Pagamento já confirmado barra mudar o valor** — a diferença
  vira desconto/reembolso registrado. Pagamento pendente acompanha
  o valor corrigido. Cancelado não corrige; entregue/concluído não
  muda endereço (histórico) e só muda valor sem pagamento
  confirmado.
- **Desconto/reembolso** (`admin_register_job_adjustment`):
  desconto acumulado nunca passa do total, **não muda o split**
  (reduz o que o cliente deve; quem absorve é a empresa).
  Reembolso com pagamento confirmado nunca passa do pago menos o
  já reembolsado; sem pagamento confirmado, registra como devolução
  pendente para o financeiro conferir. Sem gateway: a devolução é
  manual e o Pacote 3 acerta.
- **`financial_adjustments` nasce neste pacote** (não espera o P3),
  já desenhada para bônus/multa/ajuste do motorista: `driver_id`,
  `order_id`, `ride_id`, `kind`
  (`bonus`/`penalty`/`adjustment`/`discount`/`refund`), `amount`
  **com sinal pelo kind** (bônus +, multa/desconto/reembolso −,
  ajuste com sinal informado), `reason`, `created_by`,
  `payout_status` (`pending`/`settled`/`cancelled`), `settled_at`,
  `settled_by`. Desconto nasce `settled` (custo da empresa, fora do
  repasse); reembolso nasce `pending` (devolução manual). Leitura
  só `financeiro/ver`, sem escrita direta.
- **Reatribuir com motivo** (`admin_reassign_driver_manual`): a tela
  passou a exigir motivo e usa a RPC nova (mesmas validações do
  Pacote 1 + motivo no audit + `deliveries` acompanhando o motorista
  novo). A `admin_reassign_driver` antiga continua existindo para
  compatibilidade, mas a tela não usa mais.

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
- **Pedido manual não cobra nada**: Pix/cartão continuam dependendo
  do gateway/confirmação manual do financeiro; desconto e reembolso
  são registros, não movimentação de dinheiro.
- **Manual não passa pelo anti-flood guest** (limite por
  telefone/IP/duplicado): quem cria é o gestor logado, com motivo e
  audit. O cliente entra como guest (nome/telefone), mesmo se tiver
  conta no app.
- **Corrigir endereço apaga a coordenada velha daquele ponto**
  (melhor sem pino do que com pino errado); o dispatch volta a
  ordenar sem distância até haver coordenada nova.
- **Distância do manual é informada pelo gestor** (não passa pela
  rota OSRM do fluxo guest): preço pela tabela depende desse km
  estar certo; valor manual depende da justificativa. Coordenadas
  são opcionais e só ajudam o dispatch a achar o motorista perto.
- **Forçar entregue sem motorista** é permitido (gestor entregou na
  mão), mas não gera total nem repasse para ninguém; pagamento
  pendente continua pendente.
- **Reabrir não desfaz pagamento**: se o Pix já foi confirmado e o
  pedido reabre, o financeiro precisa conferir; com reembolso
  registrado, reabrir é barrado.
- Rodar de novo uma migration antiga depois da do Pacote 2 pode
  desfazer partes dela (ex.: `migration-gestao-admin` recria a trava
  de pausa sem o furo manual): nesse caso, rode a do Pacote 2 de
  novo por último.

## Pendente (de quem depende)

- **Tiago presente no painel Supabase**: rodar as migrations na
  ordem abaixo (as que ainda não rodaram) e conferir o log do
  patch do dispatch + as consultas de verificação do fim de cada
  arquivo. Depois, testar com dado de teste: cadastrar motorista
  presencial, editar aprovado, trocar documento, suspender,
  arquivar, anonimizar, excluir sem histórico; criar pedido manual
  com distância e com valor manual, atribuir motorista, forçar
  entregue, reabrir, corrigir endereço/valor, registrar desconto e
  reembolso, e conferir o `audit_log` de cada passo.
- **Controlador LGPD / advogado**: validar o texto e o alcance da
  anonimização (o que preservar e por quanto tempo) antes de usar
  com pessoa real.

## Ordem das migrations

1. `migration-subdominios-publico.sql` (service_mode)
2. `migration-gestao-motoristas-2026-12-14.sql`
   (registration_state, validações, dispatch por modalidade,
   mototaxi_authorized)
3. `migration-admin-permissoes-mfa-2026-12-14.sql`
   (permissões/MFA, admin_can)
4. `migration-gestao-admin-2026-12-14.sql`
   (gestão: pausa, reatribuir, cancelar com motivo)
5. `migration-bastidores-2026-12-14.sql` (bastidores)
6. `migration-poderes-motoristas-2026-12-15.sql`
   (poderes motoristas, driver_block_reason)
7. `migration-poderes-pedido-manual-2026-12-15.sql`
   (poderes pedido manual, financial_adjustments)
8. financeiro (Pacote 3, ainda não existe)

A base P0 (`audit_write`/`audit_log`, `calculate_price`, token
guest) precisa existir antes. Os pré-voos abortam sem aplicar nada
se `admin_can`/`audit_write` faltarem; o do Pacote 2 também exige
`driver_block_reason` (Pacote 1) e a pausa da gestão. As migrations
são idempotentes onde dá: rodar de novo não apaga dado nem desfaz
suspensão/arquivo/anonimização, desconto/reembolso ou pedido
encerrado já registrados.
