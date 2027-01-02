/** 极简 CSV 读写：兼容 Excel 导出的 UTF-8 BOM、CRLF、双引号转义、单元格内换行 */
export function parseCsv(text: string): string[][] {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuote = false;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (inQuote) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 2; continue; }
        inQuote = false; i += 1; continue;
      }
      cell += ch; i += 1; continue;
    }
    if (ch === '"') { inQuote = true; i += 1; continue; }
    if (ch === ',') { row.push(cell); cell = ''; i += 1; continue; }
    if (ch === '\r') { i += 1; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i += 1; continue; }
    cell += ch; i += 1;
  }
  row.push(cell);
  rows.push(row);
  // 去掉完全空白的尾行
  while (rows.length && rows[rows.length - 1].every((c) => String(c).trim() === '')) rows.pop();
  return rows;
}

export function csvEscape(v: any): string {
  const s = v == null ? '' : String(v);
  return '"' + s.replace(/"/g, '""') + '"';
}

/** 生成可直接用 Excel 打开的 CSV（带 BOM，防止中文乱码） */
export function toCsv(rows: any[][]): string {
  return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
}

/** 表头清洗：去空格、去必填星号，便于与列定义对齐 */
export function normHeader(s: string): string {
  return String(s ?? '').replace(/[*＊\s]/g, '').trim();
}
