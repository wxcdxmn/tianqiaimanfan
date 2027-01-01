import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // tests/benchmark/** 与 benchmarkExtensionControl.test.ts 依赖未入库的 benchmark/ 目录
    //（typeset/perf 工具源码不在本仓库），无法编译或运行；补入该目录后删除这两条 exclude。
    exclude: [
      'node_modules/**',
      'tests/benchmark/**',
      'tests/extension/benchmarkExtensionControl.test.ts',
    ],
  },
});
