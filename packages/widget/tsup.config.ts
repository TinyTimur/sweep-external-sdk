import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  loader: { '.png': 'file' },
  external: ['react', 'react/jsx-runtime'],
  dts: true,
  sourcemap: false,
  clean: true,
})
