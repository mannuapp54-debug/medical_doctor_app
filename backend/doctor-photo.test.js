const assert = require('node:assert/strict');
const test = require('node:test');
const { decodeDoctorPhoto } = require('./doctor-photo');

test('decodes a valid JPEG photo', () => {
  const photo = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9]);
  assert.deepEqual(decodeDoctorPhoto(photo.toString('base64')), photo);
});

test('rejects invalid base64 and non-JPEG image data', () => {
  assert.throws(() => decodeDoctorPhoto('not-base64!'), /valid photo/);
  assert.throws(
    () => decodeDoctorPhoto(Buffer.from('not a jpeg').toString('base64')),
    /could not be processed/,
  );
});

test('rejects photos larger than 4 MB', () => {
  const photo = Buffer.alloc(4 * 1024 * 1024 + 1);
  assert.throws(() => decodeDoctorPhoto(photo.toString('base64')), /valid photo/);
});
