/**
 * 自定义字段规则层单测（不连数据库，纯函数）。
 * 锁的口径：
 *   - 编码、类型、下拉选项的合法性；
 *   - ext_json 的校验/合并规则（必填、类型、未知 key 丢弃、停用字段保值）。
 */
import {
  buildExt, normalizeDef, normalizeEntity, parseExt, parseOptions,
  printableDefs, rowToDef, stringifyExt, toBool, CustomFieldDef,
} from '../src/modules/custom-field/custom-field.util';

/** 造一个字段定义，省得每条用例都写全字段 */
function def(partial: Partial<CustomFieldDef>): CustomFieldDef {
  return {
    entity: 'product', code: 'x', name: 'X', fieldType: 'text', options: [],
    required: false, enabled: true, showInList: false, showInPrint: false,
    sortNo: 0, defaultValue: '', remark: '', ...partial,
  };
}

describe('自定义字段 · 定义归一化', () => {
  test('主体只认 product / member', () => {
    expect(normalizeEntity('product')).toBe('product');
    expect(normalizeEntity(' Member ')).toBe('member');
    expect(normalizeEntity('order')).toBeNull();
    expect(normalizeEntity('')).toBeNull();
  });

  test('编码必须字母开头，允许数字下划线，统一转小写', () => {
    const ok = normalizeDef({ entity: 'product', name: '货架号', code: 'Shelf_No', fieldType: 'text' });
    expect(ok.error).toBeUndefined();
    expect(ok.def!.code).toBe('shelf_no');

    expect(normalizeDef({ entity: 'product', name: 'x', code: '1abc' }).error).toContain('字母开头');
    expect(normalizeDef({ entity: 'product', name: 'x', code: 'a-b' }).error).toContain('字母开头');
    expect(normalizeDef({ entity: 'product', name: '', code: 'abc' }).error).toContain('名称');
  });

  test('下拉字段必须有选项，默认值必须在选项里；非下拉不留选项', () => {
    expect(normalizeDef({ entity: 'product', name: '等级', code: 'grade', fieldType: 'select' }).error)
      .toContain('选项');
    expect(normalizeDef({
      entity: 'product', name: '等级', code: 'grade', fieldType: 'select',
      options: 'A,B', defaultValue: 'C',
    }).error).toContain('默认值');

    const ok = normalizeDef({
      entity: 'product', name: '等级', code: 'grade', fieldType: 'select',
      options: 'A,B', defaultValue: 'B',
    });
    expect(ok.def!.options).toEqual(['A', 'B']);

    const text = normalizeDef({ entity: 'member', name: '车牌', code: 'car', fieldType: 'text', options: 'A,B' });
    expect(text.def!.options).toEqual([]);
  });

  test('选项分隔符兼容中文逗号/顿号/换行，去重保序', () => {
    expect(parseOptions('常温，冷藏、冷冻\n常温')).toEqual(['常温', '冷藏', '冷冻']);
    expect(parseOptions(['A', ' A ', 'B'])).toEqual(['A', 'B']);
  });

  test('布尔兼容多种写法', () => {
    expect(toBool('1')).toBe(true);
    expect(toBool('on')).toBe(true);
    expect(toBool('0', true)).toBe(false);
    expect(toBool(undefined, true)).toBe(true);
  });

  test('数据库行转定义（下划线转驼峰、选项拆数组）', () => {
    const d = rowToDef({
      id: 3, entity: 'member', code: 'car', name: '车牌', field_type: 'select',
      options: '鲁Q,苏A', required: 1, enabled: 1, show_in_list: 1, show_in_print: 0,
      sort_no: 2, default_value: '鲁Q', remark: '',
    });
    expect(d).toMatchObject({
      id: 3, entity: 'member', code: 'car', fieldType: 'select',
      options: ['鲁Q', '苏A'], required: true, showInList: true, showInPrint: false, sortNo: 2,
    });
  });
});

describe('自定义字段 · 值校验与合并', () => {
  const defs = [
    def({ code: 'shelf', name: '货架号', fieldType: 'text' }),
    def({ code: 'days', name: '临期天数', fieldType: 'number', required: true }),
    def({ code: 'made', name: '生产日期', fieldType: 'date' }),
    def({ code: 'grade', name: '等级', fieldType: 'select', options: ['A', 'B'] }),
    def({ code: 'cold', name: '冷链', fieldType: 'switch' }),
    def({ code: 'old', name: '老字段', fieldType: 'text', enabled: false }),
  ];

  test('必填没填直接给中文原因', () => {
    const r = buildExt(defs, { shelf: 'A1' }, {});
    expect(r.error).toBe('请填写「临期天数」');
  });

  test('类型校验：数字/日期/下拉', () => {
    expect(buildExt(defs, { days: 'abc' }, {}).error).toContain('必须是数字');
    expect(buildExt(defs, { days: 3, made: '2026/01/01' }, {}).error).toContain('日期格式');
    expect(buildExt(defs, { days: 3, grade: 'C' }, {}).error).toContain('只能选');
  });

  test('合法值归一化：数字转 number、开关转 0/1、文本 trim', () => {
    const r = buildExt(defs, { days: '7', shelf: ' A1 ', cold: 'on', grade: 'B' }, {});
    expect(r.error).toBeUndefined();
    expect(r.value).toMatchObject({ days: 7, shelf: 'A1', cold: 1, grade: 'B' });
  });

  test('没提交的 key 保留库里原值（部分提交不清数据）', () => {
    const r = buildExt(defs, { shelf: 'B2' }, { days: 7, made: '2026-01-01' });
    expect(r.error).toBeUndefined();
    expect(r.value).toMatchObject({ shelf: 'B2', days: 7, made: '2026-01-01' });
  });

  test('停用字段不校验、值原样保留', () => {
    const r = buildExt(defs, { days: 1 }, { old: '历史值' });
    expect(r.value.old).toBe('历史值');
  });

  test('未定义的 key 一律丢弃，不写库', () => {
    const r = buildExt(defs, { days: 1, hacker: 'x' }, {});
    expect(r.value).not.toHaveProperty('hacker');
  });

  test('新增时用默认值补位并校验默认值本身', () => {
    const withDefault = [def({ code: 'grade', name: '等级', fieldType: 'select', options: ['A'], defaultValue: 'A' })];
    const r = buildExt(withDefault, {}, {});
    expect(r.value.grade).toBe('A');
  });

  test('ext_json 解析容错与空值口径', () => {
    expect(parseExt('{"a":1}')).toEqual({ a: 1 });
    expect(parseExt('坏数据')).toEqual({});
    expect(parseExt('[1,2]')).toEqual({});
    expect(parseExt(null)).toEqual({});
    expect(stringifyExt({})).toBeNull();
    expect(stringifyExt({ a: 1 })).toBe('{"a":1}');
  });

  test('打印只带 show_in_print 的启用字段', () => {
    const list = printableDefs([
      def({ code: 'a', showInPrint: true }),
      def({ code: 'b', showInPrint: false }),
      def({ code: 'c', showInPrint: true, enabled: false }),
    ]);
    expect(list.map((d) => d.code)).toEqual(['a']);
  });
});
