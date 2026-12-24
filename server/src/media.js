import sharp from 'sharp';

const kinds = /^data:image\/(jpeg|png|webp);base64,/;
export const validId = id => typeof id === 'string' && /^[0-9a-f]{24}$/.test(id);
export const safeImage = value => typeof value === 'string' && kinds.test(value) ? value : '';

export async function photo(value, avatar = false) {
  const limit = avatar ? 512 * 1024 : 2 * 1024 * 1024;
  const match = typeof value === 'string' && kinds.exec(value);
  if (match && value.length <= Math.ceil(limit / 3) * 4 + match[0].length) {
    const data = Buffer.from(value.slice(match[0].length), 'base64');
    try {
      const image = sharp(data, { limitInputPixels: 16_000_000, failOn: 'warning' });
      const meta = await image.metadata();
      if (meta.format === match[1] && data.length <= limit && !(meta.pages > 1)) {
        const side = avatar ? 192 : 1920;
        const output = await image.rotate().resize(side, side, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 82 }).toBuffer();
        if (output.length <= limit) return 'data:image/webp;base64,' + output.toString('base64');
      }
    } catch { /* Invalid or oversized image */ }
  }
  throw Object.assign(new Error('Choose a smaller JPEG, PNG or WebP image.'), { status: 400, photoError: true });
}

export function receiptStage(message) {
  if (message.deleted || !Array.isArray(message.waitingFor) || !Array.isArray(message.unseenBy)) return;
  return message.waitingFor.length ? 'sent' : message.unseenBy.length ? 'delivered' : 'read';
}

export function presentMessage(message, viewer) {
  if (!message) return null;
  if (viewer && !message.deleted) {
    if (String(message.sender?._id || message.sender) === viewer) {
      const stage = receiptStage(message);
      if (stage) message.receipt = stage;
    } else if (message.unseenBy?.includes(viewer)) message.canConfirmView = true;
  }
  delete message.waitingFor;
  delete message.unseenBy;
  delete message.pending;
  if (message.sender) message.sender.avatar = safeImage(message.sender.avatar);
  if (message.deleted || message.delivered || message.ciphertext || message.archive || message.historyUnavailable) {
    delete message.text;
    delete message.image;
  } else {
    message.legacy = true;
    message.image = safeImage(message.image);
  }
  return message;
}
