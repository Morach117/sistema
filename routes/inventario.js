const express = require('express');
const auth = require('../middleware/auth');
const { authorize, denyAccess } = require('../middleware/authorize');
const { asyncHandler } = require('../middleware/errors');

function requireAdmin(req, res, next) {
  if (req.user.rol !== 'admin') return denyAccess(res);
  return next();
}

function createInventoryRouter({ service } = {}) {
  const inventory = service || require('../services/inventario-service').createInventoryService();
  const router = express.Router();
  router.use(auth, authorize({ module: 'inventario', action: 'read' }));
  const write = authorize({ module: 'inventario', action: 'write' });

  router.get('/', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.list({ user: req.user }) });
  }));
  router.post('/', write, requireAdmin, asyncHandler(async (req, res) => {
    const data = await inventory.create({ nombre: req.body?.nombre, user: req.user });
    res.status(201).json({ success: true, data });
  }));
  router.get('/:id/resumen', asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.summary({ id: req.params.id, user: req.user }) });
  }));
  router.post('/:id/asignaciones', write, requireAdmin, asyncHandler(async (req, res) => {
    const { usuarioId, letras } = req.body || {};
    res.json({ success: true, data: await inventory.assign({ id: req.params.id, usuarioId, letras, user: req.user }) });
  }));
  router.get('/asignaciones/:id/productos', asyncHandler(async (req, res) => {
    const { search, estado, limit, offset } = req.query;
    res.json({ success: true, data: await inventory.products({ id: req.params.id, search, estado, limit, offset, user: req.user }) });
  }));
  router.put('/partidas/:id', write, asyncHandler(async (req, res) => {
    const { cantidad, observacion, version } = req.body || {};
    res.json({ success: true, data: await inventory.save({ id: req.params.id, cantidad, observacion, version, user: req.user }) });
  }));
  router.post('/movimientos/:id/deshacer', write, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.undo({ id: req.params.id, user: req.user }) });
  }));
  router.post('/asignaciones/:id/enviar', write, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.submit({ id: req.params.id, user: req.user }) });
  }));
  router.post('/asignaciones/:id/revisar', write, requireAdmin, asyncHandler(async (req, res) => {
    const { accion, nota } = req.body || {};
    res.json({ success: true, data: await inventory.review({ id: req.params.id, accion, nota, user: req.user }) });
  }));
  router.post('/:id/cerrar', write, requireAdmin, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.close({ id: req.params.id, user: req.user }) });
  }));
  return router;
}

module.exports = { createInventoryRouter };
