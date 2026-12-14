import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Managed Better Auth: users and sessions live in the neon_auth schema on each branch.
  auth: true,
  buckets: {
    // Listing photos, handover/return photos, payment receipts, claim evidence.
    uploads: { access: "private" },
    // CNIC images and selfies. Read only by admins through short-lived presigned URLs.
    kyc: { access: "private" },
  },
  // The Lendly API (server/app.mjs) as a Neon Function. DATABASE_URL, auth and storage
  // variables are injected by Neon; the ones below come from the deploy environment.
  functions: {
    api: {
      name: "Lendly API",
      source: "server/function.mjs",
      env: {
        // Comma-separated browser origins allowed to call the API (e.g. the GitHub Pages site).
        ALLOWED_ORIGINS: { value: process.env.ALLOWED_ORIGINS, required: false, onUndefined: "skip" },
        // "sandbox" enables the Lendly Test Gateway for cards. No real payment gateway is wired yet.
        PAYMENTS_MODE: { value: process.env.PAYMENTS_MODE, required: false, onUndefined: "skip" },
        MOCK_GATEWAY_SECRET: { value: process.env.MOCK_GATEWAY_SECRET, required: false, onUndefined: "skip" },
      },
    },
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      return { ttl: "7d" };
    }
    return {};
  },
});
