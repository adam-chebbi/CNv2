// pm2 configuration of the new-design preview (https://testv2-d2.cafenoir.tn, branch newdesign).
// Copy to /home/user/CNv2-d2/ecosystem.config.cjs on the server (never committed: it may hold
// secrets), then: pm2 start ecosystem.config.cjs && pm2 save
//
// Independent from testv2 and production: its own checkout, database file, port and cookie name.
module.exports = {
  apps: [
    {
      name: 'cnv2-d2',
      cwd: '/home/user/CNv2-d2',
      script: 'node_modules/.bin/tsx',
      args: 'server/index.ts',
      env: {
        NODE_ENV: 'production',
        PORT: '3022',
        TZ: 'Africa/Tunis',
        DB_PATH: '/home/user/CNv2-d2/server/data/cnv2-d2.sqlite3',
        SESSION_COOKIE_NAME: 'cnv2_d2_session',
        PUBLIC_APP_URL: 'https://testv2-d2.cafenoir.tn',
      },
    },
  ],
};
