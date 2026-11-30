// pm2 configuration of the new-design preview (https://testv2-d2.cafenoir.tn, branch newdesign).
// Copy to /var/www/CNv2-d2/ecosystem.config.cjs on the server (never committed: it may hold
// secrets), then: pm2 start ecosystem.config.cjs && pm2 save
//
// Independent from testv2 and production: its own checkout, database file, port and cookie name.
module.exports = {
  apps: [
    {
      name: 'cnv2-d2',
      cwd: '/var/www/CNv2-d2',
      script: 'node_modules/.bin/tsx',
      args: 'server/index.ts',
      env: {
        NODE_ENV: 'production',
        PORT: '3025',
        TZ: 'Africa/Tunis',
        DB_PATH: '/var/www/CNv2-d2/server/data/cnv2-d2.sqlite3',
        SESSION_COOKIE_NAME: 'cnv2_d2_session',
        // Customer API reachable only through the public site test.cafenoir.tn (same value in its nginx key snippet).
        VITRINE_PROXY_KEY: '<long random value>',
        PUBLIC_APP_URL: 'https://testv2-d2.cafenoir.tn',
      },
    },
  ],
};
