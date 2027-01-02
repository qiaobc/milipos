"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TAIMI_FAMILY = void 0;
exports.channelByCode = channelByCode;
exports.isTaimiFamily = isTaimiFamily;
exports.TAIMI_FAMILY = [
    {
        code: 'TAIMI', key: 'taimi', name: '太米积分',
        defaultBase: 'https://gas.taimi100.com', bizPrefix: 'TM',
        logo: '/img/taimi-logo.png',
    },
    {
        code: 'JINGYOUMI', key: 'jingyoumi', name: '鲸有米',
        defaultBase: 'http://zhyz.jucaishangfu.com', bizPrefix: 'JY',
        logo: '/img/jingyoumi-logo.png',
    },
];
const BY_CODE = new Map(exports.TAIMI_FAMILY.map((c) => [c.code, c]));
const BY_KEY = new Map(exports.TAIMI_FAMILY.map((c) => [c.key, c]));
function channelByCode(code) {
    const k = String(code || '').trim().toUpperCase();
    if (!k)
        return BY_CODE.get('TAIMI') || null;
    return BY_CODE.get(k) || null;
}
function isTaimiFamily(key) {
    return !!BY_KEY.get(String(key || '').trim().toLowerCase());
}
//# sourceMappingURL=taimi-channels.js.map