"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.splitSqlStatements = splitSqlStatements;
exports.assertNoSessionScopedStatement = assertNoSessionScopedStatement;
function splitSqlStatements(text) {
    const noBlockComment = String(text || '').replace(/\/\*[\s\S]*?\*\//g, '');
    const lines = noBlockComment
        .split(/\r?\n/)
        .filter((line) => !/^\s*(--|#)/.test(line));
    const body = lines.join('\n');
    const out = [];
    let buf = '';
    let quote = null;
    for (let i = 0; i < body.length; i += 1) {
        const ch = body[i];
        const next = body[i + 1];
        if (quote) {
            buf += ch;
            if (ch === '\\' && next) {
                buf += next;
                i += 1;
            }
            else if (ch === quote) {
                if (next === quote) {
                    buf += next;
                    i += 1;
                }
                else {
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
            if (st)
                out.push(st);
            buf = '';
            continue;
        }
        buf += ch;
    }
    const tail = buf.trim();
    if (tail)
        out.push(tail);
    return out;
}
function assertNoSessionScopedStatement(statement) {
    const s = statement.replace(/\s+/g, ' ').trim();
    const bad = /^(PREPARE\s|EXECUTE\s|DEALLOCATE\s+)/i.test(s);
    if (bad) {
        throw new Error(`升级脚本里不能写预处理语句（PREPARE / EXECUTE / DEALLOCATE）：数据库是连接池，` +
            `上下两条语句可能跑在不同连接上，会话变量和预处理语句会丢（1.34.0 升级就是栽在这，` +
            `MariaDB 报 near 'EXECUTE ...' 整包回滚）。请把这类 DDL 挪到 self-migrate 里做，` +
            `脚本只留 CREATE TABLE IF NOT EXISTS 之类的单条幂等语句。语句：${s.slice(0, 120)}`);
    }
}
//# sourceMappingURL=sql-split.js.map