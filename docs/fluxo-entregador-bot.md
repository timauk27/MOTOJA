# MotoJá — Fluxo do entregador, bot no celular, negociação e login rápido

Data: 2026-12-11 · Site v6 (a partir da v5) · Mototáxi ativo no piloto

## Princípio (a jogada)
Todos os logins, mas por partes para não assustar. Cliente/passageiro com
pressa NÃO é obrigado a criar conta. Mapa DENTRO do aplicativo, nunca como
link externo principal. Negociação só fora da tabela.

## Preço (tabela, sem negociação)
- R$ 10,00 até 2,5 km + R$ 2,00/km extra. Pix ou cartão, sem dinheiro.
- Contraproposta só acima de 10 km ou carga especial.

## Fluxo completo
1. **Pedido chega** — pelo site sem conta (`pedir.html`), pela loja no
   dashboard, ou pelo bot no WhatsApp (mensagem pronta).
2. **Aviso no celular** — notificação no MotoJá + aviso no Zap do entregador
   (Zap é o canal de reserva do despacho no piloto web).
3. **Entregador abre o MotoJá** — vê o mapa embutido (Leaflet/OpenStreetMap)
   com loja/origem, cliente/destino, motorista e rota, sem sair do app.
4. **Aceitar** — botão dentro da tela do dashboard/entrega.
5. **Peguei** — ao retirar na loja ou embarcar o passageiro.
6. **Entreguei** — ao concluir; Pix/cartão confirmado, valor no
   histórico/financeiro, cliente/passageiro avisado no Zap.
7. **Acompanhamento** — passageiro/cliente acompanha pelo link do pedido e
   fala com o suporte pelo Zap, sem precisar de conta.

## Negociação
- Dentro da tabela: preço fixo, sem contraproposta (evita atrito).
- Fora da tabela (>10 km ou carga especial): motorista propõe no
  dashboard/entrega e/ou pelo bot no Zap; loja/cliente aceita ou recusa;
  preço final e Pix confirmados no chat/painel antes de sair.

## Login rápido (todos, por partes)
Só na página `/login.html`, nesta ordem discreta:
1. Continuar com Google
2. Continuar com o Facebook
3. Entrar com WhatsApp/telefone (código OTP)
4. E-mail e senha (reserva, menor, embaixo)

Código pronto em `app.js` (`signInWithOAuth('google'|'facebook')`,
`signInWithOtp(phone)`) via Supabase Auth. **Placeholder até configurar:**
Google Cloud OAuth, app da Meta/Facebook, provedor de código e
`SUPABASE_URL`/`SUPABASE_ANON_KEY` em `config.js` + `schema.sql` rodado.
Segredos ficam só no painel do Supabase. Em modo teste os botões avisam
que não estão ligados e o login de demonstração continua funcionando.

Depois do login rápido, cada perfil completa só o seu: cliente,
endereço/telefone na entrega; lojista, CNPJ ou CPF + endereço da loja;
motorista, documentos legais atuais + aprovação pessoal/documental.

## Bot no WhatsApp
- Botões "Pedir pelo WhatsApp" na home, em `pedir.html` e em `ajuda.html`,
  com mensagens prontas de mototáxi rápido e entrega lojista→cliente.
- Número em `config.js` (`WHATSAPP_NUMBER`) é **placeholder**
  `5500000000000` — trocar pelo oficial antes de divulgar.
- Começo manual (atendente confirma preço/Pix no chat e lança no
  dashboard), sem robô em massa. Automatizar depois, com pedidos reais,
  pela API oficial do WhatsApp Business.

## Mapa embutido
Leaflet + OpenStreetMap via CDN, sem chave de API, em `dashboard.html`,
`entrega.html` e `pedir.html`, centrado em Entre Rios de Minas - MG.
Marcadores/rota são de demonstração até GPS real + Supabase ligarem.
Google Maps fica só como link secundário discreto. Sem internet para o
CDN, a página mostra fallback honesto e os botões seguem na tela.

## O que é real x placeholder
Real na v6: telas, fluxo guest, cálculo de preço, mapa embutido,
mensagens prontas do Zap, código de integração Auth.
Placeholder aguardando configuração: login Google/Facebook/telefone de
verdade, GPS ao vivo, Pix real, número oficial do WhatsApp, proteção
real do admin (Supabase Auth + RLS + bucket privado).
