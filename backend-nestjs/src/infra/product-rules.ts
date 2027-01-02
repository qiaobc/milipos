import { Injectable } from '@nestjs/common';
import { DbService } from './db';
import { BizException, Code } from '../common/result';
import { DEFAULT_SCALE_CONFIG, ScaleConfig, ScaleRule, ScaleRule18, ScaleWeightUnit } from '../common/barcode';

export type RuleType = 'switch' | 'number' | 'select';

export interface RuleDef {
  key: string;
  name: string;
  type: RuleType;
  defaultValue: any;
  remark: string;
  group: string;
  min?: number;
  max?: number;
  options?: Array<{ label: string; value: any }>;
}

/**
 * 商品设置项（档案设置 → 商品设置）。
 * 全部为全局配置（store_id=0），保存后立即影响商品档案与类别校验。
 */
export const PRODUCT_RULE_DEFS: RuleDef[] = [
  { key: 'productNameDuplicate', name: '商品名称允许重复', type: 'switch', defaultValue: true, group: '基础校验', remark: '关闭后保存商品时按名称查重' },
  // 商品编码是系统唯一码：必填、不允许重复，不再作为可配开关（见 2.22 建码规则）
  { key: 'productBarcodeDuplicate', name: '条码允许重复', type: 'switch', defaultValue: true, group: '基础校验', remark: '国际条码本身会重复（同码不同规格/包装），默认允许；商品唯一性由商品编码保证' },
  { key: 'productBarcodeRequired', name: '条码必须录入', type: 'switch', defaultValue: false, group: '必填规则', remark: '新增商品时条码不允许留空' },
  { key: 'productCategoryRequired', name: '商品类别必填', type: 'switch', defaultValue: false, group: '必填规则', remark: '保存商品时必须选择类别' },
  { key: 'productLeafCategoryRequired', name: '必须选择末级类别', type: 'switch', defaultValue: false, group: '必填规则', remark: '开启后商品只能挂到没有下级的类别' },
  { key: 'productBrandRequired', name: '品牌必填', type: 'switch', defaultValue: false, group: '必填规则', remark: '保存商品时必须选择品牌' },
  { key: 'productUnitRequired', name: '单位必填', type: 'switch', defaultValue: false, group: '必填规则', remark: '保存商品时必须选择单位' },
  { key: 'productCategoryMaxLevel', name: '商品类别最大级数', type: 'number', defaultValue: 3, min: 2, max: 5, group: '类别规则', remark: '类别树允许的最大层级，可设 2~5 级' },
  { key: 'productCategoryNameDuplicate', name: '同级类别名称允许重复', type: 'switch', defaultValue: false, group: '类别规则', remark: '常见规则：同一上级下是否允许同名类别' },
  { key: 'productPriceGeCost', name: '零售价不得低于进价', type: 'switch', defaultValue: false, group: '价格与默认', remark: '保存商品时校验售价 ≥ 成本价' },
  { key: 'productDefaultStatus', name: '新增商品默认状态', type: 'select', defaultValue: 1, group: '价格与默认', remark: '新增商品时默认的生命周期状态（1新品 2正常 3停购 4停售 5淘汰）', options: [{ label: '新品', value: 1 }, { label: '正常', value: 2 }, { label: '停购', value: 3 }, { label: '停售', value: 4 }, { label: '淘汰', value: 5 }] },
  { key: 'productAllowNegativeStock', name: '允许负库存销售', type: 'switch', defaultValue: true, group: '库存规则', remark: '开启后库存不足仍可销售，库存扣减为负数；关闭后库存不足直接拦截销售' },

  // ---------- 生鲜码 / 电子秤（店内码与电子秤条码规则） ----------
  { key: 'productFreshBarcodeAuto', name: '生鲜商品自动生成 5 位码', type: 'switch', defaultValue: true, group: '生鲜码 / 电子秤', remark: '新增生鲜/称重商品时按 00001 起自动发号，作为电子秤的 PLU 码；关闭则需手工录入' },
  {
    key: 'productScaleBarcodeRule', name: '13位称重条码规则', type: 'select', defaultValue: '13_weight', group: '生鲜码 / 电子秤',
    remark: '13 位=前缀2+商品码5+数值5+校验1；本项决定 13 位那 5 位数值是重量还是金额',
    options: [
      { label: '13 位 重量码', value: '13_weight' },
      { label: '13 位 金额码', value: '13_amount' },
    ],
  },
  {
    key: 'productScale18Rule', name: '18位称重条码规则', type: 'select', defaultValue: '18_amount_weight', group: '生鲜码 / 电子秤',
    remark: '18 位=前缀2+商品码5+数值5+数值5+校验1；按电子秤打码顺序选（金额在前 或 重量在前）。与 13 位规则互不冲突，可同时生效',
    options: [
      { label: '18 位 金额+重量（正）', value: '18_amount_weight' },
      { label: '18 位 重量+金额（反）', value: '18_weight_amount' },
    ],
  },
  {
    key: 'productScaleBarcodePrefix', name: '店内码前缀', type: 'select', defaultValue: '22', group: '生鲜码 / 电子秤',
    remark: 'GB/T 18283 规定前缀码 20~29；必须与电子秤上设置的两位前缀一致，否则扫不出来',
    options: [20, 21, 22, 23, 24, 25, 26, 27, 28, 29].map((n) => ({ label: String(n), value: String(n) })),
  },
  {
    key: 'productScaleWeightUnit', name: '秤上重量单位', type: 'select', defaultValue: 'kg', group: '生鲜码 / 电子秤',
    remark: '电子秤里重量数值的单位，按秤「重量单位」设置选；选错会导致重量差成倍数',
    options: [
      { label: 'kg（千克）', value: 'kg' },
      { label: '500g（半公斤）', value: '500g' },
      { label: '100g', value: '100g' },
      { label: '50g', value: '50g' },
      { label: '10g', value: '10g' },
      { label: 'g（克）', value: 'g' },
    ],
  },
  { key: 'productScaleBarcodeCheck', name: '校验条码校验位', type: 'switch', defaultValue: false, group: '生鲜码 / 电子秤', remark: '开启后 13 位秤码按 EAN-13 校验末位；很多秤固定打 0，扫不出来时可关掉' },
];

@Injectable()
export class ProductRulesService {
  constructor(private db: DbService) {}

  async all(): Promise<Record<string, any>> {
    const rows = await this.db.query<any[]>(
      "SELECT config_key,config_value FROM sys_config WHERE store_id=0 AND config_key LIKE 'product%'",
    );
    const map = new Map(rows.map((r) => [r.config_key, r.config_value]));
    const values: Record<string, any> = {};
    PRODUCT_RULE_DEFS.forEach((d) => {
      const raw = map.get(d.key);
      values[d.key] = raw === undefined || raw === null ? d.defaultValue : this.parse(raw, d);
    });
    return values;
  }

  async get<T = any>(key: string): Promise<T> {
    return (await this.all())[key] as T;
  }

  /** 电子秤秤码规则（商品设置里改，扫码接口与收银台都按它解析；13/18 位同时生效） */
  async scaleConfig(): Promise<ScaleConfig> {
    const v = await this.all();
    const rule = String(v.productScaleBarcodeRule || DEFAULT_SCALE_CONFIG.rule) as ScaleRule;
    const rule18 = String(v.productScale18Rule || DEFAULT_SCALE_CONFIG.rule18) as ScaleRule18;
    const unit = String(v.productScaleWeightUnit || DEFAULT_SCALE_CONFIG.unit) as ScaleWeightUnit;
    return {
      prefix: String(v.productScaleBarcodePrefix || DEFAULT_SCALE_CONFIG.prefix),
      rule: (['13_weight', '13_amount'].includes(rule) ? rule : '13_weight') as ScaleRule,
      rule18: (['18_amount_weight', '18_weight_amount'].includes(rule18) ? rule18 : '18_amount_weight') as ScaleRule18,
      unit: (['kg', '500g', '100g', '50g', '10g', 'g'].includes(unit) ? unit : DEFAULT_SCALE_CONFIG.unit) as ScaleWeightUnit,
      check: v.productScaleBarcodeCheck === true,
    };
  }

  async describe() {
    const values = await this.all();
    return {
      values,
      items: PRODUCT_RULE_DEFS.map((d) => ({ ...d, value: values[d.key] })),
    };
  }

  async save(body: any) {
    const values = await this.all();
    for (const d of PRODUCT_RULE_DEFS) {
      if (!body || !(d.key in body)) continue;
      let v: any = body[d.key];
      if (d.type === 'switch') {
        v = v === true || v === 'true' || v === 1 || v === '1';
      } else if (d.type === 'number') {
        v = Number(v);
        if (!Number.isFinite(v)) throw new BizException(Code.PARAM_ERROR, `${d.name}必须是数字`);
        if ((d.min != null && v < d.min) || (d.max != null && v > d.max)) {
          throw new BizException(Code.PARAM_ERROR, `${d.name}范围为 ${d.min}~${d.max}`);
        }
      } else if (d.type === 'select') {
        const hit = d.options?.find((o) => String(o.value) === String(v));
        if (!hit) throw new BizException(Code.PARAM_ERROR, `${d.name}取值不合法`);
        v = hit.value;
      }
      await this.db.execute(
        `INSERT INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)
         ON DUPLICATE KEY UPDATE config_value=VALUES(config_value), remark=VALUES(remark)`,
        [d.key, String(v), d.name],
      );
      values[d.key] = v;
    }
    return this.describe();
  }

  private parse(raw: any, d: RuleDef): any {
    if (d.type === 'switch') return String(raw) === 'true' || String(raw) === '1';
    if (d.type === 'number') return Number(raw);
    if (d.type === 'select') {
      const hit = d.options?.find((o) => String(o.value) === String(raw));
      return hit ? hit.value : raw;
    }
    return raw;
  }
}
