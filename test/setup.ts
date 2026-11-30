// Loaded before every vitest file (vitest.config.ts setupFiles). testing-library's findBy and waitFor give up after one
// second by default; under `npm run check`, with the typecheck and the build beside the tests, the sheet's IndexedDB
// writes and image reads can take longer than that, which failed correct tests (#5). Five seconds holds on a busy
// machine and still fails well before vitest's own testTimeout, so a real hang is reported as the wait that hung.
import { configure } from '@testing-library/dom'

configure({ asyncUtilTimeout: 5000 })
