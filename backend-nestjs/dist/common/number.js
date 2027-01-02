"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.round3 = exports.r2 = exports.toNum = void 0;
const toNum = (v) => Number(v) || 0;
exports.toNum = toNum;
const r2 = (v) => Math.round(((Number(v) || 0) + Number.EPSILON) * 100) / 100;
exports.r2 = r2;
const round3 = (v) => Math.round(((Number(v) || 0) + Number.EPSILON) * 1000) / 1000;
exports.round3 = round3;
//# sourceMappingURL=number.js.map