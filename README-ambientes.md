# MotoJá na Vercel — ambientes e variáveis

Guia curto. **Nenhum valor real neste arquivo.** Valores ficam só no painel
da Vercel (Project `motoja` → Settings → Environment Variables) e, quando
for segredo de servidor, nunca no HTML/JS do navegador nem no GitHub.

## Ambientes

| Ambiente | Para quê | Origem |
|---|---|---|
| Production | Site oficial que o cliente usa | Branch `main` do GitHub `timauk27/MotoJa` |
| Preview | Testar mudança com link próprio antes de valer para todos | Outras branches / pull requests |
| Development | Rodar local (`vercel dev`) | Computador de quem desenvolve |

Regra: teste nunca usa dado de cliente de verdade. Se um dia houver projeto
Supabase separado de teste, Preview aponta para ele; Production, para o
`projeto_motoja` oficial.

## Variáveis previstas (nomes, sem valores)

### Públicas — podem ir ao navegador

| Nome | Uso | Observação |
|---|---|---|
| `SUPABASE_URL` | Endereço do projeto Supabase | Também vai em `config.js` quando ligar |
| `SUPABASE_ANON_KEY` | Chave pública (anon/publishable) | Segurança vem do RLS, não de esconder esta chave |

### Só servidor — funções em `/api`, nunca no navegador

| Nome | Uso | Quando entra |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Operações privilegiadas no servidor | Ao ligar pedido guest/Pix pelo servidor |
| `PIX_GATEWAY_API_KEY` | Chave do gateway Pix escolhido | Ao ligar Pix (nome final conforme o gateway) |
| `PIX_WEBHOOK_SECRET` | Conferir assinatura do webhook Pix | Ao ligar Pix |
| `WHATSAPP_API_TOKEN` | API oficial do WhatsApp, se um dia usar | Depois do piloto manual |
| `CRON_SECRET` | Proteger tarefas agendadas da Vercel | Se criar cron |

As variáveis `POSTGRES_*` que a integração Supabase↔Vercel já sincronizou
ficam como estão: são do servidor, não copiar para o site.

## Regras

1. Segredo novo entra primeiro em Preview, testa, depois em Production.
2. Mudou variável? Precisa de novo deploy para valer.
3. Vazou segredo? Revogar no provedor e trocar na Vercel — apagar do
   GitHub depois não resolve.
4. Health check dinâmico: `GET /api/health` (não devolve segredo).
5. Headers de segurança e cache: ver `vercel.json` na raiz do site.
