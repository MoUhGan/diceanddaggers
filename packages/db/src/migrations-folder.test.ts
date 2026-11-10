import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER } from './migrate.js';

type Journal = { entries: { idx: number; tag: string; when: number }[] };
const journal = JSON.parse(
  readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8'),
) as Journal;

describe('committed migrations folder (T0.25)', () => {
  it('has exactly one SQL file per journal entry, in order', () => {
    const sqlFiles = readdirSync(MIGRATIONS_FOLDER)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(sqlFiles).toEqual(journal.entries.map((e) => `${e.tag}.sql`));
    expect(journal.entries.map((e) => e.idx)).toEqual(journal.entries.map((_, i) => i));
    const whens = journal.entries.map((e) => e.when);
    expect([...whens].sort((a, b) => a - b)).toEqual(whens);
  });

  it('contains no destructive statements (forward-only, additive)', () => {
    for (const e of journal.entries) {
      const sql = readFileSync(join(MIGRATIONS_FOLDER, `${e.tag}.sql`), 'utf8');
      expect(sql, e.tag).not.toMatch(/\b(DROP\s+(TABLE|SCHEMA|DATABASE)|TRUNCATE)\b/i);
    }
  });
});
