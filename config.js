/* MotoJá v6 — config.js (modo de teste / placeholders de integração)
   Supabase: URL e ANON key VAZIAS. Nada aqui é chave real.
   Login rápido (Google/Facebook/telefone) só funciona de verdade depois de:
   1) rodar schema.sql no Supabase projeto_motoja e preencher URL + ANON key;
   2) Google: criar OAuth client no Google Cloud e colar client id/secret no
      Supabase Auth > Providers > Google;
   3) Facebook: criar app na Meta e colar app id/secret no Supabase Auth >
      Providers > Facebook;
   4) Telefone/WhatsApp OTP: configurar provedor no Supabase Auth.
   Nunca coloque service_role, client secret ou app secret neste arquivo. */
window.MOTOJA_CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
  CITY: "Entre Rios de Minas",
  STATE: "MG",
  MAP_CENTER: [-20.6700, -44.0600], // Entre Rios de Minas - MG (aprox., demonstração)
  AUTH: {
    google: { enabled: false, provider: "google" },     // habilitar no Supabase Auth
    facebook: { enabled: false, provider: "facebook" }, // habilitar no Supabase Auth
    phone: { enabled: false, channel: "whatsapp" }      // OTP telefone/WhatsApp
  },
  PRICING: {
    basePrice: 10.00, baseKm: 2.5, driverShare: 7.80, companyShare: 2.20,
    perKmExtra: 2.00, counterOfferAboveKm: 10
  },
  PAYMENT_METHODS: ["pix", "card"],
  WHATSAPP_NUMBER: "5500000000000" // PLACEHOLDER: trocar pelo número oficial antes de divulgar
};
