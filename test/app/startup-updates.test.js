const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { scheduleStartupUpdate, startServer } = require('../../server');

const flush = () => new Promise((resolve) => setImmediate(resolve));

function fixture({ enabled = true, runStartupUpdate = async () => {} } = {}) {
  const server = new EventEmitter();
  const service = { runStartupUpdate };
  const scheduled = [];
  const cancelled = [];
  let appOptions;
  let serviceOptions;
  return {
    server, service, scheduled, cancelled,
    appOptions: () => appOptions,
    serviceOptions: () => serviceOptions,
    dependencies: {
      loadEnvFn: () => ({ env: 'production', port: 4312, corsOrigins: [], autoUpdateOnStartup: enabled }),
      poolInstance: { async end() {} },
      runMigrationsFn: async () => {},
      createNetworkServicesFn: () => [],
      createSystemUpdateServiceFn(options) { serviceOptions = options; return service; },
      createAppFn(options) { appOptions = options; return { listen: () => server }; },
      scheduleRetryFn(callback, delay) {
        const timer = { callback, delay, unref() {} };
        scheduled.push(timer);
        return timer;
      },
      cancelRetryFn: (timer) => cancelled.push(timer),
    },
  };
}

test('startup shares the update service with HTTP and waits until the port is listening', async () => {
  let runs = 0;
  const f = fixture({ runStartupUpdate: async () => { runs += 1; } });
  assert.equal(await startServer(f.dependencies), f.server);
  assert.equal(f.appOptions().systemUpdateService, f.service);
  assert.deepEqual(f.serviceOptions(), { apiPort: 4312, autoUpdateOnStartup: true });
  assert.equal(f.scheduled.length, 0);
  assert.equal(runs, 0);

  f.server.emit('listening');
  f.server.emit('listening');
  assert.equal(f.scheduled.length, 1);
  assert.equal(f.scheduled[0].delay, 10_000);
  f.scheduled[0].callback();
  await flush();
  assert.equal(runs, 1);
  f.server.emit('close');
});

test('HTTP startup and LAN services do not wait for an automatic update to finish', async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let networkStarts = 0;
  const f = fixture({ runStartupUpdate: () => pending });
  f.dependencies.createNetworkServicesFn = () => [{
    async start() { networkStarts += 1; },
    async stop() {},
  }];
  f.server.listening = true;
  assert.equal(await startServer(f.dependencies), f.server);
  f.scheduled[0].callback();
  await flush();
  assert.equal(networkStarts, 1);
  release();
  f.server.emit('close');
});

test('disabled startup updates do not schedule a check', async () => {
  const f = fixture({ enabled: false });
  await startServer(f.dependencies);
  f.server.emit('listening');
  assert.equal(f.serviceOptions().autoUpdateOnStartup, false);
  assert.equal(f.scheduled.length, 0);
  f.server.emit('close');
});

test('closing HTTP before the delay cancels the check and does not launch an update', async () => {
  let runs = 0;
  const f = fixture({ runStartupUpdate: async () => { runs += 1; } });
  await startServer(f.dependencies);
  f.server.emit('listening');
  f.server.emit('close');
  assert.deepEqual(f.cancelled, [f.scheduled[0]]);
  f.scheduled[0].callback();
  await flush();
  assert.equal(runs, 0);
});

test('closing HTTP during the check revokes permission to continue the background installation', async () => {
  let shouldContinue;
  const f = fixture({ runStartupUpdate: async (options) => { shouldContinue = options.shouldContinue; } });
  await startServer(f.dependencies);
  f.server.emit('listening');
  f.scheduled[0].callback();
  await flush();
  assert.equal(shouldContinue(), true);
  f.server.emit('close');
  assert.equal(shouldContinue(), false);
});

test('automatic update failures are reported without closing HTTP or rejecting startup', async () => {
  const server = new EventEmitter();
  let run;
  const errors = [];
  let closed = false;
  server.once('close', () => { closed = true; });
  const failure = new Error('remote unavailable');
  scheduleStartupUpdate(server, { async runStartupUpdate() { throw failure; } }, {
    schedule(callback) { run = callback; },
    cancel() {},
    reportError: (error) => errors.push(error),
  });
  server.emit('listening');
  run();
  await flush();
  assert.deepEqual(errors, [failure]);
  assert.equal(closed, false);
  server.emit('close');
});
