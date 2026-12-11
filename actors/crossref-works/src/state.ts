export const STATE_STORE_NAME = "crossref-works-state";

export interface KeyValueLike {
  getValue<T>(key: string): Promise<T | null>;
  setValue(key: string, value: unknown): Promise<void>;
}

export const stateKey = (hash: string): string => `LAST-${hash}`;

interface State {
  /** Last fully output day (YYYY-MM-DD). */
  lastUntil: string;
  updatedAt: string;
}

export async function loadLastUntil(
  kv: KeyValueLike,
  hash: string,
): Promise<string | null> {
  const s = await kv.getValue<State>(stateKey(hash));
  return typeof s?.lastUntil === "string" ? s.lastUntil : null;
}

export async function saveLastUntil(
  kv: KeyValueLike,
  hash: string,
  lastUntil: string,
): Promise<void> {
  await kv.setValue(stateKey(hash), {
    lastUntil,
    updatedAt: new Date().toISOString(),
  } satisfies State);
}
