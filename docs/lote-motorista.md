# Lote do motorista — suporte, prazo, etapas e extrato (2026-12-16)

## O que entrou

- **Suporte no painel do motorista** (`motorista.html`): formulário de
  chamado e lista dos próprios chamados com status e resposta da equipe.
  Grava em `support_tickets`, a mesma tabela da tela admin de
  Ocorrências. Categorias novas: cadastro, conta, veículo e segurança.
- **Prazo de conferência**: meta de **até 2 dias úteis** depois do
  cadastro completo, mostrada no cadastro e no painel do motorista
  pendente, com data-alvo calculada. É meta operacional, não promessa
  de aprovação; pedido de correção reinicia a contagem no reenvio.
- **Cadastro em 4 etapas** (dados → CNH/curso/moto → documentos →
  confirmar), com progresso, voltar/continuar e validação por etapa.
  A barreira final continua igual: incompleto não entra na fila.
- **Rascunho local seguro**: salva neste aparelho por até 7 dias só
  modalidade, nome, e-mail, telefone, categoria, curso, placa, modelo,
  cor, ano e caixinhas. **Nunca** senha, documentos, CPF, número/data
  da CNH ou data de nascimento. Tem botão para apagar e some no envio.
- **Extrato do motorista**: ganhos confirmados, a receber, já
  repassado/liquidado, trabalhos pagos e lançamentos recentes.
  Pagamentos vêm de `payments` (`driver_amount` + `payout_status`);
  bônus/multas/ajustes vêm de `financial_adjustments`.
- **Chave Pix do repasse**: registro validado de CPF, e-mail, telefone
  ou chave aleatória. Titular precisa ser o nome do cadastro; chave
  CPF precisa ser o CPF do motorista. **Sem gateway e sem transferência
  automática**: é só o destino registrado para o acerto manual.
  A chave completa só o dono lê; na ficha do admin aparece mascarada.

## Migration necessária

Rodar no painel do Supabase, nesta ordem depois das anteriores:

`supabase/migration-lote-motorista-2026-12-16.sql`

Ela cria `driver_payout_accounts` com RLS só do dono, as RPCs
`driver_set_pix_key` e `admin_driver_pix_masked`
(`admin_can('financeiro','ver')` ou `admin_can('motoristas','ver')`),
libera o motorista ler os próprios ajustes, amplia categorias de
suporte, limita a inserção do dono e impede o dono de alterar
status/resolução do chamado. Anonimizar o motorista apaga a chave.

Antes da migration: extrato de pagamentos já lê o que a RLS atual
libera; bônus/multas e chave Pix mostram aviso de migration pendente;
chamado de suporte cai para a categoria `outro` se a categoria nova
ainda não existir no banco.

## Honestidade

- **Pronto no código/teste**: etapas, rascunho, prazo, telas de
  suporte/extrato/Pix e máscara do admin.
- **Escrito, não provado**: gravação real da chave, leitura de ajustes
  pelo motorista e chamado ponta a ponta — dependem da migration
  rodada e de teste logado com conta de motorista.
- **Pendente**: gateway/split Pix, aviso automático de aprovação
  (número oficial de WhatsApp), selfie com prova de vida, treinamento
  e bag/colete.
