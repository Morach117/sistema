const JPEG_EOI = Buffer.from([0xff, 0xd9]);

function invalid(message) {
  throw Object.assign(new Error(message), { status: 422, isPublic: true });
}

function validateProductPhoto(file) {
  const buffer = file?.buffer;
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 5 * 1024 * 1024) invalid('Selecciona una fotografía JPG, PNG o WebP de hasta 5 MB.');
  let mime;
  if (buffer.length >= 24 && buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && buffer.toString('ascii', 12, 16) === 'IHDR') mime = 'image/png';
  // Android OEM cameras (Samsung SEFT, Xiaomi, Honor) may append metadata trailers after JPEG EOI (FF D9).
  if (buffer.length >= 12 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff && buffer.lastIndexOf(JPEG_EOI) >= 3) mime = 'image/jpeg';
  if (buffer.length >= 20 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' && ['VP8 ', 'VP8L', 'VP8X'].includes(buffer.toString('ascii', 12, 16))) mime = 'image/webp';
  if (!mime || mime !== file.mimetype) invalid('El archivo no es una fotografía JPG, PNG o WebP válida.');
  return { buffer, mime, bytes: buffer.length };
}

module.exports = { validateProductPhoto };
