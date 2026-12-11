/**
 * Minimal robots.txt (RFC 9309) matcher: groups by user agent, Allow and
 * Disallow with `*` and `$`, longest match wins, Allow wins ties.
 *
 * www.boe.es/robots.txt has ~14k rules, nearly all literal path prefixes
 * (removed BORME documents), so literal rules are checked with a plain
 * prefix test and only wildcard rules are compiled to regexes.
 */
export interface Rule {
  allow: boolean;
  pattern: string;
}

interface Compiled extends Rule {
  /** Normalized literal prefix, or null for a wildcard/anchored rule. */
  prefix: string | null;
  re: RegExp | null;
}

export class Robots {
  private readonly compiled: Compiled[];

  constructor(rules: Rule[]) {
    this.compiled = rules.map(compile);
  }

  get ruleCount(): number {
    return this.compiled.length;
  }

  /** Robots that allow everything (no robots.txt or a 4xx). */
  static allowAll(): Robots {
    return new Robots([]);
  }

  /** Robots that disallow everything (robots.txt unreachable or 5xx). */
  static disallowAll(): Robots {
    return new Robots([{ allow: false, pattern: "/" }]);
  }

  /**
   * Parses robots.txt for `agent` (a product token, case-insensitive).
   * Uses the groups naming the agent, or the `*` groups when none do.
   */
  static parse(txt: string, agent = "*"): Robots {
    const groups: { agents: string[]; rules: Rule[] }[] = [];
    let current: { agents: string[]; rules: Rule[] } | null = null;
    let lastWasAgent = false;
    for (const raw of txt.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
      const hash = raw.indexOf("#");
      const line = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
      if (!line) continue;
      const colon = line.indexOf(":");
      if (colon <= 0) continue;
      const key = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      if (key === "user-agent") {
        if (!current || !lastWasAgent) {
          current = { agents: [], rules: [] };
          groups.push(current);
        }
        current.agents.push(value.toLowerCase());
        lastWasAgent = true;
        continue;
      }
      lastWasAgent = false;
      if (!current) continue;
      if (key === "allow" || key === "disallow") {
        // An empty Disallow allows everything; an empty Allow means nothing.
        if (!value) continue;
        current.rules.push({ allow: key === "allow", pattern: value });
      }
    }
    const a = agent.toLowerCase();
    const named = groups.filter((g) => a !== "*" && g.agents.includes(a));
    const chosen = named.length
      ? named
      : groups.filter((g) => g.agents.includes("*"));
    return new Robots(chosen.flatMap((g) => g.rules));
  }

  /** Whether `pathAndQuery` (e.g. "/diario_borme/txt.php?id=X") may be fetched. */
  isAllowed(pathAndQuery: string): boolean {
    const path = normalizePath(pathAndQuery);
    if (path === "/robots.txt") return true;
    let best: Compiled | null = null;
    let bestLen = -1;
    for (const r of this.compiled) {
      const len = r.pattern.length;
      if (len < bestLen || (len === bestLen && !r.allow)) continue;
      const hit =
        r.prefix !== null ? path.startsWith(r.prefix) : r.re!.test(path);
      if (!hit) continue;
      best = r;
      bestLen = len;
    }
    return best ? best.allow : true;
  }

  /** Whether an absolute URL may be fetched (its path and query). */
  isUrlAllowed(url: string): boolean {
    const u = new URL(url);
    return this.isAllowed(u.pathname + u.search);
  }
}

function normalizePath(p: string): string {
  let path = p || "/";
  if (!path.startsWith("/")) path = `/${path}`;
  // Compare percent-encoded forms consistently.
  try {
    path = encodeURI(decodeURI(path));
  } catch {
    // Keep as is.
  }
  return path;
}

function compile(rule: Rule): Compiled {
  const { pattern } = rule;
  if (!pattern.includes("*") && !pattern.endsWith("$"))
    return { ...rule, prefix: normalizePath(pattern), re: null };
  const anchored = pattern.endsWith("$");
  const body = normalizePath(anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return {
    ...rule,
    prefix: null,
    re: new RegExp(`^${body}${anchored ? "$" : ""}`),
  };
}
