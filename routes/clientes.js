const express = require('express');
const auth = require('../middleware/auth');
const { authorize, denyAccess } = require('../middleware/authorize');
const { asyncHandler } = require('../middleware/errors');
const { createClientesService } = require('../services/clientes-service');

function customerForUser(customer, user) {
  if (user?.rol === 'admin') return customer;
  const { id, nombre, telefono, correo, notas, activo, version } = customer;
  return { id, nombre, telefono, correo, notas, activo, version };
}

function adminOnly(req, res, next) {
  if (req.user?.rol !== 'admin') return denyAccess(res);
  return next();
}

function createClientesRouter({ clientesService = createClientesService() } = {}) {
  const router = express.Router();

  router.use(auth);
  router.use(authorize({ module: 'clientes', action: 'read' }));

  router.get('/', asyncHandler(async (req, res) => {
    const result = await clientesService.listClientes({
      pagina: req.query.pagina,
      limite: req.query.limite,
      buscar: req.query.buscar,
      activo: req.query.activo
    });
    res.json({ success: true, ...result, data: result.data.map((customer) => customerForUser(customer, req.user)) });
  }));

  router.get('/ranking', adminOnly, asyncHandler(async (req, res) => {
    const result = await clientesService.rankClientes({
      pagina: req.query.pagina,
      limite: req.query.limite,
      buscar: req.query.buscar,
      activo: req.query.activo,
      ...(req.query.mes !== undefined ? { mes: req.query.mes } : {})
    });
    res.json({ success: true, ...result });
  }));

  router.get('/analisis', adminOnly, asyncHandler(async (req, res) => {
    const result = await clientesService.purchaseAnalytics({ clienteId: req.query.clienteId, buscar: req.query.buscar, activo: req.query.activo });
    res.json({ success: true, data: result });
  }));

  router.post('/', authorize({ module: 'clientes', action: 'write' }), asyncHandler(async (req, res) => {
    const body = req.body || {};
    const result = await clientesService.createCliente({
      nombre: body.nombre,
      telefono: body.telefono,
      correo: body.correo,
      notas: body.notas,
      actorId: req.user.id,
      ...(req.user.nombre || req.user.usuario ? { actorName: req.user.nombre || req.user.usuario } : {}),
      requestId: req.requestId
    });
    res.status(201).json({ success: true, data: customerForUser(result, req.user) });
  }));

  router.get('/:id/compras', adminOnly, asyncHandler(async (req, res) => {
    const result = await clientesService.listPurchases({
      clienteId: req.params.id,
      pagina: req.query.pagina,
      limite: req.query.limite,
      ...(req.query.mes !== undefined ? { mes: req.query.mes } : {})
    });
    res.json({ success: true, ...result });
  }));

  router.post('/:id/compras', authorize({ module: 'clientes', action: 'write' }), asyncHandler(async (req, res) => {
    const body = req.body || {};
    const result = await clientesService.registerPurchase({
      clienteId: req.params.id,
      folio_ticket: body.folio_ticket,
      total: body.total,
      detalle: body.detalle,
      fecha_compra: body.fecha_compra,
      actorId: req.user.id,
      requestId: req.requestId
    });
    res.status(201).json({ success: true, data: result });
  }));

  router.post('/:id/desactivar', authorize({ module: 'clientes', action: 'write' }), asyncHandler(async (req, res) => {
    const result = await clientesService.deactivateCliente({
      clienteId: req.params.id,
      actorId: req.user.id,
      requestId: req.requestId
    });
    res.json({ success: true, data: customerForUser(result, req.user) });
  }));

  router.put('/:id', authorize({ module: 'clientes', action: 'write' }), asyncHandler(async (req, res) => {
    const body = req.body || {};
    const result = await clientesService.updateCliente({
      clienteId: req.params.id,
      nombre: body.nombre,
      telefono: body.telefono,
      correo: body.correo,
      notas: body.notas,
      actorId: req.user.id,
      requestId: req.requestId
    });
    res.json({ success: true, data: customerForUser(result, req.user) });
  }));

  router.delete('/:id', adminOnly, asyncHandler(async (req, res) => {
    const result = await clientesService.deleteCliente({
      clienteId: req.params.id,
      actorId: req.user.id,
      requestId: req.requestId
    });
    res.json({ success: true, data: result });
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    const result = await clientesService.getCliente({
      clienteId: req.params.id,
      includeAdminDetails: req.user.rol === 'admin',
      ...(req.user.rol === 'admin' && req.query.mes !== undefined ? { mes: req.query.mes } : {})
    });
    res.json({ success: true, data: customerForUser(result, req.user) });
  }));

  return router;
}

const router = createClientesRouter();

module.exports = router;
module.exports.createClientesRouter = createClientesRouter;
