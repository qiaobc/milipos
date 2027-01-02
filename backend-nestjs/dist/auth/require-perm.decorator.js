"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RequirePerm = exports.PERM_KEY = void 0;
const common_1 = require("@nestjs/common");
exports.PERM_KEY = 'require_perm';
const RequirePerm = (...codes) => (0, common_1.SetMetadata)(exports.PERM_KEY, codes);
exports.RequirePerm = RequirePerm;
//# sourceMappingURL=require-perm.decorator.js.map