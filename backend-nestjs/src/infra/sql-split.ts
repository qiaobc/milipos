/**
 * 升级 SQL 脚本切分器（升级器与单测共用）。
 *
 * 背景（1.34.0 升级事故，2026-12-27）：
 *   老实现是 `cleaned.split(/;\s*(?:\r?\n|$)/)` —— 分号后面**必须跟换行**才算一条。
 *   upgrade-1.34.0 的脚本把 `PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;`
 *   写在同一行，于是这三条被当成一条发给驱动，MariaDB 直接报
 *   `near 'EXECUTE s; DEALLOCATE PREPARE s'`（后台只显示到 near 'EX'），升级整包回滚。
 *
 * 现在的规则：
 *   1. 先剥 /* *\/ 块注释与整行的 -- / # 注释（脚本开头的说明不能当语句发出去）；
 *   2. 按分号切，但只认「引号外的分号」——'...' "..." `...` 里的分号不切，
 *      支持 '' 与 \' 两种转义，脚本里出现 COMMENT 'a;b' 也不会被切坏；
 *   3. 一条语句一次 db.query（驱动没开 multipleStatements，一次多条必报语法错）。
 *
 * 注意：本切分器只解决「切成单条」。预处理语句（PREPARE / EXECUTE / DEALLOCATE）在连接池下
 * 依然不可用（每条 query 可能换连接），所以升级器另有守卫，见到这类语句直接报可读的错误，
 * 提示把 DDL 挪到 self-migrate。
 */
export function splitSqlStatements(text: string): string[] {
  const noBlockComment = String(text || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const lines = noBlockComment
    .split(/\r?\n/)
    .filter((line) => !/^\s*(--|#)/.test(line));
  const body = lines.join('\n');

  const out: string[] = [];
  let buf = '';
  // 当前引号：'' 表示不在引号内
  let quote: string | null = null;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    const next = body[i + 1];
    if (quote) {
      buf += ch;
      if (ch === '\\' && next) {
        // 反斜杠转义：整对吃掉，避免把 \" 误判成结束引号
        buf += next;
        i += 1;
      } else if (ch === quote) {
        if (next === quote) {
          // '' / "" / `` 这种双写是转义，继续留在引号内
          buf += next;
          i += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === ';') {
      const st = buf.trim();
      if (st) out.push(st);
      buf = '';
      continue;
    }
    buf += ch;
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * 升级器守卫：预处理语句（PREPARE / EXECUTE / DEALLOCATE）在连接池下必然出错，
 * 见到就直接报可读错误，别等数据库抛 near 'EX...'。
 *
 * 只拦 PREPARE/EXECUTE/DEALLOCATE，不拦 `SET @变量 := ...`：
 *   - 会话变量单独赋值即使换连接也只是一次无效写入，不会把升级搞挂；
 *   - 老版本的升级脚本（1.13.0、2.19、2.34 等）大量用 SET @x 再 PREPARE 动态拼 DDL，
 *     它们早已在所有部署上跑过，拦住 SET 没有收益，只会让历史脚本没法重放。
 *   真正会挂的是「拿着变量去 PREPARE/EXECUTE」这一步，所以卡在那里并对作者说清楚：
 *   动态 DDL 挪到 self-migrate（先查 information_schema 再 ALTER）。
 */
export function assertNoSessionScopedStatement(statement: string): void {
  const s = statement.replace(/\s+/g, ' ').trim();
  const bad = /^(PREPARE\s|EXECUTE\s|DEALLOCATE\s+)/i.test(s);
  if (bad) {
    throw new Error(
      `升级脚本里不能写预处理语句（PREPARE / EXECUTE / DEALLOCATE）：数据库是连接池，` +
        `上下两条语句可能跑在不同连接上，会话变量和预处理语句会丢（1.34.0 升级就是栽在这，` +
        `MariaDB 报 near 'EXECUTE ...' 整包回滚）。请把这类 DDL 挪到 self-migrate 里做，` +
        `脚本只留 CREATE TABLE IF NOT EXISTS 之类的单条幂等语句。语句：${s.slice(0, 120)}`,
    );
  }
}
