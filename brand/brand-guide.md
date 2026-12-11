# MotoJá — Guia Rápido da Marca

Nova identidade visual criada em 2026-12-10, substituindo o protótipo azul-cobalto `#1f4cff` e dourado `#ffc400`. **Não usar mais essas duas cores como cores principais.**

## Conceito

**“Chega já.”** — velocidade, proximidade e confiança de bairro.
O “M” é uma estrada em perspectiva, com linhas de velocidade e uma roda de moto. O “Já” em laranja é o acento da marca: urgência e energia. O verde-escuro dá o contrapeso profissional e confiável — é a cor de quem está na rua todos os dias, não de um app distante.

Tom: profissional, moderno, direto, brasileiro. Nada de luxo dourado, nada de corporativo azul.

## Paleta

| Nome | Hex | Uso |
|---|---|---|
| Laranja MotoJá | `#FF4F0A` | **Primária.** Botões de ação, preço, “Já”, destaques, CTA. Usar com moderação: é a cor que chama o olhar. |
| Verde Estrada | `#0F3D33` | **Secundária / base escura.** Cabeçalho, fundo escuro, texto principal em fundo claro, ícones. |
| Verde Estrada Claro | `#1A5C4D` | Variação do verde para hover, gradientes e fundos secundários. |
| Creme Estrada | `#FFF6EB` | Fundo claro principal do app e do site. Mais quente e acolhedor que branco puro. |
| Branco | `#FFFFFF` | Cartões, texto sobre verde-escuro, superfícies. |
| Grafite | `#1A1D21` | Texto principal em fundo claro (alternativa ao verde quando o texto é longo). |
| Cinza Médio | `#6B7280` | Texto secundário, legendas, bordas. |
| Verde Sucesso | `#16A34A` | Somente status: pedido confirmado / entregue / motorista a caminho. |
| Vermelho Alerta | `#DC2626` | Somente status: cancelado / erro. Não usar como cor de marca. |

### CSS / variáveis

```css
:root {
  --brand: #FF4F0A;
  --brand-dark: #D63E00;
  --green: #0F3D33;
  --green-light: #1A5C4D;
  --bg: #FFF6EB;
  --surface: #FFFFFF;
  --ink: #1A1D21;
  --mute: #6B7280;
  --ok: #16A34A;
  --bad: #DC2626;
}
```

### Contraste — combinações aprovadas
- Laranja `#FF4F0A` sobre branco/creme: só para botões grandes e texto grande (≥18px bold).
- Branco sobre Verde Estrada `#0F3D33`: texto e logo — combinação principal escura.
- Verde Estrada `#0F3D33` sobre Creme `#FFF6EB`: texto e logo — combinação principal clara.
- Grafite `#1A1D21` sobre Creme `#FFF6EB`: texto corrido.
- **Não usar** laranja sobre verde-escuro para texto pequeno, nem verde sobre laranja.

## Tipografia

- **Títulos / display:** **Sora** (700 / 800) — geométrica, moderna, ótima em telas de celular. Google Fonts, gratuita.
  - Exemplo: `font-family: 'Sora', sans-serif;`
- **Texto / interface:** **Inter** (400 / 500 / 600 / 700) — legível, neutra, feita para UI de app.
  - Exemplo: `font-family: 'Inter', sans-serif;`
- **Preço:** Sora 800, sempre em Laranja MotoJá ou Verde Estrada, nunca em cinza.
- Não usar mais de duas fontes no mesmo produto. Não usar fontes serifadas, cursivas ou condensadas para o logotipo.

## Logo

Arquivos em `~/workspace/motoja/brand/`:

| Arquivo | Uso |
|---|---|
| `motoja-logo-principal.png` | **Principal (clara).** Fundo creme, “Moto” verde-escuro + “Já” laranja. Site, app em fundo claro, Instagram, material impresso claro. |
| `motoja-logo-principal.svg` | Mesma versão, vetorial — usar para web/impressão quando precisar redimensionar. |
| `motoja-logo-escuro.png` | **Versão escura.** Fundo verde-escuro, “Moto” branco + “Já” laranja. Cabeçalho escuro, splash screen, stories, adesivo de moto. |
| `motoja-logo-escuro.svg` | Mesma versão, vetorial. |
| `motoja-app-icon.png` (1600×1600) | **Ícone do app.** Só o “M”-estrada com roda, sem o texto “MotoJá”. Android / loja de apps / favicon. Também disponível em `.webp` (arquivo original gerado). |

### Regras de uso
- **Área de respiro:** deixar ao menos a altura da roda livre ao redor do logo. Não colar em borda, texto ou outro elemento.
- **Tamanho mínimo:** logo completo ≥ 120px de largura em tela; ícone do app ≥ 32px.
- **Fundo:** principal só sobre creme/branco; escuro só sobre verde-escuro/preto. Nunca sobre foto sem um cartão branco/verde por trás.
- **Proporção:** nunca esticar, achatar ou girar. Não mudar as cores do logo.

## O que fazer / não fazer

### ✅ Fazer
- Usar laranja para a ação principal da tela (ex.: “Chamar agora”, preço).
- Usar verde-escuro para cabeçalho, navegação e confirmação.
- Manter fundo creme e cartões brancos — o app precisa parecer limpo e rápido.
- Usar o ícone do app sem texto em avatar, favicon e notificações.
- Escrever “MotoJá” sempre com M maiúsculo, J maiúsculo e acento no “á”.

### ❌ Não fazer
- Não voltar ao azul `#1f4cff` nem ao dourado `#ffc400` como cores principais.
- Não colocar sombra, gradiente azul, brilho dourado ou contorno no logo.
- Não trocar a ordem das cores (“Já” sempre laranja; “Moto” verde-escuro no claro, branco no escuro).
- Não usar o logo completo dentro de um círculo pequeno — use o ícone do app.
- Não usar vermelho ou laranja para texto corrido longo.
- Não escrever “Motoja”, “MOTOJA” ou “Moto Já” (com espaço).

## Aplicação rápida no app
- Topo: fundo Verde Estrada, logo escuro, botão principal laranja.
- Tela de pedido: fundo Creme, cartões brancos, preço em Sora 800 laranja.
- Motorista: mesmo sistema — a cor não muda por perfil; muda só o conteúdo.
- Instagram / prospecção de lojistas: usar o logo principal sobre creme, com o laranja como cor de destaque nos posts.

---
*Identidade criada para Entre Rios de Minas - MG, mototáxi + entregas (comida, mercado, farmácia e outros). Próximo passo: aplicar essa paleta no `MotoJa.html` e no app Android.*
