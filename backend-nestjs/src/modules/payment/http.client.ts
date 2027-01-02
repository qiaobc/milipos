import * as http from 'http';
import * as https from 'https';

/** 轻量 HTTP 客户端：原生模块、无第三方依赖，带超时与连接错误重试（对齐对接手册 §6.9） */
export class HttpJsonClient {
  constructor(private timeoutMs = 8000, private retries = 2) {}

  async postJson(url: string, body: any): Promise<any> {
    const data = JSON.stringify(body);
    return this.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, data);
  }

  async postForm(url: string, params: Record<string, any>): Promise<any> {
    const form = Object.keys(params)
      .filter((k) => params[k] !== '' && params[k] != null)
      .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
      .join('&');
    return this.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form) },
    }, form);
  }

  async get(url: string, params: Record<string, any>): Promise<any> {
    const qs = Object.keys(params)
      .filter((k) => params[k] !== '' && params[k] != null)
      .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
      .join('&');
    return this.request(url + (qs ? (url.includes('?') ? '&' : '?') + qs : ''), { method: 'GET' });
  }

  private request(url: string, options: http.RequestOptions, body?: string): Promise<any> {
    return new Promise((resolve, reject) => {
      let attempt = 0;
      const doRequest = () => {
        const u = new URL(url);
        const mod = u.protocol === 'https:' ? https : http;
        const req = mod.request(u, { ...options, timeout: this.timeoutMs }, (res) => {
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (c) => (raw += c));
          res.on('end', () => {
            if ((res.statusCode || 500) >= 400) {
              return reject(new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 200)}`));
            }
            try { resolve(raw ? JSON.parse(raw) : {}); }
            catch { resolve(this.tryWrapRaw(raw)); }
          });
        });
        req.on('timeout', () => req.destroy(new Error('请求超时')));
        req.on('error', (err: any) => {
          const retryable = [6, 7, 28, 35, 52, 56].includes(err?.errno) || /TIMEOUT|ECONN/.test(err?.code || '');
          if (retryable && attempt < this.retries) { attempt++; setTimeout(doRequest, 500); return; }
          reject(err);
        });
        if (body) req.write(body);
        req.end();
      };
      doRequest();
    });
  }

  /** 预支付等接口可能返回裸字符串（weixin:// / qr.alipay.com），包装成统一结构 */
  private tryWrapRaw(raw: string): any {
    const s = raw.trim();
    if (s.startsWith('weixin://') || s.startsWith('https://qr.alipay.com/') || s.startsWith('http')) {
      return { result_code: 'SUCCESS', code_url: s };
    }
    return { raw: s };
  }
}
