import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts', 'scripts/restore.ts', 'scripts/create-admin.ts', 'prisma/seed.ts'],
  outdir: 'dist',
  outbase: '.',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: true,
  packages: 'external',
  // รวม @grocery-pos/shared เข้าไปใน bundle (เป็น TypeScript source)
  plugins: [{
    name: 'bundle-shared',
    setup(b) {
      b.onResolve({ filter: /^@grocery-pos\/shared$/ }, () => ({ path: new URL('../../../packages/shared/src/index.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') }));
    },
  }],
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
});
console.log('server build done');
