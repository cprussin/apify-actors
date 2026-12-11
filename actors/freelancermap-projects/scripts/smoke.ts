/**
 * Live smoke test against freelancermap.de and .com (no Apify platform).
 * 1. 30 projects per domain with project pages (listing + sitemap).
 * 2. Keyword search, listing data only.
 * 3. newSinceLastRun twice: the second run returns only unseen projects.
 * Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/freelancermap-projects
 */
import { FreelancermapClient, type FetchLike } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import type { ProjectRecord } from "../src/record.js";
import { runScrape } from "../src/run.js";
import { Seen } from "../src/state.js";
import { proxiedFetch } from "./proxy-fetch.js";

const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const fetch: FetchLike = envProxy
  ? proxiedFetch(async () => envProxy)
  : (globalThis.fetch as unknown as FetchLike);
const problems: string[] = [];

async function run(raw: RawInput, seen?: Seen) {
  const client = new FreelancermapClient(fetch, { log: console.warn });
  const input = normalizeInput(raw);
  const out: ProjectRecord[] = [];
  const started = Date.now();
  const stats = await runScrape(input, {
    client,
    seen,
    log: console.warn,
    emit: async (r) => (out.push(r), true),
  });
  const seconds = (Date.now() - started) / 1000;
  console.log(
    JSON.stringify({ raw, stats, requests: client.requests, seconds }),
  );
  return { out, stats };
}

const PERSONAL = /[\w.+-]+@[\w-]+\.[\w.]+|(?:\+|00)\d[\d\s/-]{8,}\d/;

const check = (r: ProjectRecord, label: string) => {
  if (
    !/^https:\/\/www\.freelancermap\.(de|com)\/(projekt|project)\/[a-z0-9-]+$/.test(
      r.url,
    ) ||
    !r.projectId ||
    !r.title ||
    !r.postedAt ||
    !r.description
  )
    problems.push(`${label}: bad record ${JSON.stringify(r).slice(0, 300)}`);
  if (PERSONAL.test(`${r.title} ${r.description} ${r.clientOrAgency}`))
    problems.push(`${label}: e-mail/phone left in ${r.url}`);
};

const dupes = (rs: ProjectRecord[]) =>
  rs.length - new Set(rs.map((r) => r.projectId)).size;

// 1. Listing + sitemap with project pages.
const a = await run({ domains: ["de", "com"], maxProjects: 30 });
console.log(JSON.stringify(a.out.slice(0, 2), null, 2));
for (const d of ["freelancermap.de", "freelancermap.com"]) {
  const n = a.out.filter((r) => r.domain === d).length;
  if (n !== 30) problems.push(`full: ${d} ${n}/30`);
}
a.out.forEach((r) => check(r, "full"));
if (dupes(a.out)) problems.push("full: duplicate project IDs");
if (!a.out.every((r) => r.detailsIncluded && r.validThrough))
  problems.push("full: missing project page data");
if (!a.out.some((r) => r.skills.length)) problems.push("full: no skills");
if (!a.out.some((r) => r.workplace === "remote"))
  problems.push("full: no remote project");

// 2. Keyword search, listing only.
const k = await run({
  domains: ["de", "com"],
  keywords: ["python"],
  includeDetails: false,
  maxProjects: 100,
});
k.out.forEach((r) => check(r, "keyword"));
if (k.out.length < 10) problems.push(`keyword: only ${k.out.length}`);
if (k.out.some((r) => r.detailsIncluded))
  problems.push("keyword: opened project pages");

// 3. newSinceLastRun twice.
const seen = new Seen();
const n1 = await run(
  { domains: ["com"], maxProjects: 5, mode: "newSinceLastRun" },
  seen,
);
const n2 = await run(
  { domains: ["com"], maxProjects: 5, mode: "newSinceLastRun" },
  seen,
);
const ids1 = new Set(n1.out.map((r) => r.projectId));
if (n1.out.length !== 5) problems.push(`newSince run 1: ${n1.out.length}/5`);
if (n2.out.some((r) => ids1.has(r.projectId)))
  problems.push("newSince run 2 repeated a project");

console.log({
  de: a.out.filter((r) => r.domain === "freelancermap.de").length,
  com: a.out.filter((r) => r.domain === "freelancermap.com").length,
  keywordPython: k.out.length,
  newSinceRun1: n1.out.length,
  newSinceRun2: n2.out.length,
  withCompany: a.out.filter((r) => r.clientOrAgency).length,
  remote: a.out.filter((r) => r.workplace === "remote").length,
});
if (problems.length) {
  console.error("SMOKE FAILED", problems);
  process.exit(1);
}
console.log("SMOKE OK");
