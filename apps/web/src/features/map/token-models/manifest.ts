import {
  TOKEN_MODEL_BASE_URL,
  TokenModelManifest,
  type TokenModelCategory,
  type TokenModelEntry,
} from '@vtt/shared';

/**
 * The 3D token model library (public/assets/models/manifest.json, written by
 * scripts/art/import-models.mjs). Fetched once per page; a missing or broken manifest
 * means "no 3D models", never an error on the table.
 */
let pending: Promise<TokenModelManifest | null> | null = null;

export function loadModelManifest(): Promise<TokenModelManifest | null> {
  pending ??= fetch(`${TOKEN_MODEL_BASE_URL}/manifest.json`)
    .then(async (r) => (r.ok ? TokenModelManifest.parse(await r.json()) : null))
    .catch(() => null);
  return pending;
}

export function modelUrl(file: string): string {
  return `${TOKEN_MODEL_BASE_URL}/${file}`;
}

/** Models a viewer may choose from: players only heroes, the DM everything. */
export function choosableModels(
  manifest: TokenModelManifest | null,
  canManage: boolean,
): TokenModelEntry[] {
  if (!manifest) return [];
  const allowed: readonly TokenModelCategory[] = canManage ? ['hero', 'enemy', 'boss'] : ['hero'];
  return manifest.models.filter((m) => allowed.includes(m.category));
}
