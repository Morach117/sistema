const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { loadEnv } = require('../../config/env');
// Load the default authentication router before resolving the runtime secret.
const { createApp } = require('../../app');
require('../../routes/auth');
const { startServer } = require('../../server');
const pool = require('../../config/database');
const { request } = require('../helpers/app');

for (const persisted of [false, true]) {
  test(`uses the ${persisted ? 'persisted' : 'generated'} secure secret for signing and verifying, rejecting the legacy secret`, async (t) => {
    const legacySecret = 'legacy-weak-secret';
    const secureSecret = 'a-strong-private-installation-secret-that-is-persisted';
    let savedSecret = persisted ? secureSecret : '';
    let writes = 0;
    const previousSecret = process.env.JWT_SECRET;
    const originalExecute = pool.execute;
    process.env.JWT_SECRET = legacySecret;
    t.after(() => {
      pool.execute = originalExecute;
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    });
    const config = loadEnv({ NODE_ENV: 'production', JWT_SECRET: legacySecret }, {
      localSecret: {
        read: () => savedSecret,
        generate: () => secureSecret,
        write(value) { writes += 1; savedSecret = value; },
      },
    });
    const passwordHash = await bcrypt.hash('test-password', 4);
    pool.execute = async (sql) => {
      if (sql === 'SELECT * FROM usuarios WHERE usuario = ?') {
        return [[{
          id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', activo: 1,
          password: passwordHash,
        }], []];
      }
      return [[], []];
    };
    const app = createApp({ jwtSecret: config.jwtSecret });

    const login = await request(app).post('/api/auth/login').send({ usuario: 'admin', password: 'test-password' });

    assert.equal(login.status, 200);
    assert.equal(jwt.verify(login.body.token, secureSecret).id, 1);
    assert.throws(() => jwt.verify(login.body.token, legacySecret), /signature/i);
    assert.equal((await request(app).get('/api/usuarios/listar').set('Authorization', `Bearer ${login.body.token}`)).status, 200);
    const forgedLegacyToken = jwt.sign({ id: 1, rol: 'admin', permisos: [] }, legacySecret);
    assert.equal((await request(app).get('/api/usuarios/listar').set('Authorization', `Bearer ${forgedLegacyToken}`)).status, 401);
    assert.equal(writes, persisted ? 0 : 1);
    assert.equal(process.env.JWT_SECRET, legacySecret);
  });
}

test('HTTP server startup injects the resolved secret into the application', async () => {
  const secureSecret = 'a-strong-secret-resolved-before-the-http-application';
  const httpServer = new EventEmitter();
  let appOptions;

  await startServer({
    loadEnvFn: () => ({ env: 'test', port: 4312, corsOrigins: [], jwtSecret: secureSecret, autoUpdateOnStartup: false }),
    poolInstance: { async end() {} },
    runMigrationsFn: async () => {},
    createNetworkServicesFn: () => [],
    createAppFn(options) {
      appOptions = options;
      return { listen: () => httpServer };
    },
  });

  assert.equal(appOptions.jwtSecret, secureSecret);
  httpServer.emit('close');
});
