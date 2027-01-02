/**
 * 升级 SQL 脚本自检。
 *
 * 由来（1.34.0 升级事故，2026-12-27）：后台升级跑到 upgrade-1.34.0 脚本第 3 条就挂，
 * MariaDB 报 near 'EXECUTE ...'，整包回滚。两个原因叠在一起：
 *   1) 脚本把 `PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;` 写在同一行，
 *      老升级器按「分号 + 换行」切分，三条被并成一条发给驱动；
 *   2) 就算切开，PREPARE/EXECUTE 在连接池上也不可靠（会话变量跟着连接走）。
 *
 * 这个用例守四件事：
 *   1. 切分器按「引号外的分号」切，写在同一行的多条语句也能切开；
 *   2. 字符串/COMMENT 里的分号不被误切；
 *   3. 升级脚本（upgrade-*.sql）都能切成单条，且不再出现 PREPARE/EXECUTE 动态 DDL；
 *      1.34.1 之前的老脚本里那批动态 DDL 已在所有部署上跑过，列进 LEGACY 白名单只管记录，
 *      新脚本再这么写就会被拦下；
 *   4. 1.34.1 的脚本内容与启动自迁移的定义一致（防止两边改漂）。
 *
 * 全量安装/备份 dump（install*.sql、jsh_pos-全量-*.sql、backup-*.sql）不在这里管：
 * 它们带 USE / LOCK TABLES / DELIMITER，本来就只能整包手工导入，不走后台升级器。
 */
import { existsSync, readFileSync, readdirSync } from 'fs';
import { join, resolve } from 'path';
import { assertNoSessionScopedStatement, splitSqlStatements } from '../src/infra/sql-split';
import { MIGRATE_1341_COLUMNS, MIGRATE_1341_TABLES } from '../src/infra/migrate-1341.ddl';
import { MIGRATE_1345_COLUMNS } from '../src/infra/migrate-1345.ddl';

const ROOT = resolve(__dirname, '../..');
const DB_DIR = resolve(ROOT, 'database');

/**
 * 读取「无表结构变更版本登记簿」database/upgrade-skip.txt。
 * 规则：每行一个版本号，# 之后是行尾说明；空行与注释忽略。
 * 返回纯版本号数组（如 ['1.34.3','1.34.4']），供门禁判断「这版是不是真的没动表结构」。
 */
function readSkipList(): string[] {
  const p = join(DB_DIR, 'upgrade-skip.txt');
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.split('#')[0].trim())
    .filter(Boolean);
}

/**
 * 历史脚本白名单：这些 upgrade-*.sql 用了升级器跑不了的写法，只能整包手工导入。
 * 两类：
 *   1) SET @x + PREPARE 动态拼 DDL（1.13.0、2.19、2.34 等）；
 *   2) DELIMITER $$ + CREATE PROCEDURE（2.21 次卡、2.22 初始化编码），一次性数据修补块。
 * 它们都已在线上跑过（sys_upgrade_sql 有记录），不会重新执行；改它们没有收益还有风险。
 * 名单只减不增——新脚本要动态 DDL 请走 self-migrate，要存储过程请改成单条 DDL/DML。
 */
const LEGACY_DYNAMIC_DDL = [
  'upgrade-1.13.0-member-fields.sql',
  'upgrade-1.15.0-payment-member-hardening.sql',
  'upgrade-1.8.6-store-code-reuse.sql',
  'upgrade-1.9.0-member-taimi-sync.sql',
  'upgrade-2.19-member-ledger-reverse.sql',
  'upgrade-2.21-timescard.sql',
  'upgrade-2.22-init-code.sql',
  'upgrade-2.22.2-member-no-global.sql',
  'upgrade-2.34-taimi-hardening.sql',
  'upgrade-2.35-taimi-ledger-p0.sql',
  'upgrade-2.4-coupon-code.sql',
  'upgrade-2.6-member-profile.sql',
];

/** 一条语句的合法起始关键字（够用即可，只用来拦「切坏了」） */
const STARTERS = /^(CREATE|ALTER|INSERT|UPDATE|DELETE|REPLACE|DROP|TRUNCATE|SELECT|SET|RENAME|COMMENT|CALL)\b/i;

/**
 * 历史脚本白名单二：这两份用 DELIMITER $$ + CREATE PROCEDURE 包动态 DDL，
 * 是当初手工 `mysql < 文件` 导入的（后台升级器不开 multipleStatements，跑不了这种块）。
 * 同样已在线上生效，保留原样不动。
 */
const LEGACY_DELIMITER = ['upgrade-2.21-timescard.sql', 'upgrade-2.22-init-code.sql'];

/** 上面两份名单合并：只校验「能切开」，不校验起始关键字/动态 DDL */
const LEGACY = [...LEGACY_DYNAMIC_DDL, ...LEGACY_DELIMITER];

describe('SQL 切分器', () => {
  it('同一行写的 PREPARE / EXECUTE / DEALLOCATE 必须切成三条', () => {
    const sql = `SET @sql := IF(1=1, 'SELECT 1', 'SELECT 2');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
ALTER TABLE t ADD COLUMN c int;`;
    const st = splitSqlStatements(sql);
    expect(st).toHaveLength(5);
    expect(st[1]).toBe('PREPARE s FROM @sql');
    expect(st[2]).toBe('EXECUTE s');
    expect(st[3]).toBe('DEALLOCATE PREPARE s');
  });

  it('引号里的分号不切（COMMENT / 默认值里带分号）', () => {
    const sql = `CREATE TABLE t (
  a varchar(10) DEFAULT 'x;y' COMMENT '含分号;的说明',
  b varchar(10) DEFAULT 'it''s;ok'
) ENGINE=InnoDB;`;
    const st = splitSqlStatements(sql);
    expect(st).toHaveLength(1);
    expect(st[0]).toContain('含分号;的说明');
    expect(st[0].endsWith(') ENGINE=InnoDB')).toBe(true);
  });

  it('剥掉块注释与整行 -- / # 注释，注释里的分号不产生空语句', () => {
    const sql = `/* 文件头说明; 这里的分号不应生效 */
-- 行注释; 也不应生效
# 井号注释
ALTER TABLE t ADD COLUMN c int;`;
    const st = splitSqlStatements(sql);
    expect(st).toHaveLength(1);
    expect(st[0]).toBe('ALTER TABLE t ADD COLUMN c int');
  });

  it('预处理语句被守卫拦下并给出可读提示，普通 DDL/DML 与 SET 变量不拦', () => {
    expect(() => assertNoSessionScopedStatement('PREPARE s FROM @sql')).toThrow(/预处理语句/);
    expect(() => assertNoSessionScopedStatement('EXECUTE s')).toThrow(/预处理语句/);
    expect(() => assertNoSessionScopedStatement('DEALLOCATE PREPARE s')).toThrow(/预处理语句/);
    expect(() => assertNoSessionScopedStatement('CREATE TABLE IF NOT EXISTS t (id int)')).not.toThrow();
    expect(() => assertNoSessionScopedStatement('SET NAMES utf8mb4')).not.toThrow();
    // 老脚本里常见的 SET @x，单独执行无害，不拦
    expect(() => assertNoSessionScopedStatement('SET @sql := 1')).not.toThrow();
  });
});

describe('database/upgrade-*.sql 升级脚本', () => {
  const files = readdirSync(DB_DIR).filter((f) => /^upgrade-.*\.sql$/i.test(f));

  it('目录里有升级脚本', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('%s 能切成单条语句', (file) => {
    const text = readFileSync(join(DB_DIR, file), 'utf8');
    const st = splitSqlStatements(text);
    expect(st.length).toBeGreaterThan(0);
    for (const s of st) {
      // 切完不该再留引号外的分号
      expect(splitSqlStatements(s)).toHaveLength(1);
      if (LEGACY.includes(file)) continue; // 老脚本可能是 PREPARE/DELIMITER 块，只校验能切开
      expect(s).toMatch(STARTERS);
    }
  });

  it.each(files.filter((f) => !LEGACY_DYNAMIC_DDL.includes(f)))(
    '%s 不含 PREPARE/EXECUTE 动态 DDL（1.34.0 事故回归门禁）',
    (file) => {
      const st = splitSqlStatements(readFileSync(join(DB_DIR, file), 'utf8'));
      for (const s of st) {
        expect(() => assertNoSessionScopedStatement(s)).not.toThrow();
      }
    },
  );

  it('白名单里的文件必须真的存在（名单只减不增）', () => {
    for (const f of LEGACY_DYNAMIC_DDL) {
      expect(existsSync(join(DB_DIR, f))).toBe(true);
    }
  });

  it('当前版本（VERSION.txt）的升级脚本必须存在且干净；无结构变更的版本须在登记簿声明', () => {
    const ver = readFileSync(resolve(ROOT, 'VERSION.txt'), 'utf8').trim().split(/\r?\n/)[0].trim();
    const mine = files.filter((f) => f.startsWith(`upgrade-${ver}-`));
    // 无脚本分支：必须出现在 database/upgrade-skip.txt 里，等于显式确认「这版没动表结构」。
    // 加这条分支的原因：拆分重构、纯前端改动这类版本本来就没有 SQL，
    // 死要求「必须有脚本」会逼着人去写空脚本，门禁反而变成走过场。
    if (!mine.length) {
      expect(readSkipList()).toContain(ver);
      return;
    }
    // 有脚本分支：不许再登记为「无变更」，避免登记簿与真实情况脱节。
    expect(readSkipList()).not.toContain(ver);
    for (const file of mine) {
      const st = splitSqlStatements(readFileSync(join(DB_DIR, file), 'utf8'));
      for (const s of st) {
        expect(() => assertNoSessionScopedStatement(s)).not.toThrow();
      }
    }
  });
});

describe('1.34.1 脚本与启动自迁移定义不漂移', () => {
  const file = 'upgrade-1.34.1-customer-price-credit.sql';

  it('脚本建的三张表 == 自迁移里定义的三张表', () => {
    const st = splitSqlStatements(readFileSync(join(DB_DIR, file), 'utf8'));
    const pick = (s: string) => /CREATE TABLE IF NOT EXISTS\s+`?(\w+)`?/i.exec(s)?.[1];
    const fromScript = st.map(pick).filter(Boolean) as string[];
    const fromDdl = MIGRATE_1341_TABLES.map(pick).filter(Boolean) as string[];
    expect(fromScript.sort()).toEqual(fromDdl.sort());
    expect(fromScript).toEqual(expect.arrayContaining([
      'wholesale_customer_price', 'wholesale_credit_ledger', 'wholesale_credit_repay',
    ]));
  });

  it('三个加列都在自迁移里（脚本不做，MySQL 5.7 没有 ADD COLUMN IF NOT EXISTS）', () => {
    const keys = MIGRATE_1341_COLUMNS.map(([t, c]) => `${t}.${c}`);
    expect(keys).toEqual([
      'wholesale_customer.credit_limit',
      'wholesale_customer.credit_balance',
      'wholesale_order.pay_type',
    ]);
    // 脚本本体（注释已被切分器剥掉）不允许再出现动态拼 DDL
    const st = splitSqlStatements(readFileSync(join(DB_DIR, file), 'utf8'));
    for (const s of st) {
      expect(s).not.toMatch(/PREPARE|EXECUTE|DEALLOCATE|SET\s+@/i);
    }
  });
});

/**
 * 1.34.5 配送价：加列在自迁移里，脚本只补历史 0 金额单据。
 *
 * 为什么单独守一条：升级器是「先覆盖代码 → 再跑 SQL → 最后重启服务」，
 * SQL 执行时新代码还没起来、price 列还不存在。脚本里只要出现 price，
 * 老库升级就会在第 1 条语句报 Unknown column 而整包回滚（1.34.0 同类事故）。
 */
describe('1.34.5 脚本能在「price 列还不存在」时安全执行', () => {
  const file = 'upgrade-1.34.5-distribution-price.sql';

  it('自迁移负责加 price 列，脚本里不出现 price', () => {
    const keys = MIGRATE_1345_COLUMNS.map(([t, c]) => `${t}.${c}`);
    expect(keys).toEqual(['distribution_order_item.price']);

    const st = splitSqlStatements(readFileSync(join(DB_DIR, file), 'utf8'));
    expect(st.length).toBeGreaterThan(0);
    for (const s of st) {
      // 只看语句正文（注释已被切分器剥掉）
      expect(s).not.toMatch(/\bprice\b/i);
      expect(s).not.toMatch(/PREPARE|EXECUTE|DEALLOCATE|SET\s+@/i);
    }
    // 补金额只碰老列 cost_price / send_qty，且幂等（WHERE total_amount = 0）
    expect(st.join('\n')).toMatch(/cost_price\s*\*\s*send_qty/i);
    expect(st.join('\n')).toMatch(/total_amount\s*=\s*0/i);
  });
});
