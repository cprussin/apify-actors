import { connecticut } from "./connecticut.js";
import { oregon } from "./oregon.js";
import { texas } from "./texas.js";
import type { StateAdapter } from "./types.js";
import { washington } from "./washington.js";

export const STATE_CODES = ["WA", "OR", "TX", "CT"] as const;
export type StateCode = (typeof STATE_CODES)[number];

export const ADAPTERS: Record<StateCode, StateAdapter> = {
  WA: washington,
  OR: oregon,
  TX: texas,
  CT: connecticut,
};
