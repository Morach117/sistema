const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { authorize } = require('../../middleware/authorize');
const { responseRecorder } = require('../helpers/app');

test('inventory permission is assignable, routable and accepted by server', async () => {
  const user = { rol: 'empleado', permisos: ['inventario'] };
  const permissions = await import(pathToFileURL(path.resolve('frontend/src/auth/permissions.js')).href);
  assert.equal(permissions.defaultPathFor(user), '/inventario');
  assert.equal(permissions.canAccess(user, 'inventario'), true);
  assert.ok(permissions.EMPLOYEE_PERMISSION_OPTIONS.some(({ module }) => module === 'inventario'));
  let allowed = false;
  authorize({ module: 'inventario', action: 'write' })({ user }, responseRecorder(), () => { allowed = true; });
  assert.equal(allowed, true);
});
