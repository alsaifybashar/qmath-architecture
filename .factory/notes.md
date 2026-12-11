## CON-04
`packages/contracts/package.json` needs an `exports` entry for the new module (outside CON-04's owned paths):
`"./tutor-stream": { "types": "./dist/tutor-stream/index.d.ts", "default": "./dist/tutor-stream/index.js" }`.
Until then, consumers cannot import `@qmath/contracts/tutor-stream`.
