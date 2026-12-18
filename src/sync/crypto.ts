/** 端到端加密：PBKDF2-SHA256 派生密钥 + AES-GCM 加密 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const KDF_ITERATIONS = 310_000
const IV_BYTES = 12
const ENVELOPE_VERSION = 1

export interface VaultMeta {
  v: 1
  salt: string
  iterations: number
  createdAt: number
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function generateSalt(): Uint8Array {
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  return salt
}

export async function deriveKey(
  passphrase: string,
  saltBase64: string,
  iterations: number = KDF_ITERATIONS,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(saltBase64) as unknown as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  )
}

export async function exportKeyToBase64(key: CryptoKey): Promise<string> {
  const raw = (await crypto.subtle.exportKey('raw', key)) as ArrayBuffer
  return bytesToBase64(new Uint8Array(raw))
}

export async function importKeyFromBase64(keyBase64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    base64ToBytes(keyBase64) as unknown as BufferSource,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptBytes(key: CryptoKey, plaintext: Uint8Array): Promise<Uint8Array> {
  const iv = new Uint8Array(IV_BYTES)
  crypto.getRandomValues(iv)
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    plaintext as unknown as BufferSource,
  )
  const cipherBytes = new Uint8Array(cipher)
  const output = new Uint8Array(1 + IV_BYTES + cipherBytes.length)
  output[0] = ENVELOPE_VERSION
  output.set(iv, 1)
  output.set(cipherBytes, 1 + IV_BYTES)
  return output
}

export async function decryptBytes(key: CryptoKey, envelope: Uint8Array): Promise<Uint8Array> {
  if (envelope.length <= 1 + IV_BYTES || envelope[0] !== ENVELOPE_VERSION) {
    throw new Error('云端数据格式无法识别或已损坏')
  }
  const iv = envelope.subarray(1, 1 + IV_BYTES)
  const cipher = envelope.subarray(1 + IV_BYTES)
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    cipher as unknown as BufferSource,
  )
  return new Uint8Array(plain)
}

export async function encryptJson(key: CryptoKey, value: unknown): Promise<Uint8Array> {
  return encryptBytes(key, encoder.encode(JSON.stringify(value)))
}

export async function decryptJson<T>(key: CryptoKey, envelope: Uint8Array): Promise<T> {
  const plain = await decryptBytes(key, envelope)
  return JSON.parse(decoder.decode(plain)) as T
}

/** 将解密失败统一转换为对用户友好的错误信息 */
export function normalizeCryptoError(error: unknown): Error {
  if (
    (error instanceof DOMException && error.name === 'OperationError') ||
    (error instanceof Error &&
      (error.name === 'OperationError' || /operation failed|operation-specific/i.test(error.message)))
  ) {
    return new Error('同步口令错误，或云端数据已损坏')
  }
  if (error instanceof Error && error.message.includes('无法识别')) {
    return error
  }
  return error instanceof Error ? error : new Error(String(error))
}