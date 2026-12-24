const express = require('express');
const auth = require('../middleware/auth');
const { authorize, denyAccess } = require('../middleware/authorize');
const { asyncHandler } = require('../middleware/errors');
const { log } = require('../utils/logger');
const multer = require('multer');
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 1, parts: 3 },
  fileFilter(_req, file, callback) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) return callback(Object.assign(new Error('Selecciona una fotografía JPG, PNG o WebP.'), { status: 422, isPublic: true }));
    return callback(null, true);
  },
}).single('fotografia');
function parsePhoto(req, res, next) {
  photoUpload(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      log('warn', 'Inventario photo upload rejected by multer', { partidaId: req.params?.id, userId: req.user?.id, code: error.code });
      return next(Object.assign(new Error('Selecciona una sola fotografía JPG, PNG o WebP de hasta 5 MB.'), { status: 422, isPublic: true }));
    }
    if (error) {
      log('warn', 'Inventario photo upload rejected', { partidaId: req.params?.id, userId: req.user?.id, message: error.message });
    }
    return next(error);
  });
}

function requireAdmin(req, res, next) {
  if (req.user.rol !== 'admin') return denyAccess(res);
  return next();
}

function createInventoryRouter({ service } = {}) {
  const inventory = service || require('../services/inventario-service').createInventoryService();
  const router = express.Router();
  router.use(auth, authorize({ module: 'inventario', action: 'read' }));
  const write = authorize({ module: 'inventario', action: 'write' });

  router.get('/permisos-fotografias', requireAdmin, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.photoPermissions({ user: req.user }) });
  }));
  router.put('/permisos-fotografias/:usuarioId', write, requireAdmin, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.setPhotoPermission({ usuarioId: req.params.usuarioId, permitido: req.body?.permitido, user: req.user }) });
  }));
  router.get('/fotografias', requireAdmin, asyncHandler(async (req, res) => {
    const { search, limit, offset } = req.query;
    res.json({ success: true, data: await inventory.photos({ search, limit, offset, user: req.user }) });
  }));
  router.get('/fotografias/:id/archivo', asyncHandler(async (req, res) => {
    const photo = await inventory.photoFile({ id: req.params.id, user: req.user });
    res.setHeader('Content-Type', photo.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(photo.contenido);
  }));
  router.post('/partidas/:id/fotografia', write, parsePhoto, asyncHandler(async (req, res) => {
    res.status(201).json({ success: true, data: await inventory.savePhoto({ id: req.params.id, file: req.file, operacionId: req.body?.operacionId, user: req.user }) });
  }));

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
  router.get('/:id/revision/cambios', requireAdmin, asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: await inventory.reviewVersion({ id: req.params.id, user: req.user }) });
  }));
  router.get('/:id/revision', requireAdmin, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.reviewCounts({ id: req.params.id, user: req.user }) });
  }));
  router.post('/:id/completar-ceros', write, requireAdmin, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.completeZeros({ id: req.params.id, user: req.user }) });
  }));
  router.get('/:id/productos-en-cero', requireAdmin, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.zeroProducts({ id: req.params.id, user: req.user }) });
  }));
  router.delete('/:id/productos-en-cero/:partidaId', write, requireAdmin, asyncHandler(async (req, res) => {
    const { id, partidaId } = req.params;
    res.json({ success: true, data: await inventory.deleteZeroProduct({ id, partidaId, user: req.user }) });
  }));
  router.get('/:id/exportar/previa', requireAdmin, asyncHandler(async (req, res) => {
    const data = await inventory.previewExport({ id: req.params.id, user: req.user, ...(req.query.tipo === undefined ? {} : { tipo: req.query.tipo }) });
    res.json({ success: true, data });
  }));
  router.get('/:id/exportar/historial', requireAdmin, asyncHandler(async (req, res) => {
    const data = await inventory.exportHistory({ id: req.params.id, user: req.user });
    res.json({ success: true, data });
  }));
  router.get('/:id/exportar/historial/:loteId', requireAdmin, asyncHandler(async (req, res) => {
    const data = await inventory.exportBatchRows({ id: req.params.id, loteId: req.params.loteId, user: req.user });
    const buffer = require('../services/inventario-export').createInventoryWorkbook(data);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="inventario-${data.inventario.id}-lote-${data.lote_id.slice(0, 8)}.xlsx"`);
    res.send(buffer);
  }));
  router.get('/:id/exportar', requireAdmin, asyncHandler(async (req, res) => {
    const data = await inventory.exportRows({ id: req.params.id, user: req.user, ...(req.query.tipo === undefined ? {} : { tipo: req.query.tipo }) });
    const buffer = require('../services/inventario-export').createInventoryWorkbook(data);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="inventario-${data.inventario.id}${req.query.tipo === 'nuevo' ? '-lote-nuevo' : ''}.xlsx"`);
    res.send(buffer);
  }));
  router.post('/:id/asignaciones', write, requireAdmin, asyncHandler(async (req, res) => {
    const { usuarioId, letras } = req.body || {};
    res.json({ success: true, data: await inventory.assign({ id: req.params.id, usuarioId, letras, user: req.user }) });
  }));
  router.get('/asignaciones/:id/productos', asyncHandler(async (req, res) => {
    const { search, estado, limit, offset, orden } = req.query;
    res.json({ success: true, data: await inventory.products({ id: req.params.id, search, estado, limit, offset, ...(orden === undefined ? {} : { orden }), user: req.user }) });
  }));
  router.put('/partidas/:id', write, asyncHandler(async (req, res) => {
    const { cantidad, observacion, version, operacionId } = req.body || {};
    res.json({ success: true, data: await inventory.save({ id: req.params.id, cantidad, observacion, version, ...(operacionId === undefined ? {} : { operacionId }), user: req.user }) });
  }));
  router.post('/partidas/:id/reconteo', write, requireAdmin, asyncHandler(async (req, res) => {
    const { nota, version } = req.body || {};
    res.json({ success: true, data: await inventory.recount({ id: req.params.id, nota, version, user: req.user }) });
  }));
  router.post('/partidas/:id/validar', write, requireAdmin, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.validateCount({ id: req.params.id, version: req.body?.version, user: req.user }) });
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
  router.post('/:id/reabrir', write, requireAdmin, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.reopen({ id: req.params.id, user: req.user }) });
  }));
  router.post('/:id/sincronizar-catalogo', write, requireAdmin, asyncHandler(async (req, res) => {
    res.json({ success: true, data: await inventory.syncCatalog({ id: req.params.id, user: req.user }) });
  }));
  return router;
}

module.exports = { createInventoryRouter };
