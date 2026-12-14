-- MotoJá — separação por público (2026-12-14)
-- Escolha do motorista: entregador, mototaxista ou os dois.
-- Rodar no SQL Editor do Supabase com o Tiago presente.
-- Mototáxi continua dependente de autorização municipal: esta coluna
-- registra a escolha, não aprova nem libera corrida com passageiro.
alter table public.drivers
  add column if not exists service_mode text not null default 'entregador'
  check (service_mode in ('entregador', 'mototaxi', 'ambos'));
comment on column public.drivers.service_mode is
  'Escolha do motorista: entregador, mototaxi ou ambos. Mototáxi exige autorização municipal além da aprovação.';
