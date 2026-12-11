# MotoJá — Banco de dados no Supabase

Banco estruturado do MotoJá (mototáxi + entrega, Entre Rios de Minas - MG),
pronto para rodar no SQL Editor do Supabase do Tiago.

> **Não copie nenhuma chave do projeto AppEntrega antigo.**
> Este banco é novo, do zero, e não usa nada daquele zip.
> Não cole chaves, tokens ou senhas neste arquivo nem no chat.

## O que já está decidido (e já está no SQL)

- **Cidade:** Entre Rios de Minas - MG
- **Pagamento:** só Pix ou cartão. **Sem dinheiro.**
- **Preço até 2,5 km:** R$ 10,00 total — R$ 7,80 motorista / R$ 2,20 empresa
- **Preço acima de 2,5 km:** em aberto — `per_km_extra` pode ser `NULL`
  e é configurável no admin (tabela `pricing_config`)
- **Motorista:** só CNH, CPF, placa e foto
- **Painéis:** cliente, motorista e admin; lojas/cardápio prontos para
  habilitar depois (`stores.menu_enabled = false` por padrão)
- **CNPJ:** ainda não saiu; split via Asaas fica para depois. No piloto, Pix primeiro.

## Arquivos

- `schema.sql` — o banco inteiro: 13 tabelas, tipos, índices, constraints,
  triggers de `updated_at`, RLS em todas as tabelas e a regra de preço
  inicial já inserida.

## Como rodar — passo a passo (na conta Supabase que o Tiago já tem)

1. Abra o painel do Supabase: https://supabase.com/dashboard
2. Entre no projeto do MotoJá (ou crie um projeto novo, se ainda não
   houver um só para o MotoJá — não use o projeto do AppEntrega antigo).
3. No menu da esquerda, clique em **SQL Editor**.
4. Clique em **New query**.
5. Abra o arquivo `schema.sql` aqui do workspace, copie **todo** o conteúdo
   e cole na janela da query.
6. Clique em **Run** (ou Ctrl/Cmd + Enter).
7. Espere terminar sem erro. Se aparecer erro, copie a mensagem de erro
   e me mande — não tente rodar pedaços soltos sem avisar.

### Verificar se deu certo

No mesmo SQL Editor, rode:

```sql
select table_name
from information_schema.tables
where table_schema = 'public'
order by 1;

select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by 1;

select scope, base_price, base_km, driver_share, company_share, per_km_extra, is_active
from public.pricing_config
where is_active;
```

Você deve ver as 13 tabelas, `rowsecurity = true` em todas, e uma linha
em `pricing_config` com `base_price = 10.00`, `base_km = 2.5`,
`driver_share = 7.80`, `company_share = 2.20` e `per_km_extra = NULL`
(em aberto, como combinado).

## Tabelas

| Tabela | Para que serve |
|---|---|
| `profiles` | Perfil base de todos os usuários (ligado ao Supabase Auth). `role`: customer, driver, store_owner, admin |
| `customers` | Dados do cliente: endereço padrão em Entre Rios de Minas |
| `drivers` | Cadastro do motorista: CPF, CNH, placa, veículo, status (pending/approved/rejected/suspended), online |
| `driver_documents` | Documentos: só CNH, CPF, placa e foto. Um registro por tipo, com status de aprovação |
| `stores` | Lojas (comida, mercado, farmácia, outros). `menu_enabled = false` até o admin liberar |
| `products` | Produtos/cardápio da loja |
| `orders` | Pedidos de entrega, com origem, destino, distância, itens e split do valor |
| `rides` | Corridas de mototáxi, com origem, destino, distância e split do valor |
| `deliveries` | Execução da entrega de um pedido (coleta, entrega, foto de comprovação) |
| `payments` | Pagamentos Pix/cartão de um pedido **ou** de uma corrida, com split motorista x empresa |
| `pricing_config` | Tabela de preços configurável pelo admin. Uma ativa por scope |
| `support_tickets` | Suporte aberto no app |
| `audit_log` | Trilha de auditoria (imutável, só admin lê) |

## Regras de preço (como funciona)

- Até `base_km` (2,5 km): cobra `base_price` (R$ 10,00).
- Acima disso: cobra `base_price + (distância - base_km) × per_km_extra`.
- **Enquanto `per_km_extra` for `NULL`, o app não deve inventar um valor.**
  O admin precisa definir o valor em `pricing_config` antes de cobrar
  corridas/entregas acima de 2,5 km — ou o app deve recusar o cálculo
  e avisar que o preço extra ainda não foi definido.
- Em todas as tabelas de valores vale: `driver_amount + company_amount = total`.
  O banco reforça isso com constraint — um pedido com split errado é rejeitado.

### Mudar o preço extra depois (só admin, no SQL Editor)

```sql
-- Exemplo: definir R$ 2,00 por km extra
update public.pricing_config
set per_km_extra = 2.00
where scope = 'both' and is_active = true;
```

Para trocar a regra inteira sem apagar o histórico, crie uma nova linha
e desative a antiga (só pode haver uma ativa por `scope`):

```sql
update public.pricing_config set is_active = false
where scope = 'both' and is_active = true;

insert into public.pricing_config
  (scope, base_price, base_km, driver_share, company_share, per_km_extra, is_active)
values ('both', 10.00, 2.5, 7.80, 2.20, 2.00, true);
```

## Segurança (RLS) — diferente do AppEntrega antigo

- **RLS habilitada em todas as 13 tabelas.** Sem policy, ninguém vê nada.
- Cliente só vê os próprios pedidos/corridas/pagamentos e chamados.
- Motorista só vê os pedidos/corridas atribuídos a ele, os próprios
  documentos e o próprio cadastro.
- Lojista só vê a própria loja e os próprios produtos.
- **Admin vê tudo** (via `public.is_admin()`).
- `driver_documents` só pode ser visto pelo motorista dono e pelo admin.
- `audit_log`: só admin lê; ninguém edita ou apaga; escrita só via
  `service_role` (servidor/Edge Function), nunca direto pelo app.
- `payments`: o usuário comum **não** cria pagamento direto — pagamento
  é criado pelo servidor/Edge Function com `service_role`. Se o app
  precisar criar pagamento direto, primeiro crie uma Edge Function.
- `pricing_config`: usuário comum só lê a configuração ativa; só admin
  cria, edita ou desativa.

### Atenção: CPF/CNH na tabela `drivers`

A tabela `drivers` guarda CPF e CNH, e clientes logados conseguem ver
motoristas aprovados (para o app mostrar disponibilidade). No app do
cliente, **não liste motoristas direto pela tabela** — mostre o motorista
só depois que ele for atribuído a uma corrida/pedido (via `orders`/`rides`).
Se quiser esconder CPF/CNH de vez, o próximo passo é criar uma view
pública sem esses campos e liberar só a view.

## Criar o primeiro admin (depois de rodar o SQL)

1. Crie o usuário no Supabase Auth (Authentication > Users > Add user)
   ou faça o cadastro pelo app.
2. No SQL Editor, rode — trocando o e-mail pelo e-mail do Tiago:

```sql
update public.profiles
set role = 'admin'
where email = 'seu-email-aqui@exemplo.com';
```

3. Confirme:

```sql
select id, email, role from public.profiles where role = 'admin';
```

O perfil (`profiles`) é criado com `role = 'customer'` por padrão. Para
criar o perfil automaticamente no cadastro, o próximo passo é um trigger
em `auth.users` — ainda não está neste arquivo, para não mexer no Auth
sem o Tiago ver primeiro.

## Storage (documentos do motorista) — próximo passo, não neste SQL

Os documentos (CNH, CPF, placa, foto) ficam no **Supabase Storage**, em
bucket **privado**, e a tabela `driver_documents` guarda só o `file_path`.
Não crie bucket público para documentos. O bucket e as policies de Storage
são o próximo passo, depois que o Tiago confirmar o nome do projeto no
Supabase.

## O que NÃO fazer

- Não cole a `service_role key` no app do cliente, no GitHub nem no chat.
  Ela ignora o RLS e dá acesso total ao banco.
- No app, use só a `anon key` + Supabase Auth (o RLS protege o resto).
- Não rode este SQL no projeto do AppEntrega antigo.
- Não apague a constraint de split (`driver_amount + company_amount = total`)
  para "facilitar" — ela é o que garante que o motorista e a empresa
  recebam o valor certo.

## Próximos passos (depois que o SQL rodar)

1. Criar o bucket privado no Storage para os documentos do motorista.
2. Trigger para criar `profiles` automaticamente quando um usuário se
   cadastra no Auth.
3. Ligar o app HTML à tabela `pricing_config` (ler o preço ativo em vez
   de deixar o preço fixo no arquivo).
4. Edge Function para criar `payments` (Pix) com `service_role`.
5. Depois do CNPJ: split via Asaas (campo `payments.provider = 'asaas'`).
