import { critDamage } from '@vtt/game-engine';

/**
 * Attack → damage (owner request 2026-11-18): when an attack roll is sent, remember its
 * damage so the result card can offer "Roll damage" (crit damage on a natural 20).
 * Keyed by the roll's reason text; this browser only, the latest attack of a name wins.
 */
type FollowUp = { expression: string; critExpression: string; reason: string };
const store = new Map<string, FollowUp>();

export function registerFollowUp(
  attackReason: string,
  damageExpression: string,
  damageReason: string,
) {
  if (!/^[0-9d+\-\s]+$/.test(damageExpression)) return;
  const expression = damageExpression.replace(/\s+/g, '');
  store.set(attackReason, {
    expression,
    critExpression: critDamage(expression),
    reason: damageReason,
  });
  if (store.size > 200) store.delete(store.keys().next().value ?? '');
}

export function followUpFor(reason: string): FollowUp | null {
  return store.get(reason) ?? null;
}
