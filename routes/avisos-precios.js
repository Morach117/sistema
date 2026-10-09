const express = require('express');
const auth = require('../middleware/auth');
const { authorize, denyAccess } = require('../middleware/authorize');
const { asyncHandler } = require('../middleware/errors');

function createPriceNoticesRouter({ service } = {}) {
  const prices = service || require('../services/price-notice-service').createPriceNoticeService();
  const router = express.Router();
  router.use(auth);

  router.get('/resumen', (req, res, next) => {
    if (req.user?.rol === 'admin' ||
      req.user?.permisos?.some((module) => ['dashboard', 'recepciones'].includes(module))) {
      return next();
    }
    return denyAccess(res);
  }, asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await prices.summary() });
  }));

  router.use(authorize({ module: 'recepciones', action: 'read' }));
  router.get('/', asyncHandler(async (req, res) => {
    const data = await prices.list({
      limit: req.query.limit,
      offset: req.query.offset,
      search: req.query.search,
      status: req.query.status,
    });
    res.json({ success: true, data });
  }));

  router.post('/', authorize({ module: 'recepciones', action: 'write' }), (req, res, next) => {
    return req.user?.rol === 'admin' ? next() : denyAccess(res);
  }, asyncHandler(async (req, res) => {
    const data = await prices.create({
      itemId: req.body?.itemId,
      precioAnterior: req.body?.precioAnterior,
      precioNuevo: req.body?.precioNuevo,
      nota: req.body?.nota,
      idempotencyKey: req.body?.idempotencyKey,
      user: req.user,
      requestId: req.requestId,
    });
    res.status(201).json({ success: true, data });
  }));

  router.post('/:id/confirmar', authorize({ module: 'recepciones', action: 'write' }),
    asyncHandler(async (req, res) => {
      const data = await prices.confirm({ id: req.params.id, user: req.user, requestId: req.requestId });
      res.json({ success: true, data });
    }));
  return router;
}

module.exports = { createPriceNoticesRouter };
