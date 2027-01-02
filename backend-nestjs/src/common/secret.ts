import * as crypto from 'crypto';

/**
 * 第三方通道密码的落库加密（太米操作员密码等）。
 * 密钥独立于数据库密码：优先读环境变量 JSH_SECRET_KEY，缺省用内置常量派生。
 * 存库格式：base64(iv) + ':' + base64(cipher)，兼容历史明文。
 */
const LEGACY_SEED = 'JSH-POS-CHANNEL-SECRET-2026';
const KEY = crypto.createHash('sha256')
  .update(process.env.JSH_SECRET_KEY || LEGACY_SEED)
  .digest();
const LEGACY_KEY = crypto.createHash('sha256').update(LEGACY_SEED).digest();

/**
 * 是否真的配了独立密钥。
 * 内置常量写在代码里，谁拿到源码就能解出所有太米操作员密码 —— 生产环境必须配 JSH_SECRET_KEY。
 * 配好之后旧密文要用 migrateSecretValue 迁一次（见 common/secret-migrate.ts）。
 */
export function secretKeyConfigured(): boolean {
  return String(process.env.JSH_SECRET_KEY || '').trim().length >= 16;
}

/** 是否是本模块产出的密文格式 iv:cipher（都用 base64） */
export function looksEncrypted(value: string): boolean {
  const text = String(value ?? '');
  const parts = text.split(':');
  if (parts.length !== 2) return false;
  const b64 = /^[A-Za-z0-9+/]+={0,2}$/;
  if (!b64.test(parts[0]) || !b64.test(parts[1])) return false;
  try {
    return Buffer.from(parts[0], 'base64').length === 16 && Buffer.from(parts[1], 'base64').length >= 16;
  } catch { return false; }
}

/** 用指定密钥解一次，不吞异常：成功 ok=true，失败 ok=false */
function tryDecrypt(key: Buffer, value: string): { ok: boolean; plain: string } {
  const parts = String(value ?? '').split(':');
  if (parts.length !== 2) return { ok: false, plain: '' };
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const data = Buffer.from(parts[1], 'base64');
    if (iv.length !== 16) return { ok: false, plain: '' };
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    return { ok: true, plain: Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8') };
  } catch { return { ok: false, plain: '' }; }
}

/**
 * 换钥迁移：库里若是「内置常量」加密的旧密文，用旧钥解出来再用当前密钥重新加密。
 * 返回 migrated=true 表示改了值；已经是新钥/明文则原样返回。
 * 只在真的配了 JSH_SECRET_KEY 时才会走到旧钥这条路，没配密钥时新旧钥相同、直接跳过。
 */
export function migrateSecretValue(value: string): { value: string; migrated: boolean; reason: string } {
  const text = String(value ?? '');
  if (!text || !looksEncrypted(text)) return { value: text, migrated: false, reason: 'plain' };
  if (tryDecrypt(KEY, text).ok) return { value: text, migrated: false, reason: 'current-key' };
  const old = tryDecrypt(LEGACY_KEY, text);
  if (old.ok && old.plain) return { value: encryptSecret(old.plain), migrated: true, reason: 'legacy-key' };
  return { value: text, migrated: false, reason: 'undecryptable' };
}

export function encryptSecret(plain: string): string {
  const text = String(plain ?? '');
  if (!text) return '';
  // 幂等保护：已经加密过的值（形如 base64(iv):base64(cipher)，恰好一个冒号且全是 ASCII）
  // 原样返回，避免二次加密把密文套进密文。含中文的一律当明文，重新加密。
  if (text.includes(':') && !/[^\x00-\x7F]/.test(text)) return text;
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', KEY, iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return `${iv.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecret(value: string): string {
  const text = String(value ?? '');
  if (!text) return '';
  const parts = text.split(':');
  // 不是「iv:cipher」两段结构（含 0 个或多个冒号）= 历史明文密码，原样返回，
  // 由上层（迁移脚本 / 保存时）重新调用 encryptSecret 加密。
  if (parts.length !== 2) return text;
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const data = Buffer.from(parts[1], 'base64');
    if (iv.length !== 16) return text;
    const decipher = crypto.createDecipheriv('aes-256-cbc', KEY, iv);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    // 密钥换过 / 密文损坏：原样返回，让上层给出明确的登录失败提示
    return text;
  }
}
