/**
 * 列表公共列设置（sys_col_setting）单测（1.48.0）
 * 管什么：ColSettingService 的读写与结构校验——按 page 唯一一条、落库前把前端传来的列清单洗干净、
 *         洗不干净就明确拒绝（不做"猜你想要"的容错）。
 * 为什么用假 DbService：这一层只做结构与边界，不碰真实 SQL 语义；接真库测的是 MySQL 行为，归接口实测去覆盖
 *         （见 _tmp\colsetting-test.ps1 的 21 项）。这里用内存 Map 模拟 sys_col_setting 一张表。
 * 关键表：sys_col_setting(page 唯一, config TEXT, updated_by, updated_by_name, updated_at)。
 */
import { ColSettingService } from '../src/modules/system/col-setting.service';
import { requestContext } from '../src/common/context';

/** 内存版 db：只认两种语句——查一条、写一条；够覆盖 service 的调用面 */
function fakeDb() {
  const rows = new Map<string, any>();
  const db = {
    rows,
    // one()：service 里两处用法，① 读整行 ② 只读 config 做 before 留底
    async one(sql: string, params: any[]) {
      if (/^\s*SELECT page, config/i.test(sql)) return rows.get(params[0]) || null;
      if (/^\s*SELECT config/i.test(sql)) {
        const r = rows.get(params[0]);
        return r ? { config: r.config } : null;
      }
      return null;
    },
    // execute()：INSERT ... ON DUPLICATE KEY UPDATE 的语义 = 同 page 覆盖，这里用 Map.set 等价表达
    async execute(_sql: string, params: any[]) {
      rows.set(params[0], {
        page: params[0],
        config: params[1],
        updated_by: params[2],
        updated_by_name: params[3],
        updated_at: new Date('2026-12-31 10:00:00'),
      });
      return 1;
    },
  };
  return db;
}

/** 带登录用户跑：currentUser() 没有请求上下文会直接抛「未登录」，所以单测要自己套一层 */
function asUser<T>(fn: () => Promise<T>): Promise<T> {
  const user: any = { userId: 3, username: 'tester01', realName: '测试账号', isSuper: true, permCodes: ['system:user'] };
  return requestContext.run({ user }, fn);
}

describe('ColSettingService 公共列设置', () => {
  let db: any;
  let svc: ColSettingService;

  beforeEach(() => {
    db = fakeDb();
    svc = new ColSettingService(db);
  });

  it('没设置过时 get 返回 config=null，不是空数组也不是报错', async () => {
    const r = await svc.get('products');
    expect(r.page).toBe('products');
    expect(r.config).toBeNull();
    expect(r.updatedByName).toBe('');
  });

  it('保存后能原样读回：顺序、隐藏位、空标题、列宽都保留', async () => {
    await asUser(() => svc.save('products', [
      { key: 'name', show: true, title: '品名', w: 200 },
      { key: 'sku', show: false, title: '', w: 100 },
    ]));
    const r = await svc.get('products');
    expect(r.config!.map((c: any) => c.key)).toEqual(['name', 'sku']);
    expect(r.config![0].title).toBe('品名');
    expect(r.config![1].show).toBe(false);
    expect(r.updatedByName).toBe('测试账号');
  });

  it('列宽夹在 50~600，标题截到 20 字，show 缺省按显示', async () => {
    await asUser(() => svc.save('products', [
      { key: 'name', title: '一'.repeat(30), w: 9999 },
      { key: 'sku', title: 'x', w: 1 },
    ]));
    const r = await svc.get('products');
    expect(r.config![0].w).toBe(600);
    expect(r.config![0].title.length).toBe(20);
    expect(r.config![0].show).toBe(true);
    expect(r.config![1].w).toBe(50);
  });

  it('结构不合法一律明确拒绝：非法 key / 重复 key / 全不勾 / 空数组', async () => {
    await expect(asUser(() => svc.save('products', [{ key: '1bad', show: true, title: '', w: 100 }])))
      .rejects.toThrow(/列标识不合法/);
    await expect(asUser(() => svc.save('products', [
      { key: 'name', show: true, title: '', w: 100 },
      { key: 'name', show: true, title: 'x', w: 100 },
    ]))).rejects.toThrow(/重复/);
    await expect(asUser(() => svc.save('products', [{ key: 'name', show: false, title: '', w: 100 }])))
      .rejects.toThrow(/至少要留一列显示/);
    await expect(asUser(() => svc.save('products', []))).rejects.toThrow(/不能为空/);
  });

  it('页面键白名单：没登记的页面读写都拒', async () => {
    await expect(svc.get('members')).rejects.toThrow(/不支持的页面键/);
    await expect(asUser(() => svc.save('members', [{ key: 'name', show: true, title: '', w: 100 }])))
      .rejects.toThrow(/不支持的页面键/);
  });

  it('同一 page 覆盖写：只留一条，before 能追溯上一版', async () => {
    await asUser(() => svc.save('products', [
      { key: 'name', show: true, title: '品名', w: 200 },
      { key: 'sku', show: true, title: '编码', w: 100 },
    ]));
    const second = await asUser(() => svc.save('products', [{ key: 'sku', show: true, title: '编码', w: 120 }]));
    expect(second.config.length).toBe(1);
    expect(second.before!.length).toBe(2);
    expect(db.rows.size).toBe(1);
  });

  it('列数上限 50 先挡住；50 列整份也能存（8KB 是兜底，正常输入撞不到）', async () => {
    // 51 列：列数上限先报错
    const many = Array.from({ length: 51 }, (_, i) => ({ key: 'c' + i, show: true, title: 't', w: 100 }));
    await expect(asUser(() => svc.save('products', many))).rejects.toThrow(/列数过多/);
    // 恰好 50 列、标题都写满 20 字：整份约 7KB，8KB 兜底不会误伤正常上限内的配置
    const full = Array.from({ length: 50 }, (_, i) => ({ key: 'col' + i, show: true, title: '长'.repeat(20), w: 100 }));
    const saved = await asUser(() => svc.save('products', full));
    expect(saved.config.length).toBe(50);
  });
});
