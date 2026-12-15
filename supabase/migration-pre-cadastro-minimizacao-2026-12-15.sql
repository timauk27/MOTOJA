-- MotoJá — minimização LGPD do pré-cadastro Receita (auditoria
-- 2026-12-15). Rodar se a migration-pre-cadastro original já rodou
-- com phone/email; se ainda não rodou, a original já nasce minimizada
-- e esta é idempotente. Guarda só CNPJ/razão/fantasia/atividade/
-- endereço. CSV/seed dos 1.709 nunca vai pro GitHub (repo público).
begin;
alter table if exists public.store_pre_registrations
  drop column if exists phone,
  drop column if exists email;
commit;
-- Depois, reimportar pelo Admin > Lojas descarta telefone/e-mail e
-- as funções novas (import/lookup sem phone/email) vêm da migration
-- original atualizada — rode-a de novo se as funções antigas existirem.
