import { importMusanedReportV2, V2MusanedConflictItem, V2MusanedImportRow } from "@/lib/api/v2/documents";
import { updateApplicantV2 } from "@/lib/api/v2/applicants";
import { updatePlacementParsedFieldsV2 } from "@/lib/api/v2/placements";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";

export function musanedConflictKey(row: V2MusanedImportRow, conflict: V2MusanedConflictItem): string {
  return `${row.applicant}|${conflict.doctype}|${conflict.field}`;
}

export interface MusanedOverwriteResult {
  /** Conflicts whose saved value is now the report's value. */
  replaced: Set<string>;
  /** Why a conflict could not be replaced, where the backend gave a reason. */
  errors: Map<string, string>;
}

/**
 * The Musaned report is the source of truth, but the importer only fills empty fields. This writes
 * the report's value over every conflicting one through the normal update calls, then asks the
 * importer again (dry run) so only values it no longer disputes are reported as replaced.
 */
export async function overwriteMusanedConflicts(
  fileUrl: string,
  rows: V2MusanedImportRow[]
): Promise<MusanedOverwriteResult> {
  const errors = new Map<string, string>();
  const attempted: string[] = [];

  for (const row of rows) {
    if (String(row.status || "").toLowerCase() !== "matched" || !row.applicant) continue;

    for (const doctype of ["Applicant", "Placement"]) {
      const fromFile = (row.conflicts || []).filter(
        (c) => c.doctype === doctype && c.field && String(c.in_file ?? "").trim()
      );
      // Labour ID comes only from the LMIS Contracts import, even where Musaned differs.
      fromFile
        .filter((c) => c.field === "labor_id")
        .forEach((c) => errors.set(musanedConflictKey(row, c), "Labour ID only comes from the LMIS import."));
      const conflicts = fromFile.filter((c) => c.field !== "labor_id");
      if (conflicts.length === 0) continue;

      const keys = conflicts.map((c) => musanedConflictKey(row, c));
      attempted.push(...keys);
      const values: Record<string, unknown> = {};
      for (const c of conflicts) values[String(c.field)] = c.in_file;
      // Only a Muayena applicant carries an agency of their own; without the track it is dropped.
      if (values.muayena_agency) values.entry_track = "Muayena";

      try {
        if (doctype === "Applicant") {
          await updateApplicantV2(row.applicant, values);
        } else {
          if (!row.placement) throw new Error("The row has no case to update.");
          await updatePlacementParsedFieldsV2(row.placement, values);
        }
      } catch (err) {
        const reason = formatCleanErrorMessage(err);
        keys.forEach((key) => errors.set(key, reason));
      }
    }
  }

  if (attempted.length === 0) return { replaced: new Set(), errors };

  const check = await importMusanedReportV2(fileUrl, { dryRun: true });
  const remaining = new Set(
    (check.rows || []).flatMap((row) => (row.conflicts || []).map((c) => musanedConflictKey(row, c)))
  );
  return { replaced: new Set(attempted.filter((key) => !remaining.has(key))), errors };
}
