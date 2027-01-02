"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_PWD_HASH = exports.DEFAULT_MEMBER_PWD = void 0;
exports.hashPwd = hashPwd;
exports.checkPwd = checkPwd;
exports.ensureMemberAccount = ensureMemberAccount;
exports.assertPwdStrength = assertPwdStrength;
const bcrypt = __importStar(require("bcryptjs"));
exports.DEFAULT_MEMBER_PWD = '123456';
exports.DEFAULT_PWD_HASH = '$2a$10$vFkXce3ZKAU6mQtHtJrsnOsq5Ju.qEdSM/UsQwvOcLmeVC.06jwTm';
function hashPwd(pwd) {
    return bcrypt.hashSync(pwd, 10);
}
function checkPwd(pwd, hash) {
    try {
        return bcrypt.compareSync(pwd, hash);
    }
    catch {
        return false;
    }
}
async function ensureMemberAccount(db, memberId, opts = {}) {
    if (!memberId)
        return;
    const row = await db.one('SELECT member_id FROM member_account WHERE member_id=?', [memberId]);
    if (row) {
        if (opts.reset) {
            await db.execute(`UPDATE member_account SET pwd_hash=?, must_change=1, pwd_updated_at=NOW(),
           fail_count=0, locked_until=NULL WHERE member_id=?`, [exports.DEFAULT_PWD_HASH, memberId]);
        }
        return;
    }
    await db.execute(`INSERT INTO member_account (member_id, pwd_hash, must_change, created_at)
     VALUES (?,?,1,NOW())
     ON DUPLICATE KEY UPDATE member_id=member_id`, [memberId, exports.DEFAULT_PWD_HASH]);
}
function assertPwdStrength(pwd) {
    const s = String(pwd ?? '').trim();
    if (!/^\d{6}$/.test(s))
        throw new Error('密码为 6 位数字');
    if (s === exports.DEFAULT_MEMBER_PWD)
        throw new Error('不能继续使用初始密码 123456');
    if (/^(\d)\1{5}$/.test(s))
        throw new Error('密码不能是 6 位相同数字');
}
//# sourceMappingURL=member-account.js.map