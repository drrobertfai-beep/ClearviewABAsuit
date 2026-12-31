// ClearView ABA Suite — Vineland-3 Adaptive Behavior Scales definitions
//
// Plain data-in / data-out: no server imports, so the score sheet, the server
// function and any CLI script all read the same shape.
//
// Stored on `assessments.raw_scores.vineland`:
//   {
//     domains: {
//       communication: { standard: 82, subdomains: { receptive: { vscale: 12, standard: 90 }, … } },
//       …
//     },
//     abc: 78,             // Adaptive Behavior Composite standard score
//     abc_percentile: 7
//   }
//
// The server merges the summary into `raw_scores._computed.vineland`.

export interface VinelandSubdomainDef {
  key: string;
  label: string;
}

export interface VinelandDomainDef {
  key: string;
  label: string;
  subdomains: VinelandSubdomainDef[];
}

export const VINELAND_DOMAINS: VinelandDomainDef[] = [
  {
    key: "communication",
    label: "Communication",
    subdomains: [
      { key: "receptive", label: "Receptive" },
      { key: "expressive", label: "Expressive" },
      { key: "written", label: "Written" },
    ],
  },
  {
    key: "daily_living",
    label: "Daily Living Skills",
    subdomains: [
      { key: "personal", label: "Personal" },
      { key: "domestic", label: "Domestic" },
      { key: "community", label: "Community" },
    ],
  },
  {
    key: "socialization",
    label: "Socialization",
    subdomains: [
      { key: "interpersonal", label: "Interpersonal Relationships" },
      { key: "play_leisure", label: "Play and Leisure" },
      { key: "coping", label: "Coping Skills" },
    ],
  },
  {
    key: "motor",
    label: "Motor Skills",
    subdomains: [
      { key: "gross_motor", label: "Gross Motor" },
      { key: "fine_motor", label: "Fine Motor" },
    ],
  },
  {
    key: "maladaptive",
    label: "Maladaptive Behavior",
    subdomains: [
      { key: "internalizing", label: "Internalizing" },
      { key: "externalizing", label: "Externalizing" },
      { key: "critical_items", label: "Critical Items" },
    ],
  },
];

export interface VinelandSubdomainScore {
  vscale: number | null;
  standard: number | null;
}

export interface VinelandDomainScore {
  standard: number | null;
  subdomains: Record<string, VinelandSubdomainScore>;
}

export interface VinelandScores {
  domains: Record<string, VinelandDomainScore>;
  abc: number | null;
  abc_percentile: number | null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** An empty sheet with every subdomain and domain present. */
export function initVinelandScores(): VinelandScores {
  const domains: Record<string, VinelandDomainScore> = {};
  for (const def of VINELAND_DOMAINS) {
    const subdomains: Record<string, VinelandSubdomainScore> = {};
    for (const sub of def.subdomains) {
      subdomains[sub.key] = { vscale: null, standard: null };
    }
    domains[def.key] = { standard: null, subdomains };
  }
  return { domains, abc: null, abc_percentile: null };
}

/**
 * Coerce whatever is stored on the assessment into a complete Vineland sheet.
 * Accepts the whole `raw_scores` object (reading its `vineland` block) or a bare
 * Vineland block. Missing keys come back as nulls, never undefined.
 */
export function normalizeVinelandScores(input: unknown): VinelandScores {
  const out = initVinelandScores();
  if (!input || typeof input !== "object") return out;
  const raw = input as Record<string, unknown>;
  const block =
    raw.vineland && typeof raw.vineland === "object"
      ? (raw.vineland as Record<string, unknown>)
      : raw;

  out.abc = toNumber(block.abc);
  out.abc_percentile = toNumber(block.abc_percentile);

  const domains =
    block.domains && typeof block.domains === "object"
      ? (block.domains as Record<string, unknown>)
      : {};
  for (const def of VINELAND_DOMAINS) {
    const stored =
      domains[def.key] && typeof domains[def.key] === "object"
        ? (domains[def.key] as Record<string, unknown>)
        : {};
    out.domains[def.key].standard = toNumber(stored.standard);
    const subs =
      stored.subdomains && typeof stored.subdomains === "object"
        ? (stored.subdomains as Record<string, unknown>)
        : {};
    for (const sub of def.subdomains) {
      const s =
        subs[sub.key] && typeof subs[sub.key] === "object"
          ? (subs[sub.key] as Record<string, unknown>)
          : {};
      out.domains[def.key].subdomains[sub.key] = {
        vscale: toNumber(s.vscale),
        standard: toNumber(s.standard),
      };
    }
  }
  return out;
}

/** How many score fields have been filled in, out of the total on the sheet. */
export function vinelandProgress(scores: VinelandScores): {
  scored: number;
  total: number;
  pct: number;
} {
  let scored = 0;
  let total = 0;
  for (const def of VINELAND_DOMAINS) {
    const d = scores.domains[def.key];
    total += 1; // domain standard score
    if (d?.standard !== null && d?.standard !== undefined) scored++;
    for (const sub of def.subdomains) {
      const s = d?.subdomains[sub.key];
      total += 2; // v-scale + standard score
      if (s?.vscale !== null && s?.vscale !== undefined) scored++;
      if (s?.standard !== null && s?.standard !== undefined) scored++;
    }
  }
  total += 2; // ABC + percentile
  if (scores.abc !== null) scored++;
  if (scores.abc_percentile !== null) scored++;
  return { scored, total, pct: total > 0 ? Math.round((scored / total) * 100) : 0 };
}

/**
 * Summary block stored at `raw_scores._computed` for a Vineland-3 assessment.
 * Mirrors `computeVBMAPPScoring`: the shape is `{ vineland: { … } }`.
 */
export function computeVinelandScoring(
  rawScores: Record<string, unknown>,
): Record<string, unknown> {
  const scores = normalizeVinelandScores(rawScores);
  const domains: Record<
    string,
    {
      standard: number | null;
      vscaleTotal: number | null;
      subdomains: Record<string, VinelandSubdomainScore>;
    }
  > = {};

  for (const def of VINELAND_DOMAINS) {
    const d = scores.domains[def.key];
    const subdomains: Record<string, VinelandSubdomainScore> = {};
    let vscaleSum = 0;
    let vscaleCount = 0;
    for (const sub of def.subdomains) {
      const s = d.subdomains[sub.key] ?? { vscale: null, standard: null };
      subdomains[sub.key] = { vscale: s.vscale, standard: s.standard };
      if (s.vscale !== null) {
        vscaleSum += s.vscale;
        vscaleCount++;
      }
    }
    domains[def.key] = {
      standard: d.standard,
      vscaleTotal: vscaleCount > 0 ? vscaleSum : null,
      subdomains,
    };
  }

  const progress = vinelandProgress(scores);
  return {
    vineland: {
      domains,
      abc: scores.abc,
      percentile: scores.abc_percentile,
      scored: progress.scored,
      total: progress.total,
    },
  };
}

function scoreOrDash(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : String(n);
}

/**
 * The Vineland lines appended to a treatment plan's assessment outcomes
 * summary. `computedVineland` is `raw_scores._computed.vineland`.
 */
export function vinelandOutcomesLines(computedVineland: unknown): string {
  if (!computedVineland || typeof computedVineland !== "object") return "";
  const v = computedVineland as Record<string, unknown>;
  const domains =
    v.domains && typeof v.domains === "object"
      ? (v.domains as Record<string, Record<string, unknown>>)
      : {};

  let out = "";
  const percentile =
    typeof v.percentile === "number" ? ` (${v.percentile}th percentile)` : "";
  out += `Adaptive Behavior Composite: ${scoreOrDash(v.abc as number | null)}${percentile}\n`;

  for (const def of VINELAND_DOMAINS) {
    const d = domains[def.key] ?? {};
    if (def.key === "maladaptive") {
      const total = d.vscaleTotal;
      out += `${def.label}: ${total === null || total === undefined ? "—" : `v-scale total ${total}`}\n`;
    } else {
      out += `${def.label}: ${scoreOrDash(d.standard as number | null)}\n`;
    }
  }
  return out;
}
