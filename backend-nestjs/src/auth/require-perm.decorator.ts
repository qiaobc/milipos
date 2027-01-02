import { SetMetadata } from '@nestjs/common';

export const PERM_KEY = 'require_perm';

/**
 * 接口权限声明。多个权限之间为「任一满足」。
 * 用法：@RequirePerm('system:user') 或 @RequirePerm('product:list', 'product:edit')
 */
export const RequirePerm = (...codes: string[]) => SetMetadata(PERM_KEY, codes);
