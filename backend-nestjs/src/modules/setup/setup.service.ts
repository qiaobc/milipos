import { Injectable, Logger } from '@nestjs/common';
import { BizException, Code } from '../../common/result';
import { DbService, DbLike } from '../../infra/db';
import { requestContext } from '../../common/context';
import * as bcrypt from 'bcryptjs';

/**
 * 首次使用初始化（V1.26.0）。
 *
 * 以前装完直接给一个 admin/123456，安装说明里还写着这个密码——
 * 等于谁先打开谁就是管理员。现在改成：库里没有「初始化完成」标记时，
 * 后台第一次打开不是登录页，而是初始化向导，让客户自己填商户名称、
 * 管理员账号、密码，填完自动登录进后台。
 *
 * 注意：向导里只填客户自己的「商户名称」。软件品牌名（米粒零售管理系统）
 * 与版权信息归米粒，写死在程序里，不进配置、不让客户改。
 *
 * 三个设计约束：
 *  1. 只认 sys_config 里的标记，不靠「有没有数据」猜（老库已经有数据，不能弹向导）。
 *     老库升级上来没有标记，第一次访问时按「有没有人在用」自动补标记，静默放行。
 *  2. 管理员沿用 id=1 那条账号：超管身份挂在 sys_role + sys_user_role 上，
 *     删了重建会丢角色。这里只改用户名、密码、显示名，角色关联原样不动。
 *  3. 只能初始化一次：事务里再查一遍标记，两个人同时点也只有一个人成功。
 */

/** 配置键（都存 sys_config，store_id=0 全局档，备份迁移时跟着库一起走） */
const KEY_SETUP_DONE = 'setup_completed';
const KEY_SETUP_AT = 'setup_completed_at';
/** 客户自己的商户名：显示在小票抬头、页面标题前段。品牌名与版权归米粒，不放配置、不许客户改 */
const KEY_MERCHANT_NAME = 'merchant_name';
/** V1.26.0 的旧键：那个版本把客户填的名字叫「软件名称」存在这里，读取时兜底用，不再写入 */
const KEY_SYSTEM_NAME_LEGACY = 'system_name';

/** 安装包里预置的演示账号：初始化时清掉，别留一堆 123456 的入口 */
const SEED_USERNAMES = ['boss', 'cashier01', 'stock01'];

/** 一眼就猜得到的密码，初始化阶段直接拒掉 */
const WEAK_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000',
  '88888888', '66666666', 'password', 'password1', 'passw0rd', 'admin123',
  'admin1234', 'admin888', 'abc12345', 'abcd1234', 'qwertyui', 'qwerty123',
  'a1234567', 'aa123456', '123456a', '123456ab', 'p@ssw0rd', 'iloveyou',
]);

@Injectable()
export class SetupService {
  private readonly logger = new Logger('Setup');

  constructor(private db: DbService) {}

  /**
   * 前端打开后台第一件事就是问这里：要不要弹初始化向导、商户叫什么名字。
   * 这个接口不需要登录（还没账号可登），也不能报 401，否则前端只能瞎猜。
   */
  async status() {
    // 没导库 / 导错库时，先把话说清楚，别让客户对着一个填了没反应的向导发呆
    try {
      // 只探「表在不在」，不挑具体列名：sys_user_role 这类关联表未必有 id 列
      await this.db.query('SELECT 1 FROM sys_user LIMIT 1');
      await this.db.query('SELECT 1 FROM sys_config LIMIT 1');
      await this.db.query('SELECT 1 FROM sys_user_role LIMIT 1');
    } catch (e: any) {
      this.logger.warn('初始化状态检查失败（库未就绪）：' + (e?.message || e));
      return {
        dbReady: false,
        initialized: false,
        merchantName: '',
        systemName: '',
        dbError: String(e?.message || e || '').slice(0, 200),
      };
    }

    const merchantName = await this.readMerchantName();
    const flag = await this.getConfig(KEY_SETUP_DONE);
    // systemName 只为兼容 1.26.0 的前端缓存多带一份，新前端只认 merchantName
    const common = { merchantName, systemName: merchantName };
    if (flag === '1') {
      return { dbReady: true, initialized: true, ...common };
    }

    // 没有标记：判断这套库是不是早就有人在用（老库升级上来的）
    const used = await this.detectUsed();
    if (used) {
      // 静默补标记：只是让以后的访问不再检查，界面上不弹任何东西
      await this.markDone('auto');
      this.logger.log('检测到已有业务数据的库，自动标记为已初始化');
      return { dbReady: true, initialized: true, autoMigrated: true, ...common };
    }
    return { dbReady: true, initialized: false, ...common };
  }

  /**
   * 提交初始化：商户名称 + 管理员账号 + 密码（门店名称可选）。
   * 成功后前端拿这组账号密码自动登录，直接进后台，不用再手输一遍。
   */
  async init(body: {
    merchantName?: string;
    /** 兼容 1.26.0 的前端：那时这个字段叫 systemName */
    systemName?: string;
    username?: string;
    password?: string;
    confirmPassword?: string;
    storeName?: string;
  }) {
    const st = await this.status();
    if (!st.dbReady) {
      throw new BizException(Code.SYSTEM_ERROR, '数据库还没导入，请先导入 database/install-full.sql 再打开后台');
    }
    if (st.initialized) {
      throw new BizException(Code.FORBIDDEN, '这套系统已经初始化过了，请直接用你自己的账号登录');
    }

    const merchantName = String(body?.merchantName ?? body?.systemName ?? '').trim();
    const username = String(body?.username || '').trim();
    const password = String(body?.password || '');
    const confirm = body?.confirmPassword == null ? password : String(body.confirmPassword);
    const storeName = String(body?.storeName || '').trim();

    if (merchantName.length < 2 || merchantName.length > 20) {
      throw new BizException(Code.PARAM_ERROR, '商户名称请填 2~20 个字，比如「米粒生鲜超市」');
    }
    if (!/^[A-Za-z][A-Za-z0-9_]{3,19}$/.test(username)) {
      throw new BizException(Code.PARAM_ERROR, '管理员账号 4~20 位，字母开头，只能用字母、数字、下划线');
    }
    this.checkPassword(password, username);
    if (confirm !== password) {
      throw new BizException(Code.PARAM_ERROR, '两次输入的密码不一样');
    }
    if (storeName.length > 30) {
      throw new BizException(Code.PARAM_ERROR, '门店名称最多 30 个字');
    }

    const hash = await bcrypt.hash(password, 10);
    const ip = requestContext.getStore()?.ip || '';

    await this.db.transaction(async (tx) => {
      // 并发兜底：两个人同时点「开始使用」，只有先到的那次能落库
      const flag = await this.getConfig(KEY_SETUP_DONE, tx);
      if (flag === '1') {
        throw new BizException(Code.FORBIDDEN, '这套系统刚刚已经初始化过了，请直接登录');
      }

      const admin = await tx.one<any>('SELECT id FROM sys_user WHERE id=1 LIMIT 1', []);
      if (!admin) {
        throw new BizException(
          Code.SYSTEM_ERROR,
          '库里没有预置管理员账号（id=1），请重新导入 database/install-full.sql 后再初始化',
        );
      }

      // 超管沿用 id=1：角色关联（sys_user_role）不动，只换登录名与密码。
      // token_version+1 让可能存在的旧令牌立即失效。
      await tx.execute(
        `UPDATE sys_user
            SET username=?, password=?, real_name=?, phone=NULL,
                store_id=NULL, user_type=3, status=1, is_deleted=0,
                token_version=token_version+1, updated_at=NOW()
          WHERE id=1`,
        [username, hash, '管理员'],
      );

      // 安装包里的演示账号一律清掉（只认固定的几个用户名，不动客户自己建的）。
      // 先清角色关联再删账号，否则删完就查不到这几条 user_id 了。
      const seedMarks = SEED_USERNAMES.map(() => '?').join(',');
      try {
        await tx.execute(
          `DELETE FROM sys_user_role WHERE user_id IN (
             SELECT id FROM sys_user WHERE id<>1 AND username IN (${seedMarks})
           )`,
          SEED_USERNAMES,
        );
      } catch { /* 关联表结构不一致时忽略，账号照删 */ }
      await tx.execute(
        `DELETE FROM sys_user WHERE id<>1 AND username IN (${seedMarks})`,
        SEED_USERNAMES,
      );

      // 商户名称 + 初始化标记
      await this.putConfig(tx, KEY_MERCHANT_NAME, merchantName);
      await this.putConfig(tx, KEY_SETUP_DONE, '1');
      await this.putConfig(tx, KEY_SETUP_AT, this.now());

      // 门店名称（选填）：写总部那条，收银台/小票抬头都取这个
      if (storeName) {
        const hq = await tx.one<any>(
          "SELECT id FROM store WHERE code='000' AND IFNULL(is_deleted,0)=0 LIMIT 1",
          [],
        );
        const target = hq || (await tx.one<any>('SELECT id FROM store WHERE IFNULL(is_deleted,0)=0 ORDER BY id LIMIT 1', []));
        if (target) {
          await tx.execute('UPDATE store SET name=?, updated_at=NOW() WHERE id=?', [storeName, target.id]);
          await this.putConfig(tx, 'store_name', storeName);
        }
      }

      // 审计留痕：谁在什么时候把系统初始化成什么名字，日志中心能查到
      await tx.insert('sys_operation_log', {
        store_id: null,
        user_id: 1,
        module: 'SYSTEM',
        operation: '首次使用初始化：设置商户名称与管理员账号',
        method: 'POST',
        url: '/api/setup/init',
        ip: ip || null,
        params: JSON.stringify({ merchantName, username, storeName: storeName || null }).slice(0, 2000),
        result: '成功',
        success: 1,
        cost_ms: 0,
        created_at: new Date(),
      }).catch(() => undefined);
    });

    this.logger.log(`系统初始化完成：商户名称=${merchantName}，管理员=${username}`);
    return { initialized: true, merchantName, systemName: merchantName, username, storeName: storeName || '' };
  }

  /** 密码强度：8~32 位、字母+数字都要有、不能等于账号、不能是常见弱口令 */
  private checkPassword(password: string, username: string) {
    if (password.length < 8 || password.length > 32) {
      throw new BizException(Code.PARAM_ERROR, '密码请设 8~32 位，别少于 8 位');
    }
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      throw new BizException(Code.PARAM_ERROR, '密码要同时包含字母和数字');
    }
    if (password.toLowerCase() === username.toLowerCase()) {
      throw new BizException(Code.PARAM_ERROR, '密码不能和账号一样');
    }
    if (WEAK_PASSWORDS.has(password.toLowerCase())) {
      throw new BizException(Code.PARAM_ERROR, '这个密码太常见了，换一个别人猜不到的');
    }
    return true;
  }

  /** 库里是不是已经有人在用（老库升级上来的判断依据） */
  private async detectUsed(): Promise<boolean> {
    let otherUsers = 0;
    let namedStores = 0;
    let orders = 0;
    try {
      const row = await this.db.one<any>(
        `SELECT
           (SELECT COUNT(*) FROM sys_user WHERE IFNULL(is_deleted,0)=0 AND username<>'admin') AS other_users,
           (SELECT COUNT(*) FROM store WHERE IFNULL(is_deleted,0)=0
              AND TRIM(IFNULL(name,'')) NOT IN ('','总部')) AS named_stores`,
        [],
      );
      otherUsers = Number(row?.other_users || 0);
      namedStores = Number(row?.named_stores || 0);
    } catch { /* 表结构不全就按「没人在用」处理 */ }
    try {
      const o = await this.db.one<any>('SELECT COUNT(*) AS c FROM sales_order', []);
      orders = Number(o?.c || 0);
    } catch { /* 没有销售单表：新装库，忽略 */ }
    return otherUsers + namedStores + orders > 0;
  }

  /** 补写「已完成初始化」标记（老库静默迁移用） */
  private async markDone(reason: string) {
    try {
      await this.putConfig(this.db as DbLike, KEY_SETUP_DONE, '1');
      await this.putConfig(this.db as DbLike, KEY_SETUP_AT, `${this.now()} (${reason})`);
    } catch { /* 写不进标记不影响使用，下次访问再补 */ }
  }

  /** 商户名：优先读新键，读不到就回退 1.26.0 的 system_name（老库升级不至于把名字丢了） */
  private async readMerchantName(): Promise<string> {
    const v =
      (await this.getConfig(KEY_MERCHANT_NAME)) ||
      (await this.getConfig(KEY_SYSTEM_NAME_LEGACY)) ||
      '';
    return String(v).trim();
  }

  private async getConfig(key: string, db: DbLike = this.db): Promise<string> {
    const row = await db.one<any>(
      'SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1',
      [key],
    );
    return row?.config_value == null ? '' : String(row.config_value);
  }

  private async putConfig(db: DbLike, key: string, value: string) {
    await db.execute(
      `INSERT INTO sys_config (store_id, config_key, config_value, remark)
       VALUES (0, ?, ?, '首次使用初始化')
       ON DUPLICATE KEY UPDATE config_value=VALUES(config_value), remark=VALUES(remark)`,
      [key, value],
    );
  }

  private now(): string {
    const d = new Date(Date.now() + 8 * 3600 * 1000); // 统一按北京时间记
    return d.toISOString().replace('T', ' ').slice(0, 19);
  }
}
