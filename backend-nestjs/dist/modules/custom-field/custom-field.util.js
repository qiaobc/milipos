"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CF_TYPES = exports.CF_ENTITIES = void 0;
exports.normalizeEntity = normalizeEntity;
exports.parseOptions = parseOptions;
exports.toBool = toBool;
exports.normalizeDef = normalizeDef;
exports.rowToDef = rowToDef;
exports.parseExt = parseExt;
exports.stringifyExt = stringifyExt;
exports.printableDefs = printableDefs;
exports.buildExt = buildExt;
exports.CF_ENTITIES = ['product', 'member'];
exports.CF_TYPES = ['text', 'number', 'date', 'select', 'switch'];
const TEXT_MAX = 200;
const CODE_RE = /^[a-z][a-z0-9_]{0,39}$/;
function normalizeEntity(v) {
    const s = String(v ?? '').trim().toLowerCase();
    return exports.CF_ENTITIES.includes(s) ? s : null;
}
function parseOptions(v) {
    if (Array.isArray(v)) {
        const out = v.map((x) => String(x ?? '').trim()).filter(Boolean);
        return Array.from(new Set(out));
    }
    const raw = String(v ?? '').replace(/[\r\n]+/g, ',').replace(/[，、；;]/g, ',');
    const out = raw.split(',').map((x) => x.trim()).filter(Boolean);
    return Array.from(new Set(out));
}
function toBool(v, def = false) {
    if (v === undefined || v === null || v === '')
        return def;
    if (typeof v === 'boolean')
        return v;
    const s = String(v).trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(s))
        return true;
    if (['0', 'false', 'no', 'off'].includes(s))
        return false;
    return def;
}
function normalizeDef(body) {
    const entity = normalizeEntity(body?.entity);
    if (!entity)
        return { error: '字段主体只能是商品(product)或会员(member)' };
    const name = String(body?.name ?? '').trim();
    if (!name)
        return { error: '字段名称不能为空' };
    if (name.length > 60)
        return { error: '字段名称不能超过 60 个字' };
    const code = String(body?.code ?? '').trim().toLowerCase();
    if (!code)
        return { error: '字段编码不能为空' };
    if (!CODE_RE.test(code))
        return { error: '字段编码只能用字母开头的字母、数字、下划线（最长 40 位）' };
    const fieldType = String(body?.fieldType ?? body?.field_type ?? 'text').trim().toLowerCase();
    if (!exports.CF_TYPES.includes(fieldType)) {
        return { error: '字段类型只能是 文本/数字/日期/下拉/开关' };
    }
    const options = parseOptions(body?.options);
    if (fieldType === 'select' && !options.length)
        return { error: '下拉字段至少要配置一个选项' };
    const defaultValue = String(body?.defaultValue ?? body?.default_value ?? '').trim();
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
function rowToDef(r) {
    return {
        id: Number(r.id),
        entity: normalizeEntity(r.entity),
        code: String(r.code),
        name: String(r.name),
        fieldType: String(r.field_type),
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
function parseExt(raw) {
    if (!raw)
        return {};
    if (typeof raw === 'object')
        return { ...raw };
    try {
        const v = JSON.parse(String(raw));
        return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    }
    catch {
        return {};
    }
}
function stringifyExt(obj) {
    const keys = Object.keys(obj || {});
    return keys.length ? JSON.stringify(obj) : null;
}
function printableDefs(defs) {
    return defs.filter((d) => d.enabled && d.showInPrint);
}
function normalizeValue(def, raw) {
    const label = def.name;
    const empty = raw === undefined || raw === null || String(raw).trim() === '';
    if (empty) {
        if (def.required)
            return { ok: false, error: `请填写「${label}」` };
        return { ok: true, value: def.fieldType === 'switch' ? 0 : null };
    }
    switch (def.fieldType) {
        case 'number': {
            const n = Number(String(raw).trim());
            if (!Number.isFinite(n))
                return { ok: false, error: `「${label}」必须是数字` };
            return { ok: true, value: n };
        }
        case 'date': {
            const s = String(raw).trim();
            if (!/^\d{4}-\d{2}-\d{2}$/.test(s))
                return { ok: false, error: `「${label}」日期格式应为 2026-01-31` };
            const d = new Date(`${s}T00:00:00`);
            if (Number.isNaN(d.getTime()))
                return { ok: false, error: `「${label}」不是有效日期` };
            return { ok: true, value: s };
        }
        case 'select': {
            const s = String(raw).trim();
            if (!def.options.includes(s))
                return { ok: false, error: `「${label}」只能选：${def.options.join(' / ')}` };
            return { ok: true, value: s };
        }
        case 'switch':
            return { ok: true, value: toBool(raw) ? 1 : 0 };
        default: {
            const s = String(raw).trim();
            if (s.length > TEXT_MAX)
                return { ok: false, error: `「${label}」不能超过 ${TEXT_MAX} 个字` };
            return { ok: true, value: s };
        }
    }
}
function buildExt(defs, input, existing = {}) {
    const src = input && typeof input === 'object' ? input : {};
    const value = { ...existing };
    for (const def of defs) {
        if (!def.enabled)
            continue;
        const has = Object.prototype.hasOwnProperty.call(src, def.code);
        if (!has) {
            if (Object.prototype.hasOwnProperty.call(existing, def.code))
                continue;
            if (def.defaultValue !== '') {
                const r = normalizeValue(def, def.defaultValue);
                if (!r.ok)
                    return { value, error: r.error };
                value[def.code] = r.value;
            }
            else {
                const r = normalizeValue(def, undefined);
                if (!r.ok)
                    return { value, error: r.error };
                value[def.code] = r.value;
            }
            continue;
        }
        const r = normalizeValue(def, src[def.code]);
        if (!r.ok)
            return { value, error: r.error };
        value[def.code] = r.value;
    }
    const allowed = new Set(defs.map((d) => d.code));
    for (const k of Object.keys(value))
        if (!allowed.has(k))
            delete value[k];
    return { value };
}
//# sourceMappingURL=custom-field.util.js.map