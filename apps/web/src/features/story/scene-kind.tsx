import { SCENE_KINDS, type StorySceneKind } from '@vtt/shared';
import { Icon } from '../ui/icon';

/** "Fight", "Talk", "Investigate"…: what a scene is for (playtest 2026-12-20). */
export function SceneKindChip({ kind }: { kind: StorySceneKind }) {
  if (!kind) return null;
  return (
    <span className={`scene-kind scene-kind-${kind}`}>
      <Icon name={SCENE_KINDS[kind].icon} /> {SCENE_KINDS[kind].label}
    </span>
  );
}

/** The same in a sentence, so the DM knows whether to start combat. */
export function SceneKindLine({ kind }: { kind: StorySceneKind }) {
  if (!kind) return null;
  return <p className="scene-kind-line muted">{SCENE_KINDS[kind].tip}</p>;
}
