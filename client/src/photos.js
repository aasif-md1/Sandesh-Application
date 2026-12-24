export const acceptedTypes = 'image/jpeg,image/png,image/webp';
export const isPhoto = value => typeof value === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(value);

export async function preparePhoto(file, avatar = false) {
  if (!acceptedTypes.split(',').includes(file.type) || file.size > 15 * 1024 * 1024) {
    throw new Error('Choose a JPEG, PNG or WebP photo up to 15 MB.');
  }
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) throw new Error('This photo could not be opened.');
  try {
    const scale = Math.min(1, (avatar ? 320 : 1920) / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return encodePhoto(canvas, avatar);
  } finally { image.close(); }
}

export function encodePhoto(canvas, avatar = false) {
  for (const quality of [0.9, 0.75, 0.55, 0.4]) {
    const result = canvas.toDataURL('image/jpeg', quality);
    if (result.startsWith('data:image/jpeg;base64,') && result.length <= (avatar ? 650000 : 2700000)) return result;
  }
  throw new Error('Choose a smaller photo.');
}
