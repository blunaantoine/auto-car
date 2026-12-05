// INTERGLOBE — configuration pm2 de l'application en production.
// L'application n'écoute QUE sur 127.0.0.1:3011 (le port 3000 est déjà occupé
// sur ce serveur) ; Nginx fait le relais HTTPS → 127.0.0.1:3011.
// Les variables métier (DATABASE_URL, PHOTOS_DIR…) viennent du fichier .env
// de l'application, chargé automatiquement par Next.js au démarrage.
module.exports = {
  apps: [
    {
      name: "interglobe",
      cwd: "/opt/interglobe/app",
      script: "node_modules/next/dist/bin/next",
      args: "start",
      exec_mode: "fork",
      instances: 1,
      max_memory_restart: "700M",
      time: true,
      out_file: "/var/log/interglobe/app-out.log",
      error_file: "/var/log/interglobe/app-err.log",
      env: {
        NODE_ENV: "production",
        PORT: "3011",
        HOSTNAME: "127.0.0.1",
      },
    },
  ],
};
