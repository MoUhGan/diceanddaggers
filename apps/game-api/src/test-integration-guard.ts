// Runs before every integration test file. Refuses to touch anything that is not
// the disposable local test environment (T0.13, IMPLEMENTATION_PLAN P0-06).
const dbUrl = process.env.DATABASE_URL ?? '';
const bucket = process.env.S3_BUCKET ?? '';
const endpoint = process.env.S3_ENDPOINT ?? '';

const dbName = dbUrl ? new URL(dbUrl).pathname.replace(/^\//, '') : '';
const problems: string[] = [];
if (!/_test$/.test(dbName)) problems.push('DATABASE_URL must name a *_test database');
if (!/-test$/.test(bucket)) problems.push('S3_BUCKET must be a *-test bucket');
for (const [key, url] of [
  ['DATABASE_URL', dbUrl],
  ['S3_ENDPOINT', endpoint],
] as const) {
  const host = url ? new URL(url).hostname : '';
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    problems.push(`${key} must point to this machine`);
  }
}
if (problems.length > 0) {
  throw new Error(`Integration test guard refused to run: ${problems.join('; ')}`);
}
