/**
 * 自定义字段 · 纯规则层（不碰数据库，单测直接覆盖）
 * ---------------------------------------------------------------------------
 * 这块管什么：
 *   1. 字段「定义」的归一化与合法性校验（编码、类型、下拉选项、排序…）；
 *   2. 业务数据里 `ext_json` 的读取/写回口径（哪些 key 认、什么值算合法、必填怎么判）。
 *
 * 关键表 / 存储：
 *   sys_custom_field     字段定义（entity + code 唯一）
 *   product.ext_json     商品的自定义字段值（JSON）
 *   member.ext_json      会员的自定义字段值（JSON）
 *
 * 口径（老板定过的边界，写在这里防以后被改坏）：
 *   1. ext_json 是「客户自己的补充信息」，不是核心账务字段：
 *      凡是要参与对账、结算、库存计算、报表口径的，必须进正式列，不许往这里塞。
 *   2. 停用字段：不再校验、不再出现在表单与列表，但历史值保留在 ext_json 里不删
 *      （删了下次启用就全丢，客户会来找账）。
 *   3. 删除字段只做软删（is_deleted=1），值同样保留。
 *   4. 未知 key 一律丢弃，不写库：防止前端传垃圾把 ext_json 撑大。
 */

/** 支持的主体：目前只做商品与会员（其余表按需再加，别一次铺全表） */
export const CF_ENTITIES = ['product', 'member'] as const;
export type CfEntity = (typeof CF_ENTITIES)[number];

/** 支持的字段类型：够覆盖客户常提的需求，先不做公式/关联表 */
export const CF_TYPES = ['text', 'number', 'date', 'select', 'switch'] as const;
export type CfFieldType = (typeof CF_TYPES)[number];

/** 字段定义（对外可读形态，驼峰，前端直接用） */
export interface CustomFieldDef {
  id?: number;
  entity: CfEntity;
  /** 字段编码：ext_json 里的 key，也是前端 v-model 的键 */
  code: string;
  name: string;
  fieldType: CfFieldType;
  /** 下拉选项（fieldType=select 时必填） */
  options: string[];
  required: boolean;
  enabled: boolean;
  showInList: boolean;
  showInPrint: boolean;
  sortNo: number;
  defaultValue: string;
  remark: string;
}

/** 归一化结果：成功给 def，失败给一句中文原因（服务层转成 BizException） */
export interface DefResult {
  def?: CustomFieldDef;
  error?: string;
}

/** 文本型字段的最大长度（ext_json 不做索引，太长的东西不往这放） */
const TEXT_MAX = 200;
/** 编码规则：字母开头，字母数字下划线，最长 40（大写一律转小写，避免 Product 与 product 两个 key） */
const CODE_RE = /^[a-z][a-z0-9_]{0,39}$/;

/** 主体合法性：不是 product/member 直接判错，别让脏 entity 写进定义表 */
export function normalizeEntity(v: any): CfEntity | null {
  const s = String(v ?? '').trim().toLowerCase();
  return (CF_ENTITIES as readonly string[]).includes(s) ? (s as CfEntity) : null;
}

/**
 * 下拉选项解析：客户可能在输入框里用逗号、中文逗号、顿号或者换行分隔，
 * 统一拆开、去空、去重，顺序保留（顺序就是下拉里的显示顺序）。
 */
export function parseOptions(v: any): string[] {
  if (Array.isArray(v)) {
    const out = v.map((x) => String(x ?? '').trim()).filter(Boolean);
    return Array.from(new Set(out));
  }
  const raw = String(v ?? '').replace(/[\r\n]+/g, ',').replace(/[，、；;]/g, ',');
  const out = raw.split(',').map((x) => x.trim()).filter(Boolean);
  return Array.from(new Set(out));
}

/** 布尔归一化：兼容 1/0、'1'/'0'、true/false、'true'/'false'、'on' */
export function toBool(v: any, def = false): boolean {
  if (v === undefined || v === null || v === '') return def;
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'off'].includes(s)) return false;
  return def;
}

/**
 * 字段定义归一化 + 校验。
 * 规则：
 *   - 名称必填（客户看到的就是它）；
 *   - 编码必填且符合 CODE_RE，重复由数据库唯一键兜底（服务层会先查一次给友好提示）；
 *   - select 必须有至少一个选项；
 *   - 排序号取整，负数按 0。
 */
export function normalizeDef(body: any): DefResult {
  const entity = normalizeEntity(body?.entity);
  if (!entity) return { error: '字段主体只能是商品(product)或会员(member)' };

  const name = String(body?.name ?? '').trim();
  if (!name) return { error: '字段名称不能为空' };
  if (name.length > 60) return { error: '字段名称不能超过 60 个字' };

  const code = String(body?.code ?? '').trim().toLowerCase();
  if (!code) return { error: '字段编码不能为空' };
  if (!CODE_RE.test(code)) return { error: '字段编码只能用字母开头的字母、数字、下划线（最长 40 位）' };

  const fieldType = String(body?.fieldType ?? body?.field_type ?? 'text').trim().toLowerCase() as CfFieldType;
  if (!(CF_TYPES as readonly string[]).includes(fieldType)) {
    return { error: '字段类型只能是 文本/数字/日期/下拉/开关' };
  }

  const options = parseOptions(body?.options);
  if (fieldType === 'select' && !options.length) return { error: '下拉字段至少要配置一个选项' };

  const defaultValue = String(body?.defaultValue ?? body?.default_value ?? '').trim();
  // 默认值也要合法：下拉的默认值必须在选项里，否则第一次保存就会被自己拦下
  if (fieldType === 'select' && defaultValue && !options.includes(defaultValue)) {
    return { error: '默认值必须是下拉选项中的一个' };
  }

  return {
    def: {
      id: body?.id ? Number(body.id) : undefined,
      entity,
      code,
      name,
      fieldType,
      // 非下拉字段不留选项，避免以后改成下拉时残留旧选项
      options: fieldType === 'select' ? options : [],
      required: toBool(body?.required),
      enabled: toBool(body?.enabled, true),
      showInList: toBool(body?.showInList ?? body?.show_in_list),
      showInPrint: toBool(body?.showInPrint ?? body?.show_in_print),
      sortNo: Math.max(0, Math.trunc(Number(body?.sortNo ?? body?.sort_no ?? 0) || 0)),
      defaultValue,
      remark: String(body?.remark ?? '').trim().slice(0, 200),
    },
  };
}

/** 数据库行 → 对外定义（下划线转驼峰，options 拆数组） */
export function rowToDef(r: any): CustomFieldDef {
  return {
    id: Number(r.id),
    entity: normalizeEntity(r.entity) as CfEntity,
    code: String(r.code),
    name: String(r.name),
    fieldType: String(r.field_type) as CfFieldType,
    options: parseOptions(r.options),
    required: Number(r.required) === 1,
    enabled: Number(r.enabled) === 1,
    showInList: Number(r.show_in_list) === 1,
    showInPrint: Number(r.show_in_print) === 1,
    sortNo: Number(r.sort_no ?? 0),
    defaultValue: String(r.default_value ?? ''),
    remark: String(r.remark ?? ''),
  };
}

/** 解析 ext_json：坏数据/空值一律当空对象，绝不让一条脏 JSON 把整页列表打挂 */
export function parseExt(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'object') return { ...(raw as Record<string, any>) };
  try {
    const v = JSON.parse(String(raw));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** 写库形态：空对象存 NULL（省空间，也让「有没有填过」一眼可判） */
export function stringifyExt(obj: Record<string, any>): string | null {
  const keys = Object.keys(obj || {});
  return keys.length ? JSON.stringify(obj) : null;
}

/** 小票/单据打印带出的字段 */
export function printableDefs(defs: CustomFieldDef[]): CustomFieldDef[] {
  return defs.filter((d) => d.enabled && d.showInPrint);
}

/** 单个值的归一化：返回 { ok, value, error }，供 buildExt 汇总 */
function normalizeValue(def: CustomFieldDef, raw: any): { ok: boolean; value?: any; error?: string } {
  const label = def.name;
  const empty = raw === undefined || raw === null || String(raw).trim() === '';
  if (empty) {
    if (def.required) return { ok: false, error: `请填写「${label}」` };
    // 非必填留空：开关存 0（"关"是明确状态），其余存 null（表示没填）
    return { ok: true, value: def.fieldType === 'switch' ? 0 : null };
  }
  switch (def.fieldType) {
    case 'number': {
      const n = Number(String(raw).trim());
      if (!Number.isFinite(n)) return { ok: false, error: `「${label}」必须是数字` };
      return { ok: true, value: n };
    }
    case 'date': {
      const s = String(raw).trim();
      // 只收 YYYY-MM-DD：日期格式五花八门，统一口径才能打印、排序
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return { ok: false, error: `「${label}」日期格式应为 2026-01-31` };
      const d = new Date(`${s}T00:00:00`);
      if (Number.isNaN(d.getTime())) return { ok: false, error: `「${label}」不是有效日期` };
      return { ok: true, value: s };
    }
    case 'select': {
      const s = String(raw).trim();
      if (!def.options.includes(s)) return { ok: false, error: `「${label}」只能选：${def.options.join(' / ')}` };
      return { ok: true, value: s };
    }
    case 'switch':
      return { ok: true, value: toBool(raw) ? 1 : 0 };
    default: {
      const s = String(raw).trim();
      if (s.length > TEXT_MAX) return { ok: false, error: `「${label}」不能超过 ${TEXT_MAX} 个字` };
      return { ok: true, value: s };
    }
  }
}

/**
 * 把前端提交的 ext + 库里已有值，合成最终要写库的对象。
 *
 * 为什么需要 existing：
 *   编辑商品时表单可能只提交了部分字段（老页面、批量改价工具），
 *   不能因为没带某个 key 就把客户之前填的值清掉。
 *
 * 返回值：
 *   - value：最终写库的完整对象（含停用字段的历史值，保证不被冲掉）
 *   - error：第一条校验失败的原因（服务层直接抛给前端）
 */
export function buildExt(
  defs: CustomFieldDef[],
  input: any,
  existing: Record<string, any> = {},
): { value: Record<string, any>; error?: string } {
  const src = input && typeof input === 'object' ? input : {};
  const value: Record<string, any> = { ...existing };
  for (const def of defs) {
    // 停用字段：不校验、不改动，历史值原样带着走
    if (!def.enabled) continue;
    const has = Object.prototype.hasOwnProperty.call(src, def.code);
    if (!has) {
      // 没提交这个 key：库里已有值就保留（部分提交场景）
      if (Object.prototype.hasOwnProperty.call(existing, def.code)) continue;
      // 新增且没值：用默认值过一遍校验（默认值本身不合法时这里会报出来）
      if (def.defaultValue !== '') {
        const r = normalizeValue(def, def.defaultValue);
        if (!r.ok) return { value, error: r.error };
        value[def.code] = r.value;
      } else {
        const r = normalizeValue(def, undefined);
        if (!r.ok) return { value, error: r.error };
        value[def.code] = r.value;
      }
      continue;
    }
    const r = normalizeValue(def, src[def.code]);
    if (!r.ok) return { value, error: r.error };
    value[def.code] = r.value;
  }
  // 未定义的 key 丢弃（只保留 defs 里出现过的 + 停用字段的历史值）
  const allowed = new Set(defs.map((d) => d.code));
  for (const k of Object.keys(value)) if (!allowed.has(k)) delete value[k];
  return { value };
}
