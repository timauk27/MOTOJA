-- MotoJá — Leads de expansão: chip "Entre Rios de Minas MG" clicável
-- na home pergunta "Quer levar o MotoJá pra sua cidade?"; se sim,
-- formulário simples nome + telefone + cidade (POST /api/expansao).
-- Lead é só interesse registrado: ninguém é contatado automaticamente.
--
-- Pré-requisito: migration-admin-permissoes-mfa (admin_can).
-- Enquanto esta migration não rodar, /api/expansao registra o lead
-- no log estruturado da Vercel (stored:false) e nada se perde.
begin;

do $$ begin
  if to_regprocedure('public.admin_can(text,text)') is null then
    raise exception 'falta admin_can: rode migration-admin-permissoes-mfa antes';
  end if;
end $$;

create table if not exists public.expansion_leads (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 2 and 80),
  telefone text not null check (telefone ~ '^[0-9]{10,11}$'),
  cidade text not null check (char_length(btrim(cidade)) between 2 and 80),
  status text not null default 'novo'
    check (status in ('novo', 'conversando', 'arquivado')),
  ip_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Mesmo telefone pedindo a mesma cidade de novo atualiza o lead,
-- não duplica (a API faz upsert neste índice).
create unique index if not exists expansion_leads_telefone_cidade_uidx
  on public.expansion_leads (telefone, lower(cidade));
create index if not exists expansion_leads_created_idx
  on public.expansion_leads (created_at desc);

alter table public.expansion_leads enable row level security;

revoke all on public.expansion_leads from public, anon, authenticated;
grant select, update on public.expansion_leads to authenticated;

-- Leitura/edição só admin com permissão de suporte (mesma área de
-- Ocorrências/Instagram). Inserção é só pela API (service role/pg),
-- nunca direto do navegador.
drop policy if exists expansion_leads_admin_select on public.expansion_leads;
create policy expansion_leads_admin_select
  on public.expansion_leads for select to authenticated
  using (public.admin_can('suporte', 'ver'));

drop policy if exists expansion_leads_admin_update on public.expansion_leads;
create policy expansion_leads_admin_update
  on public.expansion_leads for update to authenticated
  using (public.admin_can('suporte', 'mexer'))
  with check (public.admin_can('suporte', 'mexer'));

comment on table public.expansion_leads is
  'Interesse em levar o MotoJá pra outra cidade (chip da home). Nome, telefone e cidade; contato só manual pelo admin.';

commit;
