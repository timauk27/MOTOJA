/* MotoJá v9 — config.js (banco real ligado)
   A chave abaixo é a publishable/anon do Supabase: ela pode ficar no
   navegador porque quem protege os dados é o RLS do banco.
   NUNCA coloque service_role, client secret ou app secret neste arquivo.
   Google/Facebook/telefone dependem de configuração no painel do
   Supabase Auth; os botões chamam o Supabase de verdade e mostram o
   erro real se o provedor ainda não estiver configurado. */
window.MOTOJA_CONFIG = {
  SUPABASE_URL: "https://mfcnovmcabrxnfkclmeg.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_IjRgU67XjupS0essS5suqA_4NHj_HFg",
  CITY: "Entre Rios de Minas",
  STATE: "MG",
  MAP_CENTER: [-20.6708, -44.0658], // centro de Entre Rios de Minas - MG
  AUTH: {
    google: { provider: "google" },
    facebook: { provider: "facebook" },
    phone: { channel: "sms" }
  },
  /* Cloudflare Turnstile: site key é pública (vai no navegador).
     A secret key fica só no painel do Supabase Auth — nunca aqui. */
  TURNSTILE_SITE_KEY: "0x4AAAAAAGv5CI275EI_n_v-",
  /* Só para estimativa na tela; o valor que vale é calculado no servidor
     a partir de pricing_config. */
  PRICING: {
    basePrice: 10.00, baseKm: 2.5, driverShare: 7.80, companyShare: 2.20,
    perKmExtra: 2.00, counterOfferAboveKm: 10
  },
  PAYMENT_METHODS: ["pix", "card"],
  /* Sem número oficial de WhatsApp por enquanto: vazio = botões de Zap
     ficam ocultos no site. Preencher aqui quando o número existir. */
  WHATSAPP_NUMBER: "",
  /* Google Analytics 4 (opcional): vazio = desligado, nenhum script
     do Google carrega. Para ligar, cole o ID de medição da
     propriedade GA4 (formato G-XXXXXXXXXX) — é ID público, não é
     segredo. Só carrega com aceite no banner de cookies.
     Passo a passo: docs/metricas-e-ga4.md */
  GA4_MEASUREMENT_ID: "G-2SK0WJLMBV"
};
