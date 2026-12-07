const test = require('node:test');
const assert = require('node:assert/strict');
const { validateProductPhoto } = require('../../services/inventario-photo-validation');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
const jpegWithOemTrailer = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]),
  Buffer.from('SEFT_SAMSUNG_MOTION_META', 'ascii'),
]);
const truncatedJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

test('photo accepts bounded raster bytes and Android OEM JPEG trailers while rejecting renamed SVG, truncated JPEGs, MIME spoofing and oversize uploads', () => {
  assert.equal(validateProductPhoto({ buffer: png, mimetype: 'image/png' }).bytes, png.length);
  assert.equal(validateProductPhoto({ buffer: jpegWithOemTrailer, mimetype: 'image/jpeg' }).mime, 'image/jpeg');
  const oversizedPng = Buffer.alloc(5 * 1024 * 1024 + 1);
  png.copy(oversizedPng);
  for (const file of [undefined, { buffer: Buffer.from('<svg onload="alert(1)"/>'), mimetype: 'image/png' },
    { buffer: png, mimetype: 'image/jpeg' }, { buffer: truncatedJpeg, mimetype: 'image/jpeg' }, { buffer: oversizedPng, mimetype: 'image/png' }]) {
    assert.throws(() => validateProductPhoto(file), { status: 422, isPublic: true });
  }
});
