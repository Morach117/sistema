const express = require('express');
const auth = require('../middleware/auth');
const { authorize } = require('../middleware/authorize');
const { asyncHandler } = require('../middleware/errors');
const { createSystemUpdateService } = require('../services/system-update-service');

function createActualizacionesRouter({ service = createSystemUpdateService() } = {}) {
  const router = express.Router();
  router.use(auth, authorize({ module: 'actualizaciones', action: 'write' }));
  router.get('/', asyncHandler(async (_req, res) => res.json({ success: true, data: await service.status() })));
  router.post('/comprobar', asyncHandler(async (_req, res) => res.json({ success: true, data: await service.check() })));
  router.post('/instalar', asyncHandler(async (req, res) => {
    if (!req.body || typeof req.body.targetCommit !== 'string' || Object.keys(req.body).some((key) => key !== 'targetCommit')) {
      return res.status(400).json({ success: false, error: 'Selecciona una versión válida antes de instalar.' });
    }
    return res.status(202).json({ success: true, data: await service.install({ targetCommit: req.body.targetCommit }) });
  }));
  return router;
}

module.exports = { createActualizacionesRouter };
