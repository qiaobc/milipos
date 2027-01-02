import { Injectable } from '@nestjs/common';

/**
 * 进程内缓存 + 分布式锁的本地实现（替代 Redis）。
 * 适用于单实例低配部署；多实例部署时替换本文件为 Redis 实现即可，接口不变。
 */
@Injectable()
export class CacheService {
  private store = new Map<string, { value: any; expire: number }>();
  private locks = new Map<string, number>();

  get<T = any>(key: string): T | undefined {
    const item = this.store.get(key);
    if (!item) return undefined;
    if (item.expire && Date.now() > item.expire) { this.store.delete(key); return undefined; }
    return item.value as T;
  }

  set(key: string, value: any, ttlMs = 0): void {
    this.store.set(key, { value, expire: ttlMs > 0 ? Date.now() + ttlMs : 0 });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  /** 原子自增（单线程 Node 天然原子），返回自增后的值 */
  increment(key: string, ttlMs = 0): number {
    const cur = Number(this.get(key) ?? 0) + 1;
    this.set(key, cur, ttlMs);
    return cur;
  }

  /** 获取锁，成功返回 true；ttlMs 后自动释放防止死锁 */
  tryLock(key: string, ttlMs = 10000): boolean {
    const now = Date.now();
    const expire = this.locks.get(key);
    if (expire && expire > now) return false;
    this.locks.set(key, now + ttlMs);
    return true;
  }

  unlock(key: string): void {
    this.locks.delete(key);
  }

  /** 定期清理过期项，避免长运行内存增长 */
  cleanup(): void {
    const now = Date.now();
    for (const [k, v] of this.store) if (v.expire && now > v.expire) this.store.delete(k);
    for (const [k, v] of this.locks) if (v <= now) this.locks.delete(k);
  }
}
