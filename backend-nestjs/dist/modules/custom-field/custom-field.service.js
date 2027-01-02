"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CustomFieldService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const operation_log_service_1 = require("../system/operation-log.service");
const custom_field_util_1 = require("./custom-field.util");
let CustomFieldService = class CustomFieldService {
    db;
    opLog;
    constructor(db, opLog) {
        this.db = db;
        this.opLog = opLog;
    }
    async defs(entityRaw, includeDisabled = false) {
        const entity = (0, custom_field_util_1.normalizeEntity)(entityRaw);
        if (!entity)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '字段主体只能是商品或会员');
        const rows = await this.db.query(`SELECT * FROM sys_custom_field WHERE entity=? AND is_deleted=0${includeDisabled ? '' : ' AND enabled=1'}
       ORDER BY sort_no, id`, [entity]);
        return rows.map((r) => (0, custom_field_util_1.rowToDef)(r));
    }
    async defsAll(includeDisabled = true) {
        const rows = await this.db.query(`SELECT * FROM sys_custom_field WHERE is_deleted=0${includeDisabled ? '' : ' AND enabled=1'}
       ORDER BY entity, sort_no, id`);
        return rows.map((r) => (0, custom_field_util_1.rowToDef)(r));
    }
    async save(body) {
        const { def, error } = (0, custom_field_util_1.normalizeDef)(body);
        if (error || !def)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, error || '字段配置不合法');
        const dup = await this.db.one('SELECT id FROM sys_custom_field WHERE entity=? AND code=? AND is_deleted=0', [def.entity, def.code]);
        if (def.id) {
            const old = await this.db.one('SELECT * FROM sys_custom_field WHERE id=? AND is_deleted=0', [def.id]);
            if (!old)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '字段不存在');
            if (String(old.entity) !== def.entity)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '不允许把字段改挂到另一个主体');
            if (String(old.code) !== def.code) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '字段编码不允许修改（已录入的数据按编码对应）；要换编码请停用后新建');
            }
            if (dup && Number(dup.id) !== Number(def.id))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '字段编码已存在');
            await this.db.update('sys_custom_field', def.id, {
                name: def.name,
                field_type: def.fieldType,
                options: def.options.join(','),
                required: def.required ? 1 : 0,
                enabled: def.enabled ? 1 : 0,
                show_in_list: def.showInList ? 1 : 0,
                show_in_print: def.showInPrint ? 1 : 0,
                sort_no: def.sortNo,
                default_value: def.defaultValue,
                remark: def.remark,
            });
            await this.log(def.entity, `修改自定义字段「${def.name}」(${def.code})`);
            return { id: def.id };
        }
        if (dup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '字段编码已存在，换一个');
        const id = await this.db.insert('sys_custom_field', {
            entity: def.entity,
            code: def.code,
            name: def.name,
            field_type: def.fieldType,
            options: def.options.join(','),
            required: def.required ? 1 : 0,
            enabled: def.enabled ? 1 : 0,
            show_in_list: def.showInList ? 1 : 0,
            show_in_print: def.showInPrint ? 1 : 0,
            sort_no: def.sortNo,
            default_value: def.defaultValue,
            remark: def.remark,
            is_deleted: 0,
        });
        await this.log(def.entity, `新增自定义字段「${def.name}」(${def.code})`);
        return { id };
    }
    async remove(idRaw) {
        const id = Number(idRaw);
        if (!(id > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '字段不存在');
        const old = await this.db.one('SELECT * FROM sys_custom_field WHERE id=? AND is_deleted=0', [id]);
        if (!old)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '字段不存在');
        await this.db.execute('UPDATE sys_custom_field SET is_deleted=1, enabled=0 WHERE id=?', [id]);
        await this.log(String(old.entity), `删除自定义字段「${old.name}」(${old.code})`);
        return { id };
    }
    async extForSave(entityRaw, input, existingRaw = null) {
        const entity = (0, custom_field_util_1.normalizeEntity)(entityRaw);
        if (!entity)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '字段主体不合法');
        if (input === undefined || input === null)
            return existingRaw ? (0, custom_field_util_1.stringifyExt)((0, custom_field_util_1.parseExt)(existingRaw)) : null;
        const defs = await this.defs(entity, true);
        if (!defs.length)
            return existingRaw ? (0, custom_field_util_1.stringifyExt)((0, custom_field_util_1.parseExt)(existingRaw)) : null;
        const existing = (0, custom_field_util_1.parseExt)(existingRaw);
        const { value, error } = (0, custom_field_util_1.buildExt)(defs, input, existing);
        if (error)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, error);
        return (0, custom_field_util_1.stringifyExt)(value);
    }
    parse(raw) {
        return (0, custom_field_util_1.parseExt)(raw);
    }
    async printEntries(entityRaw, rawExt) {
        const entity = (0, custom_field_util_1.normalizeEntity)(entityRaw);
        if (!entity)
            return [];
        const defs = await this.defs(entity, true);
        const list = (0, custom_field_util_1.printableDefs)(defs);
        if (!list.length)
            return [];
        const ext = (0, custom_field_util_1.parseExt)(rawExt);
        return list
            .map((d) => ({ name: d.name, value: this.display(d, ext[d.code]) }))
            .filter((x) => x.value !== '');
    }
    display(def, v) {
        if (v === undefined || v === null || v === '')
            return '';
        if (def.fieldType === 'switch')
            return Number(v) === 1 || v === true ? '是' : '否';
        return String(v);
    }
    async log(entity, operation) {
        try {
            await this.opLog.write({ module: '系统设置', operation, result: '成功', params: { entity } });
        }
        catch {
        }
    }
};
exports.CustomFieldService = CustomFieldService;
exports.CustomFieldService = CustomFieldService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        operation_log_service_1.OperationLogService])
], CustomFieldService);
//# sourceMappingURL=custom-field.service.js.map