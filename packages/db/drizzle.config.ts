import { defineConfig } from 'drizzle-kit';

// `pnpm db:generate` diffs src/schema against the committed snapshots in ./drizzle and
// writes a new versioned SQL migration. It never touches a database.
// There is deliberately no `push` script: schema changes only ship as reviewed
// migrations applied by `pnpm db:migrate` (T0.25).
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
