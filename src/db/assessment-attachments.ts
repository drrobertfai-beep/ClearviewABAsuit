// ClearView ABA Suite — Assessment report files (e.g. the Vineland-3 report)
//
// Same rules as plan_attachments: bytes live in Postgres (assessment_attachments.data
// BYTEA), never in an external file service and never behind a public URL. Every
// function takes the caller's `practiceId` first, so an attachment or assessment
// id from another practice reads as "not found" exactly like a nonexistent one.
//
// Uploads arrive in chunks — the production host caps a request body well below
// 10 MB — so a row is written before it is complete. `completed_at` is NULL
// until the last chunk lands, and every read filters on it: a half-uploaded file
// is never listed or served.

import { sql } from "./sql";
import { auditChange } from "./audit";
import { MAX_ATTACHMENT_BYTES, isAllowedMime, sniffMime } from "./attachments";
import type {
  AssessmentAttachment,
  AssessmentAttachmentBytes,
} from "./types";

/** Hard cap on report files held by one assessment. */
export const MAX_ASSESSMENT_ATTACHMENTS = 10;

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value ?? "");
}

/** Report files for an assessment, newest last. Completed uploads only. */
export async function listAssessmentAttachments(
  practiceId: string,
  assessmentId: string,
): Promise<AssessmentAttachment[]> {
  const rows = await sql()`
    SELECT a.id, a.assessment_id, a.filename, a.mime_type, a.byte_size, a.created_at,
           u.email AS uploaded_by_name
    FROM assessment_attachments a
    LEFT JOIN users u ON u.id = a.uploaded_by
    WHERE a.practice_id = ${practiceId}
      AND a.assessment_id = ${assessmentId}
      AND a.completed_at IS NOT NULL
    ORDER BY a.created_at ASC
  `;
  return rows.map((r: Record<string, unknown>) => ({
    id: String(r.id),
    assessment_id: String(r.assessment_id),
    filename: String(r.filename),
    mime_type: String(r.mime_type),
    byte_size: Number(r.byte_size ?? 0),
    created_at: toIso(r.created_at),
    uploaded_by_name: r.uploaded_by_name ? String(r.uploaded_by_name) : null,
  }));
}

/** How many completed report files the assessment already holds. */
export async function countAssessmentAttachments(
  practiceId: string,
  assessmentId: string,
): Promise<number> {
  const rows = await sql()`
    SELECT COUNT(*)::int AS n
    FROM assessment_attachments
    WHERE practice_id = ${practiceId}
      AND assessment_id = ${assessmentId}
      AND completed_at IS NOT NULL
  `;
  return Number(rows[0]?.n ?? 0);
}

/**
 * Open an upload. Refuses when the assessment is not this practice's, when the
 * assessment is already at the cap, or when the declared size is over 10 MB.
 */
export async function startAssessmentAttachment(
  practiceId: string,
  assessmentId: string,
  input: { filename: string; mimeType: string; byteSize: number },
  uploadedBy: string | null,
): Promise<{ id: string }> {
  if (!isAllowedMime(input.mimeType)) {
    throw new Error("Only PNG, JPG and PDF files can be attached.");
  }
  if (
    !Number.isFinite(input.byteSize) ||
    input.byteSize <= 0 ||
    input.byteSize > MAX_ATTACHMENT_BYTES
  ) {
    throw new Error("Each attachment must be 10 MB or smaller.");
  }

  const assessmentRows = await sql()`
    SELECT a.id FROM assessments a
    JOIN clients c ON c.id = a.client_id
    WHERE a.id = ${assessmentId} AND c.practice_id = ${practiceId}
  `;
  if (assessmentRows.length === 0) {
    throw new Error("Assessment not found");
  }

  const used = await countAssessmentAttachments(practiceId, assessmentId);
  if (used >= MAX_ASSESSMENT_ATTACHMENTS) {
    throw new Error(
      `An assessment can hold at most ${MAX_ASSESSMENT_ATTACHMENTS} report files. Delete one to add another.`,
    );
  }

  const filename = (input.filename || "attachment").slice(0, 200);
  const rows = await sql()`
    INSERT INTO assessment_attachments (practice_id, assessment_id, filename, mime_type, byte_size, uploaded_by)
    VALUES (${practiceId}, ${assessmentId}, ${filename}, ${input.mimeType}, ${input.byteSize}, ${uploadedBy})
    RETURNING id
  `;
  return { id: String(rows[0].id) };
}

/**
 * Append one chunk of bytes to an open upload. The 10 MB cap is enforced in the
 * UPDATE itself, so a client that lies about its size cannot push past it.
 */
export async function appendAssessmentAttachmentChunk(
  practiceId: string,
  attachmentId: string,
  chunkBase64: string,
): Promise<number> {
  const rows = await sql()`
    UPDATE assessment_attachments
    SET data = data || decode(${chunkBase64}, 'base64')
    WHERE id = ${attachmentId}
      AND practice_id = ${practiceId}
      AND completed_at IS NULL
      AND octet_length(data) + octet_length(decode(${chunkBase64}, 'base64')) <= ${MAX_ATTACHMENT_BYTES}
    RETURNING octet_length(data) AS size
  `;
  if (rows.length === 0) {
    throw new Error(
      "That upload is not open, or it would exceed the 10 MB limit.",
    );
  }
  return Number(rows[0].size ?? 0);
}

/**
 * Close an upload: verify the real file type from the bytes, record the size and
 * write the audit entry. A file whose bytes do not match an accepted format is
 * deleted rather than left half-stored.
 */
export async function completeAssessmentAttachment(
  practiceId: string,
  attachmentId: string,
  actorEmail: string | null,
): Promise<AssessmentAttachment> {
  const openRows = await sql()`
    SELECT id, assessment_id, filename, mime_type, created_at,
           encode(substring(data from 1 for 8), 'hex') AS head_hex
    FROM assessment_attachments
    WHERE id = ${attachmentId}
      AND practice_id = ${practiceId}
      AND completed_at IS NULL
  `;
  if (openRows.length === 0) {
    throw new Error("That upload is no longer open.");
  }
  const open = openRows[0];

  const headHex = String(open.head_hex ?? "");
  const head = new Uint8Array(
    (headHex.match(/.{2}/g) ?? []).map((b) => parseInt(b, 16)),
  );
  const realMime = sniffMime(head);
  if (!realMime) {
    await sql()`
      DELETE FROM assessment_attachments
      WHERE id = ${attachmentId} AND practice_id = ${practiceId}
    `;
    throw new Error("That file is not a PNG, JPG or PDF.");
  }

  const rows = await sql()`
    UPDATE assessment_attachments
    SET completed_at = NOW(),
        byte_size = octet_length(data),
        mime_type = ${realMime}
    WHERE id = ${attachmentId}
      AND practice_id = ${practiceId}
      AND completed_at IS NULL
    RETURNING id, assessment_id, filename, mime_type, byte_size, created_at
  `;
  const r = rows[0];
  const attachment: AssessmentAttachment = {
    id: String(r.id),
    assessment_id: String(r.assessment_id),
    filename: String(r.filename),
    mime_type: String(r.mime_type),
    byte_size: Number(r.byte_size ?? 0),
    created_at: toIso(r.created_at),
    uploaded_by_name: actorEmail,
  };

  await auditChange(
    practiceId,
    "assessment_attachments",
    attachment.id,
    "CREATE",
    actorEmail,
    null,
    {
      assessment_id: attachment.assessment_id,
      filename: attachment.filename,
      mime_type: attachment.mime_type,
      byte_size: attachment.byte_size,
    },
  );

  return attachment;
}

/** One report file's bytes, for the authenticated download route. */
export async function getAssessmentAttachmentBytes(
  practiceId: string,
  attachmentId: string,
): Promise<AssessmentAttachmentBytes | null> {
  const rows = await sql()`
    SELECT id, assessment_id, filename, mime_type, byte_size, created_at,
           encode(data, 'base64') AS data_base64
    FROM assessment_attachments
    WHERE id = ${attachmentId}
      AND practice_id = ${practiceId}
      AND completed_at IS NOT NULL
  `;
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    id: String(r.id),
    assessment_id: String(r.assessment_id),
    filename: String(r.filename),
    mime_type: String(r.mime_type),
    byte_size: Number(r.byte_size ?? 0),
    created_at: toIso(r.created_at),
    uploaded_by_name: null,
    data_base64: String(r.data_base64 ?? ""),
  };
}

/** Record a download. Called by the serve route on every successful read. */
export async function auditAssessmentAttachmentDownload(
  practiceId: string,
  attachment: { id: string; assessment_id: string; filename: string },
  actorEmail: string | null,
): Promise<void> {
  await auditChange(
    practiceId,
    "assessment_attachments",
    attachment.id,
    "READ",
    actorEmail,
    null,
    {
      assessment_id: attachment.assessment_id,
      filename: attachment.filename,
      event: "download",
    },
  );
}

/** Remove a report file. False when it is not this practice's. */
export async function deleteAssessmentAttachment(
  practiceId: string,
  attachmentId: string,
  actorEmail: string | null,
): Promise<boolean> {
  const rows = await sql()`
    DELETE FROM assessment_attachments
    WHERE id = ${attachmentId} AND practice_id = ${practiceId}
    RETURNING id, assessment_id, filename
  `;
  if (rows.length === 0) return false;
  await auditChange(
    practiceId,
    "assessment_attachments",
    String(rows[0].id),
    "DELETE",
    actorEmail,
    {
      assessment_id: String(rows[0].assessment_id),
      filename: String(rows[0].filename),
    },
    null,
  );
  return true;
}
