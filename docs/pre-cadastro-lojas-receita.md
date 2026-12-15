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
  atividade, telefone e e-mail públicos vêm preenchidos → ele confere
  e corrige → loja nasce **aguardando aprovação** → só ativa pela
  aprovação normal do admin.

## Fonte

Receita Federal — Dados Abertos CNPJ, disponibilização de
**dezembro/2026**, município código Receita 4477 (Entre Rios de
Minas/MG). Arquivos `estabelecimentos` + `empresas` + `cnaes` da base
aberta (conversão Parquet pública da mesma base, sem alteração de
conteúdo). Telefone/e-mail são os declarados no cadastro público;
podem estar desatualizados — por isso o dono confirma.

## Peças

- `supabase/migration-pre-cadastro-lojas-receita-2026-12-15.sql` —
  tabela `store_pre_registrations` (RLS, leitura só admin
  motoristas/ver), RPC de importação em lote
  (`admin_import_store_pre_registrations`, motoristas/mexer, upsert
  por CNPJ, trava só-ativa, auditoria), busca por CNPJ exato
  (`lookup_store_pre_registration`, anon+authenticated) e
  reivindicação pelo dono (`claim_store_pre_registration`, marca
  `stores.receita_checked_at`, não aprova nem ativa).
- `supabase/seed-pre-cadastro-lojas-entre-rios-2026-12-15.sql` —
  carga inicial gerada da base (rodar no SQL Editor depois da
  migration; upsert, pode rodar de novo).
- Lista conferível em CSV no workspace do projeto
  (`lojas-entre-rios-receita-2026-12-15.csv`, separador `;`), mesmo
  formato aceito pela importação na tela Admin > Lojas.
- `cadastro.html`/`js/cadastro.js` — botão "Buscar meu CNPJ na base
  da Receita": primeiro o pré-cadastro da cidade, reserva
  `api/cnpj.js` (BrasilAPI, mesma base pública) pra CNPJ de fora.
- `admin/lojas.html`/`js/admin-lojas.js` — seção de pré-cadastros com
  contadores, busca, filtro por categoria e importação do CSV.

## Atualização futura

Baixar a base do mês novo, gerar CSV/seed no mesmo formato e importar
de novo (tela ou seed): upsert por CNPJ atualiza dado público,
preserva reivindicação e continua fora quem não estiver ativo.
