"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenApi = exports.OPEN_WRITE_PERMS = exports.OpenStoreFromBody = exports.OPEN_STORE_BODY_KEY = exports.OPEN_SCOPE_KEY = exports.OPEN_API_KEY = void 0;
const common_1 = require("@nestjs/common");
exports.OPEN_API_KEY = 'OPEN_API';
exports.OPEN_SCOPE_KEY = 'OPEN_SCOPE';
exports.OPEN_STORE_BODY_KEY = 'OPEN_STORE_BODY';
const OpenStoreFromBody = () => (0, common_1.SetMetadata)(exports.OPEN_STORE_BODY_KEY, true);
exports.OpenStoreFromBody = OpenStoreFromBody;
exports.OPEN_WRITE_PERMS = ['pos:sell', 'pos:price', 'pos:price:below-cost', 'pos:discount'];
const OpenApi = (scope) => (target, key, descriptor) => {
    (0, common_1.SetMetadata)(exports.OPEN_API_KEY, true)(target, key, descriptor);
    if (scope)
        (0, common_1.SetMetadata)(exports.OPEN_SCOPE_KEY, scope)(target, key, descriptor);
    return descriptor;
};
exports.OpenApi = OpenApi;
//# sourceMappingURL=open.decorator.js.map