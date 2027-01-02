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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
var MemberService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MEMBER_EXTERNAL_CHANNELS = exports.MEMBER_REQUIRED_FIELDS = exports.MemberService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const member_pricing_1 = require("../../common/member-pricing");
const member_balance_1 = require("../../common/member-balance");
const member_account_1 = require("../../common/member-account");
const code_1 = require("../../infra/code");
const operation_log_service_1 = require("../system/operation-log.service");
const taimi_service_1 = require("../taimi/taimi.service");
const taimi_channels_1 = require("../taimi/taimi-channels");
const fin_service_1 = require("../fin/fin.service");
const custom_field_service_1 = require("../custom-field/custom-field.service");
const MEMBER_LOG_MODULE = '会员管理';
const MEMBER_LEDGER_TYPE = {
    1: '充值', 2: '消费', 3: '退款退回', 4: '手工调整', 5: '签到', 6: '冲正', 7: '抽奖', 8: '积分兑换', 9: '期初结转', 10: '券集市购券',
};
const money2 = (v) => (v === null || v === undefined ? null : Number(v).toFixed(2));
const dt2 = (v) => {
    if (!v)
        return null;
    const d = v instanceof Date ? v : new Date(v);
    if (isNaN(d.getTime()))
        return String(v);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
let MemberService = MemberService_1 = class MemberService {
    db;
    codes;
    opLog;
    taimi;
    fin;
    custom;
    constructor(db, codes, opLog, taimi, fin, custom) {
        this.db = db;
        this.codes = codes;
        this.opLog = opLog;
        this.taimi = taimi;
        this.fin = fin;
        this.custom = custom;
    }
    async list(keyword, page = 1, size = 20, phone, extRaw) {
        const storeId = (0, context_1.currentStoreId)();
        const conds = ['is_deleted=0'];
        const condParams = [];
        if (storeId > 0) {
            conds.push('(store_id=? OR store_id=0)');
            condParams.push(storeId);
        }
        const phoneExact = String(phone || '').trim();
        if (phoneExact) {
            conds.push('phone=?');
            condParams.push(phoneExact);
        }
        if (extRaw) {
            try {
                const ext = JSON.parse(String(extRaw));
                if (ext && typeof ext === 'object' && !Array.isArray(ext)) {
                    for (const [k, v] of Object.entries(ext)) {
                        if (!/^[a-z][a-z0-9_]{0,39}$/.test(k))
                            continue;
                        const val = String(v ?? '').trim();
                        if (!val)
                            continue;
                        conds.push('JSON_UNQUOTE(JSON_EXTRACT(ext_json, ?)) LIKE ?');
                        condParams.push(`$.${k}`, `%${val}%`);
                    }
                }
            }
            catch {
            }
        }
        const cond = conds.join(' AND ');
        const kw = String(keyword || '').trim();
        let totalSql = `SELECT COUNT(*) c FROM member WHERE ${cond}`;
        let totalParams = [...condParams];
        let totalFallbackSql = '';
        let totalFallbackParams = [];
        let pageSql = `SELECT id FROM member WHERE ${cond} ORDER BY id DESC LIMIT ? OFFSET ?`;
        let pageParams = [...condParams, size, (page - 1) * size];
        const pureList = !kw && !phoneExact && !extRaw && storeId <= 0;
        if (pureList) {
            totalFallbackSql = totalSql;
            totalFallbackParams = [...totalParams];
            totalSql = `SELECT COUNT(*) c FROM member FORCE INDEX (idx_member_del_id) WHERE ${cond}`;
            pageSql = `SELECT id FROM member FORCE INDEX (idx_member_del_id) WHERE ${cond} ORDER BY id DESC LIMIT ? OFFSET ?`;
        }
        const storeScopedList = storeId > 0 && !kw && !phoneExact && !extRaw;
        if (storeScopedList) {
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
            const tail4 = /^\d{4}$/.test(kw);
            const numOnly = /^\d+$/.test(kw);
            let decided = false;
            const useUnion = (sql, ps) => {
                totalSql = `SELECT COUNT(*) c FROM (${sql}) t`;
                totalParams = ps;
                pageSql = `SELECT id FROM (${sql}) t ORDER BY id DESC LIMIT ? OFFSET ?`;
                pageParams = [...ps, size, (page - 1) * size];
                decided = true;
            };
            const probeUnion = async (sql, ps) => {
                try {
                    const hit = await this.db.one(`SELECT 1 x FROM (${sql}) t LIMIT 1`, ps);
                    return !!hit;
                }
                catch {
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
                const rev = kw.split('').reverse().join('');
                const tailSql = `SELECT id FROM member WHERE ${cond} AND phone_rev LIKE ?`;
                const tailParams = [...condParams, `${rev}%`];
                const tailHit = await probeUnion(tailSql, tailParams);
                if (tailHit)
                    useUnion(tailSql, tailParams);
                else if (tailHit === false) {
                    const all = [...this.keywordPrefixBranches(kw, cond, condParams), ...this.keywordMidBranches(kw, cond, condParams)];
                    const u = all.map((b) => b.sql).join(' UNION ');
                    const ps = all.reduce((acc, b) => acc.concat(b.params), []);
                    const hit = await probeUnion(u, ps);
                    if (hit)
                        useUnion(u, ps);
                    else if (hit === false) {
                        totalSql = 'SELECT 0 c';
                        totalParams = [];
                        pageSql = 'SELECT id FROM member WHERE 1=0';
                        pageParams = [];
                        decided = true;
                    }
                }
            }
            else if (numOnly) {
                const pre = this.keywordPrefixBranches(kw, cond, condParams);
                const preSql = pre.map((b) => b.sql).join(' UNION ');
                const preParams = pre.reduce((acc, b) => acc.concat(b.params), []);
                const preHit = await probeUnion(preSql, preParams);
                if (preHit)
                    useUnion(preSql, preParams);
                else if (preHit === false) {
                    const mid = this.keywordMidBranches(kw, cond, condParams);
                    const midSql = mid.map((b) => b.sql).join(' UNION ');
                    const midParams = mid.reduce((acc, b) => acc.concat(b.params), []);
                    const midHit = midSql ? await probeUnion(midSql, midParams) : false;
                    if (midHit)
                        useUnion(midSql, midParams);
                }
            }
            else if (/^[\u4e00-\u9fff]$/.test(kw)) {
                const oneSql = `SELECT id FROM member WHERE ${cond} AND name LIKE ?`;
                const oneParams = [...condParams, `%${kw}%`];
                const oneHit = await probeUnion(oneSql, oneParams);
                if (oneHit)
                    useUnion(oneSql, oneParams);
                else if (oneHit === false) {
                    totalSql = 'SELECT 0 c';
                    totalParams = [];
                    pageSql = 'SELECT id FROM member WHERE 1=0';
                    pageParams = [];
                    decided = true;
                }
            }
            else {
                const all = [...this.keywordPrefixBranches(kw, cond, condParams), ...this.keywordMidBranches(kw, cond, condParams)];
                const u = all.map((b) => b.sql).join(' UNION ');
                const ps = all.reduce((acc, b) => acc.concat(b.params), []);
                const hit = await probeUnion(u, ps);
                if (hit)
                    useUnion(u, ps);
                else if (hit === false && this.ngramTrusted(kw)) {
                    totalSql = 'SELECT 0 c';
                    totalParams = [];
                    pageSql = 'SELECT id FROM member WHERE 1=0';
                    pageParams = [];
                    decided = true;
                }
            }
            if (!decided)
                fuzzyFallback();
        }
        const totalRow = await this.db.one(totalSql, totalParams).catch((e) => {
            if (!totalFallbackSql)
                throw e;
            return this.db.one(totalFallbackSql, totalFallbackParams);
        });
        const total = Number(totalRow?.c || 0);
        const idRows = await this.db.query(pageSql, pageParams);
        const ids = idRows.map((r) => Number(r.id)).filter((n) => n > 0);
        const rows = ids.length
            ? await this.db.query(`SELECT m.*, s.name store_name FROM member m LEFT JOIN store s ON s.id=m.store_id
          WHERE m.id IN (${ids.map(() => '?').join(',')}) ORDER BY m.id DESC`, ids)
            : [];
        await this.markTaimiChannels(rows);
        await this.markChannelSnaps(rows);
        return { records: rows.map((r) => this.vo(r)), total, page, size };
    }
    async markChannelSnaps(rows) {
        if (!rows.length)
            return;
        const mp = await this.loadChannelSnaps(rows.map((r) => Number(r.id)));
        for (const r of rows)
            r.channel_snaps = mp.get(Number(r.id)) || [];
    }
    async markTaimiChannels(rows) {
        if (!rows.length)
            return;
        const ids = rows.map((r) => Number(r.id)).filter((n) => n > 0);
        const byId = new Map();
        if (ids.length) {
            const marks = await this.db.query(`SELECT l.member_card_id mid, pm.code code FROM taimi_point_log l
           JOIN payment_method pm ON pm.id=l.payment_id
          WHERE l.member_card_id IN (${ids.map(() => '?').join(',')})
          GROUP BY l.member_card_id, pm.code`, ids);
            for (const m of marks) {
                const code = String(m.code || '').toUpperCase();
                if (code !== 'TAIMI' && code !== 'JINGYOUMI')
                    continue;
                const key = Number(m.mid);
                if (!byId.has(key))
                    byId.set(key, new Set());
                byId.get(key).add(code);
            }
        }
        for (const r of rows) {
            const set = byId.get(Number(r.id)) || new Set();
            const src = String(r.register_source || '').trim();
            if (src.includes('太米'))
                set.add('TAIMI');
            if (src.includes('鲸有米'))
                set.add('JINGYOUMI');
            r.taimi_channels = ['TAIMI', 'JINGYOUMI'].filter((c) => set.has(c));
        }
    }
    keywordPrefixBranches(kw, cond, condParams) {
        const esc = kw.replace(/[\\%_]/g, (s) => `\\${s}`);
        const like = `${esc}%`;
        const fields = [];
        if (kw.length >= 3)
            fields.push('phone', 'card_no', 'member_no');
        fields.push('name');
        const out = fields.map((f) => ({
            sql: `SELECT id FROM member WHERE ${cond} AND ${f} LIKE ?`,
            params: [...condParams, like],
        }));
        if (/^\d{4,}$/.test(kw)) {
            out.push({
                sql: `SELECT id FROM member WHERE ${cond} AND phone_rev LIKE ?`,
                params: [...condParams, `${kw.split('').reverse().join('')}%`],
            });
        }
        return out;
    }
    keywordMidBranches(kw, cond, condParams) {
        const out = [];
        if (kw.length < 2)
            return out;
        if (/[\u4e00-\u9fff]/.test(kw)) {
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
    ngramTrusted(kw) {
        return /[\u4e00-\u9fff]/.test(kw) && kw.length >= 2 && !/\s/.test(kw);
    }
    async identify(keyword) {
        const storeId = (0, context_1.currentStoreId)();
        const m = await this.db.one(storeId > 0
            ? `SELECT * FROM member WHERE is_deleted=0 AND (phone=? OR card_no=?)
             AND (store_id=? OR store_id=0) LIMIT 1`
            : 'SELECT * FROM member WHERE is_deleted=0 AND (phone=? OR card_no=?) LIMIT 1', storeId > 0 ? [keyword, keyword, storeId] : [keyword, keyword]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员未建档');
        return await this.voWithPolicy(m);
    }
    memberVisibleWhere(storeId) {
        return storeId > 0
            ? { sql: ' AND (store_id=? OR store_id=0)', params: [storeId] }
            : { sql: '', params: [] };
    }
    async detail(id) {
        const storeId = (0, context_1.currentStoreId)();
        const vis = this.memberVisibleWhere(storeId);
        const m = await this.db.one(`SELECT * FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        const base = await this.voWithPolicy(m);
        return { ...base, externals: await this.loadExternals(id) };
    }
    async syncTaimi(id) {
        const storeId = (0, context_1.currentStoreId)();
        const vis = this.memberVisibleWhere(storeId);
        const m = await this.db.one(`SELECT id, name, phone FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        const phone = String(m.phone || '').trim();
        if (!/^1[3-9]\d{9}$/.test(phone)) {
            const msg = '该会员没有合法手机号，无法同步太米';
            await this.db.execute('UPDATE member SET taimi_sync_status=2, taimi_sync_msg=?, taimi_synced_at=NOW() WHERE id=?', [msg, id]);
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, msg);
        }
        let data;
        try {
            data = await this.taimi.queryMember(phone, storeId, 'TAIMI');
        }
        catch (e) {
            const msg = String(e?.message || '太米会员查询失败').slice(0, 200);
            await this.db.execute('UPDATE member SET taimi_sync_status=2, taimi_sync_msg=?, taimi_synced_at=NOW() WHERE id=?', [msg, id]);
            await this.saveSnap(id, 'TAIMI', { status: 2, msg });
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, msg);
        }
        const points = Math.floor(Number(data.points) || 0);
        const balance = Number(data.balance || 0);
        await this.db.execute(`UPDATE member SET taimi_points=?, taimi_balance=?, taimi_sync_status=1,
              taimi_sync_msg='', taimi_synced_at=NOW() WHERE id=?`, [points, balance.toFixed(2), id]);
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
    async syncThirdParty(id) {
        const storeId = (0, context_1.currentStoreId)();
        const vis = this.memberVisibleWhere(storeId);
        const m = await this.db.one(`SELECT id, name, phone FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        const phone = String(m.phone || '').trim();
        const allCodes = taimi_channels_1.TAIMI_FAMILY.map((f) => f.code);
        if (!/^1[3-9]\d{9}$/.test(phone)) {
            const msg = '该会员没有合法手机号，无法同步第三方积分';
            for (const c of allCodes)
                await this.saveSnap(id, c, { status: 2, msg });
            await this.db.execute('UPDATE member SET taimi_sync_status=2, taimi_sync_msg=?, taimi_synced_at=NOW() WHERE id=?', [msg, id]);
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, msg);
        }
        const results = [];
        for (const ch of taimi_channels_1.TAIMI_FAMILY) {
            const code = ch.code;
            let cfg = null;
            try {
                cfg = await this.taimi.config(storeId, code);
            }
            catch {
                cfg = null;
            }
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
                if (code === 'TAIMI') {
                    await this.db.execute(`UPDATE member SET taimi_points=?, taimi_balance=?, taimi_sync_status=1,
                    taimi_sync_msg='', taimi_synced_at=NOW() WHERE id=?`, [points, balance.toFixed(2), id]);
                }
                results.push({
                    code, name: ch.name, ok: true, points, balance,
                    extMemberId: data.memberId, extName: data.name,
                    ratio: data.ratio, yuanAvailable: data.yuanAvailable,
                });
            }
            catch (e) {
                const raw = String(e?.message || `${ch.name}会员查询失败`);
                if (/未查询到|查询不到|不存在|没有找到|查无/.test(raw)) {
                    const note = `该手机号未在${ch.name}开卡`;
                    await this.saveSnap(id, code, { status: 0, msg: note });
                    results.push({ code, name: ch.name, ok: false, skipped: true, noMember: true, msg: note });
                    continue;
                }
                const msg = raw.slice(0, 200);
                await this.saveSnap(id, code, { status: 2, msg });
                if (code === 'TAIMI') {
                    await this.db.execute('UPDATE member SET taimi_sync_status=2, taimi_sync_msg=?, taimi_synced_at=NOW() WHERE id=?', [msg, id]);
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
    async saveSnap(memberId, code, d) {
        try {
            await this.db.execute(`INSERT INTO member_channel_snapshot
           (member_id, channel_code, ext_member_id, ext_name, points, balance, sync_status, sync_msg, synced_at)
         VALUES (?,?,?,?,?,?,?,?,NOW())
         ON DUPLICATE KEY UPDATE
           ext_member_id = IF(VALUES(sync_status)=1, VALUES(ext_member_id), ext_member_id),
           ext_name      = IF(VALUES(sync_status)=1, VALUES(ext_name), ext_name),
           points        = IF(VALUES(sync_status)=1, VALUES(points), points),
           balance       = IF(VALUES(sync_status)=1, VALUES(balance), balance),
           sync_status   = VALUES(sync_status),
           sync_msg      = VALUES(sync_msg),
           synced_at     = NOW()`, [
                memberId, code, d.extMemberId || null, d.extName || null,
                Math.max(0, Math.floor(Number(d.points) || 0)), Number(d.balance || 0).toFixed(2),
                d.status, d.status === 1 ? '' : String(d.msg || '').slice(0, 200),
            ]);
        }
        catch {
        }
    }
    async loadChannelSnaps(ids) {
        const mp = new Map();
        const clean = ids.map((n) => Number(n)).filter((n) => n > 0);
        if (!clean.length)
            return mp;
        const rows = await this.db.query(`SELECT * FROM member_channel_snapshot
        WHERE member_id IN (${clean.map(() => '?').join(',')})`, clean).catch(() => []);
        const order = taimi_channels_1.TAIMI_FAMILY.map((f) => f.code);
        for (const r of rows) {
            const k = Number(r.member_id);
            if (!mp.has(k))
                mp.set(k, []);
            mp.get(k).push(this.snapVo(r));
        }
        for (const [k, arr] of mp) {
            arr.sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));
            mp.set(k, arr);
        }
        return mp;
    }
    snapVo(r) {
        const code = String(r.channel_code || '').toUpperCase();
        const ch = (0, taimi_channels_1.channelByCode)(code);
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
    async create(data, sourceHint) {
        const storeId = (0, context_1.currentStoreId)();
        let memberNo = String(data?.memberNo ?? '').trim();
        if (!memberNo) {
            const codeCfg = await this.codes.settings();
            if (codeCfg.member.auto)
                memberNo = await this.codes.next('member_no', { storeId });
        }
        if (!memberNo)
            memberNo = `M${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
        const settings = await this.fieldSettings();
        const payload = await this.normalizeProfile(data, settings);
        this.assertRequired(payload, settings.requiredFields);
        await this.assertPhoneUnique(payload.phone, 0);
        const registerSource = String(payload.register_source || '').trim()
            || String(sourceHint || '').trim() || '门店开卡';
        const id = await this.db.insert('member', {
            store_id: storeId,
            member_no: memberNo,
            ...payload,
            register_source: registerSource,
            level_id: data.levelId ?? null,
            balance: 0,
            points: 0,
            total_consumption: 0,
            consumption_count: 0,
            ext_json: await this.custom.extForSave('member', data?.ext),
            status: payload.status ?? 1,
        });
        await (0, member_account_1.ensureMemberAccount)(this.db, id);
        await this.saveExternals(id, data?.externals);
        await this.opLog.write({
            module: MEMBER_LOG_MODULE,
            operation: `新增会员 ${payload.name || ''}（${memberNo}）`,
            params: { memberId: id, memberNo, name: payload.name, phone: payload.phone, registerSource },
            result: '开卡成功',
        });
        return this.detail(id);
    }
    async update(id, data) {
        const storeId = (0, context_1.currentStoreId)();
        const vis = this.memberVisibleWhere(storeId);
        const m = await this.db.one(`SELECT * FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        const settings = await this.fieldSettings();
        const payload = await this.normalizeProfile(data, settings, m);
        payload.register_source = String(payload.register_source || '').trim()
            || String(m.register_source || '').trim() || '门店开卡';
        this.assertRequired(payload, settings.requiredFields);
        await this.assertPhoneUnique(payload.phone, id);
        const extJson = await this.custom.extForSave('member', data?.ext, m.ext_json);
        await this.db.execute(`UPDATE member SET name=?, avatar=?, phone=?, card_no=?, orig_card_no=?, card_type=?, member_category_id=?,
         register_source=?, join_date=?, expire_date=?, issue_date=?, issue_org=?, deposit=?, remark=?,
         wechat_nick=?, lunar_birthday=?, birthday=?, id_card=?, email=?, tel=?, gender=?, status=?, ext_json=? WHERE id=?`, [
            payload.name, payload.avatar, payload.phone, payload.card_no, payload.orig_card_no, payload.card_type,
            payload.member_category_id, payload.register_source, payload.join_date, payload.expire_date,
            payload.issue_date, payload.issue_org, payload.deposit, payload.remark, payload.wechat_nick,
            payload.lunar_birthday, payload.birthday, payload.id_card, payload.email, payload.tel, payload.gender,
            payload.status, extJson, id,
        ]);
        await this.saveExternals(id, data?.externals);
        const changes = {};
        const watch = [
            ['姓名', m.name, payload.name], ['手机号', m.phone, payload.phone],
            ['卡号', m.card_no, payload.card_no], ['会员类别', m.member_category_id, payload.member_category_id],
            ['卡状态', m.status, payload.status], ['注册来源', m.register_source, payload.register_source],
            ['押金/工本费', m.deposit, payload.deposit],
            ['备注', m.remark, payload.remark],
        ];
        watch.forEach(([label, before, after]) => {
            if (String(before ?? '') !== String(after ?? ''))
                changes[label] = `${before ?? '-'} → ${after ?? '-'}`;
        });
        await this.opLog.write({
            module: MEMBER_LOG_MODULE,
            operation: `编辑会员档案 ${payload.name || m.name || ''}（${m.member_no ?? id}）`,
            params: Object.keys(changes).length ? changes : { memberId: id, note: '未改变关键字段' },
            result: Object.keys(changes).length ? '已保存' : '已保存（无字段变化）',
        });
        return this.detail(id);
    }
    async remove(id) {
        const storeId = (0, context_1.currentStoreId)();
        const vis = this.memberVisibleWhere(storeId);
        const m = await this.db.one(`SELECT * FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        const balance = Number(m.balance ?? 0);
        if (balance > 0.0001) {
            await this.opLog.write({
                module: MEMBER_LOG_MODULE,
                operation: `删除会员被拒 ${m.name || ''}（${m.member_no ?? id}）`,
                params: { memberId: id, balance: balance.toFixed(2) },
                result: `还有储值余额 ${balance.toFixed(2)} 元，未删除`,
                success: false,
            });
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `该会员还有储值余额 ${balance.toFixed(2)} 元，请先退款清零再删除`);
        }
        await this.db.execute('UPDATE member SET is_deleted=1, status=0, updated_at=NOW() WHERE id=?', [id]);
        try {
            await this.db.execute('DELETE FROM member_account WHERE member_id=?', [id]);
        }
        catch { }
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
    async fieldSettings() {
        const rows = await this.db.query(`SELECT config_key, config_value FROM sys_config
        WHERE store_id=0 AND config_key IN ('member_required_fields','member_card_no_auto','member_default_category_id')`);
        const map = {};
        rows.forEach((r) => { map[r.config_key] = r.config_value; });
        const required = String(map.member_required_fields ?? 'name,phone,memberCategoryId')
            .split(',').map((s) => s.trim()).filter(Boolean);
        if (!required.includes('memberCategoryId'))
            required.push('memberCategoryId');
        return {
            requiredFields: required,
            cardNoAuto: String(map.member_card_no_auto ?? '1') === '1',
            defaultCategoryId: Number(map.member_default_category_id ?? 0) || 0,
            externalChannels: exports.MEMBER_EXTERNAL_CHANNELS,
        };
    }
    async saveFieldSettings(body) {
        const required = Array.isArray(body?.requiredFields)
            ? body.requiredFields.filter((k) => exports.MEMBER_REQUIRED_FIELDS.some((f) => f.key === k))
            : [];
        const cardNoAuto = body?.cardNoAuto === false || body?.cardNoAuto === 0 ? '0' : '1';
        const defaultCategoryId = String(Number(body?.defaultCategoryId) || 0);
        await this.upsertConfig('member_required_fields', required.join(','));
        await this.upsertConfig('member_card_no_auto', cardNoAuto);
        await this.upsertConfig('member_default_category_id', defaultCategoryId);
        return this.fieldSettings();
    }
    async upsertConfig(key, value) {
        const row = await this.db.one('SELECT id FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [key]);
        if (row) {
            await this.db.execute('UPDATE sys_config SET config_value=? WHERE id=?', [value, row.id]);
        }
        else {
            await this.db.insert('sys_config', { store_id: 0, config_key: key, config_value: value });
        }
    }
    async normalizeProfile(data, settings, old) {
        const pick = (camel, col) => {
            const v = data?.[camel];
            if (v === undefined)
                return old ? old[col] : null;
            return v === '' ? null : v;
        };
        const str = (v) => (v === null || v === undefined ? null : String(v).trim() || null);
        const dateStr = (v) => {
            const s = str(v);
            if (!s)
                return null;
            return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
        };
        let cardNo = str(pick('cardNo', 'card_no'));
        if (!cardNo && settings.cardNoAuto)
            cardNo = await this.genCardNo();
        const depositRaw = pick('deposit', 'deposit');
        const deposit = depositRaw === null || depositRaw === undefined || depositRaw === ''
            ? new decimal_js_1.default(0) : new decimal_js_1.default(Number(depositRaw) || 0);
        let categoryId;
        const rawCat = data?.memberCategoryId;
        if (rawCat === undefined && old) {
            categoryId = old.member_category_id ?? null;
        }
        else if (rawCat === undefined || rawCat === null || rawCat === '' || Number(rawCat) === 0) {
            categoryId = settings.defaultCategoryId
                ? await this.checkCategory(settings.defaultCategoryId)
                : await this.firstCategoryId();
        }
        else {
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
    assertRequired(payload, requiredKeys) {
        if (!requiredKeys.length)
            return;
        const byCard = !!String(payload?.card_no ?? '').trim();
        const missing = [];
        requiredKeys.forEach((key) => {
            const def = exports.MEMBER_REQUIRED_FIELDS.find((f) => f.key === key);
            if (!def)
                return;
            if (key === 'phone' && byCard)
                return;
            const v = payload?.[def.col];
            if (v === null || v === undefined || v === '' || v === 0)
                missing.push(def.label);
        });
        if (missing.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `请填写${missing.join('、')}`);
        }
    }
    async assertPhoneUnique(phone, excludeId) {
        const p = String(phone ?? '').trim();
        if (!p)
            return;
        const dup = await this.db.one('SELECT id,name FROM member WHERE phone=? AND is_deleted=0 AND id<>? LIMIT 1', [p, excludeId]);
        if (dup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `手机号 ${p} 已被会员「${dup.name}」使用，手机号不能重复`);
    }
    async genCardNo() {
        for (let i = 0; i < 8; i += 1) {
            const d = new Date();
            const head = `${d.getFullYear() % 100}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
            const tail = String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
            const no = `${head}${tail}`;
            const dup = await this.db.one('SELECT id FROM member WHERE card_no=? LIMIT 1', [no]);
            if (!dup)
                return no;
        }
        return String(Date.now()).slice(-12);
    }
    async checkCategory(id) {
        const cid = Number(id) || 0;
        if (!cid)
            return null;
        const row = await this.db.one('SELECT id FROM member_category WHERE id=? AND is_deleted=0', [cid]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '会员类别不存在');
        return cid;
    }
    async firstCategoryId() {
        const row = await this.db.one('SELECT id FROM member_category WHERE is_deleted=0 AND status=1 ORDER BY sort ASC, id ASC LIMIT 1').catch(() => null);
        return row ? Number(row.id) : null;
    }
    async saveExternals(memberId, list) {
        if (!Array.isArray(list))
            return;
        const keep = [];
        for (const raw of list) {
            const code = String(raw?.channelCode || '').trim().toUpperCase();
            if (!code)
                continue;
            const name = String(raw?.channelName || '').trim()
                || (exports.MEMBER_EXTERNAL_CHANNELS.find((c) => c.code === code)?.name || code);
            const externalName = String(raw?.externalName || '').trim().slice(0, 100);
            const externalNo = String(raw?.externalNo || '').trim().slice(0, 100) || null;
            if (!externalName && !externalNo)
                continue;
            keep.push(code);
            const exist = await this.db.one('SELECT id FROM member_external_account WHERE member_id=? AND channel_code=? LIMIT 1', [memberId, code]);
            if (exist) {
                await this.db.execute(`UPDATE member_external_account SET channel_name=?, external_name=?, external_no=?,
                 remark=?, is_deleted=0 WHERE id=?`, [name, externalName, externalNo, String(raw?.remark || '').slice(0, 200) || null, exist.id]);
            }
            else {
                await this.db.insert('member_external_account', {
                    member_id: memberId, channel_code: code, channel_name: name,
                    external_name: externalName, external_no: externalNo,
                    remark: String(raw?.remark || '').slice(0, 200) || null,
                });
            }
        }
        const holes = keep.length ? keep.map(() => '?').join(',') : null;
        await this.db.execute(`UPDATE member_external_account SET is_deleted=1 WHERE member_id=?${holes ? ` AND channel_code NOT IN (${holes})` : ''}`, holes ? [memberId, ...keep] : [memberId]);
    }
    async loadExternals(memberId) {
        const rows = await this.db.query(`SELECT channel_code, channel_name, external_name, external_no, remark, updated_at
         FROM member_external_account WHERE member_id=? AND is_deleted=0
        ORDER BY id ASC`, [memberId]).catch(() => []);
        return rows.map((r) => ({
            channelCode: r.channel_code,
            channelName: r.channel_name || (exports.MEMBER_EXTERNAL_CHANNELS.find((c) => c.code === r.channel_code)?.name || r.channel_code),
            externalName: r.external_name || '',
            externalNo: r.external_no || '',
            remark: r.remark || '',
        }));
    }
    async setCategory(id, categoryId) {
        const m = await this.db.one('SELECT id FROM member WHERE id=? AND is_deleted=0', [id]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        await this.db.execute('UPDATE member SET member_category_id=? WHERE id=?', [await this.checkCategory(categoryId), id]);
        return this.detail(id);
    }
    async recharge(id, amount, remark, opts = {}) {
        const ruleIdIn = Number(opts.ruleId ?? 0) || 0;
        const tierIdIn = Number(opts.tierId ?? 0) || 0;
        let ruleRow = null;
        if (ruleIdIn) {
            const rule = await this.db.one('SELECT * FROM member_recharge_rule WHERE id=?', [ruleIdIn]);
            if (!rule)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这个充值方案不存在或已删除');
            ruleRow = rule;
            if (Number(rule.status) !== 1)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这个充值方案已停用，不能再用它充值');
            if (!this.ruleValidNow(rule)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${rule.name}」不在有效期内（${this.d10(rule.valid_start) || '不限'} ~ ${this.d10(rule.valid_end) || '不限'}）`);
            }
            if (tierIdIn) {
                const tier = await this.db.one('SELECT * FROM member_recharge_rule_tier WHERE id=? AND rule_id=?', [tierIdIn, ruleIdIn]);
                if (!tier)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这一档储值阶梯不存在或已删除');
                amount = Number(tier.recharge_amount) || 0;
                opts = { ...opts, giftAmount: Number(tier.gift_amount) || 0, giftPoints: Number(tier.gift_points) || 0 };
            }
        }
        const amt = new decimal_js_1.default(amount ?? 0).toDecimalPlaces(2);
        if (!amt.isFinite() || amt.lte(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '充值金额必须大于 0');
        const gift = new decimal_js_1.default(opts.giftAmount ?? 0).toDecimalPlaces(2);
        if (!gift.isFinite() || gift.lt(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '赠送金额不能为负');
        if (gift.gt(100000))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '赠送金额过大，请核对充值方案');
        const giftPoints = Math.max(0, Math.floor(Number(opts.giftPoints ?? 0)));
        if (giftPoints > 1000000)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '赠送积分过大，请核对充值方案');
        const m = await this.db.one('SELECT * FROM member WHERE id=? AND is_deleted=0', [id]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        if (Number(m.store_id) !== 0)
            (0, context_1.assertStoreAccess)(Number(m.store_id));
        const extNo = String(opts.externalRechargeNo || '').trim().slice(0, 64) || null;
        if (extNo) {
            const dup = await this.db.one('SELECT member_id FROM member_recharge WHERE external_recharge_no=? LIMIT 1', [extNo]);
            if (dup)
                return this.detail(Number(dup.member_id) || id);
        }
        const storeId = Number(m.store_id) || (0, context_1.currentStoreId)();
        if (ruleRow) {
            if (!this.ruleInStoreScope(ruleRow, storeId)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${ruleRow.name}」不适用于这个会员所在门店`);
            }
            if (!this.ruleInCategoryScope(ruleRow, Number(m.member_category_id) || 0)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${ruleRow.name}」只对指定会员分类可用，这个会员的分类不在里面`);
            }
            const limit = Number(ruleRow.month_limit) || 0;
            if (limit > 0) {
                const used = await this.db.one(`SELECT COUNT(*) n FROM member_recharge
            WHERE member_id=? AND rule_id=? AND status=1 AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`, [id, ruleIdIn]);
                const usedN = Number(used?.n || 0);
                if (usedN >= limit) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${ruleRow.name}」每会员每月限 ${limit} 次，这个会员本月已经充了 ${usedN} 次`);
                }
            }
        }
        const rawCh = String(opts.channel || 'cash').trim().toLowerCase();
        const channel = rawCh === 'bank' ? 'card' : rawCh;
        const allow = ['cash', 'wechat', 'alipay', 'card', 'jucai', 'congmingpay', 'other'];
        if (!allow.includes(channel))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '收款方式不正确');
        const rechargeNo = `CZ${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;
        let shiftId = Number(opts.shiftId ?? 0) || 0;
        if (!shiftId) {
            const sh = await this.db.one('SELECT id FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1', [storeId, (0, context_1.currentUser)().userId]);
            shiftId = Number(sh?.id ?? 0) || 0;
        }
        try {
            await this.db.transaction(async (tx) => {
                const toBalance = amt.plus(gift).toDecimalPlaces(2);
                const balRemark = gift.gt(0)
                    ? `充值 ¥${amt.toFixed(2)} + 赠送 ¥${gift.toFixed(2)}${remark ? ('（' + remark + '）') : ''}`
                    : (remark || '充值');
                await (0, member_balance_1.writeMemberBalance)(tx, {
                    memberId: id, storeId,
                    amount: toBalance, changeType: member_balance_1.BALANCE_CHANGE.RECHARGE,
                    relatedNo: rechargeNo, remark: balRemark,
                });
                await tx.execute('UPDATE member SET total_recharge=total_recharge+? WHERE id=?', [amt.toString(), id]);
                if (giftPoints > 0) {
                    await tx.execute('UPDATE member SET points=points+? WHERE id=?', [giftPoints, id]);
                    const afterRow = await tx.one('SELECT points FROM member WHERE id=?', [id]);
                    const afterPts = Number(afterRow?.points ?? 0);
                    await tx.insert('member_account_log', {
                        store_id: storeId, member_id: id,
                        account_type: 2, change_type: member_balance_1.BALANCE_CHANGE.RECHARGE,
                        amount: null, points: giftPoints, times: null,
                        balance_after: null, points_after: afterPts,
                        related_no: rechargeNo, remark: `充值赠送积分（${rechargeNo}）`,
                        operator_id: (0, context_1.currentUser)().userId, created_at: new Date(),
                    });
                }
                await tx.insert('member_recharge', {
                    recharge_no: rechargeNo, store_id: storeId, member_id: id,
                    member_name: m.name ?? null, member_card_no: m.card_no ?? null,
                    amount: amt.toString(), gift_amount: gift.toString(), gift_points: giftPoints,
                    rule_id: ruleIdIn, tier_id: tierIdIn,
                    channel, shift_id: shiftId || null,
                    external_recharge_no: extNo ?? undefined,
                    operator_id: (0, context_1.currentUser)().userId, operator_name: (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || null,
                    remark: remark ?? null, status: 1, created_at: new Date(),
                });
            });
        }
        catch (e) {
            if (extNo && (e?.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(String(e?.message)))) {
                return this.detail(id);
            }
            throw e;
        }
        void this.fin.syncRechargeOfNo(rechargeNo).catch(() => null);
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
    async rechargeRules() {
        const storeId = (0, context_1.currentStoreId)();
        const rows = await this.db.query(`SELECT r.*, s.name store_name FROM member_recharge_rule r LEFT JOIN store s ON s.id=r.store_id
        ORDER BY r.sort ASC, r.id ASC`);
        const visible = rows.filter((r) => this.ruleInStoreScope(r, storeId));
        const tiers = await this.tiersByRule(visible.map((r) => Number(r.id)));
        const names = await this.scopeNames();
        return {
            records: visible.map((r) => this.mapRule(r, tiers[Number(r.id)] || [], names)),
        };
    }
    async memberRechargeRules(memberId) {
        const m = await this.db.one('SELECT * FROM member WHERE id=? AND is_deleted=0', [memberId]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        const storeId = Number(m.store_id) || (0, context_1.currentStoreId)();
        const rows = await this.db.query(`SELECT r.*, s.name store_name FROM member_recharge_rule r LEFT JOIN store s ON s.id=r.store_id
        WHERE r.status=1 ORDER BY r.sort ASC, r.id ASC`);
        const list = rows.filter((r) => this.ruleInStoreScope(r, storeId)
            && this.ruleInCategoryScope(r, Number(m.member_category_id) || 0)
            && this.ruleValidNow(r));
        const ids = list.map((r) => Number(r.id));
        const tiers = await this.tiersByRule(ids);
        const names = await this.scopeNames();
        const used = {};
        if (ids.length) {
            const cnt = await this.db.query(`SELECT rule_id, COUNT(*) n FROM member_recharge
          WHERE member_id=? AND status=1 AND rule_id IN (${ids.map(() => '?').join(',')})
            AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
          GROUP BY rule_id`, [memberId, ...ids]);
            for (const c of cnt)
                used[Number(c.rule_id)] = Number(c.n) || 0;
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
    async tiersByRule(ruleIds) {
        const map = {};
        if (!ruleIds.length)
            return map;
        const rows = await this.db.query(`SELECT * FROM member_recharge_rule_tier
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
    async scopeNames() {
        const stores = await this.db.query('SELECT id, name FROM store WHERE is_deleted=0').catch(() => []);
        const cats = await this.db.query('SELECT id, name FROM member_category WHERE is_deleted=0').catch(() => []);
        const sm = {};
        const cm = {};
        for (const s of stores)
            sm[Number(s.id)] = s.name || '';
        for (const c of cats)
            cm[Number(c.id)] = c.name || '';
        return { sm, cm };
    }
    d10(v) {
        if (!v)
            return '';
        if (v instanceof Date) {
            if (isNaN(v.getTime()))
                return '';
            const p = (n) => String(n).padStart(2, '0');
            return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
        }
        return String(v).slice(0, 10);
    }
    mapRule(r, tiers, names) {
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
            rechargeAmount: tiers[0]?.rechargeAmount ?? 0,
            giftAmount: tiers[0]?.giftAmount ?? 0,
            giftPoints: tiers[0]?.giftPoints ?? 0,
            status: Number(r.status),
            sort: Number(r.sort) || 0,
            remark: r.remark || '',
        };
    }
    ruleInStoreScope(r, storeId) {
        if (Number(r.scope_type) !== 2)
            return true;
        if (!storeId)
            return true;
        const ids = String(r.scope_store_ids || '').split(',').map((x) => Number(x)).filter((x) => x > 0);
        return ids.includes(storeId);
    }
    ruleInCategoryScope(r, categoryId) {
        if (Number(r.scope_category_type) !== 2)
            return true;
        const ids = String(r.scope_category_ids || '').split(',').map((x) => Number(x)).filter((x) => x > 0);
        if (!ids.length)
            return true;
        if (!categoryId)
            return false;
        return ids.includes(categoryId);
    }
    ruleValidNow(r) {
        if (Number(r.valid_type) !== 1)
            return true;
        const today = new Date();
        const p = (n) => String(n).padStart(2, '0');
        const t = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
        const vs = this.d10(r.valid_start);
        const ve = this.d10(r.valid_end);
        if (vs && t < vs)
            return false;
        if (ve && t > ve)
            return false;
        return true;
    }
    static parseIdList(v) {
        const arr = Array.isArray(v) ? v : String(v ?? '').split(',');
        const out = [];
        for (const x of arr) {
            const n = Number(x);
            if (n > 0 && !out.includes(n))
                out.push(n);
        }
        return out;
    }
    async saveRechargeRule(body) {
        const id = Number(body?.id) || 0;
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '规则名称不能空，例如「门店储值优惠」');
        const rawTiers = Array.isArray(body?.tiers) ? body.tiers : [];
        const cleanTiers = [];
        for (let i = 0; i < rawTiers.length; i++) {
            const t = rawTiers[i] || {};
            const amt = new decimal_js_1.default(t.rechargeAmount ?? 0).toDecimalPlaces(2);
            const gift = new decimal_js_1.default(t.giftAmount ?? 0).toDecimalPlaces(2);
            const pts = Math.max(0, Math.floor(Number(t.giftPoints ?? 0)));
            if (!amt.isFinite() || amt.lte(0))
                continue;
            if (!gift.isFinite() || gift.lt(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '赠送金额不能为负');
            if (gift.gt(100000))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '赠送金额过大，请核对储值阶梯');
            if (pts > 1000000)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '赠送积分过大，请核对储值阶梯');
            if (cleanTiers.some((x) => x.amount === amt.toString())) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `储值阶梯里「充 ${amt.toFixed(2)}」重复了，请删掉一档`);
            }
            cleanTiers.push({ amount: amt.toString(), gift: gift.toString(), points: pts, sort: i });
        }
        if (!cleanTiers.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '储值阶梯至少填一档，充值金额要大于 0');
        if (cleanTiers.length > 20)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '储值阶梯最多 20 档');
        const validType = Number(body?.validType) === 1 ? 1 : 0;
        let validStart = null;
        let validEnd = null;
        if (validType === 1) {
            validStart = String(body?.validStart || '').slice(0, 10) || null;
            validEnd = String(body?.validEnd || '').slice(0, 10) || null;
            const okDate = (s) => !s || /^\d{4}-\d{2}-\d{2}$/.test(s);
            if (!okDate(validStart) || !okDate(validEnd))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '有效时间的日期格式不对');
            if (!validStart && !validEnd)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '指定时间要填开始或结束日期；长期有效选「长期」');
            if (validStart && validEnd && validStart > validEnd) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '有效时间的开始日期不能晚于结束日期');
            }
        }
        const scopeType = Number(body?.scopeType) === 2 ? 2 : 1;
        const storeIds = scopeType === 2 ? MemberService_1.parseIdList(body?.scopeStoreIds) : [];
        if (scopeType === 2 && !storeIds.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '适用门店选了「指定门店」就要至少勾一个门店');
        const scopeCategoryType = Number(body?.scopeCategoryType) === 2 ? 2 : 1;
        const catIds = scopeCategoryType === 2 ? MemberService_1.parseIdList(body?.scopeCategoryIds) : [];
        if (scopeCategoryType === 2 && !catIds.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '适用会员分类选了「指定分类」就要至少勾一个分类');
        }
        const monthLimit = Math.min(999, Math.max(0, Math.floor(Number(body?.monthLimit ?? 0) || 0)));
        const storeId = (0, context_1.currentStoreId)();
        const data = {
            name: name.slice(0, 100),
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
            .map((t) => `充${new decimal_js_1.default(t.amount).toFixed(2)}送${new decimal_js_1.default(t.gift).toFixed(2)}${t.points ? `+${t.points}分` : ''}`)
            .join('、')
            .slice(0, 150);
        let ruleId = id;
        if (id) {
            const old = await this.db.one('SELECT * FROM member_recharge_rule WHERE id=?', [id]);
            if (!old)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '充值方案不存在或已删除');
            if (Number(old.store_id) !== 0)
                (0, context_1.assertStoreAccess)(Number(old.store_id));
            await this.db.execute(`UPDATE member_recharge_rule SET name=?, store_id=?, recharge_amount=?, gift_amount=?, gift_points=?,
           valid_type=?, valid_start=?, valid_end=?, scope_type=?, scope_store_ids=?,
           scope_category_type=?, scope_category_ids=?, month_limit=?, status=?, sort=?, remark=? WHERE id=?`, [data.name, data.store_id, data.recharge_amount, data.gift_amount, data.gift_points,
                data.valid_type, data.valid_start, data.valid_end, data.scope_type, data.scope_store_ids,
                data.scope_category_type, data.scope_category_ids, data.month_limit, data.status, data.sort,
                data.remark, id]);
        }
        else {
            ruleId = await this.db.insert('member_recharge_rule', data);
        }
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
    async setRechargeRuleStatus(id, status) {
        const old = await this.db.one('SELECT * FROM member_recharge_rule WHERE id=?', [id]);
        if (!old)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '充值方案不存在或已删除');
        if (Number(old.store_id) !== 0)
            (0, context_1.assertStoreAccess)(Number(old.store_id));
        const st = Number(status) === 0 ? 0 : 1;
        await this.db.execute('UPDATE member_recharge_rule SET status=? WHERE id=?', [st, id]);
        await this.opLog.write({
            module: MEMBER_LOG_MODULE, operation: `充值方案${st ? '启用' : '停用'} ${old.name}`,
            params: { id }, result: st ? '已启用' : '已停用',
        });
        return { ok: true, status: st };
    }
    async removeRechargeRule(id) {
        const old = await this.db.one('SELECT * FROM member_recharge_rule WHERE id=?', [id]);
        if (!old)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '充值方案不存在或已删除');
        if (Number(old.store_id) !== 0)
            (0, context_1.assertStoreAccess)(Number(old.store_id));
        const used = await this.db.one('SELECT COUNT(*) n FROM member_recharge WHERE rule_id=?', [id]);
        if (Number(used?.n || 0) > 0) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `这个方案已经用 ${Number(used?.n)} 次充过值，删掉会断掉历史单的来路；请改用「停用」`);
        }
        await this.db.execute('DELETE FROM member_recharge_rule_tier WHERE rule_id=?', [id]);
        await this.db.execute('DELETE FROM member_recharge_rule WHERE id=?', [id]);
        await this.opLog.write({
            module: MEMBER_LOG_MODULE, operation: `删除充值方案 ${old.name}`,
            params: { id }, result: '已删除',
        });
        return { ok: true };
    }
    async recharges(q = {}) {
        const storeId = (0, context_1.currentStoreId)();
        const page = Math.max(1, Number(q.page ?? 1));
        const size = Math.min(100, Math.max(5, Number(q.size ?? 20)));
        const where = ['r.status=1'];
        const params = [];
        if (storeId > 0) {
            where.push('r.store_id=?');
            params.push(storeId);
        }
        const kw = String(q.keyword || '').trim();
        if (kw) {
            where.push('(r.member_name LIKE ? OR r.member_card_no LIKE ? OR r.recharge_no LIKE ?)');
            params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`);
        }
        if (q.channel) {
            where.push('r.channel=?');
            params.push(String(q.channel));
        }
        if (q.from) {
            where.push('r.created_at>=?');
            params.push(`${q.from} 00:00:00`);
        }
        if (q.to) {
            where.push('r.created_at<=?');
            params.push(`${q.to} 23:59:59`);
        }
        const w = where.join(' AND ');
        const sum = await this.db.one(`SELECT COUNT(*) c, COALESCE(SUM(r.amount),0) amt, COALESCE(SUM(r.gift_amount),0) gift
         FROM member_recharge r WHERE ${w}`, params);
        const rows = await this.db.query(`SELECT r.*, s.name store_name FROM member_recharge r LEFT JOIN store s ON s.id=r.store_id
        WHERE ${w} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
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
    async ledger(id, opts = {}) {
        const storeId = (0, context_1.currentStoreId)();
        const m = await this.db.one('SELECT * FROM member WHERE id=? AND is_deleted=0', [id]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        if (Number(m.store_id) !== 0)
            (0, context_1.assertStoreAccess)(Number(m.store_id));
        const accountType = Number(opts.accountType ?? 1);
        const page = Math.max(1, Number(opts.page ?? 1));
        const size = Math.min(100, Math.max(5, Number(opts.size ?? 20)));
        const total = (await this.db.one('SELECT COUNT(*) c FROM member_account_log WHERE member_id=? AND account_type=?', [id, accountType])).c;
        const rows = await this.db.query(`SELECT l.id, l.account_type, l.change_type, l.amount, l.points, l.balance_after, l.points_after,
              l.related_no, l.remark, l.operator_id, l.created_at, l.reverse_of,
              (SELECT r.id FROM member_account_log r WHERE r.reverse_of = l.id LIMIT 1) reversed_id
         FROM member_account_log l
        WHERE l.member_id=? AND l.account_type=?
        ORDER BY l.id DESC LIMIT ? OFFSET ?`, [id, accountType, size, (page - 1) * size]);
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
    async reverseLedger(logId, reason) {
        const log = await this.db.one('SELECT * FROM member_account_log WHERE id=?', [logId]);
        if (!log)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '原流水不存在，无法冲正');
        const m = await this.db.one('SELECT store_id FROM member WHERE id=?', [log.member_id]);
        if (m && Number(m.store_id) !== 0)
            (0, context_1.assertStoreAccess)(Number(m.store_id));
        const r = await this.db.transaction(async (tx) => (0, member_balance_1.reverseMemberLedgerRow)(tx, {
            logId, reason: reason || '记账有误', operatorId: (0, context_1.currentUser)().userId ?? null,
        }));
        await this.opLog.write({
            module: MEMBER_LOG_MODULE,
            operation: `会员流水冲正 #${logId}`,
            params: { logId, memberId: log.member_id, money: money2(log.amount), points: log.points, reason: reason || '记账有误' },
            result: '已冲正，新写一条相反数流水',
        });
        return r;
    }
    async resetPassword(id, password) {
        const storeId = (0, context_1.currentStoreId)();
        const vis = this.memberVisibleWhere(storeId);
        const m = await this.db.one(`SELECT id, name, member_no FROM member WHERE id=? AND is_deleted=0${vis.sql}`, [id, ...vis.params]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        const pwd = String(password ?? '').trim();
        if (pwd && !/^\d{6}$/.test(pwd)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码为 6 位数字');
        }
        if (pwd === member_account_1.DEFAULT_MEMBER_PWD) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这个就是初始密码，直接点「重置为 123456」即可');
        }
        if (pwd && /^(\d)\1{5}$/.test(pwd)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码不能是 6 位相同数字');
        }
        await (0, member_account_1.ensureMemberAccount)(this.db, id, { reset: !pwd });
        if (pwd) {
            await this.db.execute(`UPDATE member_account SET pwd_hash=?, must_change=1, pwd_updated_at=NOW(),
           fail_count=0, locked_until=NULL WHERE member_id=?`, [(0, member_account_1.hashPwd)(pwd), id]);
        }
        await this.opLog.write({
            module: MEMBER_LOG_MODULE,
            operation: `重置会员密码 ${m.name || ''}（${m.member_no ?? id}）`,
            params: { memberId: id, mode: pwd ? '设为指定 6 位密码' : '重置为初始密码 123456' },
            result: '已重置，会员下次登录必须改密',
        });
        return {
            memberId: id, name: m.name, memberNo: m.member_no,
            password: pwd || member_account_1.DEFAULT_MEMBER_PWD,
            mustChange: true,
        };
    }
    async voWithPolicy(m) {
        const policy = await (0, member_pricing_1.loadMemberPricePolicy)(this.db, Number(m.id));
        const storeId = (0, context_1.currentStoreId)();
        const usable = policy && (0, member_pricing_1.policyAppliesToStore)(policy, storeId) ? policy : null;
        return {
            ...this.vo(m),
            memberCategory: usable
                ? {
                    id: usable.categoryId, name: usable.categoryName, mode: usable.mode,
                    priceLevel: usable.priceLevel, discountRate: usable.discountRate,
                    memberDay: usable.memberDay,
                }
                : null,
        };
    }
    vo(m) {
        const p2 = (n) => String(n).padStart(2, '0');
        const dateOnly = (v) => {
            if (!v)
                return null;
            if (v instanceof Date)
                return `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())}`;
            return String(v).slice(0, 10);
        };
        const dateTime = (v) => {
            if (!v)
                return null;
            if (v instanceof Date) {
                return `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())} ${p2(v.getHours())}:${p2(v.getMinutes())}:${p2(v.getSeconds())}`;
            }
            return String(v);
        };
        const snaps = Array.isArray(m.channel_snaps) ? m.channel_snaps : [];
        const chSet = new Set(Array.isArray(m.taimi_channels)
            ? m.taimi_channels
            : String(m.taimi_channels || '').split(',').filter(Boolean));
        for (const s of snaps)
            if (s?.code)
                chSet.add(String(s.code));
        const chans = taimi_channels_1.TAIMI_FAMILY.map((f) => f.code).filter((c) => chSet.has(c));
        return {
            id: m.id, name: m.name, avatar: m.avatar ?? null, phone: m.phone, cardNo: m.card_no ?? undefined,
            levelId: m.level_id ?? undefined, balance: m.balance, points: m.points,
            totalConsumption: m.total_consumption, status: m.status,
            memberCategoryId: m.member_category_id ?? undefined,
            storeId: m.store_id != null ? Number(m.store_id) : undefined,
            storeName: m.store_name ?? undefined,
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
            taimiPoints: m.taimi_points != null ? Number(m.taimi_points) : 0,
            taimiBalance: m.taimi_balance != null ? Number(m.taimi_balance) : 0,
            taimiSyncStatus: m.taimi_sync_status != null ? Number(m.taimi_sync_status) : 0,
            taimiSyncMsg: m.taimi_sync_msg || '',
            taimiSyncedAt: dateTime(m.taimi_synced_at),
            taimiChannels: chans,
            channelSnaps: snaps,
            ext: this.custom.parse(m.ext_json),
        };
    }
};
exports.MemberService = MemberService;
exports.MemberService = MemberService = MemberService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        code_1.CodeService,
        operation_log_service_1.OperationLogService,
        taimi_service_1.TaimiService,
        fin_service_1.FinService,
        custom_field_service_1.CustomFieldService])
], MemberService);
exports.MEMBER_REQUIRED_FIELDS = [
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
exports.MEMBER_EXTERNAL_CHANNELS = [
    { code: 'TAIMI', name: '太米积分' },
    { code: 'JINGYOUMI', name: '鲸有米' },
    { code: 'MEITUAN', name: '美团' },
    { code: 'MEITUAN_GROUP', name: '美团团购' },
    { code: 'DOUYIN', name: '抖音' },
    { code: 'OTHER', name: '其他' },
];
//# sourceMappingURL=member.service.js.map