# Admin como ferramenta de gestão (2026-12-14)

Itens 1 a 8 da auditoria externa, construídos no mesmo lote.
Responsivo celular + PC. Tudo novo nasce com `admin_can('área', …)`
no servidor; a tela esconde o que o cargo não pode, mas quem manda
é o banco.

## O que entrou

1. **Agora** (`agora.html`, raiz do admin): pedidos sem motorista
   há +5 min, abertos, online, contrapropostas, aguardando
   aprovação, ocorrências; auto-refresh 15s; alerta sonoro
   opcional; **pausar pedidos** com mensagem ao cliente (trigger
   barra pedido novo; aberto continua).
2. **Mapa ao vivo** Leaflet local: motorista online (amarelo,
   heartbeat < 90s) e coleta de pedido aberto (azul).
3. **Entregas**: busca/filtro; clique abre detalhe com **linha do
   tempo do dispatch** (chamado/recusou/ignorou/aceitou),
   **reatribuir motorista**, **cancelar com motivo**, Zap 1 toque
   cliente/motorista, liberar contraproposta.
4. **Financeiro**: **confirmar Pix na mão** com referência do
   comprovante (valor nasce do pedido) e **acerto semanal** por
   motorista, repasse pago/não pago com quem marcou e quando.
5. **Editor de preços** gravando `pricing_config` (base, km da
   base, parte do motorista, km extra, limite de contraproposta).
   Mexer é **só admin total** (`admin_can('precos','mexer')`, como
   definido na migration de permissões); financeiro vê.
6. **Ocorrências** em `support_tickets`: categoria
   (reclamação/atraso/acidente/pagamento/outro), prioridade,
   ligação com pedido/corrida, tratar/resolver/fechar com nota.
7. **Lojas**: fila de aprovação, aprovar/recusar com motivo,
   ativar/desativar, **cadastrar pelo admin** (assistido, já nasce
   aprovada; dono opcional). Loja antiga ativa não volta pra fila.
8. **Relatórios**: por dia, por motorista e por loja + CSV de cada
   um e CSV geral (separador `;`, decimal com vírgula, BOM pro
   Excel). Período 7/30/90 dias ou mês.

## Permissões (tela → servidor)

| Tela | Cargo que mexe | Trava no banco |
|---|---|---|
| Agora / Entregas | operador | `admin_can('entregas','mexer')` |
| Financeiro (Pix/acerto) | financeiro | `admin_can('financeiro','mexer')` |
| Preço | só admin total | `admin_can('precos','mexer')` |
| Ocorrências | suporte, operador | `admin_can('suporte','mexer')` |
| Lojas | operador | `admin_can('motoristas','mexer')` |
| Relatórios | financeiro, operador (ver) | leitura das áreas de origem |

## Ordem pra rodar no painel (com o Tiago presente)

1. `migration-admin-permissoes-mfa-2026-12-14.sql` (se ainda não
   rodou — cria `admin_can`; sem ela a próxima aborta no pré-voo).
2. `migration-gestao-admin-2026-12-14.sql` inteira, de uma vez.

Até rodar: telas abrem e leem o que já existe; botões novos
(pausar, reatribuir, cancelar com motivo, confirmar Pix, acerto,
preço, ocorrência, loja) são recusados pelo servidor com aviso
honesto na tela — nada finge que fez.

## Limites honestos

- Mapa depende de coordenada: motorista sem GPS/heartbeat e pedido
  sem lat/lng não aparecem no mapa (continuam nas listas).
- Telefone de cliente/motorista na ficha depende da leitura de
  `profiles` (admin total); limitado vê o que o banco liberar.
- Pix manual não substitui gateway: é conferência humana até o
  split existir. Não aceitar dinheiro segue sendo a regra.
- Relatório lê até 2.000 pedidos/corridas recentes; volume maior
  pede relatório no servidor depois.
