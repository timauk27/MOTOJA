# MotoJá — Guia Rápido da Marca (v3 — FINAL)

Identidade final decidida pelo Tiago em 2026-12-10: **AZUL + AMARELO**, regra 60-30-10 para passar confiança a lojistas e clientes.

Histórico: o protótipo original era azul-cobalto `#1f4cff` + dourado `#ffc400`. A v2 (2026-12-10) usou laranja `#FF4F0A` + verde-escuro `#0F3D33` + creme `#FFF6EB`. A v3 **substitui a v2**: laranja deixa de ser a cor de CTA e verde-escuro sai da paleta principal. Não usar mais laranja `#FF4F0A` nem verde-escuro `#0F3D33` como cores de marca.

## Conceito

**“Chega já.”** — velocidade, proximidade e confiança de bairro.
O “M” é uma estrada em perspectiva, com linhas de velocidade e uma roda de moto. O azul marinho é a cor de autoridade: é a cor de quem o lojista confia para entregar o pedido do cliente dele. O amarelo é o acento: urgência e energia, usado só onde precisa chamar a ação.

Tom: profissional, confiável, direto, brasileiro. Nada de luxo, nada de festa.

## Paleta — regra 60-30-10

| Nome | Hex | Papel | Uso |
|---|---|---|---|
| Branco | `#FFFFFF` | **60% — base** | Cartões, superfícies, texto sobre azul marinho |
| Off-white | `#F7F8FA` | **60% — base** | Fundo claro principal do site e do app |
| Cinza Claro (bordas) | `#E3E7EC` | **60% — base** | Bordas, divisórias, fundos de tabela |
| Azul Marinho | `#0B2A4A` | **30% — identidade/confiança** | **Principal.** Cabeçalho, hero, menu lateral dos painéis, rodapé, títulos e preços |
| Azul Marinho 2 | `#12395B` | **30% — variação** | Hover do azul marinho, fundos secundários escuros |
| Azul Apoio | `#1B4F9C` | **30% — apoio** | Links, “Já” no logo claro, detalhes |
| Azul Vivo | `#2563EB` | **30% — apoio** | Foco de campos, selos de informação, links em hover |
| Amarelo CTA | `#FFC400` | **10% — destaque** | **Só botões de ação, “Já” no logo escuro, destaques.** Texto azul marinho sobre ele |
| Amarelo Claro | `#FFD400` | **10% — destaque** | Hover do botão amarelo, realces |
| Amarelo Escuro | `#E6B000` | **10% — apoio** | Quando precisar de amarelo mais escuro (bordas, texto pequeno sobre branco) |
| Grafite | `#1A1D21` | Texto | Texto principal em fundo claro |
| Cinza Médio | `#5B6470` | Texto | Texto secundário, legendas |
| Verde Sucesso | `#16A34A` | **Somente status** | Pedido entregue / confirmado / motorista online. Não é cor de marca |
| Vermelho Alerta | `#DC2626` | **Somente status** | Cancelado / erro. Não é cor de marca |

### CSS / variáveis (as usadas em `site-v3/styles.css`)

```css
:root {
  --navy: #0B2A4A; --navy-2: #12395B;
  --blue: #1B4F9C; --blue-bright: #2563EB;
  --cta: #FFC400; --cta-light: #FFD400; --cta-dark: #E6B000;
  --bg: #F7F8FA; --surface: #FFFFFF; --ink: #1A1D21; --mute: #5B6470;
  --line: #E3E7EC; --ok: #16A34A; --bad: #DC2626;
}
```

### Contraste — combinações aprovadas
- Amarelo `#FFC400` com texto **azul marinho `#0B2A4A`** (botões): contraste alto, combinação principal de CTA.
- Branco sobre Azul Marinho `#0B2A4A`: texto, navegação e logo escuro.
- Azul Marinho `#0B2A4A` sobre Off-white `#F7F8FA`: títulos, preços e logo claro.
- Grafite `#1A1D21` sobre Off-white `#F7F8FA`: texto corrido.
- **Não usar** amarelo `#FFC400` com texto branco, nem amarelo como texto sobre fundo claro (o “Já” do logo claro é azul `#1B4F9C` por esse motivo — amarelo sobre branco não se lê).
- **Não usar** laranja `#FF4F0A` como CTA, nem verde-escuro `#0F3D33` como cor de fundo/cabeçalho.

## Tipografia

- **Títulos / display:** **Sora** (700 / 800) — geométrica, moderna, ótima em telas de celular. Google Fonts, gratuita.
- **Texto / interface:** **Inter** (400 / 500 / 600 / 700) — legível, neutra, feita para UI de app.
- **Preço:** Sora 800, sempre em Azul Marinho `#0B2A4A`, nunca em cinza ou amarelo.
- Não usar mais de duas fontes no mesmo produto. Não usar fontes serifadas, cursivas ou condensadas para o logotipo.

## Logo

Arquivos em `~/workspace/motoja/brand/` (e cópias em `~/workspace/motoja/site-v3/assets/`):

| Arquivo | Uso |
|---|---|
| `motoja-logo-principal.png` / `.svg` | **Principal (clara).** Fundo branco, “Moto” azul marinho + “Já” azul apoio, “M”-estrada azul marinho com linhas amarelas e roda amarela. Site, app em fundo claro, Instagram, material impresso claro. |
| `motoja-logo-escuro.png` / `.svg` | **Versão escura.** Fundo azul marinho, “Moto” branco + “Já” amarelo, “M”-estrada amarelo. Cabeçalho azul, splash screen, stories, adesivo de moto. |
| `motoja-app-icon.png` (1024×1024) | **Ícone do app.** Só o “M”-estrada amarelo com roda, sem texto, sobre azul marinho. Android / loja de apps / favicon. |

### Regras de uso
- **Área de respiro:** deixar ao menos a altura da roda livre ao redor do logo. Não colar em borda, texto ou outro elemento.
- **Tamanho mínimo:** logo completo ≥ 120px de largura em tela; ícone do app ≥ 32px.
- **Fundo:** principal só sobre branco/off-white; escuro só sobre azul marinho. Nunca sobre foto sem um cartão branco/azul por trás.
- **Proporção:** nunca esticar, achatar ou girar. Não mudar as cores do logo.
- **Marca inline no site:** o “M” pequeno do cabeçalho usa traço amarelo `#FFC400` sobre azul marinho; o “Já” da palavra é amarelo `#FFC400` sobre azul marinho.

## O que fazer / não fazer

### ✅ Fazer
- Usar amarelo só para a ação principal da tela (ex.: “Pedir agora”, “Cadastrar Empresa”, preço em destaque no hero).
- Usar azul marinho para cabeçalho, navegação, hero, painéis e confirmação.
- Manter fundo off-white e cartões brancos — o site precisa parecer limpo e confiável.
- Usar o ícone do app sem texto em avatar, favicon e notificações.
- Escrever “MotoJá” sempre com M maiúsculo, J maiúsculo e acento no “á”.

### ❌ Não fazer
- Não usar laranja `#FF4F0A` como cor de botão, preço ou destaque.
- Não usar verde-escuro `#0F3D33` como cor de marca (só o verde `#16A34A` de status, quando necessário).
- Não voltar ao azul-cobalto `#1f4cff` nem ao dourado `#ffc400` do protótipo.
- Não colocar sombra, gradiente, brilho ou contorno no logo.
- Não trocar a ordem das cores (no claro: “Moto” marinho, “Já” azul; no escuro: “Moto” branco, “Já” amarelo).
- Não usar o logo completo dentro de um círculo pequeno — use o ícone do app.
- Não usar amarelo ou vermelho para texto corrido longo.
- Não escrever “Motoja”, “MOTOJA” ou “Moto Já” (com espaço).

## Aplicação rápida no site v3
- Topo / hero / rodapé / menu lateral: fundo Azul Marinho `#0B2A4A`, texto branco.
- Fundo das páginas: Off-white `#F7F8FA`; cartões brancos `#FFFFFF`.
- Botão principal: fundo Amarelo `#FFC400`, texto Azul Marinho `#0B2A4A`, hover `#FFD400`.
- Botão secundário: fundo Azul Marinho, texto branco.
- Preço: Sora 800, Azul Marinho.
- Links: Azul Apoio `#1B4F9C`; foco: Azul Vivo `#2563EB`.
- Instagram / prospecção de lojistas: usar o logo principal sobre branco, com o amarelo como cor de destaque nos posts.

---
*Identidade v3 (azul + amarelo) decidida para Entre Rios de Minas - MG, mototáxi + entregas (comida, mercado, farmácia e outros). Substitui a v2 laranja/verde.*
