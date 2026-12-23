import {
  generateKey, readKey, readPrivateKey, createMessage, decrypt, readMessage, sign
} from 'openpgp';

const config = { v6Keys: true, aeadProtect: true, maxDecompressedMessageSize: 3000000 };
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const random = n => crypto.getRandomValues(new Uint8Array(n));
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const from64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function to64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 16384) {
    s += String.fromCharCode(...bytes.subarray(i, i + 16384));
  }
  return btoa(s);
}
const bytes = data => encoder.encode(JSON.stringify(data));

async function signature(key, data) {
  return to64(await sign({
    message: await createMessage({ binary: bytes(data) }),
    signingKeys: key, detached: true, format: 'binary', config
  }));
}

export function newRecoveryCode() {
  return hex(random(32)).match(/.{8}/g).join('-');
}

export async function recoveryKey(code) {
  const cleaned = code.replace(/[\s-]/g, '');
  if (!/^[a-f0-9]{64}$/i.test(cleaned)) throw new Error('Invalid recovery key');
  const raw = Uint8Array.from(cleaned.match(/../g), pair => parseInt(pair, 16));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

const backupParams = (uid, publicKey, iv) => ({
  name: 'AES-GCM', iv, additionalData: bytes(['sandesh-backup-v1', uid, publicKey])
});

// The server receives only the public key, an authenticated encrypted backup and proof of ownership.
export async function makeIdentity(uid, wrappingKey) {
  const pair = await generateKey({ type: 'curve25519', userIDs: [{ name: 'Sandesh' }], format: 'object', config });
  const publicKey = to64(pair.publicKey.write());
  const iv = random(12);
  const cipher = await crypto.subtle.encrypt(backupParams(uid, publicKey, iv), wrappingKey, pair.privateKey.write());
  const backup = to64(new Uint8Array([...iv, ...new Uint8Array(cipher)]));
  const proof = await signature(pair.privateKey, ['sandesh-register-v1', uid, publicKey, backup]);
  return { publicKey, backup, proof };
}

export async function unlockIdentity(uid, { publicKey, backup }, wrappingKey) {
  const blob = from64(backup);
  const plain = await crypto.subtle.decrypt(backupParams(uid, publicKey, blob.slice(0, 12)), wrappingKey, blob.slice(12));
  const key = await readPrivateKey({ binaryKey: new Uint8Array(plain) });
  if (to64(key.toPublic().write()) !== publicKey || !key.isDecrypted()) throw new Error('Wrong identity');
  return { uid, publicKey, key };
}

const keyCache = new Map();
async function parsePublic(value) {
  if (typeof value !== 'string' || value.length > 2200) throw new Error('Missing key');
  if (!keyCache.has(value)) {
    if (keyCache.size >= 256) keyCache.delete(keyCache.keys().next().value);
    keyCache.set(value, (async () => {
      const key = await readKey({ binaryKey: from64(value) });
      if (key.isPrivate() || key.keyPacket.version !== 6 || key.subkeys.length !== 1 ||
          key.getAlgorithmInfo().algorithm !== 'ed25519' ||
          key.subkeys[0].getAlgorithmInfo().algorithm !== 'x25519' ||
          to64(key.write()) !== value) throw new Error('Unexpected public key');
      await key.verifyPrimaryKey();
      await key.getEncryptionKey();
      return key;
    })());
  }
  return keyCache.get(value);
}

// Include the encryption subkey in the safety number.
export async function fingerprint(value) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', from64(value))));
}

async function trustedKey(identity, member, pin) {
  if (!member?.publicKey) throw new Error('Waiting for all members to set up encryption.');
  if (member._id === identity.uid && identity.publicKey !== member.publicKey) throw new Error('Your identity changed.');
  const key = await parsePublic(member.publicKey);
  await pin(identity.uid, member._id, await fingerprint(member.publicKey));
  return key;
}

export function validateVoice(voice) {
  const { data, seconds } = voice || {};
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 120 ||
      typeof data !== 'string' || data.length > 2600000 ||
      !/^data:audio\/(webm|ogg|mp4);base64,[a-zA-Z0-9+/]+={0,2}$/.test(data)) {
    throw new Error('Invalid voice note');
  }
  const [type, audio] = data.split(',');
  const head = atob(audio.slice(0, 16));
  const valid = type.includes('webm') ? head.startsWith('\x1a\x45\xdf\xa3')
    : type.includes('ogg') ? head.startsWith('OggS') : head.slice(4, 8) === 'ftyp';
  if (!valid || audio.length % 4) throw new Error('Invalid recording format');
}

function validateContent(text, image, voice = null) {
  if (voice !== null) {
    if (image !== null) throw new Error('Send one attachment at a time.');
    validateVoice(voice);
  }
  if (typeof text !== 'string' || text.length > 2000 || (!text.trim() && !image && !voice)) throw new Error('Invalid message');
  if (image !== null && (typeof image !== 'string' || image.length > 2700000 ||
      !image.startsWith('data:image/jpeg;base64,/9j/') || /[^a-zA-Z0-9+/=]/.test(image.slice(23)))) {
    throw new Error('Invalid photo');
  }
}

// Read-only support for signed v1 messages.
export async function unseal(identity, row, pin) {
  const sender = await trustedKey(identity, row.sender, pin);
  const message = await readMessage({ binaryMessage: from64(row.ciphertext), config });
  const ids = message.getEncryptionKeyIDs().map(id => id.toHex());
  if (!ids.includes(identity.key.subkeys[0].getKeyID().toHex())) {
    return { inaccessible: true, text: 'Not encrypted for your account', image: null };
  }
  const result = await decrypt({
    message, decryptionKeys: identity.key, verificationKeys: sender,
    expectSigned: true, format: 'binary', config
  });
  if (result.signatures.length !== 1 || !await result.signatures[0].verified || result.data.length > 2900000) {
    throw new Error('Invalid signature or payload');
  }
  const data = JSON.parse(decoder.decode(result.data));
  if (data.v !== 1 || data.roomId !== row.room || data.messageId !== row._id ||
      data.sender !== row.sender._id || data.replyTo !== (row.replyTo?._id ?? null) ||
      !Array.isArray(data.recipients) || !data.recipients.includes(identity.uid) ||
      !data.recipients.includes(row.sender._id) || data.recipients.length !== ids.length) {
    throw new Error('Message context mismatch');
  }
  validateContent(data.text, data.image);
  return { text: data.text, image: data.image };
}

export { signature, trustedKey, validateContent, random, hex, bytes, to64, from64 };

export async function openArchive(identity, row) {
  const { wrapped, payload } = row.archive;
  const { data } = await decrypt({
    message: await readMessage({ binaryMessage: from64(wrapped) }),
    decryptionKeys: identity.key, format: 'binary', config
  });
  const key = await crypto.subtle.importKey('raw', data, 'AES-GCM', false, ['decrypt']);
  const blob = from64(payload);
  const additionalData = bytes(['sandesh-history-v1', row.room, row._id, row.sender._id, row.replyTo?._id || '']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.slice(0, 12), additionalData }, key, blob.slice(12));
  const result = JSON.parse(decoder.decode(plain));
  return { text: result.text, image: /^data:image\/(jpeg|png|webp);base64,/.test(result.image) ? result.image : null };
}
