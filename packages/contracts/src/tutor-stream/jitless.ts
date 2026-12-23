import { z } from 'zod';

// The student app parses the stream in the browser, and its CSP has no unsafe-eval: stop zod probing `new Function` when
// a schema is made. In a file of its own so that it runs before the schemas load.
z.config({ jitless: true });
