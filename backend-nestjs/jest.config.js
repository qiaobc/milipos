/* jest 配置：只负责跑功能用例，不承担类型门禁。
 *
 * 类型门禁归 tsc（项目 tsconfig 已开 strictNullChecks + noImplicitAny，发布前跑 npm run typecheck）。
 * 这里的 tsconfig 覆盖项是给 ts-jest 逐文件转译用的：它不做跨文件类型推断，
 * 会把 src 里依赖跨文件才能推出的返回类型误报成「隐式 any」（TS7011/TS7010），
 * 所以测试侧显式关掉 noImplicitAny 与 strictNullChecks，避免用例被类型噪音挡在门外。
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.spec.ts'],
  clearMocks: true,
  testTimeout: 15000,
  // 覆盖率分母按「全部业务源码」算，不按「被用例 import 过的文件」算。
  // 原来没这一项，230 个源文件里只有 62 个进统计，剩下 168 个等于 0 却不在分母里，
  // 报出来的 31.88% 是虚高（2026-12-30 体检时发现）。模块定义文件与 main.ts 只装配不写逻辑，排除。
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/main.ts',
    '!src/**/*.module.ts',
    '!src/**/*.dto.ts',
  ],
  transform: {
    '^.+\\.ts$': ['ts-jest', {
      tsconfig: {
        module: 'commonjs',
        target: 'ES2022',
        esModuleInterop: true,
        allowSyntheticDefaultImports: true,
        strictNullChecks: false,
        noImplicitAny: false,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        skipLibCheck: true,
      },
    }],
  },
};
