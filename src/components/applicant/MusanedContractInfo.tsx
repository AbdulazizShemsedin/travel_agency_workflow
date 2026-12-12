import Link from "next/link";
import type { V2PlacementRecord } from "@/lib/api/v2/placements";

/** Read-only contract details as the Musaned report import saved them on the placement. */
export function MusanedContractInfo({ placement }: { placement: V2PlacementRecord | null }) {
  const record = (placement || {}) as Record<string, unknown>;
  const value = (field: string) => String(record[field] || "").trim();
  const salary = value("contract_salary_amount");

  const fields: [string, string][] = [
    ["Contract Number", value("contract_number")],
    ["Signed Date", value("contract_signed_date")],
    ["Visa Number", value("visa_number")],
    ["Salary", salary && `${salary} ${value("contract_salary_currency")}`.trim()],
    ["Employer / Sponsor", value("employer_name")],
    ["Employer ID / Civil ID", value("employer_national_id")],
    ["Employer Address", value("employer_address")],
    ["Employment Site", value("employment_site")],
    ["Contract Duration", value("contract_duration")],
    ["Saudi Partner Agency", value("saudi_agency_name") || value("contractor_name") || value("contractor")],
    ["Agency License #", value("saudi_agency_license")],
  ];

  return (
    <div className="space-y-2 text-xs">
      <p className="text-[11px] text-slate-500 dark:text-zinc-400">
        These details come from the Musaned report and cannot be edited here. Upload the report with{" "}
        <Link href="/applicants/musaned" className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline">
          Musaned Doc
        </Link>{" "}
        on the Applicants list.
      </p>
      {!placement ? (
        <p className="rounded-md border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-amber-900 dark:text-amber-300">
          No placement yet. The details appear once a Musaned report selects this applicant for an agency.
        </p>
      ) : (
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {fields.map(([label, text]) => (
            <div key={label} className="p-1.5 rounded-md bg-slate-50 dark:bg-[#181820] border border-slate-200 dark:border-[#22222a]">
              <dt className="text-[9.5px] uppercase font-bold text-slate-500 dark:text-zinc-400 leading-tight">{label}</dt>
              <dd className="font-semibold text-slate-800 dark:text-zinc-100 break-words">{text || "—"}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
