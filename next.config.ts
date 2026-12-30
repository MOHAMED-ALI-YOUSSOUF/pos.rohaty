import type { NextConfig } from "next";

// Transmis aux processus de build, qui relisent ce fichier : tous doivent voir la même valeur.
const APP_VERSION = (process.env.APP_VERSION ??= String(Date.now()));

const nextConfig: NextConfig = {
  // Les tests navigateur construisent l'application dans leur propre dossier.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Identifie chaque build pour la détection des mises à jour (src/app/sw.js).
  env: { APP_VERSION },
  typescript: {
    ignoreBuildErrors: true
  },
  images: {
  remotePatterns: [
    {
      protocol: 'https',
      hostname: '**.supabase.co',
    },
  ],
},
};

export default nextConfig;
