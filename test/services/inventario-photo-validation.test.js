const test = require('node:test');
const assert = require('node:assert/strict');
const { validateProductPhoto } = require('../../services/inventario-photo-validation');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');

test('photo accepts bounded raster bytes and rejects renamed SVG, MIME spoofing and oversize uploads', () => {
  assert.equal(validateProductPhoto({ buffer: png, mimetype: 'image/png' }).bytes, png.length);
  const oversizedPng = Buffer.alloc(5 * 1024 * 1024 + 1);
  png.copy(oversizedPng);
  for (const file of [undefined, { buffer: Buffer.from('<svg onload="alert(1)"/>'), mimetype: 'image/png' },
    { buffer: png, mimetype: 'image/jpeg' }, { buffer: oversizedPng, mimetype: 'image/png' }]) {
    assert.throws(() => validateProductPhoto(file), { status: 422, isPublic: true });
  }
});
