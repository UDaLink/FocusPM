import { describe, expect, it } from 'vitest'
import {
  base64ToBytes,
  bytesToBase64,
  decryptBytes,
  decryptJson,
  deriveKey,
  encryptBytes,
  encryptJson,
  exportKeyToBase64,
  generateSalt,
  importKeyFromBase64,
  normalizeCryptoError,
} from '@/sync/crypto'

const PASSPHRASE = 'focuspm-test-passphrase'
const SALT = bytesToBase64(new Uint8Array(16).fill(7))

describe('E2EE 加密工具', () => {
  it('base64 编解码往返一致', () => {
    const bytes = generateSalt()
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes)
  })

  it('同一口令与盐派生出可复用的同一密钥', async () => {
    const key1 = await deriveKey(PASSPHRASE, SALT, 1000)
    const key2 = await deriveKey(PASSPHRASE, SALT, 1000)
    const exported = await exportKeyToBase64(key1)
    const restored = await importKeyFromBase64(exported)
    const encrypted = await encryptJson(key1, { hello: '世界', list: [1, 2, 3] })
    const decrypted = await decryptJson<{ hello: string; list: number[] }>(restored, encrypted)
    expect(decrypted).toEqual({ hello: '世界', list: [1, 2, 3] })
    expect(await decryptJson(key2, encrypted)).toEqual(decrypted)
  })

  it('不同口令无法解密', async () => {
    const key = await deriveKey(PASSPHRASE, SALT, 1000)
    const wrongKey = await deriveKey('another-passphrase', SALT, 1000)
    const bytes = new TextEncoder().encode('secret payload')
    const envelope = await encryptBytes(key, bytes)
    await expect(decryptBytes(wrongKey, envelope)).rejects.toThrow()
  })

  it('密文被篡改时解密失败并转换为友好错误', async () => {
    const key = await deriveKey(PASSPHRASE, SALT, 1000)
    const envelope = await encryptJson(key, { value: 42 })
    const tampered = envelope.slice()
    tampered[tampered.length - 1] ^= 0xff
    try {
      await decryptJson(key, tampered)
      throw new Error('应当解密失败')
    } catch (error) {
      const normalized = normalizeCryptoError(error)
      expect(normalized.message).toContain('同步口令错误')
    }
  })

  it('相同明文两次加密产生不同密文（随机 IV）', async () => {
    const key = await deriveKey(PASSPHRASE, SALT, 1000)
    const a = await encryptBytes(key, new Uint8Array([1, 2, 3]))
    const b = await encryptBytes(key, new Uint8Array([1, 2, 3]))
    expect(bytesToBase64(a)).not.toBe(bytesToBase64(b))
  })
})