const enc = new TextEncoder();
const dec = new TextDecoder();
const additionalData = enc.encode('inspection-bale-v1');

async function derive(password, salt, usage) {
  const seed = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 250_000 },
    seed, { name: 'AES-GCM', length: 256 }, false, [usage],
  );
}

function toPacket(parts) {
  let raw = '';
  for (const part of parts) {
    for (let i = 0; i < part.length; i += 16384) raw += String.fromCharCode(...part.subarray(i, i + 16384));
  }
  return 'AUD1.' + btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function encrypt(value, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, salt, 'encrypt');
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, enc.encode(JSON.stringify(value)));
  return toPacket([salt, iv, new Uint8Array(data)]);
}

export async function decrypt(packet, password) {
  if (!/^AUD1\.[\w-]+$/.test(packet)) throw new Error('Invalid packet');
  const bytes = Uint8Array.from(atob(packet.slice(5).replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
  if (bytes.length <= 44) throw new Error('Invalid packet');
  const key = await derive(password, bytes.subarray(0, 16), 'decrypt');
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(16, 28), additionalData }, key, bytes.subarray(28));
  return JSON.parse(dec.decode(clear));
}
