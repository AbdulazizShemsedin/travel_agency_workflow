# LMIS Departure & Ticket Sync — Backend Handoff & Verification Specification

**Status:** Pending live authenticated backend confirmation  
**Target Backend:** `https://agency-internal-production.up.railway.app`  
**Extension Component:** `lmis-contracts-extension/` (`Ethio-LMIS Contracts Collector`)

---

## 1. Exact Error Observed & What Was Verified Live

### Live Failure Traced Across Chrome Extension -> Vercel -> Railway Frappe Backend
1. **Verified Request Routing:**
   - Extension calls `POST https://travel-agency-workflow-c9cp.vercel.app/api/method/agency_tracking.api.placement.write?op=import_departure_report`, proxied transparently to `https://agency-internal-production.up.railway.app/api/method/agency_tracking.api.placement.write?op=import_departure_report`.
2. **Exact Backend Duplicate Passport Collision Observed:**
   - When the extension sent both Departure and Ticket rows for the same applicant in one batch (`report: [departurePendingRow, ticketedRow]`):
     - **Line 1** (`status: "Pending"`) returned `result: "not_departed"`, `reason: "Not departed yet. Nothing was changed."`
     - **Line 2** (`status: "Ticketed", ticket_status: "Ticketed", ...`) was rejected before processing with:
       `result: "needs_attention"`, `reason: "The same passport is on line 1: this row was skipped."`
   - **Root Cause:** The backend's `import_departure_report` deduplicates rows per batch solely by `passport_no`, so placing an applicant's Departure row on line 1 blocks their own Ticket row on line 2.
3. **Mitigation Implemented in Extension + Required Backend Fix:**
   - The extension now separates Ticket rows (Wave 1) and Departure rows (Wave 2) into independent sequential `import_departure_report` calls so a worker's Departure and Ticket rows never collide on `line 1` vs `line 2` within one batch, while genuine duplicate rows of the *same* record type & passport stay together and still trigger duplicate validation.
   - **Required Backend Python Change (Option B — Composite Dedup Key):** Update `import_departure_report`'s batch deduplication in Python so a single `{ "report": [...] }` batch allows one `departure` record AND one `ticket` record for the same applicant (`seen_keys.add((norm_passport, record_type))`), rejecting only true duplicates of the same `(norm_passport, record_type)`.
   - **Current Verification Boundary:** Unauthenticated probes return `HTTP 403 PermissionError`, so authenticated end-to-end DB persistence of separated `Ticketed` + `Pending`/`Departed` records still requires verification against Railway once deployed/tested with staff credentials.

---

## 2. Exact Individual Record Formats Agreed (Unchanged)

The extension keeps **Departure** (from the vertical Process Timeline `Departed on` milestone) and **Ticket** (from `Flight Tickets` and the `Get Ticket` modal) completely independent and emits exact record objects without conflation:

### A. Pending Departure
```json
{
  "passport_no": "EQ7788990",
  "labor_name": "SELAMAWIT BEKELE WORKU",
  "labor_id": "EF14009876",
  "status": "Pending"
}
```

### B. Departed
```json
{
  "passport_no": "EQ7788990",
  "labor_name": "SELAMAWIT BEKELE WORKU",
  "labor_id": "EF14009876",
  "status": "Departed",
  "date": "2026-07-15",
  "time": "08:45"
}
```

### C. Ticketed
*(Only submitted once `ticket_number`, `flight_number`, `departure_date`, and `departure_time` are all visible — i.e. after the user opens `Get Ticket` on LMIS if the itinerary isn't visible on the main view.)*
```json
{
  "passport_no": "EQ7788990",
  "labor_name": "HAREGEWOYIN KEFELEGH ASFAWU",
  "labor_id": "EF10573645",
  "status": "Ticketed",
  "ticket_status": "Ticketed",
  "ticket_number": "0715282907000",
  "flight_number": "ET402",
  "departure_date": "2026-07-20",
  "departure_time": "21:55"
}
```
*(Includes `"airline"` only if explicitly available on LMIS.)*

### D. Pending Ticket
```json
{
  "passport_no": "EQ7788990",
  "labor_name": "HAREGEWOYIN KEFELEGH ASFAWU",
  "labor_id": "EF10573645",
  "status": "Pending",
  "ticket_status": "Pending"
}
```

---

## 3. Required Operation & Request Envelope

- **Existing Deployed Endpoint Verified via `__probe__`:**
  `POST /api/method/agency_tracking.api.placement.write?op=import_departure_report`
- **Current Sequential Envelopes Sent by Extension (Ticket wave first, Departure wave second):**
  1) Ticket wave (runs first so Ticketed saves before any departure transition and never collides with line 1 Departure Pending):
  ```json
  {
    "report": [
      {
        "passport_no": "EQ7788990",
        "labor_name": "HAREGEWOYIN KEFELEGH ASFAWU",
        "labor_id": "EF10573645",
        "status": "Ticketed",
        "ticket_status": "Ticketed",
        "ticket_number": "0715282907000",
        "flight_number": "ET402",
        "departure_date": "2026-12-26",
        "departure_time": "21:55"
      }
    ]
  }
  ```
  2) Departure wave (runs second; `status: "Pending"` returns `not_departed: "Not departed yet. Nothing was changed."`):
  ```json
  {
    "report": [
      {
        "passport_no": "EQ7788990",
        "labor_name": "HAREGEWOYIN KEFELEGH ASFAWU",
        "labor_id": "EF10573645",
        "status": "Pending"
      }
    ]
  }
  ```
- **Required Backend Python Rules & Validation Updates:**
  1. Key per-batch duplicate passport checks by **`(norm_passport, record_type)`** (where `record_type = "ticket"` if `ticket_status` or `status == "Ticketed"`, else `"departure"`) instead of `norm_passport` alone, rejecting only true duplicate `(norm_passport, record_type)` pairs while allowing one Departure record and one Ticket record for the same applicant in the same batch too.
  2. Preserve all 8 invariants:
     - `Ticketed` must never imply `Departed` (leave `departure_status` / `departed_on` unchanged).
     - `Pending` departure must never overwrite an existing `Departed` status.
     - `Ticketed` record updates ticket fields independently of whether `Departed on` is `Pending` or `Departed`.
     - Missing / `Pending` ticket must never erase an already-recorded `ticket_number`, `flight_number`, `flight_date`, or `flight_time`.
     - Reject conflicting `passport_no` / `labor_id` / `labor_name` belonging to different applicants.
     - Validate `labor_id`, `labor_name`, and normalized `passport_no` consistently.
     - Repeated identical imports must be idempotent (`unchanged` / `already_recorded` / `not_departed`).
     - Partial batch failures must return accurate per-row results (`summary` + `rows`) and never claim complete success.
  3. Never route Departure or Ticket records through `clearance.write?op=import_lmis_report` or `clearance.write?op=import_lmis_contracts`.

---

## 4. Matching & Validation Rules

- **Applicant & Placement Resolution:**
  - Normalize `passport_no` (trim, uppercase, strip spaces/hyphens) to match the Applicant and its active non-cancelled Placement.
  - Verify `labor_id` when supplied; do not silently match by `labor_name` alone if `passport_no` is absent or ambiguous.
  - Reject ambiguous multi-applicant or multi-active-placement matches with row-level `ambiguous` / `conflict` result instead of guessing.
  - Reject invalid dates (`YYYY-MM-DD`) or times (`HH:mm`), future `Departed` dates if disallowed by business rules, or missing `ticket_number` when `ticket_status == "Ticketed"`.

---

## 5. Database Fields & Entity Ownership

- **Owner Entity:** Active `Placement` record (and linked `Applicant` `labor_id` verification if applicable).
- Preserve explicit separation between internal agency fields and LMIS-reported fields unless explicitly documented otherwise:
  - Agency scheduled flight fields (`flight_date`, `flight_time`, `ticket_number`, `airline`, `flight_number`) vs LMIS-reported fields (`departure_status`, `departure_date`, `departure_time`, `departed_on`, `ticket_status`).

---

## 6–9. Exact State Update Semantics per Record Type

6. **`Ticketed` record (`ticket_status: "Ticketed"`):**
   - Persist `ticket_status = "Ticketed"`, `ticket_number`, `flight_number`, scheduled flight `departure_date` / `departure_time`, and optional `airline` (if provided) on the active Placement.
   - Advance placement ticketing stage/state if appropriate per backend workflow, while leaving LMIS departure (`departure_status` / `departed_on`) **unchanged**.
7. **`Pending` ticket record (`ticket_status: "Pending"`):**
   - Persist `ticket_status = "Pending"`; do not overwrite valid issued departure state.
8. **`Departed` record (`status: "Departed", date, time`):**
   - Persist `departure_status = "Departed"`, `departure_date`, `departure_time` (and `departed_on` / workflow transition only if backend defines `Departed on` as terminal Placement `Departed`, respecting Medical 2 gate rules).
9. **`Pending` departure record (`status: "Pending"`, no `ticket_status`):**
   - Record/confirm `departure_status = "Pending"` without clearing already-issued Ticket data.

---

## 10. Idempotency & Import History

- Re-submitting an identical `(passport_no, status, date/time / ticket_number / flight_number / departure_date / departure_time)` payload must be idempotent (return unchanged / already_recorded without duplicating history entries or firing duplicate status-change notifications).
- Record import batch metadata: importing Frappe `User` (`email`), timestamp, source (`LMIS Extension`), row-level outcomes (`updated`, `unchanged`, `not_found`, `ambiguous`, `conflict`, `invalid`), and `updated_fields`.

---

## 11. Authorization & Protected-Field Behavior

- Restrict `placement.write?op=import_departure_report` to authenticated internal staff roles authorized for Ticketing / Dispatch / Operations / Admin (reject Read-Only / View roles and unauthenticated guests with HTTP 403).
- **(Pending Backend Confirmation):** When backend enforces LMIS-sourced ownership so manual UI edits (`record_ticket_details`, `record_flight_outcome`, manual ticket/departure dropdowns) cannot overwrite extension-imported Ticket/Departure fields, document that protection in `FRONTEND_NOTES.md` / `get_swagger_spec` so the frontend can safely switch those fields to read-only while preserving internal scheduling/reschedule flows.

---

## 12. Required Response Schema *(Proposed — confirm exact live schema)*

```json
{
  "ok": true,
  "message": "1 Departure & 1 Ticket record processed.",
  "summary": {
    "total": 2,
    "updated": 2,
    "unchanged": 0,
    "not_found": 0,
    "ambiguous": 0,
    "invalid": 0
  },
  "rows": [
    {
      "line": 1,
      "type": "departure",
      "passport_no": "EQ7788990",
      "applicant": "APP-00012",
      "placement": "PLC-00012",
      "result": "unchanged",
      "departure_status": "Pending",
      "updated_fields": []
    },
    {
      "line": 2,
      "type": "ticket",
      "passport_no": "EQ7788990",
      "applicant": "APP-00012",
      "placement": "PLC-00012",
      "result": "updated",
      "ticket_status": "Ticketed",
      "ticket_number": "0715282907000",
      "flight_number": "ET402",
      "departure_date": "2026-07-20",
      "departure_time": "21:55",
      "updated_fields": ["ticket_status", "ticket_number", "flight_number", "flight_date", "flight_time"]
    }
  ]
}
```

---

## 13. How the Agency Frontend Retrieves Committed Updates

- Authenticated frontend APIs already read Placement & Applicant records via:
  - `placement.read?op=list_placements` / `get_placement`
  - `placement.read?op=list_departures` (`Dashboard` Departure card & modals)
  - `applicant.read?op=list_applicants` / `get_applicant`
- Upon successful sync (`res.ok === true`), the extension broadcasts `LMIS_IMPORT_COMPLETED` to open agency tabs (`QueryProvider.tsx`), invalidating `["operational_workspace_v2"]`, `["placements"]`, `["placement"]`, `["applicants"]`, `["applicant"]`, `["applicants-placement-join"]`, `["operations_dashboard_snapshot"]`, `["v2_departures"]`, and related notification queries, alongside 30-second background polling and focus revalidation.
- Update `api_docs.get_swagger_spec` and `FRONTEND_NOTES.md` once `import_departure_report` is finalized so schema conformance can be verified end-to-end.
