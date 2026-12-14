# Admin: usuários, níveis e alerta de motorista (2026-12-14)

- `admin/usuarios.html`: lista `public.profiles`, busca por nome/e-mail,
  filtro por nível e troca de `role` (customer, driver, store_owner,
  admin) com confirmação. A tela impede rebaixar o próprio usuário e
  ficar sem admin; a trava real é RLS + guard de perfil no banco.
  Trocar nível não cria cadastro de motorista/loja.
- Badge no menu Motoristas (todas as páginas admin) com a contagem de
  `drivers.status = 'pending'`, atualizada ao carregar e a cada 60s.
  Na página de motoristas, banner + destaque nas linhas pendentes.
- Alerta fora do painel (push no celular) NÃO está ativo: falta gerar
  chaves VAPID, criar tabela de assinaturas com RLS, endpoint de envio
  e gatilho no cadastro do motorista. Roteiro em `docs/web-push.md`.
