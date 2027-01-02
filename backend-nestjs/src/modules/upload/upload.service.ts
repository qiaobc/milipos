import { Injectable } from '@nestjs/common';
import { join } from 'path';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { BizException, Code } from '../../common/result';

/** 单张商品图上限：前端已裁成 800×800，正常 100～300KB，留足余量防异常大图 */
const MAX_BYTES = 3 * 1024 * 1024;

@Injectable()
export class UploadService {
  /** 上传目录与 main.ts 静态托管的 /uploads 指向同一处（backend-nestjs/uploads） */
  private dir(sub = 'product') {
    const d = join(process.cwd(), 'uploads', sub);
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
    return d;
  }

  /** 商品图：前端把图裁成 800×800 后转成 dataURL，这里只负责落盘并回传可访问地址 */
  saveImage(body: any) {
    return this.saveTo('product', 'p', body, '图片太大，请压缩到 3MB 以内再上传');
  }

  /**
   * 会员照片：前台裁成 300×300 方图再传，1MB 足够。
   * 单独一个目录，方便备份/清理，也不跟商品图混在一起。
   */
  saveMemberAvatar(body: any) {
    return this.saveTo('member', 'm', body, '照片太大，请压缩到 1MB 以内再上传', 1024 * 1024);
  }

  private saveTo(sub: string, prefix: string, body: any, tooBigMsg: string, maxBytes = MAX_BYTES) {
    const dataUrl = String(body?.dataUrl || '').trim();
    const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
    if (!m) throw new BizException(Code.PARAM_ERROR, '图片格式不对，请上传 JPG / PNG / WEBP 图片');
    const ext = /png/i.test(m[1]) ? 'png' : /webp/i.test(m[1]) ? 'webp' : 'jpg';
    let buf: Buffer;
    try {
      buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    } catch (e) {
      throw new BizException(Code.PARAM_ERROR, '图片数据解析失败，请重新选择');
    }
    if (!buf || !buf.length) throw new BizException(Code.PARAM_ERROR, '图片内容为空，请重新选择');
    if (buf.length > maxBytes) throw new BizException(Code.PARAM_ERROR, tooBigMsg);
    const name = prefix + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.' + ext;
    const dir = this.dir(sub);
    writeFileSync(join(dir, name), buf);
    return { url: '/uploads/' + sub + '/' + name, size: buf.length };
  }
}
