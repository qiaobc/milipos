import * as bcrypt from 'bcryptjs';
import { DbLike } from '../infra/db';

/**
 * 会员登录账号（顾客手机端）。
 *
 * 为什么单独一张表：密码属于「登录凭证」，不能和会员档案混在一起——
 * 档案会导出、会给店员看、会同步给收银台，密码哈希一旦跟着走出去就是事故。
 *
 * 初始密码规则（老板定的）：所有会员建档时初始密码统一 123456，
 * must_change=1，首次登录必须自己改掉，不改什么都看不了。
 */
export const DEFAULT_MEMBER_PWD = '123456';
/** 123456 的 bcrypt 哈希（成本 10），给存量会员批量补账号用 */
export const DEFAULT_PWD_HASH = '$2a$10$vFkXce3ZKAU6mQtHtJrsnOsq5Ju.qEdSM/UsQwvOcLmeVC.06jwTm';

export function hashPwd(pwd: string): string {
  return bcrypt.hashSync(pwd, 10);
}

export function checkPwd(pwd: string, hash: string): boolean {
  try {
    return bcrypt.compareSync(pwd, hash);
  } catch {
    return false;
  }
}

/** 建档时建账号；已存在则什么都不做（除非明确要求重置） */
export async function ensureMemberAccount(
  db: DbLike, memberId: number, opts: { reset?: boolean } = {},
): Promise<void> {
  if (!memberId) return;
  const row = await db.one<any>('SELECT member_id FROM member_account WHERE member_id=?', [memberId]);
  if (row) {
    if (opts.reset) {
      await db.execute(
        `UPDATE member_account SET pwd_hash=?, must_change=1, pwd_updated_at=NOW(),
           fail_count=0, locked_until=NULL WHERE member_id=?`,
        [DEFAULT_PWD_HASH, memberId],
      );
    }
    return;
  }
  await db.execute(
    `INSERT INTO member_account (member_id, pwd_hash, must_change, created_at)
     VALUES (?,?,1,NOW())
     ON DUPLICATE KEY UPDATE member_id=member_id`,
    [memberId, DEFAULT_PWD_HASH],
  );
}

export function assertPwdStrength(pwd: string): void {
  const s = String(pwd ?? '').trim();
  if (!/^\d{6}$/.test(s)) throw new Error('密码为 6 位数字');
  if (s === DEFAULT_MEMBER_PWD) throw new Error('不能继续使用初始密码 123456');
  if (/^(\d)\1{5}$/.test(s)) throw new Error('密码不能是 6 位相同数字');
}
