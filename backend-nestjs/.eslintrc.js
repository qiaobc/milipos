/* ESLint 配置：只做「真错误」门禁，不做风格检查。
 *
 * 为什么只开这几条：
 *   1) 项目里 any 用得多（2462 处）、历史代码风格不统一，如果一上来开 no-unused-vars、
 *      no-explicit-any 这类规则，会刷出几千条噪音，没人看，等于没门禁；
 *   2) 这几条都能靠语法树直接判定、不用类型信息，跑得快（全量 200 多个文件 2 秒内），
 *      且每一条命中都是真 bug：重复键会静默覆盖、永远走不到的分支、switch 漏 break、
 *      自赋值、finally 里 return 吞异常。
 * 类型相关的检查交给 tsc（npm run typecheck，已开 strictNullChecks + noImplicitAny）。
 *
 * 用法：npm run lint
 */
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  /* 注册插件只是为了让源码里的 eslint-disable 注释能解析到规则名（没启用它的任何规则），
     不注册的话 ESLint 8 会把 `// eslint-disable-next-line @typescript-eslint/xxx` 当成「规则不存在」报错 */
  plugins: ['@typescript-eslint'],
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  env: { node: true, es2022: true },
  ignorePatterns: ['dist/', 'node_modules/', 'public/', 'test/', '*.js'],
  rules: {
    // 对象字面量里重复的键：后面的会静默盖掉前面的，是典型的复制粘贴 bug
    'no-dupe-keys': 'error',
    // switch 里两个相同的 case：多半是写错常量
    'no-duplicate-case': 'error',
    // return/throw 之后的代码永远执行不到，通常是逻辑改到一半留下的死代码
    'no-unreachable': 'error',
    // 恒定条件（if(true)/三元恒真）；循环条件除外，while(true) 是有意的
    'no-constant-condition': ['error', { checkLoops: false }],
    // switch 分支落穿没写注释，容易把两个分支的执行结果搞混
    'no-fallthrough': 'error',
    // x = x 这类自赋值，改了等于没改
    'no-self-assign': 'error',
    // finally 里 return/throw 会把 try 里的异常吞掉
    'no-unsafe-finally': 'error',
    // [,,] 稀疏数组，取到 undefined 的概率极高
    'no-sparse-arrays': 'warn',
  },
};
