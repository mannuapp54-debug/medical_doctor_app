const maxPhotoBytes = 4 * 1024 * 1024;
const maxBase64Length = Math.ceil(maxPhotoBytes / 3) * 4;

function decodeDoctorPhoto(imageBase64) {
  if (
    typeof imageBase64 !== 'string' ||
    imageBase64.length === 0 ||
    imageBase64.length > maxBase64Length ||
    imageBase64.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(imageBase64)
  ) {
    throw new Error('Choose a valid photo smaller than 4 MB.');
  }

  const photo = Buffer.from(imageBase64, 'base64');
  if (
    photo.length === 0 ||
    photo.length > maxPhotoBytes ||
    photo.toString('base64') !== imageBase64
  ) {
    throw new Error('Choose a valid photo smaller than 4 MB.');
  }

  const isJpeg =
    photo.length >= 4 &&
    photo[0] === 0xff &&
    photo[1] === 0xd8 &&
    photo[2] === 0xff &&
    photo[photo.length - 2] === 0xff &&
    photo[photo.length - 1] === 0xd9;
  if (!isJpeg) {
    throw new Error('The selected photo could not be processed. Please choose another image.');
  }

  return photo;
}

module.exports = { decodeDoctorPhoto };
