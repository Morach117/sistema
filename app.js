const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { errorHandler } = require('./middleware/errors');
const { requestContext } = require('./middleware/request-context');
const { log } = require('./utils/logger');

async function defaultReadinessCheck() {
  await require('./config/database').query('SELECT 1');
}

function isLoopbackReadinessRequest(req) {
  const address = req.socket?.remoteAddress || '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function createReadinessProbe(check, cacheMs) {
  let cachedUntil = 0;
  let cachedError;
  let pending;
  return async function probe() {
    if (Date.now() < cachedUntil) {
      if (cachedError) throw cachedError;
      return;
    }
    if (pending) return pending;
    pending = Promise.resolve()
      .then(check)
      .then(
        () => { cachedError = undefined; cachedUntil = Date.now() + cacheMs; },
        (error) => { cachedError = error; cachedUntil = Date.now() + cacheMs; throw error; }
      )
      .finally(() => { pending = undefined; });
    return pending;
  };
}

function createApp({
  corsOrigins = [],
  environment = process.env.NODE_ENV || 'development',
  jwtSecret = process.env.JWT_SECRET,
  frontendDistPath = path.join(__dirname, 'frontend', 'dist'),
  developmentPublicPath,
  clientSyncService,
  clientDiscoveryService,
  clientRemoteDiscoveryService,
  branchCatalogService,
  inventoryService,
  priceNoticeService,
  systemUpdateService,
  apiPort = Number(process.env.PORT || 3000),
  readinessCheck = defaultReadinessCheck,
  readinessAccess = isLoopbackReadinessRequest,
  readinessCacheMs = 5000,
} = {}) {
  const app = express();
  // Use the validated secret for this server, including upgraded installations.
  app.locals.jwtSecret = jwtSecret;
  const allowedOrigins = new Set(corsOrigins);
  const readinessProbe = createReadinessProbe(readinessCheck, readinessCacheMs);
  const updates = systemUpdateService || require('./services/system-update-service').createSystemUpdateService({ apiPort });
  const prices = priceNoticeService || require('./services/price-notice-service').createPriceNoticeService();

  app.disable('x-powered-by');
  app.use(requestContext);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });
  app.use(cors({
    origin(origin, callback) {
      callback(null, !origin || allowedOrigins.has(origin));
    }
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
        !req.path.startsWith('/actualizaciones') && !req.path.startsWith('/auth') && updates.isMaintenance?.()) {
      return res.status(503).json({ success: false, error: 'El sistema está aplicando una actualización. Espera a que termine y vuelve a intentar.', requestId: req.requestId });
    }
    return next();
  });

  app.get('/health', async (req, res) => {
    if (!readinessAccess(req)) {
      return res.status(404).json({ error: 'Not found', requestId: req.requestId });
    }
    try {
      await readinessProbe();
      return res.json({ status: 'ready' });
    } catch (error) {
      log('error', 'Readiness check failed', { requestId: req.requestId, error });
      return res.status(503).json({ status: 'unavailable', requestId: req.requestId });
    }
  });

  const distPath = path.resolve(frontendDistPath);
  const hasFrontendBuild = fs.existsSync(path.join(distPath, 'index.html'));
  if (!hasFrontendBuild && environment === 'production') {
    throw new Error(`No se encontro el build frontend requerido en ${distPath}.`);
  }
  const safeStaticPath = hasFrontendBuild
    ? distPath
    : developmentPublicPath && path.resolve(developmentPublicPath);
  if (safeStaticPath) app.use(express.static(safeStaticPath));

  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/catalogo', require('./routes/catalogo'));
  app.use('/api/bodega', require('./routes/bodega'));
  app.use('/api/inventario', require('./routes/inventario').createInventoryRouter({ service: inventoryService }));
  app.use('/api/dashboard', require('./routes/dashboard'));
  app.use('/api/usuarios', require('./routes/usuarios'));
  app.use('/api/actualizaciones', require('./routes/actualizaciones').createActualizacionesRouter({ service: updates }));
  app.use('/api/traspasos', require('./routes/traspasos'));
  app.use('/api/recepciones', require('./routes/recepciones'));
  app.use('/api/avisos-precios', require('./routes/avisos-precios').createPriceNoticesRouter({ service: prices }));
  app.use('/api/historial-recepciones', require('./routes/historial-recepciones'));
  app.use('/api/clientes', require('./routes/clientes'));
  app.use('/api/clientes-sync', require('./routes/clientes-sync').createClientesSyncRouter({
    syncService: clientSyncService || require('./services/client-sync-service').createClientSyncService({
      priceNoticeService: prices,
      discoveryService: clientDiscoveryService,
      remoteDiscoveryService: clientRemoteDiscoveryService,
    }),
    discoveryService: clientDiscoveryService,
    remoteDiscoveryService: clientRemoteDiscoveryService,
    apiPort,
  }));
  app.use('/api/catalogo-sucursales', require('./routes/catalogo-sucursales').createBranchCatalogRouter({
    service: branchCatalogService,
  }));
  app.use('/api/captura', require('./routes/captura'));
  app.use('/api/reclamaciones', require('./routes/reclamaciones'));
  app.use('/api/evolucion-precios', require('./routes/evolucion'));

  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'Endpoint not found' });
    }
    if (path.extname(req.path)) {
      return res.status(404).json({ error: 'Asset not found' });
    }
    if (safeStaticPath && fs.existsSync(path.join(safeStaticPath, 'index.html'))) {
      return res.sendFile(path.join(safeStaticPath, 'index.html'));
    }
    return res.status(404).json({ error: 'Frontend not available' });
  });

  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
