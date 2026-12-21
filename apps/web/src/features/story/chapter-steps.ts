import type { StoryChapter, StorySceneKind } from '@vtt/shared';

type Scene = StoryChapter['scenes'][number];
type Place = StoryChapter['locations'][number];
type Npc = StoryChapter['npcs'][number];
export type StepBattle = Place['encounters'][number] & {
  where: string;
  sceneId: string | undefined;
};

/** One thing that happens in the chapter, with everything the DM needs for it. */
export type ChapterStep = {
  scene?: Scene;
  place?: Place;
  /** The place was already described in an earlier step. */
  samePlace: boolean;
  people: Npc[];
  meeting: boolean;
  battles: StepBattle[];
};

/**
 * What a step is for. A step that holds the battle is a fight whatever its scene says; an older
 * story without kinds shows Talk for the meeting and nothing when it cannot tell.
 */
export function stepKind(st: ChapterStep): StorySceneKind {
  if (st.battles.length > 0) return 'fight';
  if (st.scene?.kind) return st.scene.kind;
  return st.meeting ? 'talk' : '';
}

const SMALL = new Set(['the', 'and', 'of', 'at', 'in', 'on', 'to', 'a', 'an', 'old', 'by']);
const words = (t: string): string[] =>
  t
    .toLowerCase()
    .replace(/[’']s\b/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !SMALL.has(w));
const share = (want: string[], text: string): number => {
  if (want.length === 0) return 0;
  const has = new Set(words(text));
  return want.filter((w) => has.has(w)).length / want.length;
};

/** The place a scene happens at: the one it names, else the one its words fit best. */
function placeOf(scene: Scene, places: Place[]): Place | undefined {
  const named = scene.place.trim().toLowerCase();
  const exact = named && places.find((p) => p.name.trim().toLowerCase() === named);
  if (exact) return exact;
  let best: { place: Place; score: number } | undefined;
  for (const place of places) {
    const want = words(place.name);
    const all = share(want, `${scene.place} ${scene.title} ${scene.description}`);
    if (all < 0.5) continue;
    const score = all + 2 * share(want, `${scene.place} ${scene.title}`);
    if (!best || score > best.score) best = { place, score };
  }
  return best?.place;
}

/** Whether the text speaks of this person, by whole name or by one of its longer words. */
function mentions(text: string, name: string): boolean {
  const has = new Set(words(text));
  const [first, ...rest] = words(name);
  if (!first) return false;
  return has.has(first) || rest.some((w) => w.length > 3 && has.has(w));
}

/**
 * The chapter in reading order (owner request 2026-12-20): each scene together with its place,
 * the people in it, the meeting and the fight, instead of separate lists to match up. Places no
 * scene uses follow as steps of their own, so nothing is lost (older stories, hand-written ones).
 */
export function chapterSteps(
  c: StoryChapter,
  isBattle: (monsters: string) => boolean,
): ChapterStep[] {
  const used = new Set<Place>();
  const steps: ChapterStep[] = c.scenes.map((scene) => {
    const place = placeOf(scene, c.locations);
    const samePlace = place !== undefined && used.has(place);
    if (place) used.add(place);
    return {
      scene,
      ...(place ? { place } : {}),
      samePlace,
      people: [],
      meeting: false,
      battles: [],
    };
  });
  for (const place of c.locations) {
    if (!used.has(place))
      steps.push({ place, samePlace: false, people: [], meeting: false, battles: [] });
  }
  // A fight comes in the last step at its place, after the scenes that lead up to it.
  for (const place of c.locations) {
    const last = steps.findLast((s) => s.place === place);
    for (const e of place.encounters) {
      if (isBattle(e.monsters))
        last?.battles.push({ ...e, where: place.name, sceneId: place.sceneId });
    }
  }
  const textOf = (s: ChapterStep) =>
    [
      s.scene?.title,
      s.scene?.description,
      ...(s.samePlace ? [] : [s.place?.name, s.place?.description, s.place?.readAloud]),
    ].join(' ');
  if (c.meeting.npc) {
    const at =
      steps.find((s) => s.place && share(words(s.place.name), c.meeting.where) >= 0.5) ??
      steps.find((s) => mentions(textOf(s), c.meeting.npc)) ??
      steps[0];
    if (at) at.meeting = true;
  }
  for (const s of steps) {
    s.people = c.npcs.filter(
      (n) => mentions(textOf(s), n.name) && !(s.meeting && n.name === c.meeting.npc),
    );
  }
  return steps;
}
