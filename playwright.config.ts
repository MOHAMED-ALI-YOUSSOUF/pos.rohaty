import { defineConfig, devices } from '@playwright/test'

const APP_PORT = 3100
// Sous 49152 : au-delà, Windows distribue les ports aux autres programmes.
const MOCK_PORT = 24399
export const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`

export default defineConfig({
  testDir: './tests/e2e',
  // Le faux Supabase garde un état unique en mémoire : un test à la fois.
  workers: 1,
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    locale: 'fr-FR',
    viewport: { width: 1366, height: 768 },
    trace: 'retain-on-failure',
  },
  // Navigateurs installés sur la machine, ceux visés pour les caisses.
  projects: [
    { name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 1366, height: 768 } } },
    { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge', viewport: { width: 1366, height: 768 } } },
  ],
  webServer: [
    {
      command: 'node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/e2e/mock-supabase.mjs',
      url: `${MOCK_URL}/__state`,
      env: { MOCK_SUPABASE_PORT: String(MOCK_PORT) },
    },
    {
      // Vrai build de production, dans un dossier séparé pour ne pas gêner `next dev`.
      command: `npm run build && npm run start -- -p ${APP_PORT}`,
      url: `http://localhost:${APP_PORT}/login`,
      timeout: 180_000,
      env: {
        // Prioritaires sur .env.local : l'application testée ne connaît que le faux Supabase.
        NEXT_PUBLIC_SUPABASE_URL: MOCK_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'cle-de-test',
        SUPABASE_SERVICE_ROLE_KEY: '',
        NEXT_DIST_DIR: '.next/e2e',
        NEXT_TELEMETRY_DISABLED: '1',
      },
    },
  ],
})
