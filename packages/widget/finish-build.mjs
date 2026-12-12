import { access, writeFile } from 'node:fs/promises'

// Emit after tsup has finished cleaning and rebuilding declaration files.
// This lets strict TypeScript projects resolve the side-effect CSS import.
await access('dist/index.css')
await writeFile('dist/index.css.d.ts', 'export {}\n')
