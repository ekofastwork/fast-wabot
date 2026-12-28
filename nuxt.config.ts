// https://nuxt.com/docs/api/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },

  modules: ['@nuxt/ui'],

  vite: {
    server: {
      // Let webhook tunnels reach the dev server (dev only; unused in production)
      allowedHosts: ['.trycloudflare.com'],
    },
  },

  css: ['~/assets/css/main.css'],

  routeRules: {
    '/': { redirect: '/admin' },
    // The admin is a client-rendered app behind cookie auth — no SSR needed
    '/admin': { ssr: false },
    '/admin/**': { ssr: false },
    '/reviewer': { ssr: false, headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' } },
    '/reviewer/**': { ssr: false, headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' } },
  },

  runtimeConfig: {
    // WhatsApp credentials and account IDs must come from Vercel environment variables.
    whatsappAccessToken: '',
    whatsappPhoneNumberId: '',
    whatsappBusinessAccountId: '',
    whatsappAppId: '1071610865964354',
    whatsappVerifyToken: '',
    whatsappAppSecret: '',
    whatsappEmbeddedSignupConfigId: '',
    whatsappTokenEncryptionKey: '',
    // Admin dashboard auth
    adminPassword: '',
    // Separate, optional reviewer-only password (NUXT_REVIEWER_PASSWORD).
    reviewerPassword: '',
    sessionPassword: '',
  },
})

