// Neon Function entry point (declared in neon.ts). Neon injects DATABASE_URL, NEON_AUTH_* and AWS_* at runtime.
import { app } from './app.mjs';

export default app;
