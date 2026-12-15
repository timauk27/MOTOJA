# Workflow de publicação e custos de plano

Auditoria externa 2026-12-15, aprovada pelo Tiago.

## Publicação (não colidir com outra sessão)

1. **Puxar antes de mexer**: conferir o head atual da `main` no
   GitHub e comparar com o local antes de editar/publicar.
2. **Branch para mudança de banco** (migrations) e para patch que
   toca muitas telas; merge só depois dos testes.
3. **CI**: `.github/workflows/testes.yml` existe (npm test, Node 24),
   mas o push do workflow foi bloqueado por permissão da integração
   (403) — **pendente**: Tiago cola o arquivo no GitHub ou libera a
   permissão de workflows. Sem CI, ninguém avisa quando quebra.
4. Nunca subir CSV/seed de pré-cadastro nem segredo (ver .gitignore).
5. Repositório público: **tornar privado é urgente**.

## Custos fixos e planos

- **Vercel Hobby é uso não comercial** pela política da Vercel.
  Antes de cobrar corrida/entrega, migrar para o **Pro**
  (~US$ 20/mês).
- **Supabase gratuito não tem backup** automático/PITR. Com dado
  real de pessoa, migrar para o **Pro** (~US$ 25/mês).
- Planos somam **~US$ 45/mês** (cotação varia). A conta hipotética
  de **R$ 800/mês de custo fixo precisa incluir esses ~US$ 45**
  (hoje algo como R$ 230–260/mês só de planos, conforme o câmbio),
  além de contador, domínio, chip/WhatsApp e suporte. Sem incluir,
  o ponto de equilíbrio de ~14 pedidos/dia fica otimista.
- Auditoria: tela de registro geral existe (admin/auditoria.html,
  só admin total), mas conferir **função por função** se todo poder
  manual grava audit_log continua **PENDENTE** até provar.
