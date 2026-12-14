-- MotoJá — migration de segurança 2026-12-14
-- RODAR MANUALMENTE no Supabase (SQL Editor) com o Tiago presente.
-- Não foi executada automaticamente: sem acesso confirmado ao painel.
--
-- 1) Bucket de documentos: limite de 8 MB (igual à validação da tela)
--    e só imagem JPG/PNG/WebP ou PDF. Bucket continua privado.
-- 2) Motorista aprovado exige nascimento e CNH categoria A desde
--    preenchidos. Cadastro pendente pode ficar incompleto; aprovar, não.

update storage.buckets
   set public = false,
       file_size_limit = 8388608,
       allowed_mime_types = array['image/jpeg','image/png','image/webp','application/pdf']
 where id = 'driver-documents';

-- Trava para linhas novas/atualizadas (não quebra dado antigo já gravado).
alter table public.drivers
  drop constraint if exists drivers_approved_requires_docs_data;
alter table public.drivers
  add constraint drivers_approved_requires_docs_data
  check (
    status <> 'approved'
    or (birth_date is not null and cnh_category_a_since is not null)
  ) not valid;

-- Conferência antes de validar: lista aprovados sem os dados.
-- select id, status, birth_date, cnh_category_a_since
--   from public.drivers
--  where status = 'approved'
--    and (birth_date is null or cnh_category_a_since is null);
--
-- Se a consulta acima voltar vazia, validar a constraint:
-- alter table public.drivers
--   validate constraint drivers_approved_requires_docs_data;
