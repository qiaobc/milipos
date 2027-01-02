import { BizException, Code } from '../common/result';

/**
 * 一品多包装（多单位）公共工具。
 *
 * 口径：**库存永远按最小包装计**（inventory.quantity 的单位是最小包装，
 * 例如可乐按「瓶」记）。包装只是录入单位和展示单位：
 *   录入 1 箱(系数 24) → 库存 +24；
 *   库存 26 瓶，包装为 瓶/提(6)/箱(24) → 显示「1箱 2瓶」。
 */

export interface PackageNorm {
  name: string;
  factor: number;
  barcode: string | null;
  salePrice: number | null;
  isBase: boolean;
  sort: number;
}

export interface PackageBrief {
  name: string;
  factor: any;
  isBase?: any;
}

/**
 * 归一化前端提交的包装列表，并做口径校验。
 * 传 undefined/null 表示「本次不改包装」（老接口兼容）；传空数组表示清空包装。
 */
export function normalizePackages(input: any): PackageNorm[] | undefined {
  if (input === undefined || input === null) return undefined;
  if (!Array.isArray(input)) throw new BizException(Code.PARAM_ERROR, '包装信息格式不正确');
  const out: PackageNorm[] = [];
  const names = new Set<string>();
  for (let i = 0; i < input.length; i++) {
    const it = input[i] ?? {};
    const name = String(it.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, `第 ${i + 1} 行包装没有填名称`);
    if (name.length > 50) throw new BizException(Code.PARAM_ERROR, `包装名称「${name}」超过 50 个字`);
    if (names.has(name)) throw new BizException(Code.PARAM_ERROR, `包装名称「${name}」重复`);
    names.add(name);

    const factor = Number(it.factor ?? 1);
    if (!Number.isFinite(factor) || factor <= 0) {
      throw new BizException(Code.PARAM_ERROR, `包装「${name}」的换算系数必须大于 0`);
    }
    const isBase = it.isBase === true || Number(it.isBase) === 1;
    if (isBase && factor !== 1) {
      throw new BizException(Code.PARAM_ERROR, `「${name}」是最小包装，换算系数必须等于 1`);
    }
    // 生鲜双单位：换算系数既可能是倍数（1 条 = 10 盒），也可能是分数（1 盒 = 0.5kg）。
    // 原来这里强制非最小包装的系数必须大于 1，把「库存按 kg 记、按盒卖」直接堵死，故不再限制大小，只保留上面的大于 0
    const barcode = String(it.barcode ?? '').trim() || null;
    if (barcode && barcode.length > 64) throw new BizException(Code.PARAM_ERROR, `包装「${name}」的条码太长`);
    const rawPrice = it.salePrice;
    const salePrice = rawPrice === '' || rawPrice == null ? null : Number(rawPrice);
    if (salePrice != null && (!Number.isFinite(salePrice) || salePrice < 0)) {
      throw new BizException(Code.PARAM_ERROR, `包装「${name}」的售价不合法`);
    }
    out.push({ name, factor, barcode, salePrice, isBase, sort: i });
  }
  if (out.length) {
    const bases = out.filter((p) => p.isBase);
    if (bases.length !== 1) {
      throw new BizException(Code.PARAM_ERROR, '必须且只能有一条包装标记为「最小包装」');
    }
  }
  return out;
}

/** 取最小包装名，没有包装信息时回退到「个」 */
export function baseName(pkgs: PackageBrief[] = []): string {
  const base = pkgs.find((p) => p.isBase === true || Number(p.isBase) === 1);
  return base?.name || '个';
}

function fmtQty(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toFixed(3)));
}

/**
 * 组拆：把最小包装数量拆成「1箱 2瓶」这种展示文本。
 * 从大包装往小取整；小数（称重商品）不组拆，直接带最小包装名。
 */
export function splitQty(qty: any, pkgs: PackageBrief[] = []): string {
  const n = Number(qty);
  const base = baseName(pkgs);
  if (!Number.isFinite(n) || n === 0) return `0${base}`;
  if (!pkgs.length) return fmtQty(n);
  if (!Number.isInteger(Math.abs(n))) return `${fmtQty(n)}${base}`;

  const sign = n < 0 ? '-' : '';
  let rest = Math.abs(n);
  const ups = pkgs
    .filter((p) => !(p.isBase === true || Number(p.isBase) === 1) && Number(p.factor) > 1)
    .sort((a, b) => Number(b.factor) - Number(a.factor));
  const parts: string[] = [];
  for (const p of ups) {
    const f = Number(p.factor);
    const c = Math.floor(rest / f);
    if (c > 0) {
      parts.push(`${c}${p.name}`);
      rest -= c * f;
    }
  }
  if (rest > 0 || !parts.length) parts.push(`${fmtQty(rest)}${base}`);
  return sign + parts.join(' ');
}

/** 按包装折算成最小包装数量；factor 缺省按 1 处理 */
export function toBaseQty(qty: any, factor: any): number {
  const q = Number(qty);
  const f = Number(factor ?? 1);
  if (!Number.isFinite(q) || q <= 0) return 0;
  const safeF = Number.isFinite(f) && f > 0 ? f : 1;
  return Number((q * safeF).toFixed(3));
}
