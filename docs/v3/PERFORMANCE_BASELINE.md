# Initial baseline

Commit `fac344f9d3aefaf02f2ba958978a9381bc5d806e`, 2026-12-20, isolated cloud Linux environment; Node v24.22.3, npm 11.19.1, installed Vite v8.4.1. This is a build baseline, not a mobile performance measurement.

- `npm run lint`: passed.
- `npm run lint:rules`: passed.
- `npm run build:prod`: passed. Vite reported 2,165 transformed modules, build phase 2.53 s, main JS 1,843.29 kB / 511.55 kB gzip, CSS 74.69 kB / 14.50 kB gzip, PWA precache 1,901.46 KiB; esbuild server output 614.3 kB. Timings vary by machine and are not startup or interaction metrics.
- Build warned about a chunk over 500 kB, an ineffective dynamic import of `otaService.ts`, and use of `__dirname` in the Vite configuration under future native config loading. Profile before optimizing.
- `npm run verify`, `npm run security:secrets` and `npm run release:check`: passed; scanner scope is limited to what its script checks.
- `npm run test:unit`: 228 passed; `npm run test:security`: 6 passed; `npm run test:contracts`: 81 passed. These commands required execution outside the socket-restricted sandbox using isolated test data.
- `node --import tsx --test tests/unit/mcp*.test.ts`: 16 passed; these files are not included by `test:unit`.
- In the socket-restricted sandbox, the `tsx` CLI failed with `EPERM` before running tests. An alternate in-sandbox run had four failing test files; direct inspection confirmed localhost `EPERM` in the OAuth and MCP security tests. The official suites above passed after allowing local sockets.

Not yet measured: startup, input latency, tab switching, frame rate, memory, battery, API/Orion latency, large data, slow/offline networks, Android or recovery. No performance target has been demonstrated.
