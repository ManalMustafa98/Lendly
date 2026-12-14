import { Files } from 'files-sdk';
import { neon } from 'files-sdk/neon';
import { buckets, env } from './env.mjs';

const adapter = (bucket) => neon({
  bucket,
  endpoint: env.storage.endpoint,
  region: env.storage.region,
  accessKeyId: env.storage.accessKeyId,
  secretAccessKey: env.storage.secretAccessKey,
  defaultUrlExpiresIn: 3600
});

// Both buckets are private: Postgres stores keys, reads hand out presigned URLs (≤ 1 hour).
export const uploads = new Files({ adapter: adapter(buckets.uploads) });
export const kyc = new Files({ adapter: adapter(buckets.kyc) });

export const signedUrl = (files, key, expiresIn = 3600) => (key ? files.url(key, { expiresIn }) : '');
