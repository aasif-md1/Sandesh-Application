import { readKey, readSignature, verify, createMessage } from 'openpgp';
import { validId } from './media.js';

function decode(value, max) {
  if (typeof value !== 'string' || !value || value.length > max) throw new Error('Invalid length');
  const binary = Buffer.from(value, 'base64');
  if (binary.toString('base64') !== value) throw new Error('Invalid encoding');
  return new Uint8Array(binary);
}

export async function verifyProof(key, data, proof) {
  const signature = await readSignature({ binarySignature: decode(proof, 1024) });
  const result = await verify({
    message: await createMessage({ binary: new TextEncoder().encode(JSON.stringify(data)) }),
    signature, verificationKeys: key, expectSigned: true
  });
  if (result.signatures.length !== 1 || !await result.signatures[0].verified) throw new Error('Invalid proof');
}

export async function enrollment(uid, { publicKey, backup, proof }) {
  const key = await readKey({ binaryKey: decode(publicKey, 2200) });
  if (key.isPrivate() || key.keyPacket.version !== 6 || key.subkeys.length !== 1 ||
      key.getAlgorithmInfo().algorithm !== 'ed25519' || key.subkeys[0].getAlgorithmInfo().algorithm !== 'x25519' ||
      Buffer.from(key.write()).toString('base64') !== publicKey ||
      decode(backup, 4096).length < 500) throw new Error('Invalid public identity');
  await key.verifyPrimaryKey();
  const encryptionId = (await key.getEncryptionKey()).getKeyID().toHex();
  await verifyProof(key, ['sandesh-register-v1', uid, publicKey, backup], proof);
  return { publicKey, encryptionId, keyBackup: backup };
}

export const curveId = value => typeof value === 'string' && /^[a-zA-Z0-9+/]{43}$/.test(value);

export async function authorizeDevice(user, tag, action, curve, proof, authorization) {
  const key = await readKey({ binaryKey: decode(user.publicKey, 2200) });
  await verifyProof(key, ['sandesh-manage-v2', user.id, tag, action, curve, proof], authorization);
}

export async function verifyDevice(user, device) {
  const { curve, keys, proof } = device;
  if (!curveId(curve) || !Array.isArray(keys) || keys.length !== 32 ||
    keys.some(key => !curveId(key)) || new Set(keys).size !== keys.length) throw new Error('Invalid keys');
  const key = await readKey({ binaryKey: decode(user.publicKey, 2200) });
  await verifyProof(key, ['sandesh-device-v2', user.id, curve, keys], proof);
}

export async function validateEnvelope(uid, room, payload) {
  const { roomId, messageId, replyTo = null, ciphertext, ratchet } = payload;
  if (Object.keys(payload).some(k => !['roomId','messageId','replyTo','ciphertext','ratchet'].includes(k)) ||
      !validId(messageId) || (replyTo !== null && !validId(replyTo)) || room.members.length > 256 ||
      !ratchet || ratchet.v !== 2 || !curveId(ratchet.device) || !Array.isArray(ratchet.boxes) ||
      Object.keys(ratchet).some(k => !['v','device','boxes','proof'].includes(k))) return false;
  const author = room.members.find(m => String(m._id) === uid);
  if (!author?.devices?.some(device => device.curve === ratchet.device) ||
      room.members.some(m => !m.devices?.length || !m.publicKey)) return false;
  const required = room.members.flatMap(m => m.devices.map(device => device.curve));
  const targets = new Set(required);
  if (targets.size !== required.length || ratchet.boxes.length !== required.length - 1) return false;
  targets.delete(ratchet.device);
  for (const box of ratchet.boxes) {
    if (!box || !targets.delete(box.to) || !curveId(box.session) || ![0, 1].includes(box.type) ||
        typeof box.body !== 'string' || !/^[A-Za-z0-9+/]{60,1300}$/.test(box.body) ||
        Object.keys(box).some(k => !['to','type','session','body'].includes(k))) return false;
  }
  if (targets.size || ciphertext.length + Buffer.byteLength(JSON.stringify(ratchet)) > 3850000 ||
      decode(ciphertext, 3700000).length < 28) return false;
  const key = await readKey({ binaryKey: decode(author.publicKey, 2200) });
  await verifyProof(key, ['sandesh-send-v2', uid, roomId, messageId, replyTo, ratchet.device,
    ratchet.boxes.map(b => [b.to, b.session, b.type, b.body]), ciphertext], ratchet.proof);
  return true;
}
