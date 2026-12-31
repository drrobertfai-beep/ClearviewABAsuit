// ClearView ABA Suite — Assessment server functions
// All data mutations happen server-side via createServerFn.
//
// Every handler resolves the caller's practice from the session and passes it to
// the db layer. Assessments reach their practice through their client, so an
// assessment (or client id) from another practice reads as "not found".

import { createServerFn } from "@tanstack/react-start";
import {
  getAssessment,
  listAssessments,
  createAssessment,
  updateAssessment,
  deleteAssessment,
} from "~/db";
import type { Assessment, AssessmentStatus } from "~/db/types";
import { computeVBMAPPScoring } from "~/lib/vbmapp-scoring";
import { computeVinelandScoring } from "~/lib/vineland";
import { requirePracticeRole, requireSession } from "~/server/auth-guard";

/** Every tool_name the assessments table accepts. */
const ALLOWED_TOOLS: Assessment["tool_name"][] = [
  "VB-MAPP",
  "ABLLS-R",
  "Vineland-3",
  "AFLS",
  "PEAK",
  "Other",
];

// ---------------------------------------------------------------------------
// List assessments (with optional filters)
// ---------------------------------------------------------------------------
export const listAssessmentsFn = createServerFn({ method: "GET" })
  .validator(
    (d: unknown) =>
      d as
        | { search?: string; status?: string; tool?: string; clientId?: string }
        | undefined,
  )
  .handler(async ({ data }) => {
    const { practiceId } = await requireSession();
    const opts: {
      status?: AssessmentStatus;
      clientId?: string;
      limit?: number;
    } = { limit: 100 };

    if (
      data?.status &&
      ["draft", "in_progress", "completed"].includes(data.status)
    ) {
      opts.status = data.status as AssessmentStatus;
    }
    if (data?.clientId) {
      opts.clientId = data.clientId;
    }
    return listAssessments(practiceId, opts);
  });

// ---------------------------------------------------------------------------
// Get a single assessment by ID (null when it belongs to another practice)
// ---------------------------------------------------------------------------
export const getAssessmentFn = createServerFn({ method: "GET" })
  .validator((d: unknown) => d as { id: string })
  .handler(async ({ data }) => {
    const { practiceId } = await requireSession();
    return getAssessment(practiceId, data.id);
  });

// ---------------------------------------------------------------------------
// Create a new assessment
// ---------------------------------------------------------------------------
export const createAssessmentFn = createServerFn({ method: "POST" })
  .validator(
    (d: unknown) =>
      d as {
        clientId: string;
        toolName: string;
        toolVersion?: string;
      },
  )
  .handler(async ({ data }) => {
    const { practiceId, user } = await requirePracticeRole([
      "owner",
      "admin",
      "clinician",
    ]);
    if (!ALLOWED_TOOLS.includes(data.toolName as Assessment["tool_name"])) {
      throw new Error("That assessment tool is not supported.");
    }
    const assessment = await createAssessment(
      practiceId,
      {
        client_id: data.clientId,
        tool_name: data.toolName as Assessment["tool_name"],
        tool_version: data.toolVersion ?? null,
        assessment_date: new Date().toISOString().split("T")[0],
        assessor_name: user.name,
        status: "draft",
        raw_scores: {},
        summary_notes: null,
      },
      user.email,
    );
    return assessment;
  });

// ---------------------------------------------------------------------------
// Update an existing assessment (save raw_scores + status)
// ---------------------------------------------------------------------------
export const updateAssessmentFn = createServerFn({ method: "POST" })
  .validator(
    (d: unknown) =>
      d as {
        id: string;
        data: {
          raw_scores?: Record<string, unknown>;
          status?: AssessmentStatus;
          summary_notes?: string;
          assessor_name?: string;
        };
      },
  )
  .handler(async ({ data }) => {
    const { practiceId, user } = await requirePracticeRole([
      "owner",
      "admin",
      "clinician",
    ]);
    const existing = await getAssessment(practiceId, data.id);
    if (!existing) {
      throw new Error("Assessment not found");
    }
    const patch: Record<string, unknown> = {};

    if (data.data.raw_scores !== undefined) {
      // Compute summary scoring server-side, by tool. VB-MAPP and Vineland-3
      // each have their own scoring shape; other tools store raw scores as-is.
      let computed: Record<string, unknown> | null = null;
      if (existing.tool_name === "Vineland-3") {
        computed = computeVinelandScoring(data.data.raw_scores);
      } else if (existing.tool_name === "VB-MAPP") {
        computed = computeVBMAPPScoring(data.data.raw_scores);
      }
      // Store the original raw_scores (with individual items) — computed summary is merged in
      patch.raw_scores = computed
        ? { ...data.data.raw_scores, _computed: computed }
        : data.data.raw_scores;
    }
    if (data.data.status !== undefined) {
      patch.status = data.data.status;
    }
    if (data.data.summary_notes !== undefined) {
      patch.summary_notes = data.data.summary_notes;
    }
    if (data.data.assessor_name !== undefined) {
      patch.assessor_name = data.data.assessor_name;
    }

    return updateAssessment(
      practiceId,
      data.id,
      patch as Partial<Omit<Assessment, "id" | "created_at" | "updated_at">>,
      user.email,
    );
  });

// ---------------------------------------------------------------------------
// Delete an assessment
// ---------------------------------------------------------------------------
export const deleteAssessmentFn = createServerFn({ method: "POST" })
  .validator((d: unknown) => d as { id: string })
  .handler(async ({ data }) => {
    const { practiceId, user } = await requirePracticeRole([
      "owner",
      "admin",
      "clinician",
    ]);
    return deleteAssessment(practiceId, data.id, user.email);
  });
