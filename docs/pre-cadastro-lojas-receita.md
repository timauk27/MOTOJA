# Pré-cadastro de lojas — base pública da Receita Federal

Ordem do Tiago (2026-12-15): abrir a lista pública de CNPJs de Entre
Rios de Minas e deixar as empresas pré-cadastradas, pra o empresário
novo chegar com o CNPJ e o cadastro já adiantar conferindo numa base
confiável.

## Regras (correções do Tiago)

- **Sem filtro de atividade**: entra a cidade inteira, todas as
  atividades. Categoria é só etiqueta/ordenação, nunca corte.
- **Só CNPJ ativo**: situação cadastral 02 (ativa). Baixada, inapta,
  suspensa e nula ficam fora da importação e da lista final.
- Pré-cadastro **não é loja**: inativo, sem dono, invisível pro
  cliente, aguardando o dono. Ninguém é contatado a partir da lista.
- Empresário digita o CNPJ no cadastro da empresa → nome, endereço,
  atividade vêm preenchidos (telefone/e-mail da base NÃO são
  guardados nem preenchidos — minimização LGPD) → ele confere
  e corrige → loja nasce **aguardando aprovação** → só ativa pela
  aprovação normal do admin.

## Fonte

Receita Federal — Dados Abertos CNPJ, disponibilização de
**dezembro/2026**, município código Receita 4477 (Entre Rios de
Minas/MG). Arquivos `estabelecimentos` + `empresas` + `cnaes` da base
aberta (conversão Parquet pública da mesma base, sem alteração de
conteúdo). Telefone/e-mail da base são **descartados** (em MEI são
dado de pessoa): guarda-se só CNPJ, razão, fantasia, atividade e
endereço. Base legal indicada: legítimo interesse (art. 7º, IX,
LGPD) sobre dado público — **pendente de validação do advogado**.
A tela do lojista mostra a fonte ("Dados públicos da Receita
Federal") e a política de privacidade avisa do pré-cadastro, com
canal de exclusão (função `admin_delete_store_pre_registration`).

## Peças

- `supabase/migration-pre-cadastro-lojas-receita-2026-12-15.sql` —
  tabela `store_pre_registrations` (RLS, leitura só admin
  motoristas/ver), RPC de importação em lote
  (`admin_import_store_pre_registrations`, motoristas/mexer, upsert
  por CNPJ, trava só-ativa, auditoria), busca por CNPJ exato
  (`lookup_store_pre_registration`, anon+authenticated) e
  reivindicação pelo dono (`claim_store_pre_registration`, marca
  `stores.receita_checked_at`, não aprova nem ativa).
- **CSV/seed dos 1.709 NUNCA vai pro GitHub** (repositório público;
  telefone/e-mail de MEI é dado de pessoa). Arquivo fica fora do Git
  (`.gitignore` trava `seed-pre-cadastro-*.sql` e o CSV) e a carga é
  só pela importação em lotes do Admin > Lojas. Tornar o repositório
  **privado é urgente**, não decisão pendente.
- `supabase/migration-pre-cadastro-minimizacao-2026-12-15.sql` —
  derruba phone/email se a migration original já rodou com eles.
- `cadastro.html`/`js/cadastro.js` — botão "Buscar meu CNPJ na base
  da Receita": primeiro o pré-cadastro da cidade, reserva
  `api/cnpj.js` (BrasilAPI, mesma base pública) pra CNPJ de fora.
- `admin/lojas.html`/`js/admin-lojas.js` — seção de pré-cadastros com
  contadores, busca, filtro por categoria e importação do CSV.

## Atualização futura

Baixar a base do mês novo, gerar o CSV fora do Git e importar
de novo pela tela do admin: upsert por CNPJ atualiza dado público,
preserva reivindicação e continua fora quem não estiver ativo.

## Fluxo do lojista (desenho do Tiago, 2026-12-15)

- **Não revelar o pré-cadastro.** Lojista digita o CNPJ, janela de
  ~1 segundo "Consultando…" e resultado "Os dados conferem?" com
  nome, endereço e atividade da base ativa.
- O que importa confirmar/corrigir: **endereço correto + ponto de
  referência** (cor, número ou característica do local),
  **responsável pela operação** e **telefone**.
- Referência/responsável/telefone ficam na loja
  (`stores.reference_point/responsible_name/responsible_phone`) e
  entram como snapshot no pedido da loja (trigger
  `trg_orders_fill_store_pickup`).
- **Entregador** vê loja, endereço, referência, responsável e
  telefone na chamada (`driver_my_offer`) e na entrega em andamento.
- **Lojista** vê quem vem buscar — nome, moto, cor, placa e telefone
  do entregador (`store_order_driver_info`, só dono da loja, só com
  motorista atribuído) — na coluna "Quem vem buscar" do painel.
