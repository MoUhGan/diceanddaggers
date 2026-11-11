import type { z } from 'zod';
import type { ApiErrorDetail } from './api-error.js';

/** Map validation issues to client-safe details naming only fields the client sent. */
export function validationDetails(issues: readonly z.core.$ZodIssue[]): ApiErrorDetail[] {
  const details: ApiErrorDetail[] = [];
  for (const issue of issues) {
    const base = issue.path.map(String).join('.');
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        details.push({
          field: base ? `${base}.${key}` : key,
          message: 'This field cannot be changed.',
        });
      }
    } else if (issue.code === 'custom') {
      details.push({ field: base || 'body', message: issue.message });
    } else {
      details.push({ field: base || 'body', message: 'Invalid value.' });
    }
  }
  return details.slice(0, 20);
}
