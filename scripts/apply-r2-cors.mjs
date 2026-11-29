#!/usr/bin/env node
/**
 * Apply the upload CORS policy (r2-cors.json) to the R2 bucket.
 *
 * The admin uploads files straight from the browser to R2, so the bucket must
 * allow the site's origin. Run this once with an R2 API token that can edit
 * bucket settings (Cloudflare: "Admin Read & Write").
 *
 * Usage:
 *   npm run r2:cors                                  # origins from r2-cors.json
 *   npm run r2:cors -- https://my-preview.vercel.app # plus extra origins
 *
 * Required env (.env / .env.local):
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME
 */

import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { S3Client, GetBucketCorsCommand, PutBucketCorsCommand } from '@aws-sdk/client-s3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(root, '.env') });
dotenv.config({ path: path.join(root, '.env.local'), override: true });

const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
  console.error('Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET_NAME first.');
  process.exit(1);
}

const extraOrigins = process.argv.slice(2).map((arg) => {
  try {
    return new URL(arg).origin;
  } catch {
    console.error(`Not a URL: ${arg}`);
    process.exit(1);
  }
});

const rules = JSON.parse(fs.readFileSync(path.join(root, 'r2-cors.json'), 'utf8'));
if (extraOrigins.length > 0) {
  rules[0].AllowedOrigins = [...new Set([...rules[0].AllowedOrigins, ...extraOrigins])];
}

const client = new S3Client({
  region: 'auto',
  endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});

try {
  await client.send(new PutBucketCorsCommand({ Bucket: R2_BUCKET_NAME, CORSConfiguration: { CORSRules: rules } }));
  const current = await client.send(new GetBucketCorsCommand({ Bucket: R2_BUCKET_NAME }));
  console.log(`CORS policy on ${R2_BUCKET_NAME} now allows:`);
  for (const rule of current.CORSRules ?? []) {
    console.log(`  ${(rule.AllowedOrigins ?? []).join(', ')}  [${(rule.AllowedMethods ?? []).join(', ')}]`);
  }
} catch (err) {
  console.error(`Could not set CORS on ${R2_BUCKET_NAME}: ${err.name ?? err}`);
  if (err.name === 'AccessDenied') {
    console.error('The R2 API token needs permission to edit bucket settings (Admin Read & Write).');
  }
  process.exit(1);
}
