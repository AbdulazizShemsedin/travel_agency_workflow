# Backend Requirements & API Handoff — Operations Dashboard Overhaul

**Target Production Backend:** `https://agency-internal-production.up.railway.app`  
**Frontend Branch:** `feat/operations-dashboard-overhaul` (branched from `az/go-frontend-integration`)  
**API Reference Checked:** `src/Assets/new swagger.json`, `FRONTEND_NOTES.md`, `src/Assets/BUSINESS_AND_SYSTEM_DOCUMENTATION.md`

---

## 1. Purpose

The frontend has been updated with:
1. **Monitor-Only Admin (Owner) Enforcement** across all operational workflow execution screens.
2. **4-Card Operations Dashboard** (`Departure`, `LMIS`, `Musaned`, `Expiry`) replacing legacy overview counters.
3. **Notification Preferences & Reminder Interval Customization** clarity (`Global Organization Settings` vs `Per-User Notification Preferences`).
4. **Passport & Medical Expiry Focus** (explicitly excluding Visa expiry from the Dashboard Expiry card and its linked `/notifications?tab=attention&expiry=all` filter).

Where existing backend endpoints already supply authoritative data, the frontend queries them directly. Where fields, aggregations, or authorization rules do not yet exist in the backend contract, the frontend renders honest **`Unavailable`** / read-only states rather than fabricating numbers. This document details what is already supported, what is partial, and the exact backend additions requested.

---

## 2. Already Supported in Current Backend Contract

1. **Grouped RPC Pattern**: `POST /api/method/agency_tracking.api.<area>.<read|write>?op=<op>`.
2. **Departure Reschedule (`placement.write?op=record_reschedule`)**:
   - Accepts `placement_name`, `reschedule_date`, `reschedule_cause` (`"Internal"` | `"Airport"`), optional `reschedule_cost`, optional `currency`.
   - Populates `Placement.is_rescheduled`, `reschedule_date`, `reschedule_cause`, `reschedule_cost`, `flight_date`.
3. **Placement & Ticket Fields (`placement.read?op=list_placements`, `get_placement`)**:
   - Returns `status` (`Selected`, `Processing`, `Stamped`, `Ticketed`, `Departed`, `Cancelled`), `flight_date`, `is_rescheduled`, `ticket_number`, `musaned_imported_on`, `employer_name`, `contractor_name` / `contractor`.
4. **LMIS Verification & Status Roster (`clearance.read?op=list_lmis_checks`)**:
   - Accepts `length` (up to `500`), returns `placement_status`, `lmis_check_status` (`"checked"` | `"unchecked"`), `lmis_status` (`"Issued"`, `"Pending"`, `"Rejected"`, etc.), `lmis_issue_date`, `lmis_checked_on`, `date_started`, `days_open`, `applicant_name`, `passport_number`.
5. **Global Reminder Schedule Customization (`settings.read?op=get_reminder_settings`, `settings.write?op=update_reminder_settings`)**:
   - Supports dynamic editable `days: number[]` (add/remove whole-number day offsets, max 12, `counts: "before" | "after"`), `enabled`, and `roles` for all reminder categories.
6. **Live Alerts (`notification.read?op=get_live_alerts`) & State Updates (`mark_alerts_read`, `set_alert_state`)**.

---

## 3. Partially Supported (Current Limitations / Frontend Workarounds)

1. **Client-Side Pagination Limit (`list_applicants` max `1000`, `list_placements` max `1000`, `list_lmis_checks` max `500`)**:
   - The dashboard currently fans out `listApplicantsV2(1000)`, `listPlacementsV2(1000)`, and `listLmisChecksV2({ length: 500 })` client-side, plus up to 40 `getPlacementV2` hydration calls for `Ticketed` and recent Musaned cases.
   - **Risk**: Agencies exceeding `1000` applicants/placements or `500` active LMIS checks will see truncated counts (frontend currently flags a truncation warning when limits are reached).
2. **`Placement` `employer_name` / `musaned_imported_on` in List Views**:
   - `list_placements` does not guarantee `employer_name` or `musaned_imported_on` on every list row without calling `get_placement`. Frontend currently hydrates up to 40 placements on demand.
3. **Expiry Alerts vs Expiry Roster**:
   - `get_live_alerts` returns fired reminder alerts, not an un-dismissed applicant-level expiry roster (for all expired, `<=7d`, and missing Passport/Medical records).
4. **Notification Reminders**:
   - `update_reminder_settings` modifies **global** organization schedules (Admin/Manager write). There is no per-user interval override endpoint yet.

---

## 4. Missing Backend Capabilities (Requested Additions)

### 4.1 Consolidated Dashboard Endpoint (Recommended)
**Endpoint:** `POST /api/method/agency_tracking.api.dashboard.read?op=get_operations_cards`  
Returns pre-aggregated, RBAC-scoped counts and modal row payloads across all 4 dashboard cards without needing `1000`-row client fetches.

### 4.2 Musaned — Authoritative CV Generation Timestamp & Import History
**Critical Current Gap:**  
- **Not imported (`>= 30 days since CV generated`)** requires `CV Record.generated_on` (`cv_generated_on`), which is **not currently returned** by `applicant.read?op=list_applicants` or `get_applicant`.  
- The frontend **refuses** to approximate `cv_generated_on` with `creation` or `modified` timestamps and shows **`Unavailable`** until the backend supplies it.

**Requested Additions:**
1. Include `cv_generated_on` (ISO datetime/date or `null`, reflecting latest `CV Record.generated_on` for applicants in CV Generated / eligible pre-placement status) in `applicant.read?op=list_applicants` and `get_applicant` — **OR** return `musaned.not_imported_30d` in `get_operations_cards`.
2. Add Musaned batch import history endpoint:
   - `POST /api/method/agency_tracking.api.document.read?op=list_musaned_imports`
   - Response: `{ last_imported_on, batches: [{ import_id, imported_on, imported_by, file_name, matched_count, created_count, needs_attention_count, attention_items: [...] }] }`
3. Ensure `import_musaned_report` populates and returns `employer_name` / `sponsor_name` and `musaned_imported_on` directly on `list_placements`.

### 4.3 Departure & Reschedule (`record_reschedule`)
1. Support optional **`missed_reason`** (string) on `placement.write?op=record_reschedule` (currently `record_reschedule` only accepts `reschedule_cause: "Internal" | "Airport"`, `reschedule_date`, and `reschedule_cost`).
2. Clarify/relax whether `reschedule_cost` can be `0` or omitted when staff log an `"Internal"` reschedule before final airline fee settlement (or document exact fee validation rules).
3. Include `reschedule_count` and `last_missed_reason` on `Placement` list/detail payloads.

### 4.4 Expiry Card (`Passport` & `Medical` Only — Exclude Visa)
- Provide either `get_operations_cards.expiry` or `applicant.read?op=list_expiry_watch` returning two distinct lists:
  - `passport`: `{ applicant_id, applicant_name, passport_number, passport_expiry_date, urgency: "expired" | "expiring_soon" | "missing", days_remaining }`
  - `medical`: `{ applicant_id, applicant_name, medical_status, medical_expiry_date, urgency: "expired" | "expiring_soon" | "missing", days_remaining }`
- Confirm whether `Expired` vs `<= 7 days` vs `Missing / Unknown` thresholds should sync dynamically with `reminder_settings` (`passport_expiry` / `medical_expiry`).
- Keep `Visa` expiry out of this operational Expiry roster/feed.

### 4.5 Per-User Notification Interval Preferences
- Add endpoints allowing signed-in staff to customize their own personal day-interval notifications without mutating global Admin settings:
  - `POST /api/method/agency_tracking.api.settings.read?op=get_my_reminder_preferences`
  - `POST /api/method/agency_tracking.api.settings.write?op=update_my_reminder_preferences`
  - Payload: `{ overrides: { [reminder_key]: { enabled?: 0 | 1, days?: number[] } } }`
- Note: Keep `settings.write?op=update_reminder_settings` restricted to global organization defaults by `Admin` / `System Manager`.

---

## 5. Backend Permission Changes Required for Monitor-Only Admin (Owner)

Currently, the frontend enforces Monitor-Only Admin restrictions (`isMonitorOnlyAdmin`), hiding task-execution controls and blocking client-side submission for `Admin` / `Administrator` / `System Manager` on operational workflow actions (`registerApplicant`, `generateCv`, `manageClearances`, `manageMedical`, `manageTicketing`, `editLms`, `editInjaz`, `editWakala`, `createStamp`, `createTicket`, `createDeparture`, `editEmbassy`, `editTelesign`, bulk LMIS/Musaned workflow execution, reschedule, and undo step).

**Backend Gap:** Backend RBAC (`roles.py`) currently treats `Admin` / `Administrator` / `System Manager` as universal write roles on operational RPCs.  
**Requested Backend Update:**  
Block write access for `Admin` (or designated Owner monitoring role) on applicant-workflow mutations while **retaining** Admin access to:
- Monitoring / Read RPCs (`list_*`, `get_*`, `reports.*`, `dashboard.*`, `notification.read`)
- System configuration (`settings.write`, user/employee management `frappe.client.*`, contractor directory management, RBAC configuration)
- Management domains (`finance`, `complaint`, `communication`) per policy.

Specifically, restrict `Admin` from calling operational workflow execution RPCs unless explicitly authorized as an operator:
- `applicant.write?op=register_applicant`, `update_applicant`, `generate_cv`
- `placement.write?op=select_candidate`, `advance_placement`, `record_ticket`, `record_departure`, `record_reschedule`, `cancel_case`
- `clearance.write?op=start_clearance_step`, `complete_clearance_step`, `reopen_clearance_step`, `record_medical_result`, `record_selected_medical_result`, `update_lmis_issue_date`, `import_lmis_contracts`, `import_lmis_status_report`
- `document.write?op=import_musaned_report`
- `system.write?op=undo_last_step` (on `Applicant`, `Placement`, `Clearance Step`)

Return structured HTTP `403 PermissionError` with clean message `"Admin / Owner accounts are monitor-only for operational workflow tasks."`

---

## 6. Ambiguities & Items Requiring Product/Backend Confirmation

1. **`Ticketed` + `flight_date` in the Past**: Confirm whether any backend cron or status transition changes `Placement.status` automatically on missed flights, or whether missed flights remain `status = "Ticketed"` with `flight_date < today` until rescheduled.
2. **Musaned "Pending LMIS / Not Imported" Filter Semantics**: `/applicants?tab=follow_up&musaned=pending_lmis` maps to Follow-up filter `musanedPending`. Confirm the exact backend criteria for "Musaned-pending / not imported" once `list_musaned_imports` exists.
3. **Employer / Sponsor Column Population**: Confirm which Musaned Excel column populates `Placement.employer_name` vs `Applicant.sponsor_name` in `import_musaned_report`.
