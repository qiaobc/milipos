"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CLIENT_SOURCE_TEXT = void 0;
exports.clientSourceText = clientSourceText;
exports.isSelfClientId = isSelfClientId;
exports.isBrowserUa = isBrowserUa;
exports.detectClientPlatform = detectClientPlatform;
exports.webMachineLabel = webMachineLabel;
exports.clientSourceFullText = clientSourceFullText;
exports.detectClientSource = detectClientSource;
exports.CLIENT_SOURCE_TEXT = {
    WEB: 'Web 收银台',
    ANDROID: '安卓收款机',
    SELF: '自助收款机',
    WINDOWS: 'Windows 收银台',
    MOBILE: '手机工作台',
    POS: '收银台（旧数据）',
    MEITUAN: '美团外卖',
    DOUYIN: '抖音外卖',
    ELEME: '饿了么',
    TAKEAWAY: '外卖（其他）',
};
function clientSourceText(src) {
    const key = String(src || '').trim().toUpperCase();
    if (!key)
        return '-';
    return exports.CLIENT_SOURCE_TEXT[key] || String(src);
}
function isSelfClientId(clientId) {
    return /^self[_-]|^self$/i.test(String(clientId || '').trim());
}
function isBrowserUa(ua) {
    const s = String(ua || '');
    if (!s)
        return false;
    if (/dart:io|^dart\//i.test(s))
        return false;
    return /mozilla\/|applewebkit\/|chrome\/|crios\/|fxios\/|safari\/|firefox\/|edg\/|edga\/|edgios\//i.test(s);
}
function detectClientPlatform(req) {
    const ua = String(req?.headers?.['user-agent'] || '');
    if (!isBrowserUa(ua))
        return '';
    let os = '';
    if (/harmonyos|openharmony/i.test(ua))
        os = '鸿蒙';
    else if (/iphone|ipod/i.test(ua))
        os = 'iOS';
    else if (/ipad/i.test(ua) || (/macintosh/i.test(ua) && /mobile|touch/i.test(ua)))
        os = 'iPad';
    else if (/android/i.test(ua))
        os = '安卓';
    else if (/windows/i.test(ua))
        os = 'Windows';
    else if (/macintosh|mac os x/i.test(ua))
        os = 'macOS';
    else if (/linux/i.test(ua))
        os = 'Linux';
    let br = '';
    if (/micromessenger/i.test(ua))
        br = '微信内置';
    else if (/alipayclient/i.test(ua))
        br = '支付宝内置';
    else if (/edgios\/|edga\/|edg\//i.test(ua))
        br = 'Edge';
    else if (/opr\/|opera/i.test(ua))
        br = 'Opera';
    else if (/crios\/|chrome\//i.test(ua))
        br = 'Chrome';
    else if (/fxios\/|firefox\//i.test(ua))
        br = 'Firefox';
    else if (/safari\//i.test(ua))
        br = 'Safari';
    const label = [os, br].filter(Boolean).join(' ');
    return label.trim();
}
function webMachineLabel(platform) {
    const p = String(platform || '');
    if (!p)
        return '';
    if (/鸿蒙|harmony/i.test(p))
        return '鸿蒙收款机';
    if (/iOS|iPad/i.test(p))
        return '苹果收款机';
    if (/安卓|android/i.test(p))
        return '安卓收款机';
    return '';
}
function clientSourceFullText(src, platform) {
    const base = clientSourceText(src);
    const p = String(platform || '').trim();
    if (!p)
        return base;
    if (String(src || '').trim().toUpperCase() === 'WEB') {
        const machine = webMachineLabel(p);
        if (machine)
            return 'Web ' + machine;
    }
    return base + ' · ' + p;
}
function detectClientSource(req, fallback, clientId) {
    const headers = req?.headers || {};
    const declared = String(headers['x-client-source'] || '').trim().toLowerCase();
    if (declared) {
        if (declared.includes('self') || declared.includes('自助'))
            return 'SELF';
        if (declared.includes('mobile') || declared.includes('手机'))
            return 'MOBILE';
        if (declared.includes('android') || declared.includes('安卓'))
            return 'ANDROID';
        if (declared.includes('win'))
            return 'WINDOWS';
        if (declared.includes('web'))
            return 'WEB';
    }
    const hint = String(clientId || headers['x-client-id'] || '').trim();
    if (hint) {
        if (isSelfClientId(hint))
            return 'SELF';
        if (/^(android|pos_android)/i.test(hint))
            return 'ANDROID';
    }
    const ua = String(headers['user-agent'] || '');
    if (/mili[_-]?self|selfpos|自助/i.test(ua))
        return 'SELF';
    if (isBrowserUa(ua))
        return 'WEB';
    if (/dart:io|^dart\/|dart\/\d/i.test(ua))
        return 'ANDROID';
    if (/android|okhttp|iphone|ipad|ios|harmonyos/i.test(ua))
        return 'ANDROID';
    return fallback;
}
//# sourceMappingURL=client-source.js.map