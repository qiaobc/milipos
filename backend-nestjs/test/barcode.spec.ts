import { parseScaleBarcode, isPluBarcode, pieceCount, scalePieceCount, DEFAULT_SCALE_CONFIG } from '../src/common/barcode';

describe('电子秤店内码解析 parseScaleBarcode', () => {
  test('13 位重量码：22 + 00001(PLU) + 01234(克) + 校验位', () => {
    const info = parseScaleBarcode('2200001012345', { rule: '13_weight' });
    expect(info).not.toBeNull();
    expect(info!.plu).toBe('00001');
    expect(info!.qty).toBe(1.234);
    expect(info!.amount).toBeUndefined();
    expect(info!.mode).toBe('weight');
  });

  test('13 位金额码：数值 5 位为分', () => {
    const info = parseScaleBarcode('2200001012345', { rule: '13_amount' });
    expect(info).not.toBeNull();
    expect(info!.mode).toBe('amount');
    expect(info!.amount).toBe(12.34);
    expect(info!.qty).toBeUndefined();
  });

  test('兼容少一位校验位的 12 位码', () => {
    const info = parseScaleBarcode('220000101234', { rule: '13_amount' });
    expect(info).not.toBeNull();
    expect(info!.plu).toBe('00001');
    expect(info!.amount).toBe(12.34);
  });

  test('18 位正向（金额在前、重量在后）', () => {
    // 22 + 00001 + 01234(1234分=12.34元) + 05678(5.678kg) + 5
    const info = parseScaleBarcode('220000101234056785', { rule18: '18_amount_weight' });
    expect(info).not.toBeNull();
    expect(info!.mode).toBe('both');
    expect(info!.amount).toBe(12.34);
    expect(info!.qty).toBe(5.678);
  });

  test('18 位反向（重量在前、金额在后）', () => {
    const info = parseScaleBarcode('220000105678012345', { rule18: '18_weight_amount' });
    expect(info).not.toBeNull();
    expect(info!.mode).toBe('both');
    expect(info!.qty).toBe(5.678);
    expect(info!.amount).toBe(12.34);
  });

  test('重量单位换算：500g / 100g / g', () => {
    const code = '2200001012345';
    expect(parseScaleBarcode(code, { unit: 'g' })!.qty).toBe(1.234);
    expect(parseScaleBarcode(code, { unit: '500g' })!.qty).toBe(0.617);
    expect(parseScaleBarcode(code, { unit: '100g' })!.qty).toBe(0.123);
  });

  test('自定义前缀码', () => {
    const info = parseScaleBarcode('2100001012345', { prefix: '21', rule: '13_amount' });
    expect(info).not.toBeNull();
    expect(info!.amount).toBe(12.34);
    expect(parseScaleBarcode('2200001012345', { prefix: '21' })).toBeNull();
  });

  test('EAN-13 校验位开启时拒绝错误校验码', () => {
    // 220000101234 的 EAN-13 校验位为 9
    expect(parseScaleBarcode('2200001012349', { check: true, rule: '13_amount' })).not.toBeNull();
    expect(parseScaleBarcode('2200001012345', { check: true, rule: '13_amount' })).toBeNull();
  });

  test('非法输入返回 null：非纯数字 / 长度不符 / 前缀不符 / 全 0', () => {
    expect(parseScaleBarcode('abc')).toBeNull();
    expect(parseScaleBarcode('')).toBeNull();
    expect(parseScaleBarcode('12345678')).toBeNull();
    expect(parseScaleBarcode('9900001012345')).toBeNull();
    expect(parseScaleBarcode('2200001000000')).toBeNull();
    expect(parseScaleBarcode(null as any)).toBeNull();
  });

  test('默认配置可用', () => {
    expect(DEFAULT_SCALE_CONFIG.prefix).toBe('22');
    expect(parseScaleBarcode('2200001012345')).not.toBeNull();
  });
});

describe('生鲜 5 位 PLU 码判定', () => {
  test('正好 5 位纯数字为 true', () => {
    expect(isPluBarcode('00001')).toBe(true);
    expect(isPluBarcode(' 12345 ')).toBe(true);
  });
  test('非 5 位或非纯数字为 false', () => {
    expect(isPluBarcode('1234')).toBe(false);
    expect(isPluBarcode('123456')).toBe(false);
    expect(isPluBarcode('1234a')).toBe(false);
    expect(isPluBarcode('')).toBe(false);
    expect(isPluBarcode(null as any)).toBe(false);
  });
});

describe('计件商品：秤码数值段认成件数', () => {
  test('右对齐：00005 是 5 件，00050 是 50 件，00012 是 12 件', () => {
    expect(pieceCount(5)).toBe(5);
    expect(pieceCount(50)).toBe(50);
    expect(pieceCount(12)).toBe(12);
    expect(pieceCount(0)).toBe(0);
  });

  test('左对齐：50000 是 5 件，12000 是 12 件', () => {
    expect(pieceCount(50000)).toBe(5);
    expect(pieceCount(12000)).toBe(12);
  });

  test('强制模式：tail / head', () => {
    expect(pieceCount(50000, 'tail')).toBe(50000);
    expect(pieceCount(5, 'head')).toBe(5);
  });

  test('13 位计件码：22 + 01712 + 00005 + 校验', () => {
    const info = parseScaleBarcode('2201712000052')!;
    expect(info.rawFirst).toBe(5);
    expect(scalePieceCount(info)).toBe(5);
  });

  test('13 位左对齐计件码：22 + 01712 + 50000 + 校验', () => {
    const info = parseScaleBarcode('2201712500002')!;
    expect(info.rawFirst).toBe(50000);
    expect(scalePieceCount(info)).toBe(5);
  });

  test('18 位正向（金额在前）：件数取后段', () => {
    const info = parseScaleBarcode('22017120060000005', { rule18: '18_amount_weight' })!;
    expect(info.rawFirst).toBe(600);
    expect(info.rawSecond).toBe(5);
    expect(scalePieceCount(info)).toBe(5);
  });

  test('18 位反向（重量在前）：件数取前段', () => {
    const info = parseScaleBarcode('220171200005006000', { rule18: '18_weight_amount' })!;
    expect(info.rawFirst).toBe(5);
    expect(info.rawSecond).toBe(600);
    expect(scalePieceCount(info)).toBe(5);
  });
});
