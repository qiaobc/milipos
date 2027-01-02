import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { currentStoreId, currentUser, assertStoreAccess } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { loadMemberPricePolicy, policyAppliesToStore } from '../../common/member-pricing';
import { writeMemberBalance, reverseMemberLedgerRow, BALANCE_CHANGE } from '../../common/member-balance';
import { DEFAULT_MEMBER_PWD, ensureMemberAccount, hashPwd } from '../../common/member-account';
import { CodeService } from '../../infra/code';
import { OperationLogService } from '../system/operation-log.service';
import { TaimiService } from '../taimi/taimi.service';
import { TAIMI_FAMILY, channelByCode } from '../taimi/taimi-channels';
import { FinService } from '../fin/fin.service';
import { CustomFieldService } from '../custom-field/custom-field.service';

/** 会员写操作统一落在 sys_operation_log 的这个模块名下（日志中心按此归类「会员 / 储值」） */
const MEMBER_LOG_MODULE = '会员管理';

/** 会员流水类型文案 */const MEMBER_LEDGER_TYPE: Record<number, string> = {
  1: '充值', 2: '消费', 3: '退款退回', 4: '手工调整', 5: '签到', 6: '冲正', 7: '抽奖', 8: '积分兑换', 9: '期初结转', 10: '券集市购券',
};
const money2 = (v: any) => (v === null || v === undefined ? null : Number(v).toFixed(2));
const dt2 = (v: any) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d.getTime())) return String(v);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/**
 * 会员档案与储值（后台 + 收银台共用的唯一写入口）。
 *
 * 负责：建档/改档/软删除、按会员号或手机号识别、会员可配置必填字段、会员分类、
 *       储值方案与阶梯、充值记录、会员流水（含撤销）、顾客端登录密码重置、
 *       太米/第三方渠道会员同步。
 * 主要表：member / member_account / member_account_log / member_recharge* / member_category /
 *         member_external_account / taimi_point_log。
 * 注意：余额变更必须同时写 member_account_log（recharge / ledger / reverseLedger），
 *      别只改 member.balance，否则日结与顾客端账单对不上。
 */
@Injectable()
export class MemberService {
  constructor(
    private db: DbService,
    private codes: CodeService,
    private opLog: OperationLogService,
    private taimi: TaimiService,
    /** 账务中心：充值落账后补资金流水（旁路，失败不影响充值） */
    private fin: FinService,
    /** 自定义字段（1.31）：会员档案客户自加字段，值存 member.ext_json，保存前在这里校验 */
    private readonly custom: CustomFieldService,
  ) {}

  async list(keyword?: string, page = 1, size = 20, phone?: string, extRaw?: string) {
    // 门店范围 / 精确手机号 / 自定义字段这些条件，普通列表和「搜索各分支」都要用，
    // 统一拼成不带表别名的条件串（查的就是 member 本表，带别名反而不利于复用）。
    const storeId = currentStoreId();
    const conds: string[] = ['is_deleted=0'];
    const condParams: any[] = [];
    // 总部（0）看全部会员；门店看「本店开卡 + 全公司共享会员」，与「会员可跨店使用」一致
    if (storeId > 0) { conds.push('(store_id=? OR store_id=0)'); condParams.push(storeId); }
    // 精确手机号查询：以前只有 keyword（模糊），前端传 phone 会被静默忽略、返回全量，排查时极易误判「没这个会员」
    const phoneExact = String(phone || '').trim();
    if (phoneExact) { conds.push('phone=?'); condParams.push(phoneExact); }
    // 自定义字段筛选（1.31）：前端把 { 字段编码: 值 } 序列化后放在 ext 里传，按 JSON 提取做包含匹配。
    // 编码先过正则（路径要拼进 SQL，不能信前端），坏 JSON 直接忽略而不是报错打挂列表。
    if (extRaw) {
      try {
        const ext = JSON.parse(String(extRaw));
        if (ext && typeof ext === 'object' && !Array.isArray(ext)) {
          for (const [k, v] of Object.entries(ext as Record<string, any>)) {
            if (!/^[a-z][a-z0-9_]{0,39}$/.test(k)) continue;
            const val = String(v ?? '').trim();
            if (!val) continue;
            conds.push('JSON_UNQUOTE(JSON_EXTRACT(ext_json, ?)) LIKE ?');
            condParams.push(`$.${k}`, `%${val}%`);
          }
        }
      } catch {
        /* 筛选参数不合法就当没传，别让列表整页报错 */
      }
    }
    const cond = conds.join(' AND ');

    // ---- 关键词搜索（1.44.x，2026-12-29 百万会员实测后重写）----
    // 老写法四个字段 LIKE '%kw%'：前后都通配，索引全废，100 万行全表扫 13~21 秒。
    // 现在：先用「前缀」从各字段自己的索引里捞 id（UNION 去重，代价只跟命中条数有关），
    // 一条都没命中（例如只输了手机号中间四位）才退回原来的全模糊，保证以前能搜的现在还能搜。
    const kw = String(keyword || '').trim();
    let totalSql = `SELECT COUNT(*) c FROM member WHERE ${cond}`;
    let totalParams: any[] = [...condParams];
    // 纯列表 COUNT 的兜底（不带强制索引的同一条件写法），只有 pureList 分支会填
    let totalFallbackSql = '';
    let totalFallbackParams: any[] = [];
    let pageSql = `SELECT id FROM member WHERE ${cond} ORDER BY id DESC LIMIT ? OFFSET ?`;
    let pageParams: any[] = [...condParams, size, (page - 1) * size];
    // ---- 纯列表深页强制走 (is_deleted,id) 索引（2026-12-29 百万行实测）----
    // 坑：只带 is_deleted=0 时优化器会把条件匹配到 idx_member_del_created，再对结果 filesort，
    //     第 100 页实测 459ms（EXPLAIN extra 里能看到 Using filesort）；
    //     改成 FORCE INDEX (idx_member_del_id) 后按索引顺序读、不需要排序，同一页 1ms。
    // 只对「总部 + 无关键词 + 无精确手机号 + 无自定义字段」的纯列表生效：
    //     带 store_id 时优化器本来就选对了 del_id 索引（实测 8ms），不必干预；
    //     带关键词时 pageSql 会被下面的 UNION / 模糊分支整段替换，这里设了也会被覆盖。
    // COUNT 也加强制（1.44.10 纠正 1.44.6 的误判）：1.44.6 当时测得两种写法都约 208ms 就以为没收益，
    // 但那是索引已经在 buffer pool 里的热态；100 万会员 + 128MB 缓冲池的冷态实测，
    // 不加强制时优化器走 idx_member_del_created 把 49 万索引项全扫一遍要 17.4~18.0 秒，
    // 加 FORCE INDEX (idx_member_del_id) 后 251~740ms。会员列表第 1 页 16.9 秒就是它拖的。
    const pureList = !kw && !phoneExact && !extRaw && storeId <= 0;
    if (pureList) {
      // 先留一份不带强制的 COUNT 作兜底：老库万一缺这个索引，FORCE 会报错，列表不能整页挂
      totalFallbackSql = totalSql;
      totalFallbackParams = [...totalParams];
      totalSql = `SELECT COUNT(*) c FROM member FORCE INDEX (idx_member_del_id) WHERE ${cond}`;
      pageSql = `SELECT id FROM member FORCE INDEX (idx_member_del_id) WHERE ${cond} ORDER BY id DESC LIMIT ? OFFSET ?`;
    }
    // ---- 门店视角的纯列表（1.47.1，2026-12-31 百万会员实测）----
    // 坑：门店的条件是 `(store_id=? OR store_id=0)`，COUNT 带这个 OR 时优化器直接放弃索引做全表扫，
    //     100 万会员实测这一条 COUNT 就要 5.9 秒 —— 整页 5.5~6 秒全是它拖的（分页大小从 1 到 50 都是这个数）。
    //     拆成「本店」+「共享(store_id=0)」两条各自 FORCE 走 idx_member_del_store 再相加，实测 30ms 级。
    // 只对「门店 + 无关键词 + 无精确手机号 + 无自定义字段」生效：带手机号时 phone=? 本身走 idx_phone，强制反而更慢。
    const storeScopedList = storeId > 0 && !kw && !phoneExact && !extRaw;
    if (storeScopedList) {
      // 除门店范围以外的其它条件（目前这条分支里恒为空，留扩展位免得以后加了条件漏拼）
      const restCond = conds
        .filter((c) => c !== 'is_deleted=0' && c !== '(store_id=? OR store_id=0)')
        .join(' AND ');
      const rest = restCond ? ` AND ${restCond}` : '';
      totalFallbackSql = totalSql;
      totalFallbackParams = [...totalParams];
      totalSql = `SELECT (
        (SELECT COUNT(*) FROM member FORCE INDEX (idx_member_del_store) WHERE is_deleted=0 AND store_id=?${rest})
      + (SELECT COUNT(*) FROM member FORCE INDEX (idx_member_del_store) WHERE is_deleted=0 AND store_id=0${rest})) c`;
      totalParams = [storeId];
    }
    if (kw) {
      // —— 关键词搜索（1.44.12，2026-12-29 百万会员实测后按「客户到底怎么搜」重写）——
      // 分三种形态各走各的路，别用一套逻辑硬套：
      //   ① 纯 4 位数字 = 门店最常说的「报手机后四位」：只按手机尾号查（phone_rev 倒序前缀索引），
      //      命中的全是后四位相同的人，一次把人列全，收银员看姓名/余额/积分就能认出是谁；
      //      万一条都没命中再放宽到手机中段 + 卡号/会员号/姓名前缀，避免「明明有这个号却查不到」。
      //   ② 其他纯数字（完整手机号、卡号、会员号、尾号五位）：按前缀查，前缀 0 命中再查手机中段，
      //      最后才老模糊兜底 —— 数字是「编码」，前缀语义才是客户意图，全并上会白扫 100 万行。
      //   ③ 中文/字母（姓名、拼音码）：前缀分支与「中间串」分支合并成一条 UNION。
      //      这是 1.44.11 的漏数据缺陷：前缀一命中就短路，把中间串命中的人整段丢掉
      //      （实测搜「王秀」只回 1 条、应 2 条；搜 6067 只回 100 条、应 412 条）。
      const tail4 = /^\d{4}$/.test(kw);
      const numOnly = /^\d+$/.test(kw);
      // 判定结果写进这几个变量；decided=true 表示已经算好，不再走兜底
      let decided = false;
      const useUnion = (sql: string, ps: any[]) => {
        totalSql = `SELECT COUNT(*) c FROM (${sql}) t`;
        totalParams = ps;
        pageSql = `SELECT id FROM (${sql}) t ORDER BY id DESC LIMIT ? OFFSET ?`;
        pageParams = [...ps, size, (page - 1) * size];
        decided = true;
      };
      // 索引齐备 + 有命中 才用这段结果集；索引缺/查不通时返回 false 让调用方退回老写法，列表不能整页挂
      const probeUnion = async (sql: string, ps: any[]): Promise<boolean | null> => {
        try {
          const hit = await this.db.one<any>(`SELECT 1 x FROM (${sql}) t LIMIT 1`, ps);
          return !!hit;
        } catch {
          return null;
        }
      };
      const fuzzyFallback = () => {
        const fuzzy = '(name LIKE ? OR phone LIKE ? OR card_no LIKE ? OR member_no LIKE ?)';
        const fp = [`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`];
        totalSql = `SELECT COUNT(*) c FROM member WHERE ${cond} AND ${fuzzy}`;
        totalParams = [...condParams, ...fp];
        pageSql = `SELECT id FROM member WHERE ${cond} AND ${fuzzy} ORDER BY id DESC LIMIT ? OFFSET ?`;
        pageParams = [...condParams, ...fp, size, (page - 1) * size];
        decided = true;
      };

      if (tail4) {
        // ① 后四位：先只按手机尾号查（走 phone_rev 前缀索引，毫秒级，命中的人都同尾号）
        const rev = kw.split('').reverse().join('');
        const tailSql = `SELECT id FROM member WHERE ${cond} AND phone_rev LIKE ?`;
        const tailParams = [...condParams, `${rev}%`];
        const tailHit = await probeUnion(tailSql, tailParams);
        if (tailHit) useUnion(tailSql, tailParams);
        else if (tailHit === false) {
          // 尾号一条都没有：放宽到「手机中段 + 卡号/会员号/姓名前缀」。
          // 后四位语义下这三条已经覆盖客户意图，0 命中就直接判没有，不再全表扫 10 秒。
          const all = [...this.keywordPrefixBranches(kw, cond, condParams), ...this.keywordMidBranches(kw, cond, condParams)];
          const u = all.map((b) => b.sql).join(' UNION ');
          const ps = all.reduce<any[]>((acc, b) => acc.concat(b.params), []);
          const hit = await probeUnion(u, ps);
          if (hit) useUnion(u, ps);
          else if (hit === false) {
            totalSql = 'SELECT 0 c';
            totalParams = [];
            pageSql = 'SELECT id FROM member WHERE 1=0';
            pageParams = [];
            decided = true;
          }
        }
      } else if (numOnly) {
        // ② 其他数字：前缀优先（完整手机号/卡号/会员号都是从前面对），0 命中再查手机中段
        const pre = this.keywordPrefixBranches(kw, cond, condParams);
        const preSql = pre.map((b) => b.sql).join(' UNION ');
        const preParams = pre.reduce<any[]>((acc, b) => acc.concat(b.params), []);
        const preHit = await probeUnion(preSql, preParams);
        if (preHit) useUnion(preSql, preParams);
        else if (preHit === false) {
          const mid = this.keywordMidBranches(kw, cond, condParams);
          const midSql = mid.map((b) => b.sql).join(' UNION ');
          const midParams = mid.reduce<any[]>((acc, b) => acc.concat(b.params), []);
          const midHit = midSql ? await probeUnion(midSql, midParams) : false;
          if (midHit) useUnion(midSql, midParams);
        }
      } else if (/^[\u4e00-\u9fff]$/.test(kw)) {
        // ③-a 单字中文（1.46.1）：一个汉字只可能出现在姓名里——手机号、卡号、会员号不会有中文，
        // 所以只查 name 一个字段就够，不用再陪三个字段扫全表（以前单字 0 命中会落到全表 LIKE，实测 10 秒）。
        // 这里走 name 的索引扫描；0 命中就是真没有（中文不可能在别的字段里），可以判死不再兜底。
        const oneSql = `SELECT id FROM member WHERE ${cond} AND name LIKE ?`;
        const oneParams = [...condParams, `%${kw}%`];
        const oneHit = await probeUnion(oneSql, oneParams);
        if (oneHit) useUnion(oneSql, oneParams);
        else if (oneHit === false) {
          totalSql = 'SELECT 0 c';
          totalParams = [];
          pageSql = 'SELECT id FROM member WHERE 1=0';
          pageParams = [];
          decided = true;
        }
      } else {
        // ③ 中文/字母：前缀 ∪ 中间串，合并去重，一个都不许漏
        const all = [...this.keywordPrefixBranches(kw, cond, condParams), ...this.keywordMidBranches(kw, cond, condParams)];
        const u = all.map((b) => b.sql).join(' UNION ');
        const ps = all.reduce<any[]>((acc, b) => acc.concat(b.params), []);
        const hit = await probeUnion(u, ps);
        if (hit) useUnion(u, ps);
        else if (hit === false && this.ngramTrusted(kw)) {
          // 中文姓名已由全文索引覆盖、卡号/会员号不会有中文 → 0 命中可以判死，省掉 10 秒全表扫
          totalSql = 'SELECT 0 c';
          totalParams = [];
          pageSql = 'SELECT id FROM member WHERE 1=0';
          pageParams = [];
          decided = true;
        }
      }
      // 还有没定下来的（索引缺、字母串 0 命中、5 位以上尾号等）：退回老模糊，保证以前能搜的现在还能搜
      if (!decided) fuzzyFallback();
    }

    // 总数：纯列表用强制索引那条（冷态 251~740ms）；万一因缺索引报错就退回不带强制的同条件 COUNT
    const totalRow = await this.db.one<any>(totalSql, totalParams).catch((e: any) => {
      if (!totalFallbackSql) throw e;
      return this.db.one<any>(totalFallbackSql, totalFallbackParams);
    });
    const total = Number(totalRow?.c || 0);
    // 先只取这一页的 id（无关键词时顺着 idx_member_del_id 倒序取 20 个），再按 id 回表取整行 + 门店名。
    // 老写法 SELECT m.* ... ORDER BY m.id DESC LIMIT 会把 100 万行拉出来 filesort，实测 17~30 秒。
    const idRows = await this.db.query<any[]>(pageSql, pageParams);
    const ids = idRows.map((r) => Number(r.id)).filter((n) => n > 0);
    const rows = ids.length
      ? await this.db.query<any[]>(
        `SELECT m.*, s.name store_name FROM member m LEFT JOIN store s ON s.id=m.store_id
          WHERE m.id IN (${ids.map(() => '?').join(',')}) ORDER BY m.id DESC`,
        ids,
      )
      : [];
    // 会员列要显示「在太米 / 鲸有米有没有账」的徽标，先把这一页的通道标记打上
    await this.markTaimiChannels(rows);
    // 各渠道最近一次同步到的积分/余额（v1.13.2 多通道快照），列表行按渠道逐个显示
    await this.markChannelSnaps(rows);
    return { records: rows.map((r) => this.vo(r)), total, page, size };
  }

  /** 给一页会员挂上各渠道的快照（太米、鲸有米各一条，没有就是空数组） */
  private async markChannelSnaps(rows: any[]) {
    if (!rows.length) return;
    const mp = await this.loadChannelSnaps(rows.map((r) => Number(r.id)));
    for (const r of rows) r.channel_snaps = mp.get(Number(r.id)) || [];
  }

  /**
   * 给一页会员打上「在哪些积分通道有账」的标记（2026-12-24）
   * 判定两条来源并集：① taimi_point_log 里有这个会员卡的扣减/退回行（按付款方式认通道）；
   * ② 会员档案的注册来源就是那家通道自动建的。前端据此在会员列显示太米 / 鲸有米徽标。
   */
  private async markTaimiChannels(rows: any[]) {
    if (!rows.length) return;
    const ids = rows.map((r) => Number(r.id)).filter((n) => n > 0);
    const byId = new Map<number, Set<string>>();
    if (ids.length) {
      const marks = await this.db.query<any[]>(
        `SELECT l.member_card_id mid, pm.code code FROM taimi_point_log l
           JOIN payment_method pm ON pm.id=l.payment_id
          WHERE l.member_card_id IN (${ids.map(() => '?').join(',')})
          GROUP BY l.member_card_id, pm.code`,
        ids,
      );
      for (const m of marks) {
        const code = String(m.code || '').toUpperCase();
        if (code !== 'TAIMI' && code !== 'JINGYOUMI') continue;
        const key = Number(m.mid);
        if (!byId.has(key)) byId.set(key, new Set());
        byId.get(key)!.add(code);
      }
    }
    for (const r of rows) {
      const set = byId.get(Number(r.id)) || new Set<string>();
      // 档案注册来源也认：太米/鲸有米自动建档时就是按通道名写的
      const src = String(r.register_source || '').trim();
      if (src.includes('太米')) set.add('TAIMI');
      if (src.includes('鲸有米')) set.add('JINGYOUMI');
      // 固定顺序：太米在前、鲸有米在后，两家都有就两个徽标
      r.taimi_channels = ['TAIMI', 'JINGYOUMI'].filter((c) => set.has(c));
    }
  }

  /**
   * 关键词「前缀命中」的各个分支（会员列表搜索用）。
   *
   * 为什么拆成 UNION 分支：一个 `OR` 跨四个字段时 MySQL 常放弃索引直接全表扫
   * （100 万会员实测 7.7 秒）。拆开后每个分支各自走自己字段的索引范围扫，
   * 再把少量 id 合并；代价只跟「命中条数」有关，跟表有多大无关。
   *   phone     → idx_phone
   *   card_no   → idx_card_no
   *   member_no → uk_member_no
   *   name      → idx_member_del_name（is_deleted 打头的复合索引）
   *   尾号      → idx_member_phone_rev（phone_rev 倒序生成列，顾客报后四位时用）
   *
   * 两个细节：
   * ① 手机号/卡号/会员号只有 ≥3 位才参与前缀：输一个「1」会让 phone 命中近全表，反而更慢；
   *    姓名不限长度（中文一个字就是「按姓查」）。
   * ② 用户输入里的 % 和 _ 要转义成普通字符，否则等于让他手写通配符。
   */
  private keywordPrefixBranches(kw: string, cond: string, condParams: any[]): Array<{ sql: string; params: any[] }> {
    const esc = kw.replace(/[\\%_]/g, (s) => `\\${s}`);
    const like = `${esc}%`;
    const fields: string[] = [];
    if (kw.length >= 3) fields.push('phone', 'card_no', 'member_no');
    // 姓名分支始终带上：有些老档姓名栏里存的是编号，数字关键词也要能按姓名开头搜到
    fields.push('name');
    const out = fields.map((f) => ({
      sql: `SELECT id FROM member WHERE ${cond} AND ${f} LIKE ?`,
      params: [...condParams, like],
    }));
    // 手机号尾号：顾客只报「后四位」时正序索引用不上，走倒序生成列 phone_rev 的前缀索引。
    // 至少要 4 位，太短的尾号会命中太多人。
    if (/^\d{4,}$/.test(kw)) {
      out.push({
        sql: `SELECT id FROM member WHERE ${cond} AND phone_rev LIKE ?`,
        params: [...condParams, `${kw.split('').reverse().join('')}%`],
      });
    }
    return out;
  }

  /**
   * 关键词「中间串」的快速检索分支（1.44.11，2026-12-29 百万会员实测选型）。
   *
   * 按关键词形态分两条路，都是实测下来这一形态里最快的写法：
   *   ① 含中文 → 全文索引 MATCH(name) 短语检索（ngram 分词器按两字切词，短语语义==LIKE '%kw%'）
   *      实测 23~92ms，老写法 10704ms；
   *   ② 纯数字≥4 位 → 覆盖索引 (is_deleted,phone) 纯索引扫 + LIKE
   *      实测 420~960ms，老写法 10231ms。
   *      这里刻意不用手机全文索引：11 位定长数字里中间四位分片太常见，短语校验要逐行回表，
   *      实测反而 9.7 秒（比老写法还慢一点点），别再加 ft_member_phone。
   * 会员号/卡片号的中段检索两条路都不管（收益低），仍由 list() 里的老 LIKE 兜底。
   *
   * 三个坑：
   * ① ngram 分词器按 ngram_token_size=2 切词，关键词少于 2 个字切不出词、查不到，
   *    这种情况直接返回空分支，别让调用方以为「查过了没有」；
   * ② 短语检索用双引号包住关键词，关键词里自带的引号/反斜杠/布尔符号要先抹掉，否则整条 SQL 语法错；
   * ③ 手机那条要给 FORCE INDEX 写死索引名，索引没建出来会直接报错（调用方会 catch 后回退老写法）。
   */
  private keywordMidBranches(kw: string, cond: string, condParams: any[]): Array<{ sql: string; params: any[] }> {
    const out: Array<{ sql: string; params: any[] }> = [];
    // 少于两个字：ngram 切不出词，交给老的 LIKE 兜底
    if (kw.length < 2) return out;
    if (/[\u4e00-\u9fff]/.test(kw)) {
      // 会把 BOOLEAN 语法搞坏的字符直接抹成空格（中文关键词正常不会出现）
      const phrase = kw.replace(/["\\@()~*+\-<>]/g, ' ');
      out.push({
        sql: `SELECT id FROM member WHERE ${cond} AND MATCH(name) AGAINST(? IN BOOLEAN MODE)`,
        params: [...condParams, `"${phrase}"`],
      });
      return out;
    }
    if (/^\d{4,}$/.test(kw)) {
      out.push({
        sql: `SELECT id FROM member FORCE INDEX (idx_member_del_phone) WHERE ${cond} AND phone LIKE ?`,
        params: [...condParams, `%${kw}%`],
      });
    }
    return out;
  }

  /**
   * 能否完全信任全文检索的结果（搜不到就当真的没有，不再全表兜底）。
   *
   * 判据：中文、≥2 字、不含空白。这种关键词下 ngram 短语检索与 LIKE '%kw%' 的结果集一致
   * （2026-12-29 用 100 万会员对拍过），所以 0 命中可以直接返回 0，省掉 10 秒全表扫。
   * 纯数字不在此列：卡片号/会员号的中段还要靠老写法找，不能提前判死。
   */
  private ngramTrusted(kw: string): boolean {
    return /[\u4e00-\u9fff]/.test(kw) && kw.length >= 2 && !/\s/.test(kw);
  }

  async identify(keyword: string) {
    const storeId = currentStoreId();
    // P1：会员识别按门店隔离，避免本店收银员认出别店会员并给别店会员充值；
    // 总部（storeId=0）不限定门店，否则总部开卡的会员谁也别想识别出来。
    const m = await this.db.one<any>(
      storeId > 0
        ? `SELECT * FROM member WHERE is_deleted=0 AND (phone=? OR card_no=?)
             AND (store_id=? OR store_id=0) LIMIT 1`
        : 'SELECT * FROM member WHERE is_deleted=0 AND (phone=? OR card_no=?) LIMIT 1',
      storeId > 0 ? [keyword, keyword, storeId] : [keyword, keyword],
    );
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员未建档');
    return await this.voWithPolicy(m);
  }

  /**
   * 门店可见口径：总部（0）看全部会员，门店看「本店开卡 + 全公司共享(store_id=0)」。
   * 与 list() 保持同一口径——以前 detail/update 写成 (store_id=? OR store_id=0)，
   * 总部账号 currentStoreId()=0 时条件退化成 store_id=0，总部开卡的会员永远查不到，
   * 手机端会员详情、编辑、充值都会报「会员不存在」。
   */
  private memberVisibleWhere(storeId: number): { sql: string; params: any[] } {
    return storeId > 0
      ? { sql: ' AND (store_id=? OR store_id=0)', params: [storeId] }
      : { sql: '', params: [] };
  }

  async detail(id: number) {
    const storeId = currentStoreId();
    const vis = this.memberVisibleWhere(storeId);
    const m = await this.db.one<any>(
      `SELECT * FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params],
    );
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    const base = await this.voWithPolicy(m);
    return { ...base, externals: await this.loadExternals(id) };
  }

  /**
   * 会员档案「同步太米」：按该会员手机号去太米平台拉一次积分/余额，落库做快照。
   * 只在列表行上手动点一次、只影响这一个会员；不碰本地余额与本地积分（两套账）。
   * 失败也要落库（status=2 + 原因），列表上才能显示「上次失败」而不是静默。
   */
  async syncTaimi(id: number) {
    const storeId = currentStoreId();
    const vis = this.memberVisibleWhere(storeId);
    const m = await this.db.one<any>(
      `SELECT id, name, phone FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params],
    );
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    const phone = String(m.phone || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      const msg = '该会员没有合法手机号，无法同步太米';
      await this.db.execute(
        'UPDATE member SET taimi_sync_status=2, taimi_sync_msg=?, taimi_synced_at=NOW() WHERE id=?',
        [msg, id],
      );
      throw new BizException(Code.PARAM_ERROR, msg);
    }
    let data: any;
    try {
      data = await this.taimi.queryMember(phone, storeId, 'TAIMI');
    } catch (e: any) {
      const msg = String(e?.message || '太米会员查询失败').slice(0, 200);
      await this.db.execute(
        'UPDATE member SET taimi_sync_status=2, taimi_sync_msg=?, taimi_synced_at=NOW() WHERE id=?',
        [msg, id],
      );
      await this.saveSnap(id, 'TAIMI', { status: 2, msg });
      throw new BizException(Code.PARAM_ERROR, msg);
    }
    const points = Math.floor(Number(data.points) || 0);
    const balance = Number(data.balance || 0);
    await this.db.execute(
      `UPDATE member SET taimi_points=?, taimi_balance=?, taimi_sync_status=1,
              taimi_sync_msg='', taimi_synced_at=NOW() WHERE id=?`,
      [points, balance.toFixed(2), id],
    );
    await this.saveSnap(id, 'TAIMI', {
      status: 1, points, balance, extMemberId: data.memberId, extName: data.name,
    });
    return {
      id, phone,
      taimiMemberId: data.memberId, taimiName: data.name,
      points, balance, ratio: data.ratio, yuanAvailable: data.yuanAvailable,
      syncedAt: dt2(new Date()),
    };
  }

  /**
   * 会员档案「同步第三方」（2026-12-24，v1.13.2）
   *
   * 以前按钮只认太米一家。鲸有米是 OEM 太米，同一个会员可能两家都有账，
   * 这时要按手机号把两家的积分/余额都拉一遍，每家各存一行快照（member_channel_snapshot），
   * 列表行就能同时显示「太米 120 分 / 鲸有米 80 分」。
   *
   * 「同步哪些渠道」不看会员档案填了谁，直接把本店已启用的太米族通道（太米、鲸有米）
   * 全试一遍 —— 谁有账就显示谁。没启用的通道直接跳过，不写失败。
   * 对方查无此人（这手机号没在那家开卡）当「不在这家」，落 status=0 不显示红字；
   * 网络/登录失效这类真错误才落 status=2 并在列表标红。
   *
   * 各家互不影响，也不动本地余额/本地积分（两套账）。
   */
  async syncThirdParty(id: number) {
    const storeId = currentStoreId();
    const vis = this.memberVisibleWhere(storeId);
    const m = await this.db.one<any>(
      `SELECT id, name, phone FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params],
    );
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    const phone = String(m.phone || '').trim();
    const allCodes = TAIMI_FAMILY.map((f) => f.code);
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      const msg = '该会员没有合法手机号，无法同步第三方积分';
      for (const c of allCodes) await this.saveSnap(id, c, { status: 2, msg });
      await this.db.execute(
        'UPDATE member SET taimi_sync_status=2, taimi_sync_msg=?, taimi_synced_at=NOW() WHERE id=?',
        [msg, id],
      );
      throw new BizException(Code.PARAM_ERROR, msg);
    }
    const results: any[] = [];
    for (const ch of TAIMI_FAMILY) {
      const code = ch.code;
      let cfg: any = null;
      try { cfg = await this.taimi.config(storeId, code); } catch { cfg = null; }
      if (cfg && !cfg.enabled) {
        results.push({ code, name: ch.name, ok: false, skipped: true, msg: `${ch.name}通道未启用，已跳过` });
        continue;
      }
      try {
        const data = await this.taimi.queryMember(phone, storeId, code);
        const points = Math.floor(Number(data.points) || 0);
        const balance = Number(data.balance || 0);
        await this.saveSnap(id, code, {
          status: 1, points, balance, extMemberId: data.memberId, extName: data.name,
        });
        // 太米是主通道：老字段继续回写，收银台/其它页面读 taimi_* 的还拿得到值
        if (code === 'TAIMI') {
          await this.db.execute(
            `UPDATE member SET taimi_points=?, taimi_balance=?, taimi_sync_status=1,
                    taimi_sync_msg='', taimi_synced_at=NOW() WHERE id=?`,
            [points, balance.toFixed(2), id],
          );
        }
        results.push({
          code, name: ch.name, ok: true, points, balance,
          extMemberId: data.memberId, extName: data.name,
          ratio: data.ratio, yuanAvailable: data.yuanAvailable,
        });
      } catch (e: any) {
        const raw = String(e?.message || `${ch.name}会员查询失败`);
        // 查无此人 = 这个会员没在那家开卡，不是错误：不标红、不弹失败
        if (/未查询到|查询不到|不存在|没有找到|查无/.test(raw)) {
          const note = `该手机号未在${ch.name}开卡`;
          await this.saveSnap(id, code, { status: 0, msg: note });
          results.push({ code, name: ch.name, ok: false, skipped: true, noMember: true, msg: note });
          continue;
        }
        const msg = raw.slice(0, 200);
        await this.saveSnap(id, code, { status: 2, msg });
        if (code === 'TAIMI') {
          await this.db.execute(
            'UPDATE member SET taimi_sync_status=2, taimi_sync_msg=?, taimi_synced_at=NOW() WHERE id=?',
            [msg, id],
          );
        }
        results.push({ code, name: ch.name, ok: false, msg });
      }
    }
    return {
      id, phone, results,
      syncedAt: dt2(new Date()),
      snaps: await this.loadChannelSnaps([id]).then((mp) => mp.get(id) || []),
    };
  }

  /** 写一家渠道的快照：失败只更新状态与原因，不冲掉上次拉到的积分/余额 */
  private async saveSnap(
    memberId: number, code: string,
    d: { status: number; points?: number; balance?: number; extMemberId?: string; extName?: string; msg?: string },
  ) {
    try {
      await this.db.execute(
        `INSERT INTO member_channel_snapshot
           (member_id, channel_code, ext_member_id, ext_name, points, balance, sync_status, sync_msg, synced_at)
         VALUES (?,?,?,?,?,?,?,?,NOW())
         ON DUPLICATE KEY UPDATE
           ext_member_id = IF(VALUES(sync_status)=1, VALUES(ext_member_id), ext_member_id),
           ext_name      = IF(VALUES(sync_status)=1, VALUES(ext_name), ext_name),
           points        = IF(VALUES(sync_status)=1, VALUES(points), points),
           balance       = IF(VALUES(sync_status)=1, VALUES(balance), balance),
           sync_status   = VALUES(sync_status),
           sync_msg      = VALUES(sync_msg),
           synced_at     = NOW()`,
        [
          memberId, code, d.extMemberId || null, d.extName || null,
          Math.max(0, Math.floor(Number(d.points) || 0)), Number(d.balance || 0).toFixed(2),
          d.status, d.status === 1 ? '' : String(d.msg || '').slice(0, 200),
        ],
      );
    } catch {
      // 快照表没建（旧库没跑升级脚本）不应影响主流程，太米老字段照常写
    }
  }

  /** 一页会员批量取快照，按会员 id 分组（避免每行一次查询） */
  private async loadChannelSnaps(ids: number[]): Promise<Map<number, any[]>> {
    const mp = new Map<number, any[]>();
    const clean = ids.map((n) => Number(n)).filter((n) => n > 0);
    if (!clean.length) return mp;
    const rows = await this.db.query<any[]>(
      `SELECT * FROM member_channel_snapshot
        WHERE member_id IN (${clean.map(() => '?').join(',')})`, clean,
    ).catch(() => []);
    const order = TAIMI_FAMILY.map((f) => f.code);
    for (const r of rows) {
      const k = Number(r.member_id);
      if (!mp.has(k)) mp.set(k, []);
      mp.get(k)!.push(this.snapVo(r));
    }
    for (const [k, arr] of mp) {
      arr.sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));
      mp.set(k, arr);
    }
    return mp;
  }

  private snapVo(r: any) {
    const code = String(r.channel_code || '').toUpperCase();
    const ch = channelByCode(code);
    return {
      code: ch?.code || code,
      name: ch?.name || code,
      logo: ch?.logo || '',
      extMemberId: r.ext_member_id || null,
      extName: r.ext_name || null,
      points: Number(r.points) || 0,
      balance: Number(r.balance) || 0,
      status: Number(r.sync_status) || 0,
      msg: r.sync_msg || '',
      syncedAt: dt2(r.synced_at),
    };
  }

  /**
   * 新增会员。
   * sourceHint：注册来源自动记录的口径（后台新增=门店开卡、收银台开卡=收银台开卡、导入=批量导入），
   * 前端不再让收银员手选「注册来源」；显式传入的 registerSource 仍然优先。
   */
  async create(data: any, sourceHint?: string) {
    const storeId = currentStoreId();
    // 会员号按初始化设置里的规则发号（默认纯数字顺序号，可改随机）
    let memberNo = String(data?.memberNo ?? '').trim();
    if (!memberNo) {
      const codeCfg = await this.codes.settings();
      if (codeCfg.member.auto) memberNo = await this.codes.next('member_no', { storeId });
    }
    if (!memberNo) memberNo = `M${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
    const settings = await this.fieldSettings();
    const payload = await this.normalizeProfile(data, settings);
    this.assertRequired(payload, settings.requiredFields);
    await this.assertPhoneUnique(payload.phone, 0);
    // 注册来源：优先用显式传入值，否则按建档入口自动记录，不再留「未记录」
    const registerSource = String(payload.register_source || '').trim()
      || String(sourceHint || '').trim() || '门店开卡';
    const id = await this.db.insert('member', {
      store_id: storeId,
      member_no: memberNo,
      ...payload,
      register_source: registerSource,
      level_id: data.levelId ?? null,
      // 余额与积分只能通过充值/消费流水产生，不接受前端直接写入
      balance: 0,
      points: 0,
      total_consumption: 0,
      consumption_count: 0,
      // 自定义字段值：按会员的定义校验必填/类型后存 ext_json
      ext_json: await this.custom.extForSave('member', data?.ext),
      status: payload.status ?? 1,
    });
    // 建会员同时开顾客端登录账号：初始密码 123456，首次登录强制改密（老板定的规则）
    await ensureMemberAccount(this.db, id);
    // 第三方会员名（美团/抖音/太米/鲸有米…）：一个会员可挂多家
    await this.saveExternals(id, data?.externals);
    // 开卡留痕：谁、在哪家店、给谁开了卡 —— 日志中心「会员 / 储值」里可查
    await this.opLog.write({
      module: MEMBER_LOG_MODULE,
      operation: `新增会员 ${payload.name || ''}（${memberNo}）`,
      params: { memberId: id, memberNo, name: payload.name, phone: payload.phone, registerSource },
      result: '开卡成功',
    });
    return this.detail(id);
  }

  /** 编辑会员档案：只改资料字段，余额/积分/累计消费不在这里动 */
  async update(id: number, data: any) {
    const storeId = currentStoreId();
    const vis = this.memberVisibleWhere(storeId);
    const m = await this.db.one<any>(
      `SELECT * FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params],
    );
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    const settings = await this.fieldSettings();
    const payload = await this.normalizeProfile(data, settings, m);
    // 注册来源由系统自动记录：编辑时不允许被改成空（历史空值顺手补成门店开卡）
    payload.register_source = String(payload.register_source || '').trim()
      || String(m.register_source || '').trim() || '门店开卡';
    this.assertRequired(payload, settings.requiredFields);
    await this.assertPhoneUnique(payload.phone, id);
    // 自定义字段值：传了 ext 就按定义校验；没传则保留库里原值（老页面/批量工具不会清空客户数据）
    const extJson = await this.custom.extForSave('member', data?.ext, m.ext_json);
    await this.db.execute(
      `UPDATE member SET name=?, avatar=?, phone=?, card_no=?, orig_card_no=?, card_type=?, member_category_id=?,
         register_source=?, join_date=?, expire_date=?, issue_date=?, issue_org=?, deposit=?, remark=?,
         wechat_nick=?, lunar_birthday=?, birthday=?, id_card=?, email=?, tel=?, gender=?, status=?, ext_json=? WHERE id=?`,
      [
        payload.name, payload.avatar, payload.phone, payload.card_no, payload.orig_card_no, payload.card_type,
        payload.member_category_id, payload.register_source, payload.join_date, payload.expire_date,
        payload.issue_date, payload.issue_org, payload.deposit, payload.remark, payload.wechat_nick,
        payload.lunar_birthday, payload.birthday, payload.id_card, payload.email, payload.tel, payload.gender,
        payload.status, extJson, id,
      ],
    );
    // 第三方会员名（美团/抖音/太米/鲸有米…）一并落库
    await this.saveExternals(id, data?.externals);
    // 档案改动留痕：只记真正变了的字段，日志中心一眼看出改了啥
    const changes: Record<string, any> = {};
    const watch: Array<[string, any, any]> = [
      ['姓名', m.name, payload.name], ['手机号', m.phone, payload.phone],
      ['卡号', m.card_no, payload.card_no], ['会员类别', m.member_category_id, payload.member_category_id],
      ['卡状态', m.status, payload.status], ['注册来源', m.register_source, payload.register_source],
      // P2-3：押金/工本费属于资产字段，以前改了不留痕 —— 一并进变更日志，谁改的、改了多少可追
      ['押金/工本费', m.deposit, payload.deposit],
      ['备注', m.remark, payload.remark],
    ];
    watch.forEach(([label, before, after]) => {
      if (String(before ?? '') !== String(after ?? '')) changes[label] = `${before ?? '-'} → ${after ?? '-'}`;
    });
    await this.opLog.write({
      module: MEMBER_LOG_MODULE,
      operation: `编辑会员档案 ${payload.name || m.name || ''}（${m.member_no ?? id}）`,
      params: Object.keys(changes).length ? changes : { memberId: id, note: '未改变关键字段' },
      result: Object.keys(changes).length ? '已保存' : '已保存（无字段变化）',
    });
    return this.detail(id);
  }

  /**
   * 删除会员（软删除，档案不再出现在会员列表与收银台识别结果里）。
   * 有储值余额一律拒绝——那是顾客的钱，必须先退款或调整清零；
   * 积分、消费记录、券、次卡属于历史账，保留不删。
   */
  async remove(id: number) {
    const storeId = currentStoreId();
    const vis = this.memberVisibleWhere(storeId);
    const m = await this.db.one<any>(
      `SELECT * FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params],
    );
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    const balance = Number(m.balance ?? 0);
    if (balance > 0.0001) {
      // 拒绝也要留痕：删不掉的会员，日志里能看到谁试过、为什么被拦
      await this.opLog.write({
        module: MEMBER_LOG_MODULE,
        operation: `删除会员被拒 ${m.name || ''}（${m.member_no ?? id}）`,
        params: { memberId: id, balance: balance.toFixed(2) },
        result: `还有储值余额 ${balance.toFixed(2)} 元，未删除`,
        success: false,
      });
      throw new BizException(Code.PARAM_ERROR, `该会员还有储值余额 ${balance.toFixed(2)} 元，请先退款清零再删除`);
    }
    await this.db.execute('UPDATE member SET is_deleted=1, status=0, updated_at=NOW() WHERE id=?', [id]);
    // 顾客端登录账号一并注销，避免删了会员手机上还能登进去查余额
    try { await this.db.execute('DELETE FROM member_account WHERE member_id=?', [id]); } catch { /* 老库无该表时忽略 */ }
    // 删会员是危险动作，必须留痕：谁删的、删的是谁、原始手机号/卡号/余额
    await this.opLog.write({
      module: MEMBER_LOG_MODULE,
      operation: `删除会员 ${m.name || ''}（${m.member_no ?? id}）`,
      params: {
        memberId: id, memberNo: m.member_no, name: m.name, phone: m.phone,
        cardNo: m.card_no, balance: money2(m.balance), points: Number(m.points ?? 0),
      },
      result: '已删除（软删除，档案不再显示）',
    });
    return { id, deleted: true };
  }

  /** 会员设置：必填字段 / 卡号自动生成 / 默认会员类别 */
  async fieldSettings() {
    const rows = await this.db.query<any[]>(
      `SELECT config_key, config_value FROM sys_config
        WHERE store_id=0 AND config_key IN ('member_required_fields','member_card_no_auto','member_default_category_id')`,
    );
    const map: Record<string, string> = {};
    rows.forEach((r) => { map[r.config_key] = r.config_value; });
    const required = String(map.member_required_fields ?? 'name,phone,memberCategoryId')
      .split(',').map((s) => s.trim()).filter(Boolean);
    // 会员类别是硬性必填：老配置里没勾也补上，避免升级后还能建出「无分类」会员
    if (!required.includes('memberCategoryId')) required.push('memberCategoryId');
    return {
      requiredFields: required,
      cardNoAuto: String(map.member_card_no_auto ?? '1') === '1',
      defaultCategoryId: Number(map.member_default_category_id ?? 0) || 0,
      externalChannels: MEMBER_EXTERNAL_CHANNELS,
    };
  }

  async saveFieldSettings(body: any) {
    const required = Array.isArray(body?.requiredFields)
      ? body.requiredFields.filter((k: any) => MEMBER_REQUIRED_FIELDS.some((f) => f.key === k))
      : [];
    const cardNoAuto = body?.cardNoAuto === false || body?.cardNoAuto === 0 ? '0' : '1';
    const defaultCategoryId = String(Number(body?.defaultCategoryId) || 0);
    await this.upsertConfig('member_required_fields', required.join(','));
    await this.upsertConfig('member_card_no_auto', cardNoAuto);
    await this.upsertConfig('member_default_category_id', defaultCategoryId);
    return this.fieldSettings();
  }

  private async upsertConfig(key: string, value: string) {
    const row = await this.db.one<any>(
      'SELECT id FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [key],
    );
    if (row) {
      await this.db.execute('UPDATE sys_config SET config_value=? WHERE id=?', [value, row.id]);
    } else {
      await this.db.insert('sys_config', { store_id: 0, config_key: key, config_value: value });
    }
  }

  /** 前端字段 → 表字段，统一做空值/日期/金额清洗 */
  private async normalizeProfile(data: any, settings: any, old?: any) {
    const pick = (camel: string, col: string) => {
      const v = data?.[camel];
      if (v === undefined) return old ? old[col] : null;
      return v === '' ? null : v;
    };
    const str = (v: any) => (v === null || v === undefined ? null : String(v).trim() || null);
    const dateStr = (v: any) => {
      const s = str(v);
      if (!s) return null;
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
    };
    let cardNo = str(pick('cardNo', 'card_no'));
    if (!cardNo && settings.cardNoAuto) cardNo = await this.genCardNo();
    const depositRaw = pick('deposit', 'deposit');
    const deposit = depositRaw === null || depositRaw === undefined || depositRaw === ''
      ? new Decimal(0) : new Decimal(Number(depositRaw) || 0);
    let categoryId: number | null;
    const rawCat = data?.memberCategoryId;
    if (rawCat === undefined && old) {
      categoryId = old.member_category_id ?? null;
    } else if (rawCat === undefined || rawCat === null || rawCat === '' || Number(rawCat) === 0) {
      // 没选类别：优先会员设置里的默认类别，没配就用「第一个启用的分类」
      // 会员分类是必填项，建档不能留空档
      categoryId = settings.defaultCategoryId
        ? await this.checkCategory(settings.defaultCategoryId)
        : await this.firstCategoryId();
    } else {
      categoryId = await this.checkCategory(rawCat);
    }
    const genderRaw = pick('gender', 'gender');
    const cardTypeRaw = pick('cardType', 'card_type');
    const statusRaw = pick('status', 'status');
    return {
      name: str(pick('name', 'name')) ?? '',
      avatar: str(pick('avatar', 'avatar')),
      phone: str(pick('phone', 'phone')) || null,
      card_no: cardNo,
      orig_card_no: str(pick('origCardNo', 'orig_card_no')),
      card_type: cardTypeRaw === null ? (old?.card_type ?? 1) : Number(cardTypeRaw),
      member_category_id: categoryId,
      register_source: str(pick('registerSource', 'register_source')),
      join_date: dateStr(pick('joinDate', 'join_date')),
      expire_date: dateStr(pick('expireDate', 'expire_date')),
      issue_date: dateStr(pick('issueDate', 'issue_date')),
      issue_org: str(pick('issueOrg', 'issue_org')),
      deposit: deposit.toFixed(2),
      remark: str(pick('remark', 'remark')),
      wechat_nick: str(pick('wechatNick', 'wechat_nick')),
      lunar_birthday: str(pick('lunarBirthday', 'lunar_birthday')),
      birthday: dateStr(pick('birthday', 'birthday')),
      id_card: str(pick('idCard', 'id_card')),
      email: str(pick('email', 'email')),
      tel: str(pick('tel', 'tel')),
      gender: genderRaw === null || genderRaw === '' ? null : Number(genderRaw),
      status: statusRaw === null || statusRaw === '' ? 1 : Number(statusRaw),
    };
  }

  /** 必填字段校验：按会员设置里勾选的字段逐项检查（储值卡有卡号时不强制手机号） */
  private assertRequired(payload: any, requiredKeys: string[]) {
    if (!requiredKeys.length) return;
    const byCard = !!String(payload?.card_no ?? '').trim();
    const missing: string[] = [];
    requiredKeys.forEach((key) => {
      const def = MEMBER_REQUIRED_FIELDS.find((f) => f.key === key);
      if (!def) return;
      if (key === 'phone' && byCard) return;
      const v = payload?.[def.col];
      if (v === null || v === undefined || v === '' || v === 0) missing.push(def.label);
    });
    if (missing.length) {
      throw new BizException(Code.PARAM_ERROR, `请填写${missing.join('、')}`);
    }
  }

  /** 手机号唯一：非空时必须全局唯一（储值卡等允许不登记手机号） */
  private async assertPhoneUnique(phone: string | null | undefined, excludeId: number) {
    const p = String(phone ?? '').trim();
    if (!p) return;
    const dup = await this.db.one<any>(
      'SELECT id,name FROM member WHERE phone=? AND is_deleted=0 AND id<>? LIMIT 1', [p, excludeId],
    );
    if (dup) throw new BizException(Code.PARAM_ERROR, `手机号 ${p} 已被会员「${dup.name}」使用，手机号不能重复`);
  }

  /** 卡号留空自动生成：12 位纯数字，冲突重试 */
  private async genCardNo() {
    for (let i = 0; i < 8; i += 1) {
      const d = new Date();
      const head = `${d.getFullYear() % 100}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      const tail = String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
      const no = `${head}${tail}`;
      const dup = await this.db.one<any>('SELECT id FROM member WHERE card_no=? LIMIT 1', [no]);
      if (!dup) return no;
    }
    return String(Date.now()).slice(-12);
  }

  /** 会员类别存在性校验：传空表示暂不归类 */
  private async checkCategory(id: any) {
    const cid = Number(id) || 0;
    if (!cid) return null;
    const row = await this.db.one<any>('SELECT id FROM member_category WHERE id=? AND is_deleted=0', [cid]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '会员类别不存在');
    return cid;
  }

  /** 第一个启用的会员分类：分类是必填项，没配默认分类时拿它兜底，绝不建档成「无分类」 */
  private async firstCategoryId(): Promise<number | null> {
    const row = await this.db.one<any>(
      'SELECT id FROM member_category WHERE is_deleted=0 AND status=1 ORDER BY sort ASC, id ASC LIMIT 1',
    ).catch(() => null);
    return row ? Number(row.id) : null;
  }

  /**
   * 保存第三方会员名（美团 / 抖音 / 太米 / 鲸有米 …）。
   * 一家会员在同一渠道只会有一条（唯一键 member_id+channel_code），
   * 传进来的列表就是最终状态：没出现的渠道即删除，避免残留旧账号。
   */
  private async saveExternals(memberId: number, list: any) {
    if (!Array.isArray(list)) return;
    const keep: string[] = [];
    for (const raw of list) {
      const code = String(raw?.channelCode || '').trim().toUpperCase();
      if (!code) continue;
      const name = String(raw?.channelName || '').trim()
        || (MEMBER_EXTERNAL_CHANNELS.find((c) => c.code === code)?.name || code);
      const externalName = String(raw?.externalName || '').trim().slice(0, 100);
      const externalNo = String(raw?.externalNo || '').trim().slice(0, 100) || null;
      if (!externalName && !externalNo) continue;
      keep.push(code);
      const exist = await this.db.one<any>(
        'SELECT id FROM member_external_account WHERE member_id=? AND channel_code=? LIMIT 1',
        [memberId, code],
      );
      if (exist) {
        await this.db.execute(
          `UPDATE member_external_account SET channel_name=?, external_name=?, external_no=?,
                 remark=?, is_deleted=0 WHERE id=?`,
          [name, externalName, externalNo, String(raw?.remark || '').slice(0, 200) || null, exist.id],
        );
      } else {
        await this.db.insert('member_external_account', {
          member_id: memberId, channel_code: code, channel_name: name,
          external_name: externalName, external_no: externalNo,
          remark: String(raw?.remark || '').slice(0, 200) || null,
        });
      }
    }
    // 列表里没留的渠道：软删除，历史仍在但不再显示
    const holes = keep.length ? keep.map(() => '?').join(',') : null;
    await this.db.execute(
      `UPDATE member_external_account SET is_deleted=1 WHERE member_id=?${holes ? ` AND channel_code NOT IN (${holes})` : ''}`,
      holes ? [memberId, ...keep] : [memberId],
    );
  }

  /** 会员的第三方平台账号 */
  private async loadExternals(memberId: number) {
    const rows = await this.db.query<any[]>(
      `SELECT channel_code, channel_name, external_name, external_no, remark, updated_at
         FROM member_external_account WHERE member_id=? AND is_deleted=0
        ORDER BY id ASC`,
      [memberId],
    ).catch(() => [] as any[]);
    return rows.map((r) => ({
      channelCode: r.channel_code,
      channelName: r.channel_name || (MEMBER_EXTERNAL_CHANNELS.find((c) => c.code === r.channel_code)?.name || r.channel_code),
      externalName: r.external_name || '',
      externalNo: r.external_no || '',
      remark: r.remark || '',
    }));
  }

  /** 改会员类别：老会员补归类、换权益时用 */
  async setCategory(id: number, categoryId: any) {
    const m = await this.db.one<any>('SELECT id FROM member WHERE id=? AND is_deleted=0', [id]);
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    await this.db.execute('UPDATE member SET member_category_id=? WHERE id=?', [await this.checkCategory(categoryId), id]);
    return this.detail(id);
  }

  /**
   * 充值：写账户流水 + 累加余额 + 记一张「充值收款单」。
   *
   * 为什么必须有收款单：交班/日结只统计 sales_payment 的现金，
   * 以前充值现金完全不进账，交班现金永远少于抽屉里的钱。
   * 充值收款单记收款方式与所属班次，交班时并入现金（或微信/支付宝）统计。
   */
  async recharge(
    id: number, amount: number, remark?: string,
    opts: {
      channel?: string; shiftId?: number; externalRechargeNo?: string; giftAmount?: number; giftPoints?: number;
      /** 点了充值方案的某一档：带上方案与档位，后台按档位取金额、校验有效期/门店/分类/每月次数 */
      ruleId?: number; tierId?: number;
    } = {},
  ) {
    // 带了方案档位就以档位为准：金额、赠送都从库里取，避免前端改价或多送
    const ruleIdIn = Number(opts.ruleId ?? 0) || 0;
    const tierIdIn = Number(opts.tierId ?? 0) || 0;
    let ruleRow: any = null;
    if (ruleIdIn) {
      const rule = await this.db.one<any>('SELECT * FROM member_recharge_rule WHERE id=?', [ruleIdIn]);
      if (!rule) throw new BizException(Code.PARAM_ERROR, '这个充值方案不存在或已删除');
      ruleRow = rule;
      if (Number(rule.status) !== 1) throw new BizException(Code.PARAM_ERROR, '这个充值方案已停用，不能再用它充值');
      if (!this.ruleValidNow(rule)) {
        throw new BizException(Code.PARAM_ERROR, `「${rule.name}」不在有效期内（${this.d10(rule.valid_start) || '不限'} ~ ${this.d10(rule.valid_end) || '不限'}）`);
      }
      if (tierIdIn) {
        const tier = await this.db.one<any>(
          'SELECT * FROM member_recharge_rule_tier WHERE id=? AND rule_id=?', [tierIdIn, ruleIdIn]);
        if (!tier) throw new BizException(Code.PARAM_ERROR, '这一档储值阶梯不存在或已删除');
        amount = Number(tier.recharge_amount) || 0;
        opts = { ...opts, giftAmount: Number(tier.gift_amount) || 0, giftPoints: Number(tier.gift_points) || 0 };
      }
    }
    const amt = new Decimal(amount ?? 0).toDecimalPlaces(2);
    if (!amt.isFinite() || amt.lte(0)) throw new BizException(Code.PARAM_ERROR, '充值金额必须大于 0');
    // 充值赠送：实收记 amount、赠送另记 gift_amount，进余额的是两者之和（账上分得清，顾客余额也不吃亏）
    const gift = new Decimal(opts.giftAmount ?? 0).toDecimalPlaces(2);
    if (!gift.isFinite() || gift.lt(0)) throw new BizException(Code.PARAM_ERROR, '赠送金额不能为负');
    if (gift.gt(100000)) throw new BizException(Code.PARAM_ERROR, '赠送金额过大，请核对充值方案');
    const giftPoints = Math.max(0, Math.floor(Number(opts.giftPoints ?? 0)));
    if (giftPoints > 1000000) throw new BizException(Code.PARAM_ERROR, '赠送积分过大，请核对充值方案');
    const m = await this.db.one<any>('SELECT * FROM member WHERE id=? AND is_deleted=0', [id]);
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    // P0：充值只能充本门店（或连锁共享 0 号店）的会员
    if (Number(m.store_id) !== 0) assertStoreAccess(Number(m.store_id));
    // P1-1：充值幂等。收银台「请求超时但服务器已成功」后重试，以前会重复加余额（那是顾客的钱）。
    // 开单有 externalNo、退款有 external_refund_no，只有充值漏了 —— 补上。
    const extNo = String(opts.externalRechargeNo || '').trim().slice(0, 64) || null;
    if (extNo) {
      const dup = await this.db.one<any>(
        'SELECT member_id FROM member_recharge WHERE external_recharge_no=? LIMIT 1', [extNo],
      );
      if (dup) return this.detail(Number(dup.member_id) || id);
    }
    const storeId = Number(m.store_id) || currentStoreId();
    // 方案适用范围与每月限次：门店、会员分类、本月已用次数，有一项不满足就不许充
    if (ruleRow) {
      if (!this.ruleInStoreScope(ruleRow, storeId)) {
        throw new BizException(Code.PARAM_ERROR, `「${ruleRow.name}」不适用于这个会员所在门店`);
      }
      if (!this.ruleInCategoryScope(ruleRow, Number(m.member_category_id) || 0)) {
        throw new BizException(Code.PARAM_ERROR, `「${ruleRow.name}」只对指定会员分类可用，这个会员的分类不在里面`);
      }
      const limit = Number(ruleRow.month_limit) || 0;
      if (limit > 0) {
        const used = await this.db.one<any>(
          `SELECT COUNT(*) n FROM member_recharge
            WHERE member_id=? AND rule_id=? AND status=1 AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`,
          [id, ruleIdIn]);
        const usedN = Number(used?.n || 0);
        if (usedN >= limit) {
          throw new BizException(Code.PARAM_ERROR,
            `「${ruleRow.name}」每会员每月限 ${limit} 次，这个会员本月已经充了 ${usedN} 次`);
        }
      }
    }
    // 'bank' 是旧口径，全站银行卡通道统一为 'card'；不归一的话交班/日报里这笔钱会挂在一个
    // 谁也不统计的 'bank' 通道上（钱在、账不平）。充值不收储值/积分/券。
    const rawCh = String(opts.channel || 'cash').trim().toLowerCase();
    const channel = rawCh === 'bank' ? 'card' : rawCh;
    const allow = ['cash', 'wechat', 'alipay', 'card', 'jucai', 'congmingpay', 'other'];
    if (!allow.includes(channel)) throw new BizException(Code.PARAM_ERROR, '收款方式不正确');
    const rechargeNo = `CZ${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;
    // 没指定班次就落到当前收银员未关班的那个班次；都查不到留空，交班时按时间窗归集
    let shiftId = Number(opts.shiftId ?? 0) || 0;
    if (!shiftId) {
      const sh = await this.db.one<any>(
        'SELECT id FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1',
        [storeId, currentUser().userId],
      );
      shiftId = Number(sh?.id ?? 0) || 0;
    }
    try {
      await this.db.transaction(async (tx) => {
        // 充值按「正数流水」记账，余额=流水汇总（不再 balance=balance+ 的加减写法）
        // 赠送金额与实收一起进余额，但在充值单上分开记，事后能算出「这一单送了多少」
        const toBalance = amt.plus(gift).toDecimalPlaces(2);
        const balRemark = gift.gt(0)
          ? `充值 ¥${amt.toFixed(2)} + 赠送 ¥${gift.toFixed(2)}${remark ? ('（' + remark + '）') : ''}`
          : (remark || '充值');
        await writeMemberBalance(tx, {
          memberId: id, storeId,
          amount: toBalance, changeType: BALANCE_CHANGE.RECHARGE,
          relatedNo: rechargeNo, remark: balRemark,
        });
        await tx.execute('UPDATE member SET total_recharge=total_recharge+? WHERE id=?', [amt.toString(), id]);
        if (giftPoints > 0) {
          // 赠送积分单独记一条积分流水，和钱分开，冲正时能各冲各的。
          // 2026-12-27（1.33.0）：以前是「事务外读的 m.points + 赠送」再绝对写 UPDATE member SET points=?，
          // 同一会员并发消费/手工调分会把别人的改动覆盖掉。改成在事务内相对自增并回读真实余额，
          // points_after 记的是加完之后库里的值，和积分流水对得上。
          await tx.execute('UPDATE member SET points=points+? WHERE id=?', [giftPoints, id]);
          const afterRow = await tx.one<any>('SELECT points FROM member WHERE id=?', [id]);
          const afterPts = Number(afterRow?.points ?? 0);
          await tx.insert('member_account_log', {
            store_id: storeId, member_id: id,
            account_type: 2, change_type: BALANCE_CHANGE.RECHARGE,
            amount: null, points: giftPoints, times: null,
            balance_after: null, points_after: afterPts,
            related_no: rechargeNo, remark: `充值赠送积分（${rechargeNo}）`,
            operator_id: currentUser().userId, created_at: new Date(),
          });
        }
        await tx.insert('member_recharge', {
          recharge_no: rechargeNo, store_id: storeId, member_id: id,
          member_name: m.name ?? null, member_card_no: m.card_no ?? null,
          amount: amt.toString(), gift_amount: gift.toString(), gift_points: giftPoints,
          rule_id: ruleIdIn, tier_id: tierIdIn,
          channel, shift_id: shiftId || null,
          external_recharge_no: extNo ?? undefined,
          operator_id: currentUser().userId, operator_name: currentUser().realName || currentUser().username || null,
          remark: remark ?? null, status: 1, created_at: new Date(),
        });
      });
    } catch (e: any) {
      // 并发重试同时到达：唯一键 uk_external_recharge 挡下来 = 这笔已经充过了，按成功幂等返回
      if (extNo && (e?.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(String(e?.message)))) {
        return this.detail(id);
      }
      throw e;
    }
    // 账务流水：充值事务提交之后再记（放事务里会被回滚带走）。
    // 实收与赠送分开记两条，赠送不算营业额；旁路调用，失败只告警，可用 /api/fin/rebuild 补。
    void this.fin.syncRechargeOfNo(rechargeNo).catch(() => null);
    // 充值留痕：金额、收款方式、充值单号，交班对不上账时按单号追
    await this.opLog.write({
      module: MEMBER_LOG_MODULE,
      operation: `会员充值 ${m.name || ''} ¥${amt.toFixed(2)}${gift.gt(0) ? ('（赠 ¥' + gift.toFixed(2) + '）') : ''}`,
      params: {
        memberId: id, amount: amt.toFixed(2), giftAmount: gift.toFixed(2), giftPoints,
        channel, rechargeNo, shiftId: shiftId || null, remark: remark ?? '',
      },
      result: `充值成功，充值单 ${rechargeNo}`,
    });
    return this.detail(id);
  }

  /** 充值方案：一条方案 = 规则名称 + 有效时间 + 适用门店 + 储值阶梯（多档）+ 会员分类 + 每月限次 */
  async rechargeRules() {
    const storeId = currentStoreId();
    const rows = await this.db.query<any[]>(
      `SELECT r.*, s.name store_name FROM member_recharge_rule r LEFT JOIN store s ON s.id=r.store_id
        ORDER BY r.sort ASC, r.id ASC`,
    );
    // 门店只看「适用全部门店」和自己被勾上的；总部（0）看全部
    const visible = rows.filter((r) => this.ruleInStoreScope(r, storeId));
    const tiers = await this.tiersByRule(visible.map((r) => Number(r.id)));
    const names = await this.scopeNames();
    return {
      records: visible.map((r) => this.mapRule(r, tiers[Number(r.id)] || [], names)),
    };
  }

  /** 某会员当前能用的充值方案：按门店 / 会员分类 / 有效期过滤，并算本月已用次数 */
  async memberRechargeRules(memberId: number) {
    const m = await this.db.one<any>('SELECT * FROM member WHERE id=? AND is_deleted=0', [memberId]);
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    const storeId = Number(m.store_id) || currentStoreId();
    const rows = await this.db.query<any[]>(
      `SELECT r.*, s.name store_name FROM member_recharge_rule r LEFT JOIN store s ON s.id=r.store_id
        WHERE r.status=1 ORDER BY r.sort ASC, r.id ASC`,
    );
    const list = rows.filter((r) => this.ruleInStoreScope(r, storeId)
      && this.ruleInCategoryScope(r, Number(m.member_category_id) || 0)
      && this.ruleValidNow(r));
    const ids = list.map((r) => Number(r.id));
    const tiers = await this.tiersByRule(ids);
    const names = await this.scopeNames();
    // 本月每个方案用了多少次（限次与「还剩几次」都按这个算）
    const used: Record<number, number> = {};
    if (ids.length) {
      const cnt = await this.db.query<any[]>(
        `SELECT rule_id, COUNT(*) n FROM member_recharge
          WHERE member_id=? AND status=1 AND rule_id IN (${ids.map(() => '?').join(',')})
            AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
          GROUP BY rule_id`, [memberId, ...ids]);
      for (const c of cnt) used[Number(c.rule_id)] = Number(c.n) || 0;
    }
    return {
      records: list.map((r) => {
        const one = this.mapRule(r, tiers[Number(r.id)] || [], names);
        const limit = Number(r.month_limit) || 0;
        const usedThisMonth = used[Number(r.id)] || 0;
        return { ...one, usedThisMonth, remainTimes: limit > 0 ? Math.max(0, limit - usedThisMonth) : null };
      }),
    };
  }

  private async tiersByRule(ruleIds: number[]) {
    const map: Record<number, any[]> = {};
    if (!ruleIds.length) return map;
    const rows = await this.db.query<any[]>(
      `SELECT * FROM member_recharge_rule_tier
        WHERE rule_id IN (${ruleIds.map(() => '?').join(',')})
        ORDER BY sort ASC, recharge_amount ASC`, ruleIds);
    for (const t of rows) {
      const rid = Number(t.rule_id);
      (map[rid] = map[rid] || []).push({
        id: Number(t.id),
        rechargeAmount: Number(t.recharge_amount) || 0,
        giftAmount: Number(t.gift_amount) || 0,
        giftPoints: Number(t.gift_points) || 0,
        sort: Number(t.sort) || 0,
      });
    }
    return map;
  }

  private async scopeNames() {
    const stores = await this.db.query<any[]>('SELECT id, name FROM store WHERE is_deleted=0').catch(() => []);
    const cats = await this.db.query<any[]>(
      'SELECT id, name FROM member_category WHERE is_deleted=0').catch(() => []);
    const sm: Record<number, string> = {};
    const cm: Record<number, string> = {};
    for (const s of stores as any[]) sm[Number(s.id)] = s.name || '';
    for (const c of cats as any[]) cm[Number(c.id)] = c.name || '';
    return { sm, cm };
  }

  /** 年月日串：MySQL 的 date 列取出来是 Date 对象，直接 String() 会变成 "Thu Jan 01 …" */
  private d10(v: any): string {
    if (!v) return '';
    if (v instanceof Date) {
      if (isNaN(v.getTime())) return '';
      const p = (n: number) => String(n).padStart(2, '0');
      return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
    }
    return String(v).slice(0, 10);
  }

  private mapRule(r: any, tiers: any[], names: { sm: Record<number, string>; cm: Record<number, string> }) {
    const storeIds = String(r.scope_store_ids || '').split(',').map((x) => Number(x)).filter((x) => x > 0);
    const catIds = String(r.scope_category_ids || '').split(',').map((x) => Number(x)).filter((x) => x > 0);
    const validType = Number(r.valid_type) === 1 ? 1 : 0;
    const vs = this.d10(r.valid_start);
    const ve = this.d10(r.valid_end);
    return {
      id: Number(r.id),
      storeId: Number(r.store_id),
      storeName: r.store_name || (Number(r.store_id) === 0 ? '总部通用' : ''),
      name: r.name || '',
      validType, validStart: vs, validEnd: ve,
      validText: validType === 1 ? `${vs || '不限'} ~ ${ve || '不限'}` : '长期有效',
      validNow: this.ruleValidNow(r),
      scopeType: Number(r.scope_type) === 2 ? 2 : 1,
      scopeStoreIds: storeIds,
      scopeStoreText: Number(r.scope_type) === 2
        ? (storeIds.map((i) => names.sm[i] || `门店${i}`).join('、') || '未选门店')
        : '全部门店',
      scopeCategoryType: Number(r.scope_category_type) === 2 ? 2 : 1,
      scopeCategoryIds: catIds,
      scopeCategoryText: Number(r.scope_category_type) === 2
        ? (catIds.map((i) => names.cm[i] || `分类${i}`).join('、') || '未选分类')
        : '全部会员',
      monthLimit: Number(r.month_limit) || 0,
      tiers,
      // 兼容老前端/老字段：取第一档
      rechargeAmount: tiers[0]?.rechargeAmount ?? 0,
      giftAmount: tiers[0]?.giftAmount ?? 0,
      giftPoints: tiers[0]?.giftPoints ?? 0,
      status: Number(r.status),
      sort: Number(r.sort) || 0,
      remark: r.remark || '',
    };
  }

  /** 方案适用门店：全部门店 or 指定门店里带这家（总部账号看全部） */
  private ruleInStoreScope(r: any, storeId: number) {
    if (Number(r.scope_type) !== 2) return true;
    if (!storeId) return true;
    const ids = String(r.scope_store_ids || '').split(',').map((x) => Number(x)).filter((x) => x > 0);
    return ids.includes(storeId);
  }

  /** 方案适用会员分类：全部分类 or 指定分类里带这个类别 */
  private ruleInCategoryScope(r: any, categoryId: number) {
    if (Number(r.scope_category_type) !== 2) return true;
    const ids = String(r.scope_category_ids || '').split(',').map((x) => Number(x)).filter((x) => x > 0);
    if (!ids.length) return true;
    if (!categoryId) return false; // 指定分类但会员没归类 → 用不上
    return ids.includes(categoryId);
  }

  /** 有效期：长期 or 今天落在起止之间 */
  private ruleValidNow(r: any) {
    if (Number(r.valid_type) !== 1) return true;
    const today = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const t = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
    const vs = this.d10(r.valid_start);
    const ve = this.d10(r.valid_end);
    if (vs && t < vs) return false;
    if (ve && t > ve) return false;
    return true;
  }

  private static parseIdList(v: any): number[] {
    const arr = Array.isArray(v) ? v : String(v ?? '').split(',');
    const out: number[] = [];
    for (const x of arr) {
      const n = Number(x);
      if (n > 0 && !out.includes(n)) out.push(n);
    }
    return out;
  }

  /** 新增 / 修改充值方案（收银台与「卡充值」页共用，改完不用重启） */
  async saveRechargeRule(body: any) {
    const id = Number(body?.id) || 0;
    const name = String(body?.name || '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '规则名称不能空，例如「门店储值优惠」');

    // 储值阶梯：至少一档，金额>0，赠送不给负
    const rawTiers = Array.isArray(body?.tiers) ? body.tiers : [];
    const cleanTiers: Array<{ amount: string; gift: string; points: number; sort: number }> = [];
    for (let i = 0; i < rawTiers.length; i++) {
      const t = rawTiers[i] || {};
      const amt = new Decimal(t.rechargeAmount ?? 0).toDecimalPlaces(2);
      const gift = new Decimal(t.giftAmount ?? 0).toDecimalPlaces(2);
      const pts = Math.max(0, Math.floor(Number(t.giftPoints ?? 0)));
      if (!amt.isFinite() || amt.lte(0)) continue;
      if (!gift.isFinite() || gift.lt(0)) throw new BizException(Code.PARAM_ERROR, '赠送金额不能为负');
      if (gift.gt(100000)) throw new BizException(Code.PARAM_ERROR, '赠送金额过大，请核对储值阶梯');
      if (pts > 1000000) throw new BizException(Code.PARAM_ERROR, '赠送积分过大，请核对储值阶梯');
      if (cleanTiers.some((x) => x.amount === amt.toString())) {
        throw new BizException(Code.PARAM_ERROR, `储值阶梯里「充 ${amt.toFixed(2)}」重复了，请删掉一档`);
      }
      cleanTiers.push({ amount: amt.toString(), gift: gift.toString(), points: pts, sort: i });
    }
    if (!cleanTiers.length) throw new BizException(Code.PARAM_ERROR, '储值阶梯至少填一档，充值金额要大于 0');
    if (cleanTiers.length > 20) throw new BizException(Code.PARAM_ERROR, '储值阶梯最多 20 档');

    // 有效时间
    const validType = Number(body?.validType) === 1 ? 1 : 0;
    let validStart: string | null = null;
    let validEnd: string | null = null;
    if (validType === 1) {
      validStart = String(body?.validStart || '').slice(0, 10) || null;
      validEnd = String(body?.validEnd || '').slice(0, 10) || null;
      const okDate = (s: string | null) => !s || /^\d{4}-\d{2}-\d{2}$/.test(s);
      if (!okDate(validStart) || !okDate(validEnd)) throw new BizException(Code.PARAM_ERROR, '有效时间的日期格式不对');
      if (!validStart && !validEnd) throw new BizException(Code.PARAM_ERROR, '指定时间要填开始或结束日期；长期有效选「长期」');
      if (validStart && validEnd && validStart > validEnd) {
        throw new BizException(Code.PARAM_ERROR, '有效时间的开始日期不能晚于结束日期');
      }
    }

    // 适用门店 / 会员分类
    const scopeType = Number(body?.scopeType) === 2 ? 2 : 1;
    const storeIds = scopeType === 2 ? MemberService.parseIdList(body?.scopeStoreIds) : [];
    if (scopeType === 2 && !storeIds.length) throw new BizException(Code.PARAM_ERROR, '适用门店选了「指定门店」就要至少勾一个门店');
    const scopeCategoryType = Number(body?.scopeCategoryType) === 2 ? 2 : 1;
    const catIds = scopeCategoryType === 2 ? MemberService.parseIdList(body?.scopeCategoryIds) : [];
    if (scopeCategoryType === 2 && !catIds.length) {
      throw new BizException(Code.PARAM_ERROR, '适用会员分类选了「指定分类」就要至少勾一个分类');
    }

    const monthLimit = Math.min(999, Math.max(0, Math.floor(Number(body?.monthLimit ?? 0) || 0)));
    const storeId = currentStoreId();
    const data = {
      name: name.slice(0, 100),
      // 保留老列：scope 现在表达范围，这里只记创建门店，兼容老报表
      store_id: scopeType === 2 ? (storeIds[0] || storeId) : 0,
      recharge_amount: cleanTiers[0].amount,
      gift_amount: cleanTiers[0].gift,
      gift_points: cleanTiers[0].points,
      valid_type: validType,
      valid_start: validStart,
      valid_end: validEnd,
      scope_type: scopeType,
      scope_store_ids: storeIds.join(','),
      scope_category_type: scopeCategoryType,
      scope_category_ids: catIds.join(','),
      month_limit: monthLimit,
      status: Number(body?.status) === 0 ? 0 : 1,
      sort: Number(body?.sort) || 0,
      remark: String(body?.remark || '').slice(0, 200) || null,
    };
    const tierText = cleanTiers
      .map((t) => `充${new Decimal(t.amount).toFixed(2)}送${new Decimal(t.gift).toFixed(2)}${t.points ? `+${t.points}分` : ''}`)
      .join('、')
      .slice(0, 150);

    let ruleId = id;
    if (id) {
      const old = await this.db.one<any>('SELECT * FROM member_recharge_rule WHERE id=?', [id]);
      if (!old) throw new BizException(Code.PARAM_ERROR, '充值方案不存在或已删除');
      if (Number(old.store_id) !== 0) assertStoreAccess(Number(old.store_id));
      await this.db.execute(
        `UPDATE member_recharge_rule SET name=?, store_id=?, recharge_amount=?, gift_amount=?, gift_points=?,
           valid_type=?, valid_start=?, valid_end=?, scope_type=?, scope_store_ids=?,
           scope_category_type=?, scope_category_ids=?, month_limit=?, status=?, sort=?, remark=? WHERE id=?`,
        [data.name, data.store_id, data.recharge_amount, data.gift_amount, data.gift_points,
          data.valid_type, data.valid_start, data.valid_end, data.scope_type, data.scope_store_ids,
          data.scope_category_type, data.scope_category_ids, data.month_limit, data.status, data.sort,
          data.remark, id],
      );
    } else {
      ruleId = await this.db.insert('member_recharge_rule', data);
    }

    // 阶梯整组覆盖：方案改了哪几档就是哪几档
    await this.db.execute('DELETE FROM member_recharge_rule_tier WHERE rule_id=?', [ruleId]);
    for (const t of cleanTiers) {
      await this.db.insert('member_recharge_rule_tier', {
        rule_id: ruleId, recharge_amount: t.amount, gift_amount: t.gift, gift_points: t.points, sort: t.sort,
      });
    }

    await this.opLog.write({
      module: MEMBER_LOG_MODULE,
      operation: `${id ? '修改' : '新增'}充值方案 ${data.name}（${tierText}）`,
      params: { id: ruleId, ...data, tiers: cleanTiers }, result: id ? '已保存' : '已新增',
    });
    return { id: ruleId };
  }

  /** 充值方案启用 / 停用（列表上直接开关，不用进弹窗） */
  async setRechargeRuleStatus(id: number, status: any) {
    const old = await this.db.one<any>('SELECT * FROM member_recharge_rule WHERE id=?', [id]);
    if (!old) throw new BizException(Code.PARAM_ERROR, '充值方案不存在或已删除');
    if (Number(old.store_id) !== 0) assertStoreAccess(Number(old.store_id));
    const st = Number(status) === 0 ? 0 : 1;
    await this.db.execute('UPDATE member_recharge_rule SET status=? WHERE id=?', [st, id]);
    await this.opLog.write({
      module: MEMBER_LOG_MODULE, operation: `充值方案${st ? '启用' : '停用'} ${old.name}`,
      params: { id }, result: st ? '已启用' : '已停用',
    });
    return { ok: true, status: st };
  }

  async removeRechargeRule(id: number) {
    const old = await this.db.one<any>('SELECT * FROM member_recharge_rule WHERE id=?', [id]);
    if (!old) throw new BizException(Code.PARAM_ERROR, '充值方案不存在或已删除');
    if (Number(old.store_id) !== 0) assertStoreAccess(Number(old.store_id));
    // 已经用这个方案充过值的，不删（历史充值单要能追到方案），提示改成停用
    const used = await this.db.one<any>('SELECT COUNT(*) n FROM member_recharge WHERE rule_id=?', [id]);
    if (Number(used?.n || 0) > 0) {
      throw new BizException(Code.PARAM_ERROR,
        `这个方案已经用 ${Number(used?.n)} 次充过值，删掉会断掉历史单的来路；请改用「停用」`);
    }
    await this.db.execute('DELETE FROM member_recharge_rule_tier WHERE rule_id=?', [id]);
    await this.db.execute('DELETE FROM member_recharge_rule WHERE id=?', [id]);
    await this.opLog.write({
      module: MEMBER_LOG_MODULE, operation: `删除充值方案 ${old.name}`,
      params: { id }, result: '已删除',
    });
    return { ok: true };
  }

  /** 充值记录（「卡充值」页右侧）：页签内的只读列表 + 合计，交班对账直接看这里 */
  async recharges(q: { keyword?: string; from?: string; to?: string; channel?: string; page?: number; size?: number } = {}) {
    const storeId = currentStoreId();
    const page = Math.max(1, Number(q.page ?? 1));
    const size = Math.min(100, Math.max(5, Number(q.size ?? 20)));
    const where = ['r.status=1'];
    const params: any[] = [];
    if (storeId > 0) { where.push('r.store_id=?'); params.push(storeId); }
    const kw = String(q.keyword || '').trim();
    if (kw) {
      where.push('(r.member_name LIKE ? OR r.member_card_no LIKE ? OR r.recharge_no LIKE ?)');
      params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`);
    }
    if (q.channel) { where.push('r.channel=?'); params.push(String(q.channel)); }
    if (q.from) { where.push('r.created_at>=?'); params.push(`${q.from} 00:00:00`); }
    if (q.to) { where.push('r.created_at<=?'); params.push(`${q.to} 23:59:59`); }
    const w = where.join(' AND ');
    const sum = await this.db.one<any>(
      `SELECT COUNT(*) c, COALESCE(SUM(r.amount),0) amt, COALESCE(SUM(r.gift_amount),0) gift
         FROM member_recharge r WHERE ${w}`, params,
    );
    const rows = await this.db.query<any[]>(
      `SELECT r.*, s.name store_name FROM member_recharge r LEFT JOIN store s ON s.id=r.store_id
        WHERE ${w} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      total: Number(sum?.c ?? 0),
      sumAmount: money2(sum?.amt ?? 0),
      sumGift: money2(sum?.gift ?? 0),
      page,
      size,
      records: rows.map((r) => ({
        id: Number(r.id),
        rechargeNo: r.recharge_no,
        memberId: Number(r.member_id),
        memberName: r.member_name || '',
        cardNo: r.member_card_no || '',
        amount: money2(r.amount),
        giftAmount: money2(r.gift_amount ?? 0),
        giftPoints: Number(r.gift_points ?? 0),
        channel: r.channel || '',
        storeName: r.store_name || (Number(r.store_id) === 0 ? '总部' : ''),
        operatorName: r.operator_name || '',
        remark: r.remark || '',
        createdAt: dt2(r.created_at),
      })),
    };
  }

  async ledger(id: number, opts: { accountType?: number; page?: number; size?: number } = {}) {
    const storeId = currentStoreId();
    const m = await this.db.one<any>('SELECT * FROM member WHERE id=? AND is_deleted=0', [id]);
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    if (Number(m.store_id) !== 0) assertStoreAccess(Number(m.store_id));
    const accountType = Number(opts.accountType ?? 1);
    const page = Math.max(1, Number(opts.page ?? 1));
    const size = Math.min(100, Math.max(5, Number(opts.size ?? 20)));
    const total = (await this.db.one<any>(
      'SELECT COUNT(*) c FROM member_account_log WHERE member_id=? AND account_type=?',
      [id, accountType],
    )).c;
    const rows = await this.db.query<any[]>(
      `SELECT l.id, l.account_type, l.change_type, l.amount, l.points, l.balance_after, l.points_after,
              l.related_no, l.remark, l.operator_id, l.created_at, l.reverse_of,
              (SELECT r.id FROM member_account_log r WHERE r.reverse_of = l.id LIMIT 1) reversed_id
         FROM member_account_log l
        WHERE l.member_id=? AND l.account_type=?
        ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [id, accountType, size, (page - 1) * size],
    );
    return {
      memberId: Number(id),
      storeId,
      accountType,
      balance: money2(m.balance),
      points: Number(m.points ?? 0),
      total,
      page,
      size,
      records: rows.map((r) => ({
        id: Number(r.id),
        accountType: Number(r.account_type),
        changeType: Number(r.change_type),
        changeTypeText: MEMBER_LEDGER_TYPE[Number(r.change_type)] ?? '其他',
        amount: money2(r.amount),
        points: r.points === null ? null : Number(r.points),
        balanceAfter: money2(r.balance_after),
        pointsAfter: r.points_after === null ? null : Number(r.points_after),
        relatedNo: r.related_no,
        remark: r.remark,
        operatorId: r.operator_id,
        createdAt: dt2(r.created_at),
        reverseOf: r.reverse_of === null ? null : Number(r.reverse_of),
        reversedId: r.reversed_id === null ? null : Number(r.reversed_id),
        canReverse: Number(r.change_type) !== 6 && r.reverse_of === null && r.reversed_id === null,
      })),
    };
  }

  /** 冲正一笔储值/积分流水：只增不改不删，新写一条相反数流水，reverse_of 指回原流水 */
  async reverseLedger(logId: number, reason: string) {
    const log = await this.db.one<any>('SELECT * FROM member_account_log WHERE id=?', [logId]);
    if (!log) throw new BizException(Code.PARAM_ERROR, '原流水不存在，无法冲正');
    const m = await this.db.one<any>('SELECT store_id FROM member WHERE id=?', [log.member_id]);
    if (m && Number(m.store_id) !== 0) assertStoreAccess(Number(m.store_id));
    const r = await this.db.transaction(async (tx) =>
      reverseMemberLedgerRow(tx, {
        logId, reason: reason || '记账有误', operatorId: currentUser().userId ?? null,
      }),
    );
    // 冲正动的是顾客的钱，必须留痕
    await this.opLog.write({
      module: MEMBER_LOG_MODULE,
      operation: `会员流水冲正 #${logId}`,
      params: { logId, memberId: log.member_id, money: money2(log.amount), points: log.points, reason: reason || '记账有误' },
      result: '已冲正，新写一条相反数流水',
    });
    return r;
  }

  /**
   * 重置会员手机端登录密码（收银台/后台共用）。
   * 不传密码 = 重置成初始密码 123456；传了 = 设成指定密码（6 位纯数字，柜台数字键盘能直接敲）。
   * 两种情况都置 must_change=1，会员下次登录必须自己改掉。
   */
  async resetPassword(id: number, password?: string) {
    const storeId = currentStoreId();
    const vis = this.memberVisibleWhere(storeId);
    const m = await this.db.one<any>(
      `SELECT id, name, member_no FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params],
    );
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    const pwd = String(password ?? '').trim();
    if (pwd && !/^\d{6}$/.test(pwd)) {
      throw new BizException(Code.PARAM_ERROR, '密码为 6 位数字');
    }
    if (pwd === DEFAULT_MEMBER_PWD) {
      throw new BizException(Code.PARAM_ERROR, '这个就是初始密码，直接点「重置为 123456」即可');
    }
    if (pwd && /^(\d)\1{5}$/.test(pwd)) {
      throw new BizException(Code.PARAM_ERROR, '密码不能是 6 位相同数字');
    }
    await ensureMemberAccount(this.db, id, { reset: !pwd });
    if (pwd) {
      await this.db.execute(
        `UPDATE member_account SET pwd_hash=?, must_change=1, pwd_updated_at=NOW(),
           fail_count=0, locked_until=NULL WHERE member_id=?`,
        [hashPwd(pwd), id],
      );
    }
    await this.opLog.write({
      module: MEMBER_LOG_MODULE,
      operation: `重置会员密码 ${m.name || ''}（${m.member_no ?? id}）`,
      params: { memberId: id, mode: pwd ? '设为指定 6 位密码' : '重置为初始密码 123456' },
      result: '已重置，会员下次登录必须改密',
    });
    return {
      memberId: id, name: m.name, memberNo: m.member_no,
      password: pwd || DEFAULT_MEMBER_PWD,
      mustChange: true,
    };
  }

  /** 识别/详情：带上类别优惠策略，收银台据此自动带出会员价或会员折扣 */
  private async voWithPolicy(m: any) {
    const policy = await loadMemberPricePolicy(this.db, Number(m.id));
    const storeId = currentStoreId();
    const usable = policy && policyAppliesToStore(policy, storeId) ? policy : null;
    return {
      ...this.vo(m),
      memberCategory: usable
        ? {
          id: usable.categoryId, name: usable.categoryName, mode: usable.mode,
          priceLevel: usable.priceLevel, discountRate: usable.discountRate,
          // 会员日（1.22.0）：今天命中就带出来，收银台据此提示「会员日 8.8 折 / 2 倍积分」
          memberDay: usable.memberDay,
        }
        : null,
    };
  }

  private vo(m: any) {
    const p2 = (n: number) => String(n).padStart(2, '0');
    const dateOnly = (v: any) => {
      if (!v) return null;
      if (v instanceof Date) return `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())}`;
      return String(v).slice(0, 10);
    };
    const dateTime = (v: any) => {
      if (!v) return null;
      if (v instanceof Date) {
        return `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())} ${p2(v.getHours())}:${p2(v.getMinutes())}:${p2(v.getSeconds())}`;
      }
      return String(v);
    };
    // v1.13.2：快照（每家渠道一条）+ 徽标渠道集合（台账/注册来源推断 ∪ 已有快照）
    const snaps: any[] = Array.isArray(m.channel_snaps) ? m.channel_snaps : [];
    const chSet = new Set<string>(
      Array.isArray(m.taimi_channels)
        ? m.taimi_channels
        : String(m.taimi_channels || '').split(',').filter(Boolean),
    );
    for (const s of snaps) if (s?.code) chSet.add(String(s.code));
    const chans = TAIMI_FAMILY.map((f) => f.code).filter((c) => chSet.has(c));
    return {
      id: m.id, name: m.name, avatar: m.avatar ?? null, phone: m.phone, cardNo: m.card_no ?? undefined,
      levelId: m.level_id ?? undefined, balance: m.balance, points: m.points,
      totalConsumption: m.total_consumption, status: m.status,
      memberCategoryId: m.member_category_id ?? undefined,
      // 开卡门店：会员号不按门店编号，但统计与归属认开卡门店
      storeId: m.store_id != null ? Number(m.store_id) : undefined,
      storeName: m.store_name ?? undefined,
      // 2.6 会员档案扩展
      memberNo: m.member_no, origCardNo: m.orig_card_no ?? null, cardType: m.card_type ?? 1,
      registerSource: m.register_source ?? null, joinDate: dateOnly(m.join_date),
      expireDate: dateOnly(m.expire_date), issueDate: dateOnly(m.issue_date),
      issueOrg: m.issue_org ?? null, deposit: m.deposit, remark: m.remark ?? null,
      wechatNick: m.wechat_nick ?? null, lunarBirthday: m.lunar_birthday ?? null,
      birthday: dateOnly(m.birthday), idCard: m.id_card ?? null, email: m.email ?? null,
      tel: m.tel ?? null,
      gender: m.gender ?? null, consumptionCount: m.consumption_count ?? 0,
      totalRecharge: m.total_recharge ?? 0, giftBalance: m.gift_balance ?? 0,
      electronicChange: m.electronic_change ?? 0, createdAt: dateTime(m.created_at),
      // 太米快照：只有行上「同步太米」手动点过才有值；0=未同步 1=成功 2=失败
      taimiPoints: m.taimi_points != null ? Number(m.taimi_points) : 0,
      taimiBalance: m.taimi_balance != null ? Number(m.taimi_balance) : 0,
      taimiSyncStatus: m.taimi_sync_status != null ? Number(m.taimi_sync_status) : 0,
      taimiSyncMsg: m.taimi_sync_msg || '',
      taimiSyncedAt: dateTime(m.taimi_synced_at),
      // 该会员在哪些积分通道有账（2026-12-24）：有扣减/退回台账，或档案就是那家通道自动建的，
      // 前端会员列表按这个显示太米/鲸有米徽标 —— 两家都有就并排两个，没有就不显示。
      // v1.13.2 起再把「已经有快照」的渠道并进来，同步过一次徽标就留着
      taimiChannels: chans,
      // v1.13.2 多通道快照：每家在太米/鲸有米拉到的积分、余额、失败原因
      channelSnaps: snaps,
      // 自定义字段值（1.31）：会员档案客户自加字段，表单回显与列表展示都读它
      ext: this.custom.parse(m.ext_json),
    };
  }
}

/** 会员档案可配置必填的字段（key 与前端表单字段一致，col 对应 member 表列） */
export const MEMBER_REQUIRED_FIELDS: Array<{ key: string; label: string; col: string }> = [
  { key: 'name', label: '会员姓名', col: 'name' },
  { key: 'memberCategoryId', label: '会员类别', col: 'member_category_id' },
  { key: 'phone', label: '手机号码', col: 'phone' },
  { key: 'cardNo', label: '卡号', col: 'card_no' },
  { key: 'cardType', label: '卡类型', col: 'card_type' },
  { key: 'gender', label: '性别', col: 'gender' },
  { key: 'birthday', label: '阳历生日', col: 'birthday' },
  { key: 'lunarBirthday', label: '阴历生日', col: 'lunar_birthday' },
  { key: 'idCard', label: '身份证号', col: 'id_card' },
  { key: 'avatar', label: '会员照片', col: 'avatar' },
  { key: 'email', label: '电子邮箱', col: 'email' },
  { key: 'wechatNick', label: '微信昵称', col: 'wechat_nick' },
  { key: 'joinDate', label: '入会日期', col: 'join_date' },
  { key: 'issueOrg', label: '发卡机构', col: 'issue_org' },
  { key: 'tel', label: '座机号码', col: 'tel' },
];

/** 第三方会员名可选的渠道（以后接美团、抖音，只加一行，不再改表结构） */
export const MEMBER_EXTERNAL_CHANNELS: Array<{ code: string; name: string }> = [
  { code: 'TAIMI', name: '太米积分' },
  { code: 'JINGYOUMI', name: '鲸有米' },
  { code: 'MEITUAN', name: '美团' },
  { code: 'MEITUAN_GROUP', name: '美团团购' },
  { code: 'DOUYIN', name: '抖音' },
  { code: 'OTHER', name: '其他' },
];

