"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseCsv = parseCsv;
exports.csvEscape = csvEscape;
exports.toCsv = toCsv;
exports.normHeader = normHeader;
function parseCsv(text) {
    const src = String(text ?? '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuote = false;
    let i = 0;
    const n = src.length;
    while (i < n) {
        const ch = src[i];
        if (inQuote) {
            if (ch === '"') {
                if (src[i + 1] === '"') {
                    cell += '"';
                    i += 2;
                    continue;
                }
                inQuote = false;
                i += 1;
                continue;
            }
            cell += ch;
            i += 1;
            continue;
        }
        if (ch === '"') {
            inQuote = true;
            i += 1;
            continue;
        }
        if (ch === ',') {
            row.push(cell);
            cell = '';
            i += 1;
            continue;
        }
        if (ch === '\r') {
            i += 1;
            continue;
        }
        if (ch === '\n') {
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
            i += 1;
            continue;
        }
        cell += ch;
        i += 1;
    }
    row.push(cell);
    rows.push(row);
    while (rows.length && rows[rows.length - 1].every((c) => String(c).trim() === ''))
        rows.pop();
    return rows;
}
function csvEscape(v) {
    const s = v == null ? '' : String(v);
    return '"' + s.replace(/"/g, '""') + '"';
}
function toCsv(rows) {
    return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
}
function normHeader(s) {
    return String(s ?? '').replace(/[*＊\s]/g, '').trim();
}
//# sourceMappingURL=csv.util.js.map