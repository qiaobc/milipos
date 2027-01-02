"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UploadService = void 0;
const common_1 = require("@nestjs/common");
const path_1 = require("path");
const fs_1 = require("fs");
const result_1 = require("../../common/result");
const MAX_BYTES = 3 * 1024 * 1024;
let UploadService = class UploadService {
    dir(sub = 'product') {
        const d = (0, path_1.join)(process.cwd(), 'uploads', sub);
        if (!(0, fs_1.existsSync)(d))
            (0, fs_1.mkdirSync)(d, { recursive: true });
        return d;
    }
    saveImage(body) {
        return this.saveTo('product', 'p', body, '图片太大，请压缩到 3MB 以内再上传');
    }
    saveMemberAvatar(body) {
        return this.saveTo('member', 'm', body, '照片太大，请压缩到 1MB 以内再上传', 1024 * 1024);
    }
    saveTo(sub, prefix, body, tooBigMsg, maxBytes = MAX_BYTES) {
        const dataUrl = String(body?.dataUrl || '').trim();
        const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
        if (!m)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '图片格式不对，请上传 JPG / PNG / WEBP 图片');
        const ext = /png/i.test(m[1]) ? 'png' : /webp/i.test(m[1]) ? 'webp' : 'jpg';
        let buf;
        try {
            buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
        }
        catch (e) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '图片数据解析失败，请重新选择');
        }
        if (!buf || !buf.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '图片内容为空，请重新选择');
        if (buf.length > maxBytes)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, tooBigMsg);
        const name = prefix + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.' + ext;
        const dir = this.dir(sub);
        (0, fs_1.writeFileSync)((0, path_1.join)(dir, name), buf);
        return { url: '/uploads/' + sub + '/' + name, size: buf.length };
    }
};
exports.UploadService = UploadService;
exports.UploadService = UploadService = __decorate([
    (0, common_1.Injectable)()
], UploadService);
//# sourceMappingURL=upload.service.js.map