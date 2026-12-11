import { gunzipSync, gzipSync } from "node:zlib";

export const STATE_STORE_NAME = "uk-visa-sponsors-state";

/** A saved register, the "before" side of the next diff. */
export interface Snapshot {
  sourceUrl: string;
  registerDate: string | null;
  savedAt: string;
  /** The raw register CSV. */
  csv: string;
}

export interface KeyValueLike {
  getValue<T>(key: string): Promise<T | null>;
  setValue(key: string, value: unknown): Promise<void>;
}

/** Stored form: the CSV gzipped and base64-encoded (~2.7 MB instead of ~11 MB). */
interface StoredSnapshot extends Omit<Snapshot, "csv"> {
  csvGzipBase64: string;
}

export const snapshotKey = (hash: string): string => `SNAPSHOT-${hash}`;

export async function loadSnapshot(
  kv: KeyValueLike,
  hash: string,
): Promise<Snapshot | null> {
  const s = await kv.getValue<StoredSnapshot>(snapshotKey(hash));
  if (!s?.csvGzipBase64 || !s.sourceUrl) return null;
  const { csvGzipBase64, ...meta } = s;
  return {
    ...meta,
    csv: gunzipSync(Buffer.from(csvGzipBase64, "base64")).toString("utf8"),
  };
}

export async function saveSnapshot(
  kv: KeyValueLike,
  hash: string,
  snap: Snapshot,
): Promise<void> {
  const { csv, ...meta } = snap;
  const stored: StoredSnapshot = {
    ...meta,
    csvGzipBase64: gzipSync(Buffer.from(csv, "utf8"), { level: 9 }).toString(
      "base64",
    ),
  };
  await kv.setValue(snapshotKey(hash), stored);
}
