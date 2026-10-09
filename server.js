require('dotenv').config();

const { createApp } = require('./app');
const pool = require('./config/database');
const { loadEnv } = require('./config/env');
const { runMigrations } = require('./scripts/migrate');

function createSystemUpdateService(options) {
  return require('./services/system-update-service').createSystemUpdateService(options);
}

function scheduleStartupUpdate(httpServer, service, {
  schedule,
  cancel,
  delayMs = 10_000,
  reportError = (error) => require('./utils/logger').log(
    'error', 'No se pudo completar la actualización automática al iniciar.', { error }
  ),
}) {
  let stopped = false;
  let scheduled = false;
  let timer;

  function onListening() {
    if (stopped || scheduled) return;
    scheduled = true;
    timer = schedule(() => {
      timer = undefined;
      if (stopped) return;
      Promise.resolve()
        .then(() => service.runStartupUpdate({ shouldContinue: () => !stopped }))
        .catch(reportError);
    }, delayMs);
    timer?.unref?.();
  }

  function stop() {
    stopped = true;
    if (timer !== undefined) cancel(timer);
    httpServer.removeListener?.('listening', onListening);
  }

  httpServer.once?.('close', stop);
  if (httpServer.listening) onListening();
  else httpServer.once?.('listening', onListening);
  return stop;
}

function createNetworkServices({ apiPort, database }) {
  const { createClientDiscoveryService } = require('./services/client-discovery-service');
  const { createTailscaleDiscoveryService } = require('./services/client-tailscale-discovery-service');
  const { createClientSyncService, createSqlSyncStore } = require('./services/client-sync-service');
  const { createBranchCatalogService } = require('./services/branch-catalog-service');
  const { createPriceNoticeService } = require('./services/price-notice-service');
  const priceNoticeService = createPriceNoticeService({ database });
  const clientDiscoveryService = createClientDiscoveryService({ apiPort });
  const clientRemoteDiscoveryService = createTailscaleDiscoveryService({ apiPort });
  const clientSyncService = createClientSyncService({
    store: createSqlSyncStore({ database }),
    discoveryService: clientDiscoveryService,
    remoteDiscoveryService: clientRemoteDiscoveryService,
    priceNoticeService,
  });
  const branchCatalogService = createBranchCatalogService({
    remoteDiscoveryService: clientRemoteDiscoveryService,
    listPeers: () => clientRemoteDiscoveryService.listPeers(),
    apiPort,
  });
  return {
    clientDiscoveryService,
    clientRemoteDiscoveryService,
    clientSyncService,
    branchCatalogService,
    priceNoticeService,
    services: [clientDiscoveryService, clientRemoteDiscoveryService, clientSyncService],
  };
}

function superviseNetworkService(service, {
  scheduleRetry,
  cancelRetry,
  retryBaseMs,
  retryMaxMs,
}) {
  let stopped = false;
  let retryTimer;
  let nextDelay = retryBaseMs;

  function attempt() {
    if (stopped) return;
    Promise.resolve()
      .then(() => service.start())
      .then(() => { nextDelay = retryBaseMs; })
      .catch((error) => {
        if (stopped) return;
        require('./utils/logger').log(
          'error',
          'LAN client service startup failed; retry scheduled',
          { error, retryInMs: nextDelay }
        );
        const delay = nextDelay;
        nextDelay = Math.min(nextDelay * 2, retryMaxMs);
        retryTimer = scheduleRetry(attempt, delay);
        retryTimer?.unref?.();
      });
  }

  attempt();
  return async function stop() {
    stopped = true;
    if (retryTimer !== undefined) cancelRetry(retryTimer);
    await service.stop();
  };
}

async function startServer({
  createAppFn = createApp,
  poolInstance = pool,
  loadEnvFn = loadEnv,
  runMigrationsFn = runMigrations,
  createNetworkServicesFn = createNetworkServices,
  createSystemUpdateServiceFn = createSystemUpdateService,
  scheduleRetryFn,
  cancelRetryFn,
  networkRetryBaseMs = 1_000,
  networkRetryMaxMs = 60_000,
  startupUpdateDelayMs = 10_000,
} = {}) {
  const config = loadEnvFn();
  const autoUpdateOnStartup = config.autoUpdateOnStartup ?? (config.env !== 'test');
  const timers = require('node:timers');
  const scheduleRetry = scheduleRetryFn || timers.setTimeout;
  const cancelRetry = cancelRetryFn || timers.clearTimeout;

  try {
    await runMigrationsFn({ pool: poolInstance });
    const hasDatabaseInterface =
      typeof poolInstance?.execute === 'function' &&
      typeof poolInstance?.getConnection === 'function';
    const shouldCreateNetworkServices =
      createNetworkServicesFn !== createNetworkServices || hasDatabaseInterface;
    const createdNetworkServices = shouldCreateNetworkServices
      ? createNetworkServicesFn({ apiPort: config.port, database: poolInstance })
      : { services: [] };
    const networkServices = Array.isArray(createdNetworkServices)
      ? createdNetworkServices
      : createdNetworkServices.services;
    if (!Array.isArray(networkServices)) {
      throw new TypeError('La fábrica de servicios LAN debe devolver una lista de servicios.');
    }
    const systemUpdateService = createSystemUpdateServiceFn !== createSystemUpdateService || hasDatabaseInterface
      ? createSystemUpdateServiceFn({
        apiPort: config.port,
        autoUpdateOnStartup,
      })
      : undefined;
    const httpServer = createAppFn({
      corsOrigins: config.corsOrigins,
      environment: config.env,
      jwtSecret: config.jwtSecret,
      clientSyncService: createdNetworkServices.clientSyncService,
      clientDiscoveryService: createdNetworkServices.clientDiscoveryService,
      clientRemoteDiscoveryService: createdNetworkServices.clientRemoteDiscoveryService,
      branchCatalogService: createdNetworkServices.branchCatalogService,
      priceNoticeService: createdNetworkServices.priceNoticeService,
      systemUpdateService,
      apiPort: config.port,
    }).listen(config.port);
    if (autoUpdateOnStartup && typeof systemUpdateService?.runStartupUpdate === 'function') {
      scheduleStartupUpdate(httpServer, systemUpdateService, {
        schedule: scheduleRetry,
        cancel: cancelRetry,
        delayMs: startupUpdateDelayMs,
      });
    }
    const stopNetworkServices = networkServices.map((service) => superviseNetworkService(service, {
      scheduleRetry,
      cancelRetry,
      retryBaseMs: networkRetryBaseMs,
      retryMaxMs: networkRetryMaxMs,
    }));
    httpServer.once?.('close', () => {
      Promise.allSettled(stopNetworkServices.map((stop) => stop())).then((results) => {
        for (const result of results) {
          if (result.status === 'rejected') {
            require('./utils/logger').log(
              'error',
              'LAN client service shutdown failed',
              { error: result.reason }
            );
          }
        }
      });
    });
    return httpServer;
  } catch (error) {
    if (poolInstance && typeof poolInstance.end === 'function') {
      await poolInstance.end();
    }
    throw error;
  }
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error(`No se pudo iniciar el servidor: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { createNetworkServices, scheduleStartupUpdate, startServer, superviseNetworkService };
