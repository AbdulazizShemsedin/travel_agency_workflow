# LMIS Departure & Flight Ticket Backend Integration Contract

**Extension Repository:** `lmis-contracts-extension/` (`Ethio-LMIS Contracts Collector` v1.1.0, Manifest V3)  
**Target Operation:** `POST /api/method/agency_tracking.api.placement.write?op=import_departure_report`  
**Backend Status Note:** See [`LMIS_DEPARTURE_TICKET_SYNC_BACKEND_HANDOFF.md`](./LMIS_DEPARTURE_TICKET_SYNC_BACKEND_HANDOFF.md) — `import_departure_report` is deployed on `placement.write` and requires a `report` JSON payload (`"report is required: The LMIS page as JSON rows or as copied text."`), while authenticated verification of separated Departure + Ticket records remains pending backend confirmation.

---

## 1. Independent Extraction Model (`departureDetailScanner.ts`)

1. **Departure (`Departed on` timeline milestone only):**
   - `departure_status`: `"Departed" | "Pending" | "Not departed" | "Unknown" | "Ambiguous"`.
   - Never inferred from `ticket_status === "Ticketed"`, past flight dates, or the horizontal `Flight Ticket` stepper badge.
   - Only includes `date` (`YYYY-MM-DD`) and `time` (`HH:mm`) when `Departed on` is completed and valid.
2. **Ticket (`Flight Tickets` section & `Get Ticket` modal):**
   - `ticket_status`: `"Ticketed" | "Pending"`.
   - `ticket_number`: mapped only from established ticket sources (`eTicket Receipt(s)`, explicit `Ticket Number`/`Ticket No`, QR `Ref:`, or numeric e-ticket `Booking Reference`). Short alphanumeric booking references or PNR codes (`booking_reference`, `pnr`) are kept separate.
   - `flight_number`, `departure_date`, `departure_time`: extracted from itinerary details (`Flight Ticket PDF Viewer` opened via `Get Ticket` or explicit itinerary labels). Metadata timestamps (`Ticketed At`, `Created At`, `Paid At`, `Expires At`, `Last Updated`) are excluded.
   - Incomplete `Ticketed` guard: if `flight_number`, `departure_date`, or `departure_time` is not visible yet, the extension reports missing fields (`Click Get Ticket on LMIS, then click Rescan`) and holds back the incomplete Ticketed record instead of silently submitting it.

---

## 2. Exact Individual Record Schemas Sent Inside `{ "report": [...] }`

### Departure Pending
```json
{
  "passport_no": "EQ7788990",
  "labor_name": "SELAMAWIT BEKELE WORKU",
  "labor_id": "EF14009876",
  "status": "Pending"
}
```

### Departed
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

### Ticketed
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

### Pending Ticket
```json
{
  "passport_no": "EQ7788990",
  "labor_name": "HAREGEWOYIN KEFELEGH ASFAWU",
  "labor_id": "EF10573645",
  "status": "Pending",
  "ticket_status": "Pending"
}
```

*(Airline is included as `"airline"` only if explicitly available. Leading zeros on strings are preserved. Records without a resolved `passport_no` are not sent as name-only requests.)*
