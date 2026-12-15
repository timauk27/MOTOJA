# Usuários e níveis com escalabilidade — 2026-12-14

Ordem do Tiago: admin cria outro admin, mas assistente contratado não
vê tudo nem manda em tudo. Mesmo desenho da Gestão de Motoristas:
lista limpa, ficha ao clicar.

## Pronto (tela, no ar após o push)

- Lista só com nome, nível/cargo e status (ativo/bloqueado). E-mail e
  telefone só dentro da ficha. Busca por nome, filtro por nível/status.
- Ficha: contato (ligar, aviso no Zap manual, aviso por e-mail),
  vínculo motorista/loja, cadastro e última atividade/alteração,
  o que o admin pode (aba por aba), editor de nível/cargo,
  ferramentas, nota interna e histórico de gestão.
- Cargos de admin limitado:
  - **Operador** — motoristas e entregas: vê e mexe (aprova, cancela).
    Sem financeiro, banners nem usuários.
  - **Suporte** — motoristas e entregas só ver. Não aprova, não
    bloqueia, não vê dinheiro.
  - **Financeiro** — financeiro vê e mexe, entregas só ver. Sem
    cadastro nem usuário.
  - **Assistente** — permissão montada pelo admin total, aba por aba
    (nenhum / só ver / ver e mexer). Usuários é sempre nenhum.
- Menu do admin esconde aba sem permissão; acesso direto à aba é
  barrado na tela e redireciona para a primeira aba permitida.
  Cargo só de ver não vê botão de aprovar/cancelar/editar.
- Promover a **admin total** pede digitar `ADMIN TOTAL`. Rebaixar ou
  bloquear o último admin total e a si mesmo é barrado na tela.
- Bloquear/desbloquear, enviar link de senha nova (com Turnstile) e
  aviso por Zap/e-mail funcionam da ficha.

## Escrito (depende da migration no painel)

`supabase/migration-usuarios-niveis-2026-12-14.sql` — rodar no SQL
Editor com o Tiago presente. Sem ela, a tela avisa e:

- cargo limitado **não** é criado (nunca cai para admin total);
- bloquear grava `is_active` sem o motivo;
- forçar logout, nota interna e histórico de auditoria não gravam.

Com ela: colunas de cargo/permissão/bloqueio, RPCs só de admin total
(`admin_set_user_access`, `admin_set_user_blocked`,
`admin_force_logout`, `admin_add_user_note`), trigger que impede
admin limitado de alterar poder de qualquer pessoa, tabela de notas
com RLS só de admin total e auditoria em `audit_log`.

## Pendente / limites honestos

- Rodar a migration no painel (Tiago presente) e testar criando um
  assistente de teste: menu reduzido, aba barrada, ação de mexer
  escondida onde é só ver.
- As policies antigas de leitura operacional usam `is_admin()`
  (total ou limitado). A trava fina por aba nas tabelas de cada área
  (ex.: suporte não ler financeiro direto no banco) é passo seguinte;
  hoje a barreira por aba é tela + RPCs de gestão + trigger de perfil.
- Última atividade real depende de registrar acesso; a ficha mostra
  `last_activity_at` quando existir e senão a última alteração do
  perfil, rotulado como tal.
- Aviso automático (Zap oficial/e-mail transacional) segue pendente
  do número oficial; na ficha é manual (wa.me/mailto).
