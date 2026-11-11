import { describe, expect, it } from 'vitest';
import { ManagerSceneObject, MemberSceneObject, ObjectBody, ObjectCreateCommand } from './objects';

/** T2.35 — the object whitelist and the strict outgoing shapes. */
describe('scene object contracts (T2.35)', () => {
  const base = { id: crypto.randomUUID(), layerId: crypto.randomUUID() };
  const transform = { x: 2.5, y: 3.5, width: 1, height: 1, rotation: 0 };

  it('accepts only the Phase 2 kinds with their own fields', () => {
    expect(ObjectBody.parse({ kind: 'pin', properties: {} })).toEqual({
      kind: 'pin',
      properties: { label: '', color: '#e0b040' },
    });
    for (const bad of [
      { kind: 'prop', properties: {} },
      { kind: 'drawing', properties: {} },
      { kind: 'pin', properties: { label: 'x', onclick: 'alert(1)' } },
      { kind: 'pin', properties: { color: 'red' } },
      { kind: 'text', properties: {} },
      { kind: 'text', properties: { text: 'x'.repeat(501) } },
      { kind: 'shape', properties: { text: 'wrong field for a shape' } },
    ]) {
      expect(ObjectBody.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('create commands bound the transform', () => {
    const cmd = (t: object) => ({
      protocolVersion: 1,
      commandId: crypto.randomUUID(),
      campaignId: crypto.randomUUID(),
      payload: {
        sceneId: crypto.randomUUID(),
        transform: t,
        object: { kind: 'pin', properties: {} },
      },
    });
    expect(ObjectCreateCommand.safeParse(cmd(transform)).success).toBe(true);
    expect(ObjectCreateCommand.safeParse(cmd({ ...transform, width: 0 })).success).toBe(false);
    expect(ObjectCreateCommand.safeParse(cmd({ ...transform, x: Infinity })).success).toBe(false);
  });

  it('member objects are strict: no visibility or version may slip through', () => {
    const m = { ...base, transform, kind: 'pin', properties: { label: 'Well', color: '#ffffff' } };
    expect(MemberSceneObject.safeParse(m).success).toBe(true);
    expect(MemberSceneObject.safeParse({ ...m, visibility: 'party' }).success).toBe(false);
    expect(MemberSceneObject.safeParse({ ...m, version: 1 }).success).toBe(false);
    expect(
      MemberSceneObject.safeParse({ ...m, properties: { ...m.properties, secret: 'x' } }).success,
    ).toBe(false);
    expect(ManagerSceneObject.safeParse({ ...m, visibility: 'dm', version: 3 }).success).toBe(true);
  });
});
