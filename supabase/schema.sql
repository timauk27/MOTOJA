-- ============================================================================
-- MotoJá — Banco de dados estruturado (Supabase / PostgreSQL) — SCHEMA V2
-- Mototáxi + entrega — Entre Rios de Minas - MG
-- ----------------------------------------------------------------------------
-- COMO USAR: cole este arquivo inteiro no SQL Editor do projeto
-- projeto_motoja (Dashboard > SQL Editor > New query > colar > Run).
-- Ele é idempotente nas partes principais (IF NOT EXISTS / ON CONFLICT /
-- ADD COLUMN IF NOT EXISTS), mas rode com atenção: em produção, faça
-- backup antes de rodar de novo.
--
-- DECISÕES ATUAIS (Tiago, até 2026-12-11):
--   • Pagamento: só Pix ou cartão. SEM dinheiro.
--   • Preço: R$ 10,00 até 2,5 km (R$ 7,80 motorista / R$ 2,20 empresa)
--     + R$ 2,00 por km extra. Contraproposta/negociação SÓ acima de
--     10 km ou carga especial — nunca no preço de tabela.
--   • Mototáxi ATIVO no piloto por decisão expressa do Tiago, mesmo com
--     a recomendação de lista de espera. A autorização municipal
--     (permissão/concessão da Prefeitura) está EM VERIFICAÇÃO, assim
--     como a confirmação no Detran-MG. Não inventar lei municipal.
--   • Motorista conforme a lei federal atual, depois que a
--     MP 1.360/2026 perdeu vigência em 15/09/2026: 21 anos, 2 anos de
--     categoria A, curso especializado, colete refletivo, moto na
--     categoria aluguel, inspeção semestral e autorização do Detran
--     (motofrete). Aprovação SÓ após conferência pessoal/documental
--     pelo admin — cadastro enviado não é aprovação.
--   • Modelo inicial: a loja chama a moto; o cliente continua pedindo
--     pelo WhatsApp da loja. Sem promessa de cardápio/carrinho no
--     piloto (stores.menu_enabled = false por padrão).
--   • Login rápido via Supabase Auth: Google, Facebook,
--     WhatsApp/telefone (código) e e-mail/senha como reserva — por
--     partes, para não assustar. Cliente/passageiro com pressa pede
--     sem conta (guest); conta é opcional depois. Login social só
--     identifica a pessoa: lojista ainda completa CNPJ/CPF e endereço,
--     motorista ainda passa pela conferência legal completa.
--   • Home com 3 banners rotativos (cliente, empresa, motorista),
--     editáveis pelo admin em public.home_banners.
--   • Painéis: cliente, motorista, empresa e admin (admin só após
--     login, com proteção no servidor via Auth + RLS).
--   • CNPJ em andamento; split via gateway (ex.: Asaas) depois, com
--     taxa comparada em percentual. No piloto, Pix primeiro.
--
-- SEGURANÇA (endurecida — sem atalhos de teste):
--   • ORDEM DE CRIAÇÃO: extensões -> enums -> set_updated_at -> tabelas
--     -> is_admin()/funções que leem tabelas -> triggers de proteção,
--     view pública segura, bucket privado e RPCs guest -> RLS/policies
--     -> grants mínimos. Nenhuma função referencia tabela ainda não
--     criada (foi o erro 42P01 da primeira tentativa de Run).
--   • RLS HABILITADA em TODAS as tabelas (14 no total).
--   • Nenhuma policy aberta, EXCETO leitura pública dos banners ativos
--     da home (home_banners com active = true) — conteúdo de vitrine.
--     Todas as demais policies são TO authenticated; anon não recebe
--     grant nas tabelas (só home_banners, drivers_public e RPCs guest).
--   • Cada usuário só vê/edita o que é dele; motorista só vê pedidos/
--     corridas atribuídos; admin vê tudo. A tabela drivers NÃO é
--     legível por terceiros (tem CPF/CNH): o cliente lê apenas a view
--     public.drivers_public, sem CPF, CNH, placa nem localização exata.
--   • Ninguém se promove a admin nem se autoaprova como motorista:
--     triggers de proteção bloqueiam mudança de role para 'admin',
--     de status/legal do motorista e de valores financeiros por
--     quem não é admin (service_role/SQL Editor não são afetados).
--   • Pedido guest NÃO abre orders/rides: só entra pelas funções
--     security definer create_guest_order/create_guest_ride, que
--     validam a entrada, calculam o preço no servidor a partir de
--     pricing_config e devolvem um token de acompanhamento (no banco
--     fica só o hash SHA-256 do token).
--   • Documentos do motorista em bucket privado 'driver-documents'
--     do Storage, com policies por dono/admin, nunca URL pública.
--   • payments e audit_log: leitura restrita; INSERT/UPDATE/DELETE
--     só via service_role (servidor/Edge Function), sem policy de
--     escrita para usuário autenticado — nem para admin no cliente.
--   • Trigger em auth.users cria profiles (+customers) com role
--     'customer' sempre; papel nunca vem de metadado do cliente.
--   • NÃO há nenhuma chave, token ou segredo neste arquivo. Não cole
--     chaves aqui nem no chat.
-- ============================================================================

-- Extensão para gen_random_uuid() (já vem no Supabase, garantida aqui)
create extension if not exists pgcrypto;

-- ============================================================================
-- TIPOS (enums)
-- ============================================================================

do $$ begin
  create type user_role as enum ('customer', 'driver', 'store_owner', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type driver_status as enum ('pending', 'approved', 'rejected', 'suspended');
exception when duplicate_object then null; end $$;

do $$ begin
  create type document_type as enum ('cnh', 'cpf', 'plate', 'photo', 'course_certificate', 'vehicle_document', 'inspection');
exception when duplicate_object then null; end $$;
-- Se o enum já existia na versão antiga, amplia sem apagar nada:
alter type document_type add value if not exists 'course_certificate';
alter type document_type add value if not exists 'vehicle_document';
alter type document_type add value if not exists 'inspection';

do $$ begin
  create type document_status as enum ('pending', 'approved', 'rejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type store_segment as enum ('food', 'market', 'pharmacy', 'other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type order_status as enum (
    'created', 'waiting_driver', 'accepted', 'preparing',
    'picked_up', 'on_way', 'delivered', 'cancelled'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type ride_status as enum (
    'requested', 'waiting_driver', 'accepted', 'on_way',
    'in_progress', 'completed', 'cancelled'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type delivery_status as enum (
    'pending', 'accepted', 'picked_up', 'on_way', 'delivered', 'failed', 'cancelled'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type payment_method as enum ('pix', 'card');
exception when duplicate_object then null; end $$;

do $$ begin
  create type payment_status as enum ('pending', 'paid', 'failed', 'refunded', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type ticket_status as enum ('open', 'in_progress', 'resolved', 'closed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type pricing_scope as enum ('delivery', 'ride', 'both');
exception when duplicate_object then null; end $$;

-- ============================================================================
-- FUNÇÕES AUXILIARES
-- ============================================================================

-- Atualiza updated_at automaticamente em UPDATE
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- NOTA DE ORDEM: public.is_admin() lê public.profiles, por isso ela é
-- criada mais abaixo, DEPOIS de todas as tabelas. Criá-la aqui, em
-- language sql, faz o Postgres validar o corpo na criação e falhar com
-- 42P01 (relation "public.profiles" does not exist) num banco vazio.

-- ============================================================================
-- 1) profiles — perfil base de TODOS os usuários (liga com Supabase Auth)
-- ============================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  -- id = id do usuário no Supabase Auth. Não crie perfil sem usuário de Auth.
  email text unique,
  -- email pode ser NULL em login só por telefone/WhatsApp (código).
  full_name text not null,
  phone text,
  avatar_url text,
  role user_role not null default 'customer',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_email_format check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
comment on table public.profiles is 'Perfil base de todos os usuários do MotoJá. Um perfil = um usuário do Supabase Auth (Google, Facebook, WhatsApp/telefone ou e-mail). O campo role define se é cliente, motorista, lojista ou admin. Cliente guest sem conta não tem perfil até optar por criar conta.';
comment on column public.profiles.role is 'Papel no app: customer (cliente), driver (motorista), store_owner (lojista), admin.';
create index if not exists idx_profiles_role on public.profiles (role);
create index if not exists idx_profiles_phone on public.profiles (phone);
drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 2) customers — dados do cliente (endereços, preferências)
-- ============================================================================
create table if not exists public.customers (
  id uuid primary key references public.profiles (id) on delete cascade,
  -- id = id do perfil. Um cliente é um perfil com role = customer.
  default_address text,
  default_lat numeric(10, 7),
  default_lng numeric(10, 7),
  default_city text not null default 'Entre Rios de Minas',
  default_state text not null default 'MG',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.customers is 'Dados complementares do cliente: endereço padrão em Entre Rios de Minas - MG.';
create index if not exists idx_customers_city on public.customers (default_city);
drop trigger if exists trg_customers_updated_at on public.customers;
create trigger trg_customers_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 3) drivers — cadastro do motorista
-- ============================================================================
create table if not exists public.drivers (
  id uuid primary key references public.profiles (id) on delete cascade,
  -- id = id do perfil. Um motorista é um perfil com role = driver.
  cpf text not null unique,
  cnh_number text not null unique,
  plate text not null,
  vehicle_model text,
  vehicle_color text,
  vehicle_year integer,
  status driver_status not null default 'pending',
  is_online boolean not null default false,
  current_lat numeric(10, 7),
  current_lng numeric(10, 7),
  -- Requisitos legais atuais (pós-MP 1.360/2026, vigência encerrada
  -- em 15/09/2026). Campos anuláveis durante o cadastro pendente;
  -- aprovação exige conferência pessoal/documental pelo admin.
  birth_date date,
  cnh_category text,
  cnh_category_a_since date,
  cnh_ear boolean not null default false,
  specialized_course_completed boolean not null default false,
  specialized_course_completed_at date,
  reflective_vest boolean not null default false,
  vehicle_rental_category boolean not null default false,
  vehicle_inspection_at date,
  vehicle_inspection_valid_until date,
  detran_authorization_number text,
  detran_authorization_valid_until date,
  legal_requirements_checked_at timestamptz,
  legal_requirements_checked_by uuid references public.profiles (id) on delete set null,
  rating numeric(3, 2) not null default 0,
  total_rides integer not null default 0,
  total_deliveries integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint drivers_cpf_format check (char_length(btrim(cpf)) >= 11),
  constraint drivers_plate_format check (char_length(btrim(plate)) >= 7),
  constraint drivers_rating_range check (rating >= 0 and rating <= 5),
  constraint drivers_vehicle_year_range check (vehicle_year is null or (vehicle_year >= 1990 and vehicle_year <= 2100)),
  constraint drivers_min_age_21 check (birth_date is null or birth_date <= (current_date - interval '21 years')),
  constraint drivers_cnh_a_min_2_years check (cnh_category_a_since is null or cnh_category_a_since <= (current_date - interval '2 years')),
  constraint drivers_cnh_category_format check (cnh_category is null or cnh_category ~ '^[A-E]{1,2}$')
);
comment on table public.drivers is 'Cadastro do motorista conforme a lei atual: 21 anos, 2 anos de categoria A, curso especializado, colete refletivo, moto categoria aluguel, inspeção e autorização Detran. Status pending = aguardando conferência pessoal/documental e aprovação do admin; cadastro não é aprovação.';
comment on column public.drivers.status is 'pending = aguardando aprovação; approved = pode aceitar corridas/entregas; rejected/suspended = bloqueado.';
comment on column public.drivers.is_online is 'Motorista online e disponível para receber pedidos agora, conforme a disponibilidade dele (sem promessa de operação 24 horas).';
create index if not exists idx_drivers_status on public.drivers (status);
create index if not exists idx_drivers_online on public.drivers (is_online, status);
create index if not exists idx_drivers_plate on public.drivers (plate);
drop trigger if exists trg_drivers_updated_at on public.drivers;
create trigger trg_drivers_updated_at
  before update on public.drivers
  for each row execute function public.set_updated_at();
-- Migração idempotente se a tabela já existia na versão antiga:
alter table public.drivers add column if not exists birth_date date;
alter table public.drivers add column if not exists cnh_category text;
alter table public.drivers add column if not exists cnh_category_a_since date;
alter table public.drivers add column if not exists cnh_ear boolean not null default false;
alter table public.drivers add column if not exists specialized_course_completed boolean not null default false;
alter table public.drivers add column if not exists specialized_course_completed_at date;
alter table public.drivers add column if not exists reflective_vest boolean not null default false;
alter table public.drivers add column if not exists vehicle_rental_category boolean not null default false;
alter table public.drivers add column if not exists vehicle_inspection_at date;
alter table public.drivers add column if not exists vehicle_inspection_valid_until date;
alter table public.drivers add column if not exists detran_authorization_number text;
alter table public.drivers add column if not exists detran_authorization_valid_until date;
alter table public.drivers add column if not exists legal_requirements_checked_at timestamptz;
alter table public.drivers add column if not exists legal_requirements_checked_by uuid references public.profiles (id) on delete set null;
do $$ begin
  alter table public.drivers add constraint drivers_min_age_21
    check (birth_date is null or birth_date <= (current_date - interval '21 years'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.drivers add constraint drivers_cnh_a_min_2_years
    check (cnh_category_a_since is null or cnh_category_a_since <= (current_date - interval '2 years'));
exception when duplicate_object then null; end $$;

-- ============================================================================
-- 4) driver_documents — documentos do motorista (conferência legal completa)
-- ============================================================================
create table if not exists public.driver_documents (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers (id) on delete cascade,
  doc_type document_type not null,
  -- doc_type: cnh | cpf | plate (foto da placa) | photo (foto do motorista)
  --           | course_certificate (curso especializado)
  --           | vehicle_document (documento da moto, categoria aluguel)
  --           | inspection (inspeção semestral / autorização Detran)
  file_path text not null,
  -- file_path: caminho do arquivo no Supabase Storage (bucket privado).
  -- NUNCA guarde o arquivo em base64 aqui, nem URL pública com token.
  status document_status not null default 'pending',
  notes text,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint driver_documents_one_per_type unique (driver_id, doc_type)
);
comment on table public.driver_documents is 'Documentos do motorista para conferência legal: CNH, CPF, placa, foto, certificado do curso especializado, documento da moto e inspeção/autorização. Um registro por tipo por motorista; reenvio = update. Arquivos em bucket privado; aprovação só após conferência do admin.';
create index if not exists idx_driver_documents_driver on public.driver_documents (driver_id);
create index if not exists idx_driver_documents_status on public.driver_documents (status);
drop trigger if exists trg_driver_documents_updated_at on public.driver_documents;
create trigger trg_driver_documents_updated_at
  before update on public.driver_documents
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 5) stores — lojas (comida, mercado, farmácia, outros)
-- ============================================================================
create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  name text not null,
  segment store_segment not null default 'other',
  description text,
  address text,
  city text not null default 'Entre Rios de Minas',
  state text not null default 'MG',
  lat numeric(10, 7),
  lng numeric(10, 7),
  phone text,
  is_open boolean not null default true,
  is_active boolean not null default true,
  menu_enabled boolean not null default false,
  -- menu_enabled = false por padrão: o cardápio/loja só entra quando o
  -- admin habilitar. No dia 1 o foco é entrega e mototáxi.
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.stores is 'Lojas parceiras (comida, mercado, farmácia e outros). Modelo inicial: cliente pede pelo WhatsApp da loja e a loja chama a moto. Cardápio só fica visível quando menu_enabled = true.';
create index if not exists idx_stores_owner on public.stores (owner_id);
create index if not exists idx_stores_segment on public.stores (segment, is_active, menu_enabled);
create index if not exists idx_stores_city on public.stores (city, is_active);
drop trigger if exists trg_stores_updated_at on public.stores;
create trigger trg_stores_updated_at
  before update on public.stores
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 6) products — produtos / itens do cardápio da loja
-- ============================================================================
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null,
  description text,
  price numeric(10, 2) not null,
  category text,
  image_url text,
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_price_positive check (price >= 0)
);
comment on table public.products is 'Produtos do cardápio de uma loja. Só aparecem no app quando a loja está ativa e com menu_enabled = true.';
create index if not exists idx_products_store on public.products (store_id, is_available);
create index if not exists idx_products_category on public.products (store_id, category);
drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 7) orders — pedidos de entrega (comida, mercado, farmácia, outros)
-- ============================================================================
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers (id) on delete restrict,
  -- customer_id NULL = pedido guest (sem conta), criado só pela RPC
  -- create_guest_order. Nesse caso guest_name/guest_phone são exigidos.
  guest_name text,
  guest_phone text,
  guest_tracking_token_hash text,
  counter_offer_required boolean not null default false,
  store_id uuid references public.stores (id) on delete set null,
  driver_id uuid references public.drivers (id) on delete set null,
  status order_status not null default 'created',
  pickup_address text not null,
  pickup_lat numeric(10, 7),
  pickup_lng numeric(10, 7),
  dropoff_address text not null,
  dropoff_lat numeric(10, 7),
  dropoff_lng numeric(10, 7),
  distance_km numeric(8, 2),
  items jsonb not null default '[]'::jsonb,
  -- items: lista [{product_id, name, qty, unit_price}] no momento do pedido.
  -- Guardar o preço na hora protege contra mudança de preço depois.
  price_total numeric(10, 2) not null,
  driver_amount numeric(10, 2) not null,
  company_amount numeric(10, 2) not null,
  payment_method payment_method not null,
  -- payment_method: só 'pix' ou 'card'. Sem dinheiro.
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  accepted_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  constraint orders_price_positive check (price_total >= 0),
  constraint orders_split_sums check (driver_amount + company_amount = price_total),
  constraint orders_amounts_positive check (driver_amount >= 0 and company_amount >= 0),
  constraint orders_distance_positive check (distance_km is null or distance_km >= 0),
  constraint orders_customer_or_guest check (
    customer_id is not null
    or (guest_name is not null and guest_phone is not null
        and guest_tracking_token_hash is not null)
  )
);
comment on table public.orders is 'Pedidos de entrega. O split é obrigatório: driver_amount + company_amount = price_total (ex.: R$ 7,80 + R$ 2,20 = R$ 10,00 até 2,5 km).';
create index if not exists idx_orders_customer on public.orders (customer_id, created_at desc);
create index if not exists idx_orders_driver on public.orders (driver_id, created_at desc);
create index if not exists idx_orders_store on public.orders (store_id, created_at desc);
create index if not exists idx_orders_status on public.orders (status, created_at desc);
drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 8) rides — corridas de mototáxi
-- ============================================================================
create table if not exists public.rides (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers (id) on delete restrict,
  -- customer_id NULL = corrida guest (sem conta), criada só pela RPC
  -- create_guest_ride. Nesse caso guest_name/guest_phone são exigidos.
  guest_name text,
  guest_phone text,
  guest_tracking_token_hash text,
  counter_offer_required boolean not null default false,
  driver_id uuid references public.drivers (id) on delete set null,
  status ride_status not null default 'requested',
  origin_address text not null,
  origin_lat numeric(10, 7),
  origin_lng numeric(10, 7),
  destination_address text not null,
  destination_lat numeric(10, 7),
  destination_lng numeric(10, 7),
  distance_km numeric(8, 2),
  price_total numeric(10, 2) not null,
  driver_amount numeric(10, 2) not null,
  company_amount numeric(10, 2) not null,
  payment_method payment_method not null,
  -- payment_method: só 'pix' ou 'card'. Sem dinheiro.
  rating integer,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  accepted_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  constraint rides_price_positive check (price_total >= 0),
  constraint rides_split_sums check (driver_amount + company_amount = price_total),
  constraint rides_amounts_positive check (driver_amount >= 0 and company_amount >= 0),
  constraint rides_distance_positive check (distance_km is null or distance_km >= 0),
  constraint rides_rating_range check (rating is null or (rating >= 1 and rating <= 5)),
  constraint rides_customer_or_guest check (
    customer_id is not null
    or (guest_name is not null and guest_phone is not null
        and guest_tracking_token_hash is not null)
  )
);
comment on table public.rides is 'Corridas de mototáxi. Mesmo split dos pedidos: driver_amount + company_amount = price_total.';
create index if not exists idx_rides_customer on public.rides (customer_id, created_at desc);
create index if not exists idx_rides_driver on public.rides (driver_id, created_at desc);
create index if not exists idx_rides_status on public.rides (status, created_at desc);
drop trigger if exists trg_rides_updated_at on public.rides;
create trigger trg_rides_updated_at
  before update on public.rides
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 9) deliveries — execução da entrega de um pedido (rastreio do motorista)
-- ============================================================================
create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete restrict,
  status delivery_status not null default 'pending',
  picked_up_at timestamptz,
  delivered_at timestamptz,
  proof_photo_url text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint deliveries_one_per_order unique (order_id)
);
comment on table public.deliveries is 'Execução de uma entrega: um pedido tem no máximo uma entrega ativa (um motorista). Usada para rastrear coleta e entrega.';
create index if not exists idx_deliveries_driver on public.deliveries (driver_id, created_at desc);
create index if not exists idx_deliveries_status on public.deliveries (status);
drop trigger if exists trg_deliveries_updated_at on public.deliveries;
create trigger trg_deliveries_updated_at
  before update on public.deliveries
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 10) payments — pagamentos (Pix / cartão) e split motorista x empresa
-- ============================================================================
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders (id) on delete set null,
  ride_id uuid references public.rides (id) on delete set null,
  payer_id uuid references public.profiles (id) on delete restrict,
  -- payer_id NULL só em pagamento guest criado pelo servidor.
  driver_id uuid references public.drivers (id) on delete set null,
  amount numeric(10, 2) not null,
  driver_amount numeric(10, 2) not null,
  company_amount numeric(10, 2) not null,
  method payment_method not null,
  -- method: só 'pix' ou 'card'. Sem dinheiro.
  status payment_status not null default 'pending',
  provider text,
  -- provider: ex. 'pix' (piloto), 'asaas' (split, depois do CNPJ), 'stripe', etc.
  -- No piloto, Pix primeiro; o split via Asaas só entra depois do CNPJ.
  provider_ref text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_one_target check (
    (order_id is not null and ride_id is null)
    or (order_id is null and ride_id is not null)
  ),
  constraint payments_amount_positive check (amount > 0),
  constraint payments_split_sums check (driver_amount + company_amount = amount),
  constraint payments_amounts_positive check (driver_amount >= 0 and company_amount >= 0)
);
comment on table public.payments is 'Pagamentos de pedidos ou corridas. Um pagamento pertence a um pedido OU a uma corrida (nunca aos dois, nunca a nenhum). O split motorista x empresa também soma o total aqui.';
create index if not exists idx_payments_order on public.payments (order_id);
create index if not exists idx_payments_ride on public.payments (ride_id);
create index if not exists idx_payments_payer on public.payments (payer_id, created_at desc);
create index if not exists idx_payments_driver on public.payments (driver_id, created_at desc);
create index if not exists idx_payments_status on public.payments (status, created_at desc);
drop trigger if exists trg_payments_updated_at on public.payments;
create trigger trg_payments_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 11) pricing_config — tabela de preços configurável pelo admin
-- ============================================================================
create table if not exists public.pricing_config (
  id uuid primary key default gen_random_uuid(),
  scope pricing_scope not null default 'both',
  base_price numeric(10, 2) not null,
  base_km numeric(8, 2) not null,
  driver_share numeric(10, 2) not null,
  company_share numeric(10, 2) not null,
  per_km_extra numeric(10, 2) not null default 2.00,
  -- per_km_extra: valor por km ACIMA de base_km. Definido: R$ 2,00/km.
  counter_offer_above_km numeric(8, 2) not null default 10,
  -- counter_offer_above_km: contraproposta/negociação só acima desta
  -- distância (ou carga especial). Abaixo disso, vale a tabela.
  is_active boolean not null default true,
  effective_from timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pricing_base_positive check (base_price >= 0),
  constraint pricing_base_km_positive check (base_km > 0),
  constraint pricing_split_sums check (driver_share + company_share = base_price),
  constraint pricing_per_km_positive check (per_km_extra >= 0),
  constraint pricing_counter_offer_above_base check (counter_offer_above_km > base_km)
);
comment on table public.pricing_config is 'Tabela de preços do MotoJá, editável pelo admin. Regra atual: até 2,5 km = R$ 10,00 (R$ 7,80 motorista + R$ 2,20 empresa) + R$ 2,00 por km extra. Contraproposta só acima de 10 km ou carga especial.';
comment on column public.pricing_config.per_km_extra is 'Valor por km extra acima de base_km: R$ 2,00. Split do km extra na mesma proporção 78/22.';
comment on column public.pricing_config.counter_offer_above_km is 'Acima desta distância (10 km) ou em carga especial, cabe contraproposta. Abaixo, preço de tabela, sem negociação.';
-- Só pode haver UMA configuração ativa por scope
create unique index if not exists idx_pricing_one_active_per_scope
  on public.pricing_config (scope) where is_active;
create index if not exists idx_pricing_active on public.pricing_config (is_active, effective_from desc);
drop trigger if exists trg_pricing_updated_at on public.pricing_config;
create trigger trg_pricing_updated_at
  before update on public.pricing_config
  for each row execute function public.set_updated_at();

-- Semente: regra decidida pelo Tiago (só insere se ainda não existir ativa)
-- Migração idempotente se a tabela já existia na versão antiga:
alter table public.pricing_config add column if not exists counter_offer_above_km numeric(8, 2) not null default 10;
do $$ begin
  alter table public.pricing_config add constraint pricing_counter_offer_above_base
    check (counter_offer_above_km > base_km);
exception when duplicate_object then null; end $$;
update public.pricing_config
   set per_km_extra = 2.00
 where scope = 'both' and is_active and per_km_extra is null;
insert into public.pricing_config
  (scope, base_price, base_km, driver_share, company_share, per_km_extra, counter_offer_above_km, is_active)
select 'both', 10.00, 2.5, 7.80, 2.20, 2.00, 10, true
where not exists (
  select 1 from public.pricing_config where scope = 'both' and is_active
);

-- ============================================================================
-- 12) support_tickets — suporte (automático no app, depois com humano)
-- ============================================================================
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  order_id uuid references public.orders (id) on delete set null,
  ride_id uuid references public.rides (id) on delete set null,
  subject text not null,
  message text not null,
  status ticket_status not null default 'open',
  priority integer not null default 3,
  channel text not null default 'in_app',
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint support_priority_range check (priority >= 1 and priority <= 5)
);
comment on table public.support_tickets is 'Chamados de suporte abertos no app (atendimento automático no app no piloto; humano/admin depois).';
create index if not exists idx_support_user on public.support_tickets (user_id, created_at desc);
create index if not exists idx_support_status on public.support_tickets (status, created_at desc);
create index if not exists idx_support_order on public.support_tickets (order_id);
create index if not exists idx_support_ride on public.support_tickets (ride_id);
drop trigger if exists trg_support_updated_at on public.support_tickets;
create trigger trg_support_updated_at
  before update on public.support_tickets
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 13) audit_log — trilha de auditoria (só admin lê; escrita via service_role)
-- ============================================================================
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  table_name text not null,
  record_id uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
  -- Sem updated_at: log é imutável, não se edita registro de auditoria.
);
comment on table public.audit_log is 'Trilha de auditoria: quem fez o quê, em qual tabela/registro, antes e depois. Imutável. Só admin lê; o app insere via service_role (que ignora RLS), nunca direto pelo cliente.';
create index if not exists idx_audit_actor on public.audit_log (actor_id, created_at desc);
create index if not exists idx_audit_table_record on public.audit_log (table_name, record_id, created_at desc);
create index if not exists idx_audit_created on public.audit_log (created_at desc);


-- ============================================================================
-- 14) home_banners — 3 banners rotativos da home (editáveis pelo admin)
-- ============================================================================
create table if not exists public.home_banners (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  -- slug: 'cliente' | 'empresa' | 'motorista' (identifica o banner padrão)
  audience text not null,
  eyebrow text not null default '',
  -- eyebrow: etiqueta pequena acima do título (ex.: 'Para você, cliente')
  title text not null,
  subtitle text not null default '',
  cta_text text not null,
  cta_href text not null,
  theme text not null default 'azul',
  sort_order integer not null default 1,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint home_banners_theme_check check (theme in ('azul', 'amarelo', 'branco')),
  constraint home_banners_audience_check check (audience in ('cliente', 'empresa', 'motorista')),
  constraint home_banners_sort_order_positive check (sort_order >= 1)
);
comment on table public.home_banners is 'Banners rotativos da home (cliente, empresa, motorista), editáveis no admin. Leitura pública só dos ativos; escrita só admin.';
create index if not exists idx_home_banners_active_order on public.home_banners (active, sort_order);
drop trigger if exists trg_home_banners_updated_at on public.home_banners;
create trigger trg_home_banners_updated_at
  before update on public.home_banners
  for each row execute function public.set_updated_at();

-- Semente: os 3 banners padrão da home v7 (não sobrescreve edição do admin)
insert into public.home_banners
  (slug, audience, eyebrow, title, subtitle, cta_text, cta_href, theme, sort_order, active)
values
  ('cliente', 'cliente', 'Para você, cliente',
   'Peça da loja. A moto leva até você.',
   'Entrega e mototáxi em Entre Rios de Minas, sem criar conta: só nome, telefone e endereço. R$ 10,00 até 2,5 km + R$ 2,00/km extra, Pix ou cartão.',
   'Pedir agora sem conta', 'pedir.html', 'azul', 1, true),
  ('empresa', 'empresa', 'Para empresas e lojistas',
   'Tem uma loja? A loja chama a moto.',
   'Seu cliente continua pedindo pelo WhatsApp da sua loja e você cria a entrega no painel do MotoJá, sem contratar entregador próprio.',
   'Cadastrar minha loja', 'cadastro.html', 'amarelo', 2, true),
  ('motorista', 'motorista', 'Para motoristas',
   'Quer ganhar por corrida e entrega?',
   'Cadastro com conferência de documentos e requisitos legais (21 anos, 2 anos de CNH A e curso especializado). Você fica online quando quiser.',
   'Cadastrar como motorista', 'cadastro-motorista.html', 'branco', 3, true)
on conflict (slug) do nothing;

-- ============================================================================
-- SEGURANÇA — funções, triggers de proteção, view pública, bucket e RPCs
-- ----------------------------------------------------------------------------
-- Tudo aqui vem DEPOIS das 14 tabelas, porque estas funções leem tabelas.
-- is_admin() em plpgsql + security definer + search_path fixo: sem
-- recursão de RLS em profiles e sem sequestro de search_path.
-- ============================================================================

-- Migração idempotente das colunas guest, se orders/rides já existiam:
alter table public.orders alter column customer_id drop not null;
alter table public.orders add column if not exists guest_name text;
alter table public.orders add column if not exists guest_phone text;
alter table public.orders add column if not exists guest_tracking_token_hash text;
alter table public.orders add column if not exists counter_offer_required boolean not null default false;
alter table public.rides alter column customer_id drop not null;
alter table public.rides add column if not exists guest_name text;
alter table public.rides add column if not exists guest_phone text;
alter table public.rides add column if not exists guest_tracking_token_hash text;
alter table public.rides add column if not exists counter_offer_required boolean not null default false;
alter table public.payments alter column payer_id drop not null;
alter table public.profiles alter column email drop not null;
create unique index if not exists idx_orders_guest_token_hash
  on public.orders (guest_tracking_token_hash)
  where guest_tracking_token_hash is not null;
create unique index if not exists idx_rides_guest_token_hash
  on public.rides (guest_tracking_token_hash)
  where guest_tracking_token_hash is not null;

create or replace function public.is_admin()
returns boolean
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null then
    return false;
  end if;
  return exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin' and p.is_active = true
  );
end;
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- --- Trigger auth.users -> profiles (+customers) ---
-- Role nasce SEMPRE 'customer'. Nunca aceite role vindo de
-- raw_user_meta_data: quem se cadastra não escolhe ser admin/motorista.
-- Promoção para driver/store_owner é feita depois, no fluxo conferido;
-- para admin, só outro admin ou o SQL Editor/service_role.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  insert into public.profiles (id, email, full_name, phone, role)
  values (
    new.id,
    new.email,
    coalesce(
      nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Cliente MotoJá'
    ),
    coalesce(nullif(btrim(coalesce(new.phone, '')), ''), nullif(btrim(new.raw_user_meta_data ->> 'phone'), '')),
    'customer'
  )
  on conflict do nothing;
  insert into public.customers (id)
  select new.id
  where exists (select 1 from public.profiles pr where pr.id = new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- --- Triggers de proteção contra auto-promoção / auto-aprovação ---
-- auth.uid() NULL = service_role ou SQL Editor (dono do projeto): passa.
-- Admin logado: passa. Qualquer outro usuário: campos sensíveis travados.
create or replace function public.guard_profile_update()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.role = 'admin' or old.role = 'admin' then
    raise exception 'role admin só pode ser concedido por outro admin';
  end if;
  if new.is_active is distinct from old.is_active then
    raise exception 'is_active só pode ser alterado por admin';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_profile_update() from public, anon, authenticated;
drop trigger if exists trg_profiles_guard on public.profiles;
create trigger trg_profiles_guard
  before update on public.profiles
  for each row execute function public.guard_profile_update();

create or replace function public.guard_driver_update()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.status is distinct from old.status
     or new.legal_requirements_checked_at is distinct from old.legal_requirements_checked_at
     or new.legal_requirements_checked_by is distinct from old.legal_requirements_checked_by
     or new.rating is distinct from old.rating
     or new.total_rides is distinct from old.total_rides
     or new.total_deliveries is distinct from old.total_deliveries then
    raise exception 'status, conferência legal e estatísticas do motorista só mudam por admin/servidor';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_driver_update() from public, anon, authenticated;
drop trigger if exists trg_drivers_guard on public.drivers;
create trigger trg_drivers_guard
  before update on public.drivers
  for each row execute function public.guard_driver_update();

create or replace function public.guard_store_update()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.owner_id is distinct from old.owner_id
     or new.menu_enabled is distinct from old.menu_enabled
     or new.is_active is distinct from old.is_active then
    raise exception 'dono, menu_enabled e is_active da loja só mudam por admin';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_store_update() from public, anon, authenticated;
drop trigger if exists trg_stores_guard on public.stores;
create trigger trg_stores_guard
  before update on public.stores
  for each row execute function public.guard_store_update();

-- Pedido/corrida: valores, distância, pagamento e identidade são
-- imutáveis para não-admin. Motorista aprovado só pode se atribuir
-- a registro ainda sem motorista; cliente não atribui motorista.
create or replace function public.guard_order_ride_update()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.customer_id is distinct from old.customer_id
     or new.guest_name is distinct from old.guest_name
     or new.guest_phone is distinct from old.guest_phone
     or new.guest_tracking_token_hash is distinct from old.guest_tracking_token_hash
     or new.distance_km is distinct from old.distance_km
     or new.price_total is distinct from old.price_total
     or new.driver_amount is distinct from old.driver_amount
     or new.company_amount is distinct from old.company_amount
     or new.payment_method is distinct from old.payment_method
     or new.counter_offer_required is distinct from old.counter_offer_required then
    raise exception 'valores, distância, pagamento e identidade do pedido/corrida são imutáveis no cliente';
  end if;
  if new.driver_id is distinct from old.driver_id then
    if old.driver_id is not null
       or new.driver_id is distinct from auth.uid()
       or not exists (
         select 1 from public.drivers d
         where d.id = auth.uid() and d.status = 'approved'
       ) then
      raise exception 'só motorista aprovado pode aceitar registro ainda sem motorista, atribuindo a si mesmo';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_order_ride_update() from public, anon, authenticated;
drop trigger if exists trg_orders_guard on public.orders;
create trigger trg_orders_guard
  before update on public.orders
  for each row execute function public.guard_order_ride_update();
drop trigger if exists trg_rides_guard on public.rides;
create trigger trg_rides_guard
  before update on public.rides
  for each row execute function public.guard_order_ride_update();

-- --- View pública do motorista aprovado, SEM dados sensíveis ---
-- security_invoker = false de propósito: a view roda como dona e
-- enxerga drivers/profiles apesar da RLS, mas expõe SÓ colunas seguras
-- e SÓ de motorista approved e ativo. Sem CPF, CNH, placa, nascimento,
-- documentos nem latitude/longitude exata. Não adicione coluna
-- sensível aqui sem revisar a LGPD.
create or replace view public.drivers_public
with (security_invoker = false) as
select
  d.id,
  p.full_name,
  p.avatar_url,
  d.vehicle_model,
  d.vehicle_color,
  d.vehicle_year,
  d.is_online,
  d.rating,
  d.total_rides,
  d.total_deliveries
from public.drivers d
join public.profiles p on p.id = d.id
where d.status = 'approved' and p.is_active = true;
comment on view public.drivers_public is 'Motoristas aprovados visíveis ao cliente, sem CPF/CNH/placa/localização exata. A tabela drivers em si só é legível pelo próprio motorista e pelo admin.';
revoke all on public.drivers_public from public;
grant select on public.drivers_public to anon, authenticated;

-- --- Bucket privado de documentos do motorista ---
-- Convenção de caminho: {driver_id}/{doc_type}/{arquivo}
-- ex.: 3fa85f64-.../cnh/frente.jpg — a primeira pasta é o auth.uid()
-- do motorista dono. Leitura/escrita só do dono ou do admin, via
-- URL assinada de curta duração gerada pelo app; nunca URL pública.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'driver-documents', 'driver-documents', false, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists driver_documents_storage_select on storage.objects;
create policy driver_documents_storage_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'driver-documents'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  );
drop policy if exists driver_documents_storage_insert on storage.objects;
create policy driver_documents_storage_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'driver-documents'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  );
drop policy if exists driver_documents_storage_update on storage.objects;
create policy driver_documents_storage_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'driver-documents'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  )
  with check (
    bucket_id = 'driver-documents'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  );
drop policy if exists driver_documents_storage_delete on storage.objects;
create policy driver_documents_storage_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'driver-documents'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  );

-- --- Preço calculado no servidor (cliente nunca informa valor) ---
create or replace function public.calculate_price(p_distance_km numeric)
returns table (
  price_total numeric,
  driver_amount numeric,
  company_amount numeric,
  counter_offer_required boolean
)
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
declare
  cfg public.pricing_config%rowtype;
  v_total numeric;
  v_driver numeric;
begin
  if p_distance_km is null or p_distance_km <= 0 or p_distance_km > 50 then
    raise exception 'distância inválida: informe km entre 0 e 50';
  end if;
  select * into cfg
    from public.pricing_config
   where scope = 'both' and is_active = true
   order by effective_from desc
   limit 1;
  if not found then
    raise exception 'tabela de preços ativa não encontrada';
  end if;
  v_total := round(
    cfg.base_price
    + greatest(p_distance_km - cfg.base_km, 0) * cfg.per_km_extra, 2);
  v_driver := round(v_total * (cfg.driver_share / cfg.base_price), 2);
  return query select
    v_total,
    v_driver,
    round(v_total - v_driver, 2),
    p_distance_km > cfg.counter_offer_above_km;
end;
$$;
revoke all on function public.calculate_price(numeric) from public, anon, authenticated;
-- authenticated precisa executar para a policy de INSERT de
-- orders/rides conferir o preço; anon NÃO executa direto.
grant execute on function public.calculate_price(numeric) to authenticated;

-- --- Pedido guest seguro (sem abrir orders para anon) ---
create or replace function public.create_guest_order(
  p_guest_name text,
  p_guest_phone text,
  p_pickup_address text,
  p_dropoff_address text,
  p_distance_km numeric,
  p_payment_method public.payment_method,
  p_store_id uuid default null,
  p_notes text default null
)
returns table (
  order_id uuid,
  tracking_token text,
  price_total numeric,
  driver_amount numeric,
  company_amount numeric,
  counter_offer_required boolean
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_phone text := regexp_replace(coalesce(p_guest_phone, ''), '\D', '', 'g');
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_price record;
  v_id uuid;
begin
  if char_length(btrim(coalesce(p_guest_name, ''))) not between 2 and 120 then
    raise exception 'nome inválido';
  end if;
  if char_length(v_phone) not between 10 and 13 then
    raise exception 'telefone inválido: informe DDD + número';
  end if;
  if char_length(btrim(coalesce(p_pickup_address, ''))) not between 5 and 500
     or char_length(btrim(coalesce(p_dropoff_address, ''))) not between 5 and 500 then
    raise exception 'endereço de coleta/entrega inválido';
  end if;
  if char_length(coalesce(p_notes, '')) > 1000 then
    raise exception 'observação longa demais';
  end if;
  if p_store_id is not null and not exists (
    select 1 from public.stores st
    where st.id = p_store_id and st.is_active = true
  ) then
    raise exception 'loja não encontrada ou inativa';
  end if;
  select * into v_price from public.calculate_price(p_distance_km);
  insert into public.orders (
    customer_id, guest_name, guest_phone, guest_tracking_token_hash,
    counter_offer_required, store_id, status,
    pickup_address, dropoff_address, distance_km,
    price_total, driver_amount, company_amount, payment_method, notes
  ) values (
    null, btrim(p_guest_name), v_phone,
    encode(digest(v_token, 'sha256'), 'hex'),
    v_price.counter_offer_required, p_store_id, 'created',
    btrim(p_pickup_address), btrim(p_dropoff_address), p_distance_km,
    v_price.price_total, v_price.driver_amount, v_price.company_amount,
    p_payment_method, nullif(btrim(coalesce(p_notes, '')), '')
  )
  returning id into v_id;
  return query select v_id, v_token, v_price.price_total,
    v_price.driver_amount, v_price.company_amount,
    v_price.counter_offer_required;
end;
$$;
revoke all on function public.create_guest_order(text, text, text, text, numeric, public.payment_method, uuid, text) from public;
grant execute on function public.create_guest_order(text, text, text, text, numeric, public.payment_method, uuid, text) to anon, authenticated;

create or replace function public.create_guest_ride(
  p_guest_name text,
  p_guest_phone text,
  p_origin_address text,
  p_destination_address text,
  p_distance_km numeric,
  p_payment_method public.payment_method,
  p_notes text default null
)
returns table (
  ride_id uuid,
  tracking_token text,
  price_total numeric,
  driver_amount numeric,
  company_amount numeric,
  counter_offer_required boolean
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_phone text := regexp_replace(coalesce(p_guest_phone, ''), '\D', '', 'g');
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_price record;
  v_id uuid;
begin
  if char_length(btrim(coalesce(p_guest_name, ''))) not between 2 and 120 then
    raise exception 'nome inválido';
  end if;
  if char_length(v_phone) not between 10 and 13 then
    raise exception 'telefone inválido: informe DDD + número';
  end if;
  if char_length(btrim(coalesce(p_origin_address, ''))) not between 5 and 500
     or char_length(btrim(coalesce(p_destination_address, ''))) not between 5 and 500 then
    raise exception 'endereço de origem/destino inválido';
  end if;
  if char_length(coalesce(p_notes, '')) > 1000 then
    raise exception 'observação longa demais';
  end if;
  select * into v_price from public.calculate_price(p_distance_km);
  insert into public.rides (
    customer_id, guest_name, guest_phone, guest_tracking_token_hash,
    counter_offer_required, status,
    origin_address, destination_address, distance_km,
    price_total, driver_amount, company_amount, payment_method, notes
  ) values (
    null, btrim(p_guest_name), v_phone,
    encode(digest(v_token, 'sha256'), 'hex'),
    v_price.counter_offer_required, 'requested',
    btrim(p_origin_address), btrim(p_destination_address), p_distance_km,
    v_price.price_total, v_price.driver_amount, v_price.company_amount,
    p_payment_method, nullif(btrim(coalesce(p_notes, '')), '')
  )
  returning id into v_id;
  return query select v_id, v_token, v_price.price_total,
    v_price.driver_amount, v_price.company_amount,
    v_price.counter_offer_required;
end;
$$;
revoke all on function public.create_guest_ride(text, text, text, text, numeric, public.payment_method, text) from public;
grant execute on function public.create_guest_ride(text, text, text, text, numeric, public.payment_method, text) to anon, authenticated;

-- Acompanhamento guest só com o token (256 bits; no banco, só o hash).
-- Devolve o mínimo: status, valor e, se já houver motorista, nome,
-- veículo e placa para o passageiro/cliente reconhecer a moto.
create or replace function public.get_guest_tracking(p_token text)
returns table (
  kind text,
  record_id uuid,
  status text,
  price_total numeric,
  counter_offer_required boolean,
  driver_name text,
  vehicle_model text,
  vehicle_color text,
  plate text,
  created_at timestamptz
)
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
declare
  v_hash text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'token de acompanhamento inválido';
  end if;
  v_hash := encode(digest(p_token, 'sha256'), 'hex');
  return query
    select 'order'::text, o.id, o.status::text, o.price_total,
           o.counter_offer_required, p.full_name, d.vehicle_model,
           d.vehicle_color, d.plate, o.created_at
      from public.orders o
      left join public.drivers d on d.id = o.driver_id
      left join public.profiles p on p.id = d.id
     where o.guest_tracking_token_hash = v_hash
    union all
    select 'ride'::text, r.id, r.status::text, r.price_total,
           r.counter_offer_required, p.full_name, d.vehicle_model,
           d.vehicle_color, d.plate, r.created_at
      from public.rides r
      left join public.drivers d on d.id = r.driver_id
      left join public.profiles p on p.id = d.id
     where r.guest_tracking_token_hash = v_hash;
end;
$$;
revoke all on function public.get_guest_tracking(text) from public;
grant execute on function public.get_guest_tracking(text) to anon, authenticated;

-- ============================================================================
-- RLS — Row Level Security em TODAS as tabelas (fechada por padrão)
-- ----------------------------------------------------------------------------
-- Princípio: sem policy de SELECT, ninguém vê nada. Cada policy abaixo
-- libera o mínimo necessário: dono do registro, motorista atribuído,
-- lojista da loja, ou admin (via public.is_admin()).
-- O service_role do Supabase ignora RLS — use-o só no servidor / Edge
-- Functions, nunca no app do cliente.
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.customers enable row level security;
alter table public.drivers enable row level security;
alter table public.driver_documents enable row level security;
alter table public.stores enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.rides enable row level security;
alter table public.deliveries enable row level security;
alter table public.payments enable row level security;
alter table public.pricing_config enable row level security;
alter table public.support_tickets enable row level security;
alter table public.audit_log enable row level security;
alter table public.home_banners enable row level security;

-- --- profiles ---
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert to authenticated with check (id = auth.uid() and role <> 'admin');
drop policy if exists profiles_update_own_or_admin on public.profiles;
create policy profiles_update_own_or_admin on public.profiles
  for update to authenticated using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());
-- Sem policy de DELETE em profiles: perfil só é apagado via Auth / admin.

-- --- customers ---
drop policy if exists customers_select_own_or_admin on public.customers;
create policy customers_select_own_or_admin on public.customers
  for select to authenticated using (id = auth.uid() or public.is_admin());
drop policy if exists customers_insert_own on public.customers;
create policy customers_insert_own on public.customers
  for insert to authenticated with check (id = auth.uid());
drop policy if exists customers_update_own_or_admin on public.customers;
create policy customers_update_own_or_admin on public.customers
  for update to authenticated using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- --- drivers ---
drop policy if exists drivers_select_own_approved_or_admin on public.drivers;
drop policy if exists drivers_select_own_or_admin on public.drivers;
create policy drivers_select_own_or_admin on public.drivers
  for select to authenticated using (
    id = auth.uid()
    or public.is_admin()
  );
-- SEGURANÇA: esta tabela tem CPF e CNH, por isso NENHUM terceiro a lê,
-- nem motorista aprovado. Cliente lê public.drivers_public (view sem
-- CPF/CNH/placa/localização) e, após a atribuição, o acompanhamento
-- mostra nome/veículo/placa pelo pedido ou pelo token guest.
drop policy if exists drivers_insert_own on public.drivers;
create policy drivers_insert_own on public.drivers
  for insert to authenticated with check (
    id = auth.uid()
    and status = 'pending'
    and legal_requirements_checked_at is null
    and legal_requirements_checked_by is null
  );
drop policy if exists drivers_update_own_or_admin on public.drivers;
create policy drivers_update_own_or_admin on public.drivers
  for update to authenticated using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- --- driver_documents (só o motorista dono e o admin) ---
drop policy if exists driver_documents_select_owner_or_admin on public.driver_documents;
create policy driver_documents_select_owner_or_admin on public.driver_documents
  for select to authenticated using (
    public.is_admin()
    or exists (select 1 from public.drivers d where d.id = driver_documents.driver_id and d.id = auth.uid())
  );
drop policy if exists driver_documents_insert_owner on public.driver_documents;
create policy driver_documents_insert_owner on public.driver_documents
  for insert to authenticated with check (
    exists (select 1 from public.drivers d where d.id = driver_documents.driver_id and d.id = auth.uid())
  );
drop policy if exists driver_documents_update_owner_or_admin on public.driver_documents;
create policy driver_documents_update_owner_or_admin on public.driver_documents
  for update to authenticated using (
    public.is_admin()
    or exists (select 1 from public.drivers d where d.id = driver_documents.driver_id and d.id = auth.uid())
  )
  with check (
    public.is_admin()
    or (
      status = 'pending'
      and reviewed_by is null
      and reviewed_at is null
      and exists (select 1 from public.drivers d where d.id = driver_documents.driver_id and d.id = auth.uid())
    )
  );
-- Reenvio pelo motorista volta para 'pending' sem revisor: ele nunca
-- aprova o próprio documento. Sem DELETE: rejeitado vira 'rejected'.

-- --- stores ---
drop policy if exists stores_select_public_active_or_owner_or_admin on public.stores;
create policy stores_select_public_active_or_owner_or_admin on public.stores
  for select to authenticated using (
    owner_id = auth.uid()
    or public.is_admin()
    or (is_active = true and menu_enabled = true)
  );
drop policy if exists stores_insert_owner on public.stores;
create policy stores_insert_owner on public.stores
  for insert to authenticated with check (
    owner_id = auth.uid()
    and (menu_enabled = false or public.is_admin())
  );
drop policy if exists stores_update_owner_or_admin on public.stores;
create policy stores_update_owner_or_admin on public.stores
  for update to authenticated using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- --- products ---
drop policy if exists products_select_available_or_owner_or_admin on public.products;
create policy products_select_available_or_owner_or_admin on public.products
  for select to authenticated using (
    public.is_admin()
    or exists (select 1 from public.stores s where s.id = products.store_id and s.owner_id = auth.uid())
    or (
      is_available = true
      and exists (select 1 from public.stores s where s.id = products.store_id and s.is_active = true and s.menu_enabled = true)
    )
  );
drop policy if exists products_insert_store_owner on public.products;
create policy products_insert_store_owner on public.products
  for insert to authenticated with check (
    public.is_admin()
    or exists (select 1 from public.stores s where s.id = products.store_id and s.owner_id = auth.uid())
  );
drop policy if exists products_update_store_owner_or_admin on public.products;
create policy products_update_store_owner_or_admin on public.products
  for update to authenticated using (
    public.is_admin()
    or exists (select 1 from public.stores s where s.id = products.store_id and s.owner_id = auth.uid())
  )
  with check (
    public.is_admin()
    or exists (select 1 from public.stores s where s.id = products.store_id and s.owner_id = auth.uid())
  );
drop policy if exists products_delete_store_owner_or_admin on public.products;
create policy products_delete_store_owner_or_admin on public.products
  for delete to authenticated using (
    public.is_admin()
    or exists (select 1 from public.stores s where s.id = products.store_id and s.owner_id = auth.uid())
  );

-- --- orders ---
drop policy if exists orders_select_parties_or_admin on public.orders;
create policy orders_select_parties_or_admin on public.orders
  for select to authenticated using (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.stores st
      where st.id = orders.store_id and st.owner_id = auth.uid()
    )
  );
drop policy if exists orders_insert_customer on public.orders;
create policy orders_insert_customer on public.orders
  for insert to authenticated with check (
    customer_id = auth.uid()
    and guest_tracking_token_hash is null
    and exists (
      select 1 from public.calculate_price(distance_km) cp
      where cp.price_total = price_total
        and cp.driver_amount = driver_amount
        and cp.company_amount = company_amount
        and cp.counter_offer_required = counter_offer_required
    )
  );
drop policy if exists orders_update_parties_or_admin on public.orders;
create policy orders_update_parties_or_admin on public.orders
  for update to authenticated using (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or public.is_admin()
  )
  with check (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or public.is_admin()
  );
-- Sem DELETE para o cliente: cancelar = status 'cancelled'.

-- --- rides ---
drop policy if exists rides_select_parties_or_admin on public.rides;
create policy rides_select_parties_or_admin on public.rides
  for select to authenticated using (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or public.is_admin()
  );
drop policy if exists rides_insert_customer on public.rides;
create policy rides_insert_customer on public.rides
  for insert to authenticated with check (
    customer_id = auth.uid()
    and guest_tracking_token_hash is null
    and exists (
      select 1 from public.calculate_price(distance_km) cp
      where cp.price_total = price_total
        and cp.driver_amount = driver_amount
        and cp.company_amount = company_amount
        and cp.counter_offer_required = counter_offer_required
    )
  );
drop policy if exists rides_update_parties_or_admin on public.rides;
create policy rides_update_parties_or_admin on public.rides
  for update to authenticated using (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or public.is_admin()
  )
  with check (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or public.is_admin()
  );

-- --- deliveries ---
drop policy if exists deliveries_select_parties_or_admin on public.deliveries;
create policy deliveries_select_parties_or_admin on public.deliveries
  for select to authenticated using (
    driver_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.orders o where o.id = deliveries.order_id and o.customer_id = auth.uid())
  );
drop policy if exists deliveries_insert_driver_or_admin on public.deliveries;
create policy deliveries_insert_driver_or_admin on public.deliveries
  for insert to authenticated with check (
    public.is_admin()
    or (
      driver_id = auth.uid()
      and exists (
        select 1 from public.drivers d
        where d.id = auth.uid() and d.status = 'approved'
      )
      and exists (
        select 1 from public.orders o
        where o.id = deliveries.order_id and o.driver_id = auth.uid()
      )
    )
  );
drop policy if exists deliveries_update_driver_or_admin on public.deliveries;
create policy deliveries_update_driver_or_admin on public.deliveries
  for update to authenticated using (driver_id = auth.uid() or public.is_admin())
  with check (driver_id = auth.uid() or public.is_admin());

-- --- payments ---
drop policy if exists payments_select_parties_or_admin on public.payments;
create policy payments_select_parties_or_admin on public.payments
  for select to authenticated using (
    payer_id = auth.uid()
    or driver_id = auth.uid()
    or public.is_admin()
  );
-- Pagamento é criado pelo servidor / Edge Function com service_role,
-- por isso NÃO há policy de INSERT para o usuário autenticado comum.
-- Se o app precisar criar pagamento direto, crie uma Edge Function.
drop policy if exists payments_update_admin on public.payments;
-- Sem policy de INSERT/UPDATE/DELETE para authenticated, nem admin:
-- pagamento só é criado/alterado pelo servidor com service_role
-- (Edge Function + webhook do gateway conferindo assinatura).

-- --- pricing_config ---
drop policy if exists pricing_select_active_or_admin on public.pricing_config;
create policy pricing_select_active_or_admin on public.pricing_config
  for select to authenticated using (is_active = true or public.is_admin());
drop policy if exists pricing_admin_all on public.pricing_config;
create policy pricing_admin_all on public.pricing_config
  for all to authenticated using (public.is_admin())
  with check (public.is_admin());
-- Nota: "for all" aqui é só para admin. Usuário comum só lê a ativa.

-- --- support_tickets ---
drop policy if exists support_select_owner_or_admin on public.support_tickets;
create policy support_select_owner_or_admin on public.support_tickets
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists support_insert_owner on public.support_tickets;
create policy support_insert_owner on public.support_tickets
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists support_update_owner_or_admin on public.support_tickets;
create policy support_update_owner_or_admin on public.support_tickets
  for update to authenticated using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

-- --- audit_log (só admin lê; ninguém edita/apaga; insert só service_role) ---
drop policy if exists audit_select_admin on public.audit_log;
create policy audit_select_admin on public.audit_log
  for select to authenticated using (public.is_admin());
-- Sem policies de INSERT / UPDATE / DELETE para authenticated:
-- só service_role (que ignora RLS) escreve aqui.

-- --- home_banners (única leitura pública: só banners ativos) ---
drop policy if exists home_banners_select_active_or_admin on public.home_banners;
create policy home_banners_select_active_or_admin on public.home_banners
  for select to anon, authenticated
  using (active = true or public.is_admin());
drop policy if exists home_banners_insert_admin on public.home_banners;
create policy home_banners_insert_admin on public.home_banners
  for insert to authenticated
  with check (public.is_admin());
drop policy if exists home_banners_update_admin on public.home_banners;
create policy home_banners_update_admin on public.home_banners
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());
drop policy if exists home_banners_delete_admin on public.home_banners;
create policy home_banners_delete_admin on public.home_banners
  for delete to authenticated
  using (public.is_admin());

-- ============================================================================
-- GRANTS MÍNIMOS (RLS continua valendo por cima disto)
-- ----------------------------------------------------------------------------
-- anon: NENHUMA tabela, exceto leitura de home_banners (policy só
-- ativos) e da view drivers_public; pedido guest só via RPC.
-- authenticated: DML nas tabelas operacionais (RLS filtra as linhas);
-- payments/audit_log só SELECT (escrita só service_role).
-- ============================================================================
revoke all on all tables in schema public from public, anon;
grant select on public.home_banners to anon;
grant select on public.drivers_public to anon, authenticated;
grant select, insert, update, delete on
  public.profiles, public.customers, public.drivers,
  public.driver_documents, public.stores, public.products,
  public.orders, public.rides, public.deliveries,
  public.pricing_config, public.support_tickets, public.home_banners
  to authenticated;
grant select on public.payments, public.audit_log to authenticated;

-- ============================================================================
-- FIM — Verificação rápida (rode no SQL Editor depois do Run, se quiser):
--   select table_name from information_schema.tables
--     where table_schema = 'public' order by 1;
--   select tablename, rowsecurity from pg_tables
--     where schemaname = 'public' order by 1;  -- rowsecurity deve ser true
--   -- Esperado: 14 tabelas, rowsecurity = true em todas.
--   select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--     where n.nspname = 'public' order by 1;
--   -- Esperado incluir: calculate_price, create_guest_order,
--   -- create_guest_ride, get_guest_tracking, handle_new_user, is_admin.
--   select id, public from storage.buckets where id = 'driver-documents';
--   -- Esperado: driver-documents | false (bucket privado).
--   select * from public.drivers_public limit 1;
--   -- Sem CPF/CNH/placa; vazio até existir motorista aprovado.
--   select scope, base_price, base_km, driver_share, company_share,
--          per_km_extra, counter_offer_above_km
--     from public.pricing_config where is_active;
--   -- Esperado: both | 10.00 | 2.5 | 7.80 | 2.20 | 2.00 | 10
--   select slug, audience, theme, sort_order, active
--     from public.home_banners order by sort_order;
--   -- Esperado: cliente, empresa, motorista (nessa ordem, ativos).
-- ============================================================================
