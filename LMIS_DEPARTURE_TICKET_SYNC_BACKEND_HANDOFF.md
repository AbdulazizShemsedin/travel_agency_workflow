# LMIS Departure & Ticket Sync — Backend Handoff & Verification Specification

**Status:** Pending live authenticated backend confirmation  
**Target Backend:** `https://agency-internal-production.up.railway.app`  
**Extension Component:** `lmis-contracts-extension/` (`Ethio-LMIS Contracts Collector`)

---

## 1. Exact Error Observed & What Was Verified Live

### What Failed Previously
When the browser extension extracted a **Mode B Applicant Detail** page, it executed two sequential writes:
1. `POST /api/method/agency_tracking.api.clearance.write?op=import_lmis_report` with `{ report: [...] }` → **Succeeded** (`1 checked`).
2. `POST /api/method/agency_tracking.api.placement.write?op=import_departure_report` → **Failed** with:
   `report is required: The LMIS page as JSON rows or as copied text.`

### Request That Caused the Error (Previously Sent)
- **HTTP Method & Path:** `POST /api/method/agency_tracking.api.placement.write?op=import_departure_report`
- **Previous Request Body (flat single object, missing `report` wrapper):**
```json
{
  "passport_no": "EQ7788990",
  "labor_name": "HAREGEWOYIN KEFELEGH ASFAWU",
  "labor_id": "EF10573645",
  "status": "Ticketed",
  "ticket_status": "Ticketed",
  "ticket_number": "0715282907000"
}
```
- **Why It Failed:** Probing `placement.write?op=__probe__` confirmed `import_departure_report` exists on `placement.write`, and its Frappe parameter validation requires `report` (`"The LMIS page as JSON rows or as copied text."`), following the same `{ report: [...] }` request pattern as `import_lmis_report`.
- **Current Unverified Gap:** `import_departure_report` is not yet documented in `src/Assets/new swagger.json` or `FRONTEND_NOTES.md`, and unauthenticated calls to `import_departure_report` and `api_docs.get_swagger_spec` return `HTTP 403 PermissionError`. Therefore, authenticated server acceptance of separated Departure + Ticket records inside `placement.write?op=import_departure_report` has **not yet been verified live**.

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
- **Current Envelope Sent by Extension (updated):**
  ```json
  {
    "report": [
      {
        "passport_no": "EQ7788990",
        "labor_name": "HAREGEWOYIN KEFELEGH ASFAWU",
        "labor_id": "EF10573645",
        "status": "Pending"
      },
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
    ]
  }
  ```
- **Proposed Confirmation / Clarifications Needed from Backend:**
  1. Confirm whether `placement.write?op=import_departure_report` accepts **both** Departure records (`status: "Pending" | "Departed"`, without `ticket_status`) and Ticket records (`ticket_status: "Ticketed" | "Pending"`) in `report: [...]`, OR whether the backend expects two separate endpoints/envelopes (e.g., `op=import_departure_report` + proposed `op=import_ticket_report`, or `{ departure: ..., ticket: ... }`).
  2. Never conflate the two `status` meanings:
     - When `ticket_status === "Ticketed"` and Departure is `Pending`, `departure_status` **must remain `Pending`** (must **not** mark the placement `Departed`).
     - A Ticket record with `status: "Pending", ticket_status: "Pending"` must **not** overwrite a previously confirmed `Departed` departure milestone.
  3. Confirm whether optional `dry_run: 1` is supported on `import_departure_report` for preview-before-commit.
  4. Never route Departure or Ticket records through `clearance.write?op=import_lmis_report` or `clearance.write?op=import_lmis_contracts`.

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
