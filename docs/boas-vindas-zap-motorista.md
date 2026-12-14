# Boas-vindas no Zap do motorista + código de confirmação

Estado em 2026-12-14: **escrito/preparado, nada enviado**. Depende do
número oficial de WhatsApp do MotoJá, que ainda não existe (escolha
delegada à Paulinha; não usar número pessoal do Tiago nem dela).

## Template de boas-vindas (aprovação do cadastro)

Texto gerado por `MJ.driverWelcomeMessage(nome)` em `app.js`:

> Olá, {primeiro nome}! Bem-vindo(a) ao MotoJá 🚀
> Seu cadastro de motorista foi aprovado. Entre no painel em
> https://motorista.motoja.eaclique.com.br/ , fique online e
> receba chamadas de entrega em Entre Rios de Minas.
> Qualquer dúvida, responda esta mensagem. Boa estrada!

## Gatilho desenhado

1. Admin aprova o motorista em Gestão de Motoristas
   (`admin_set_driver_status` → `approved`).
2. Servidor enfileira o envio para o telefone confirmado do motorista
   (o mesmo confirmado por código SMS no cadastro).
3. Envio pela **WhatsApp Business API oficial da Meta**, com template
   aprovado (categoria utilidade), a partir do número oficial.
4. Falha de envio não desfaz a aprovação; fica registrada para reenvio.

Hoje o admin só mostra o aviso "mensagem preparada" — nenhum envio
acontece, nenhum link wa.me é aberto.

## Código de confirmação do telefone

- **Hoje (escrito, não provado de ponta a ponta sem número real):**
  código SMS de 6 dígitos via Supabase Auth + Twilio
  (`updateUser({phone})` + `verifyOtp` tipo `phone_change`), exigido
  no cadastro antes de gravar; servidor confere
  `auth.users.phone_confirmed_at` na migration de gestão.
- **Quando o número oficial existir:** código e boas-vindas migram
  para o WhatsApp oficial da Meta (template de autenticação para o
  código, template de utilidade para as boas-vindas), e o SMS vira
  reserva para quem não tem Zap.
