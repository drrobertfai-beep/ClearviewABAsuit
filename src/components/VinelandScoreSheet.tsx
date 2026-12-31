// ClearView ABA Suite — Vineland-3 Adaptive Behavior Scales score sheet
//
// Rendered on the assessment detail page for a Vineland-3 assessment. Scores are
// saved to `assessments.raw_scores.vineland` through updateAssessmentFn, which
// computes the summary (`_computed.vineland`) server-side. Submitting marks the
// assessment completed, which is what lets a treatment plan pull its outcomes.

import { useState } from "react";
import { updateAssessmentFn } from "~/server/assessments";
import {
  VINELAND_DOMAINS,
  normalizeVinelandScores,
  vinelandProgress,
  type VinelandScores,
} from "~/lib/vineland";
import type { Assessment } from "~/db/types";

function parseScore(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function VinelandScoreSheet({
  assessment,
  onSaved,
}: {
  assessment: Assessment;
  onSaved?: (updated: Assessment) => void;
}) {
  const readOnly = assessment.status === "completed";
  const [scores, setScores] = useState<VinelandScores>(() =>
    normalizeVinelandScores(assessment.raw_scores),
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const progress = vinelandProgress(scores);

  const setSubScore = (
    domainKey: string,
    subKey: string,
    field: "vscale" | "standard",
    value: number | null,
  ) => {
    setScores((prev) => ({
      ...prev,
      domains: {
        ...prev.domains,
        [domainKey]: {
          ...prev.domains[domainKey],
          subdomains: {
            ...prev.domains[domainKey].subdomains,
            [subKey]: {
              ...prev.domains[domainKey].subdomains[subKey],
              [field]: value,
            },
          },
        },
      },
    }));
  };

  const setDomainStandard = (domainKey: string, value: number | null) => {
    setScores((prev) => ({
      ...prev,
      domains: {
        ...prev.domains,
        [domainKey]: { ...prev.domains[domainKey], standard: value },
      },
    }));
  };

  const save = async (status: "in_progress" | "completed") => {
    if (status === "completed" && progress.scored === 0) {
      setMessage({
        type: "error",
        text: "Please enter at least one score before submitting.",
      });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const updated = await updateAssessmentFn({
        data: {
          id: assessment.id,
          data: {
            raw_scores: { vineland: scores as unknown as Record<string, unknown> },
            status,
          },
        },
      });
      if (updated) onSaved?.(updated as Assessment);
      setMessage({
        type: "success",
        text:
          status === "completed"
            ? "Assessment completed successfully!"
            : "Draft saved successfully.",
      });
    } catch (err) {
      setMessage({
        type: "error",
        text:
          err instanceof Error ? err.message : "Failed to save the scores.",
      });
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    "w-20 rounded-md border border-gray-300 px-2 py-1 text-sm text-gray-900 text-right tabular-nums disabled:bg-gray-50 disabled:text-gray-500";

  return (
    <div
      id="vineland-score-sheet"
      data-testid="vineland-score-sheet"
      className="rounded-lg bg-white p-6 shadow ring-1 ring-black/5 mb-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
        <div>
          <h2 className="text-base font-semibold text-gray-900">
            Vineland-3 Score Sheet
          </h2>
          <p className="mt-1 text-xs text-gray-500">
            Enter subdomain v-scale and standard scores, domain standard scores,
            and the Adaptive Behavior Composite.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-xs text-gray-500">
            <span className="font-medium">{progress.pct}%</span> complete
          </div>
          <div className="h-2 w-32 rounded-full bg-gray-200 overflow-hidden">
            <div
              className="h-full rounded-full bg-indigo-500 transition-all"
              style={{ width: `${progress.pct}%` }}
            />
          </div>
        </div>
      </div>

      {readOnly && (
        <div className="mb-4 rounded-md bg-blue-50 p-3 text-sm text-blue-700">
          This assessment has been completed and is in read-only mode.
        </div>
      )}

      {message && (
        <div
          className={`mb-4 rounded-md p-3 text-sm ${message.type === "success" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}
          role="alert"
        >
          {message.text}
        </div>
      )}

      <div className="space-y-5">
        {VINELAND_DOMAINS.map((def) => {
          const domain = scores.domains[def.key];
          return (
            <fieldset
              key={def.key}
              className="rounded-lg border border-gray-200 p-4"
            >
              <legend className="px-1 text-sm font-semibold text-gray-900">
                {def.label}
              </legend>
              <div className="mb-3 flex items-center gap-2">
                <label
                  htmlFor={`vineland-${def.key}-standard`}
                  className="text-sm text-gray-600"
                >
                  Domain standard score
                </label>
                <input
                  id={`vineland-${def.key}-standard`}
                  data-testid={`vineland-${def.key}-standard`}
                  type="number"
                  inputMode="numeric"
                  min={20}
                  max={160}
                  disabled={readOnly}
                  value={domain.standard ?? ""}
                  onChange={(e) =>
                    setDomainStandard(def.key, parseScore(e.target.value))
                  }
                  className={inputClass}
                />
              </div>

              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-gray-500">
                    <th className="py-1 pr-3 font-semibold">Subdomain</th>
                    <th className="py-1 pr-3 font-semibold text-right">
                      v-scale
                    </th>
                    <th className="py-1 font-semibold text-right">Standard</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {def.subdomains.map((sub) => {
                    const s = domain.subdomains[sub.key] ?? {
                      vscale: null,
                      standard: null,
                    };
                    return (
                      <tr key={sub.key}>
                        <td className="py-1.5 pr-3 text-gray-700">
                          {sub.label}
                        </td>
                        <td className="py-1.5 pr-3 text-right">
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={24}
                            aria-label={`${def.label} — ${sub.label} v-scale`}
                            data-testid={`vineland-${def.key}-${sub.key}-vscale`}
                            disabled={readOnly}
                            value={s.vscale ?? ""}
                            onChange={(e) =>
                              setSubScore(
                                def.key,
                                sub.key,
                                "vscale",
                                parseScore(e.target.value),
                              )
                            }
                            className={inputClass}
                          />
                        </td>
                        <td className="py-1.5 text-right">
                          <input
                            type="number"
                            inputMode="numeric"
                            min={20}
                            max={160}
                            aria-label={`${def.label} — ${sub.label} standard score`}
                            data-testid={`vineland-${def.key}-${sub.key}-standard`}
                            disabled={readOnly}
                            value={s.standard ?? ""}
                            onChange={(e) =>
                              setSubScore(
                                def.key,
                                sub.key,
                                "standard",
                                parseScore(e.target.value),
                              )
                            }
                            className={inputClass}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </fieldset>
          );
        })}

        <fieldset className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-4">
          <legend className="px-1 text-sm font-semibold text-gray-900">
            Adaptive Behavior Composite
          </legend>
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-2">
              <label htmlFor="vineland-abc" className="text-sm text-gray-600">
                Composite standard score
              </label>
              <input
                id="vineland-abc"
                data-testid="vineland-abc"
                type="number"
                inputMode="numeric"
                min={20}
                max={160}
                disabled={readOnly}
                value={scores.abc ?? ""}
                onChange={(e) =>
                  setScores((prev) => ({
                    ...prev,
                    abc: parseScore(e.target.value),
                  }))
                }
                className={inputClass}
              />
            </div>
            <div className="flex items-center gap-2">
              <label
                htmlFor="vineland-percentile"
                className="text-sm text-gray-600"
              >
                Percentile
              </label>
              <input
                id="vineland-percentile"
                data-testid="vineland-percentile"
                type="number"
                inputMode="numeric"
                min={1}
                max={99}
                disabled={readOnly}
                value={scores.abc_percentile ?? ""}
                onChange={(e) =>
                  setScores((prev) => ({
                    ...prev,
                    abc_percentile: parseScore(e.target.value),
                  }))
                }
                className={inputClass}
              />
            </div>
          </div>
        </fieldset>
      </div>

      {!readOnly && (
        <div className="mt-5 flex items-center justify-end gap-3">
          <button
            type="button"
            data-testid="vineland-save-draft"
            onClick={() => void save("in_progress")}
            disabled={saving}
            className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-indigo-700 shadow-sm ring-1 ring-inset ring-indigo-300 hover:bg-indigo-50 transition-colors disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save Draft"}
          </button>
          <button
            type="button"
            data-testid="vineland-submit"
            onClick={() => void save("completed")}
            disabled={saving}
            className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 transition-colors disabled:opacity-60"
          >
            {saving ? "Submitting…" : "Submit Assessment"}
          </button>
        </div>
      )}
    </div>
  );
}
