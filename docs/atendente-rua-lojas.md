# Atendente de rua — Lojas

Fluxo para uma pessoa na rua cadastrar/atualizar empresas pelo painel
Admin > Lojas, no celular:

1. Buscar o pré-cadastro da Receita (nome, CNPJ, endereço ou categoria).
2. Clicar em **Abrir ficha do atendente**.
3. Conferir com o lojista: fantasia, razão, endereço, bairro, CEP,
   cidade/UF, **ponto de referência**, **responsável**, **telefone do
   responsável** e **forma de pagamento combinada** (Pix, cartão ou
   combinado na confirmação — registro operacional, cobrança real
   depende do gateway/Mercado Pago).
4. **Google (opt-in)**: perguntar **"Quer colocar seu Google como
   link aqui?"** — sim ou não, **não é obrigatório** e não trava a
   ficha nem o cadastro da empresa (a mesma pergunta aparece no
   cadastro com CNPJ). Não/sem resposta: nenhum link é ativado.
   Sim: pedir pro dono abrir o Perfil da Empresa no Google no
   celular dele, confirmar dados e, se concordar, conceder acesso
   de gerente; registrar link/ID e o consentimento. O link só ativa
   (status conectado) com **sim + link válido + consentimento**.
   **Nunca pedir a senha do Google.**
5. **Salvar sem ativar** guarda a conferência (colunas `field_*`, a
   reimportação da Receita não apaga) e registra auditoria.
6. **Reivindicar** cria a loja **aguardando aprovação e inativa**,
   com referência/responsável/pagamento/Google copiados. Só o admin
   aprova/ativa depois. Ninguém é contatado automaticamente.

Permissão: cargo limitado com Lojas/mexer (operador) trabalha na rua;
servidor exige `admin_can('motoristas','mexer')`. Financeiro, preço e
usuários continuam fora do teto desse cargo.

Migration: `supabase/migration-atendente-rua-lojas-2026-12-16.sql`
(rodar no SQL Editor do Supabase). Sem ela, a ficha abre só leitura
com aviso. Histórico da ficha vem do `audit_log`.
