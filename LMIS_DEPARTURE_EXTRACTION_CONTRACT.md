# LMIS Departure & Flight Ticket Backend Integration Contract

**Extension Repository:** `lmis-contracts-extension/` (`Ethio-LMIS Contracts Collector` v1.1.0, Manifest V3)  
**Backend Endpoint:** `POST /api/method/agency_tracking.api.placement.write?op=import_departure_report`  
**Scope:** Single-applicant **Applicant Detail** (`Mode B`) extraction and automatic frontend synchronization.

---

## 1. Extension-to-Backend Integration (`import_departure_report`)

- **`submitLmisDepartureImport()`** (`lmis-contracts-extension/src/lib/agencyClient.ts`) posts directly to:
  `POST /api/method/agency_tracking.api.placement.write?op=import_departure_report`
  using the user's browser session cookies and `X-Frappe-CSRF-Token` (with automatic CSRF refresh retry on `400 CSRFTokenError`).
- When `Passport No` is hidden on the LMIS detail view (`passport_no` absent), the extension resolves the real `passport_number` beforehand using `clearance.read?op=list_lmis_checks` / `applicant.read?op=list_applicants` strictly by `labor_id` or unique normalized `full_name`.
- Triggered both:
  1. Automatically alongside Mode B detail sync when the extension popup opens on an LMIS Applicant Detail page (`handleSaveToSystem`).
  2. Manually when clicking **Extract departure information** (`handleExtractDepartureClick`) after opening the `Flight Ticket` / `Get Ticket` view.
- After every successful backend save, the extension dispatches `LMIS_IMPORT_COMPLETED` to open agency portal tabs, and the agency frontend invalidates and refreshes queries (plus 30-second background polling).

---

## 2. Exact JSON Payloads Sent to `import_departure_report`

### A. Departure Pending (Timeline `Departed on: Pending`, no Flight Ticket view active)
```json
{
  "passport_no": "EQ7788990",
  "labor_name": "SELAMAWIT BEKELE WORKU",
  "labor_id": "EF14009876",
  "status": "Pending"
}
```

### B. Departed (`Departed on` milestone completed)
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

### C. Ticket (`Ticketed` — Flight Ticket has `ticket_number`)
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
*(Includes `"airline"` when explicitly present on the page.)*

### D. Pending Ticket (Flight Ticket view present without `ticket_number`)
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

## 3. Exact TypeScript Interface

```ts
export type NormalizedTicketStatus = "Ticketed" | "Pending";

export type CombinedDepartureSystemStatus =
  | "Departed"
  | "Ticketed"
  | "Pending"
  | "Not departed"
  | "Unknown"
  | "Ambiguous";

export interface DepartureExtractionPayload {
  passport_no?: string;
  labor_name?: string;
  labor_id?: string;
  status: CombinedDepartureSystemStatus;
  date?: string;
  time?: string;
  ticket_status?: NormalizedTicketStatus;
  ticket_number?: string;
  airline?: string;
  flight_number?: string;
  departure_date?: string;
  departure_time?: string;
}
```
