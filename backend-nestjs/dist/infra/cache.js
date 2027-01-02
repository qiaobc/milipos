"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CacheService = void 0;
const common_1 = require("@nestjs/common");
let CacheService = class CacheService {
    store = new Map();
    locks = new Map();
    get(key) {
        const item = this.store.get(key);
        if (!item)
            return undefined;
        if (item.expire && Date.now() > item.expire) {
            this.store.delete(key);
            return undefined;
        }
        return item.value;
    }
    set(key, value, ttlMs = 0) {
        this.store.set(key, { value, expire: ttlMs > 0 ? Date.now() + ttlMs : 0 });
    }
    delete(key) {
        this.store.delete(key);
    }
    increment(key, ttlMs = 0) {
        const cur = Number(this.get(key) ?? 0) + 1;
        this.set(key, cur, ttlMs);
        return cur;
    }
    tryLock(key, ttlMs = 10000) {
        const now = Date.now();
        const expire = this.locks.get(key);
        if (expire && expire > now)
            return false;
        this.locks.set(key, now + ttlMs);
        return true;
    }
    unlock(key) {
        this.locks.delete(key);
    }
    cleanup() {
        const now = Date.now();
        for (const [k, v] of this.store)
            if (v.expire && now > v.expire)
                this.store.delete(k);
        for (const [k, v] of this.locks)
            if (v <= now)
                this.locks.delete(k);
    }
};
exports.CacheService = CacheService;
exports.CacheService = CacheService = __decorate([
    (0, common_1.Injectable)()
], CacheService);
//# sourceMappingURL=cache.js.map