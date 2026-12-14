# Gestão de Motoristas — barreira do cadastro (2026-12-14)

Caminho 1 estilo iFood, com o caminho 2 de reserva. Rótulos:
**pronto** (testado), **escrito** (no código, não provado),
**pendente** (de quem depende).

## Pronto (testado localmente, 34/34)

- Cadastro valida tudo antes de gravar e lista exatamente o que
  falta: modalidade, nome, e-mail, senha 8+, 21 anos, telefone com
  DDD (máscara), CPF com dígito verificador, CNH, categoria A há
  2 anos, EAR, curso compatível com a modalidade, placa válida
  (antiga/Mercosul), moto aluguel, colete, modelo/cor/ano e os
  documentos foto, CNH, certificado e CRLV obrigatórios (inspeção
  opcional). Certificado não é mais opcional.
- Régua única `MJ.driverMissing/driverQueue` (app.js) usada no
  cadastro, na fila do admin, no alerta e no painel do motorista,
  com testes em `tests/motorista-barreira.test.js`.
- Admin separa **Prontos pra conferir** de **Incompletos** (e
  expirados); alerta e badge contam só completos. Lista mostra
  idade, tempo de CNH, modalidade, telefone e o que falta.
- Ficha completa ao clicar no motorista (aprovado ou não): dados
  pessoais, telefone confirmado ou não, modalidade, idade, tempo
  de CNH, requisitos um a um, documentos, online/offline, moto e
  histórico de entregas/corridas. Ações na ficha: ligar, mensagem
  manual no Zap (wa.me), aprovar, recusar/pedir correção com
  motivo, bloquear/desbloquear.
- Incompleto parado há mais de 15 dias sai das filas na tela
  (expirado), sem apagar conta nem documento.

## Escrito (no código, não provado de ponta a ponta)

- Código SMS de 6 dígitos no cadastro (Supabase Auth + Twilio,
  `updateUser({phone})` + `verifyOtp` phone_change): cadastro só
  grava depois de confirmar o número. Sem número real para testar
  e com Twilio em trial, não está provado; se o envio falhar, a
  tela avisa e o cadastro não entra na fila.
- Recusar com motivo cai no status antigo enquanto a migration não
  roda (motivo não grava); pedir correção com motivo depende da
  migration.
- Boas-vindas no Zap preparada (`MJ.driverWelcomeMessage`), sem
  envio: ver `docs/boas-vindas-zap-motorista.md`.

## Pendente

- **Painel Supabase com o Tiago presente:** rodar
  `supabase/migration-gestao-motoristas-2026-12-14.sql` (depois da
  `migration-subdominios-publico.sql`). Ela trava no servidor:
  estado incomplete/ready/expired, EAR/colete/aluguel exigidos,
  CPF/placa/telefone validados, telefone confirmado por SMS,
  aprovação só de cadastro completo com os 4 documentos aprovados,
  recusar/correção com motivo, expiração em 15 dias e dispatch
  filtrando modalidade (entregador não recebe passageiro; mototáxi
  bloqueado até `mototaxi_authorized()` virar true com a
  autorização da Prefeitura).
- **Número oficial de WhatsApp:** boas-vindas automática e migração
  do código de confirmação para o WhatsApp oficial da Meta.
- **Prefeitura:** autorização do mototáxi.
- Conferência de documento continua humana: validação automática
  filtra o inválido, não prova que a CNH da foto é verdadeira.
