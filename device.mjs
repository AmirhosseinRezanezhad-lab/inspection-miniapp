import { mobileTokenPattern } from './github.mjs';

const name = 'inspection-phone';
const row = 'current';
const decoder = new TextDecoder();
const encoder = new TextEncoder();

function requestStorage(mode, operation) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('access');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('access', mode);
      const action = operation(transaction.objectStore('access'));
      transaction.oncomplete = () => { db.close(); resolve(action.result); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}

function valid(value) {
  return value && mobileTokenPattern.test(value.token) && /^[\w-]{24,80}$/.test(value.key) &&
    Number.isSafeInteger(value.who) && value.who > 0;
}

export function decodePairing(text) {
  const match = /^INSP1\.([\w-]{100,500})$/.exec(text.trim());
  if (!match) throw new Error('این تصویر کد اتصال بازرسی را ندارد.');
  const value = JSON.parse(atob(match[1].replaceAll('-', '+').replaceAll('_', '/')));
  if (!valid(value)) throw new Error('کد اتصال بازرسی معتبر نیست.');
  return value;
}

export async function readDevice() {
  const stored = await requestStorage('readonly', store => store.get(row));
  if (!stored) return undefined;
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: stored.iv }, stored.key, stored.bytes);
  const access = JSON.parse(decoder.decode(clear));
  return valid(access) ? access : undefined;
}

export async function rememberDevice(access) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(access)));
  await requestStorage('readwrite', store => store.put({ key, iv, bytes }, row));
}

export async function forgetDevice() {
  await requestStorage('readwrite', store => store.delete(row));
}

export async function readImage(file) {
  if (!file || file.size > 25 * 1024 * 1024) throw new Error('یک تصویر کوچک‌تر از کد اتصال انتخاب کنید.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const found = window.jsQR?.(pixels.data, pixels.width, pixels.height);
    if (!found) throw new Error('کد اتصال خوانده نشد. تصویر را از روبه‌رو و نزدیک‌تر بگیرید.');
    return decodePairing(found.data);
  } finally {
    URL.revokeObjectURL(url);
  }
}
