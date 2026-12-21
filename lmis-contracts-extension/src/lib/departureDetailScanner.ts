/**
 * LMIS Applicant Detail Departure & Flight Ticket Extractor + Concise JSON Builder.
 *
 * Self-contained DOM analyzer (`scanPageForApplicantDeparture`) suitable for direct
 * injection via `chrome.scripting.executeScript` and Node/DOM test harnesses.
 *
 * Scope:
 * - Extracts applicant identifiers (strings, preserving leading zeros).
 * - Extracts right-side `Departed on` milestone status + date/time.
 * - Extracts Mode B `Flight Ticket` & `TicketPreviewModal` details:
 *   `ticket_number`, `airline` (if available), `flight_number`,
 *   `departure_date`, `departure_time` (if available), and `ticket_status` ("Ticketed" | "Pending").
 * - Computes conservative system-ready `status` ("Departed" | "Ticketed" | "Pending" | "Not departed" | "Unknown" | "Ambiguous")
 *   for future backend readiness without sending any backend requests yet.
 */

export type NormalizedDepartureStatus =
  | "departed"
  | "pending"
  | "not_departed"
  | "unknown"
  | "ambiguous"
  | "missing";

export type NormalizedTicketStatus = "Ticketed" | "Pending";

export type IndependentDepartureStatus =
  | "Departed"
  | "Pending"
  | "Not departed"
  | "Unknown"
  | "Ambiguous";

export type CombinedDepartureSystemStatus =
  | IndependentDepartureStatus
  | "Ticketed";

export type DepartureDateValidationStatus =
  | "valid"
  | "missing"
  | "time_only"
  | "invalid";

export type DepartureTimeValidationStatus =
  | "valid"
  | "missing"
  | "invalid";

export type DepartureYearSource =
  | "explicit_in_milestone"
  | "inferred_from_created_date"
  | "inferred_from_current_year"
  | "flight_itinerary"
  | "not_applicable";

export interface DepartureApplicantIdentifiers {
  applicant_name: string | null;
  passport_number: string | null;
  labor_id: string | null;
  unclassified_reference: string | null;
  job_position: string | null;
  destination_country: string | null;
}

export interface FlightTicketExtractedDetails {
  ticket_number: string | null;
  booking_reference: string | null;
  pnr: string | null;
  ticket_status: NormalizedTicketStatus;
  airline: string | null;
  flight_number: string | null;
  flight_departure_date: string | null;
  flight_departure_time: string | null;
  flight_departure_raw: string | null;
  flight_ticket_panel_visible: boolean;
  ticket_itinerary_modal_open: boolean;
  missing_itinerary_fields: string[];
  itinerary_complete: boolean;
}

export interface DepartureMilestoneDetails {
  milestone_label: string | null;
  raw_departure_status: string | null;
  normalized_departure_status: NormalizedDepartureStatus;
  dom_status_attribute: string | null;
  raw_datetime_text: string | null;
  departure_date: string | null;
  departure_time: string | null;
  departure_local_datetime: string | null;
  timezone_in_source: string | null;
  date_validation_status: DepartureDateValidationStatus;
  time_validation_status: DepartureTimeValidationStatus;
  year_source: DepartureYearSource;
  created_date_raw: string | null;
  flight_ticket_stage_raw: string | null;
  is_historical: false;
  evidence_reasons: string[];
}

/**
 * Exact backend record formats for LMIS Applicant Detail Departure & Flight Ticket sync:
 *
 * Departure milestone (`Departed on`):
 * - Pending: `{ passport_no, labor_name, labor_id, status: "Pending" }`
 * - Departed: `{ passport_no, labor_name, labor_id, status: "Departed", date, time }`
 *
 * Flight Ticket (`Flight Tickets` / `Get Ticket`):
 * - Ticketed: `{ passport_no, labor_name, labor_id, status: "Ticketed", ticket_status: "Ticketed", ticket_number, flight_number, departure_date, departure_time }` (+ optional `airline`)
 * - Pending: `{ passport_no, labor_name, labor_id, status: "Pending", ticket_status: "Pending" }`
 */
export interface DeparturePendingRecord {
  passport_no?: string;
  labor_name?: string;
  labor_id?: string;
  status: "Pending";
}

export interface DepartureCompletedRecord {
  passport_no?: string;
  labor_name?: string;
  labor_id?: string;
  status: "Departed";
  date?: string;
  time?: string;
}

export interface TicketIssuedRecord {
  passport_no?: string;
  labor_name?: string;
  labor_id?: string;
  status: "Ticketed";
  ticket_status: "Ticketed";
  ticket_number: string;
  airline?: string;
  flight_number?: string;
  departure_date?: string;
  departure_time?: string;
}

export interface TicketPendingRecord {
  passport_no?: string;
  labor_name?: string;
  labor_id?: string;
  status: "Pending";
  ticket_status: "Pending";
}

export type DepartureExtractionRecord =
  | DeparturePendingRecord
  | DepartureCompletedRecord
  | TicketIssuedRecord
  | TicketPendingRecord;

export interface SeparatedDepartureTicketBundle {
  departure: DeparturePendingRecord | DepartureCompletedRecord | null;
  ticket: TicketIssuedRecord | TicketPendingRecord | null;
  ticketComplete: boolean;
  missingTicketFields: string[];
  submittableRecords: DepartureExtractionRecord[];
  allRecords: DepartureExtractionRecord[];
}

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

export interface DepartureDetailScanResult {
  isApplicantDetailPage: boolean;
  confidence: "high" | "low" | "none";
  confidenceReasons: string[];
  pageUrl: string;
  pageTitle: string;
  sourceMode: "applicant_detail";
  departure_status: IndependentDepartureStatus;
  status: IndependentDepartureStatus;
  applicant: DepartureApplicantIdentifiers;
  departure: DepartureMilestoneDetails;
  ticket: FlightTicketExtractedDetails;
  needsAdditionalVerification: boolean;
  warnings: string[];
}

/**
 * Self-contained single-pass DOM scanner for LMIS Applicant Detail departure + Flight Ticket info.
 * Never references outer closures so `chrome.scripting.executeScript` can serialize it.
 */
export function scanPageForApplicantDeparture(rootDoc?: Document): DepartureDetailScanResult {
  const doc = rootDoc || document;

  const cleanText = (v: unknown): string =>
    String(v ?? "")
      .replace(/\s+/g, " ")
      .trim();

  const emptyNull = (v: string): string | null => (v ? v : null);

  const isPlaceholderValue = (v: string): boolean => {
    const norm = cleanText(v).toLowerCase();
    return (
      !norm ||
      norm === "-" ||
      norm === "—" ||
      norm === "n/a" ||
      norm === "none" ||
      norm === "null" ||
      norm === "pending" ||
      norm === "unavailable" ||
      norm === "not available" ||
      norm === "status unavailable"
    );
  };

  const pageUrl = doc.location?.href || "";
  const pageTitle = cleanText(doc.title);

  const emptyResult = (
    reasons: string[] = ["Page does not match an LMIS Applicant Detail view."]
  ): DepartureDetailScanResult => ({
    isApplicantDetailPage: false,
    confidence: "none",
    confidenceReasons: reasons,
    pageUrl,
    pageTitle,
    sourceMode: "applicant_detail",
    departure_status: "Pending",
    status: "Pending",
    applicant: {
      applicant_name: null,
      passport_number: null,
      labor_id: null,
      unclassified_reference: null,
      job_position: null,
      destination_country: null,
    },
    departure: {
      milestone_label: null,
      raw_departure_status: null,
      normalized_departure_status: "missing",
      dom_status_attribute: null,
      raw_datetime_text: null,
      departure_date: null,
      departure_time: null,
      departure_local_datetime: null,
      timezone_in_source: null,
      date_validation_status: "missing",
      time_validation_status: "missing",
      year_source: "not_applicable",
      created_date_raw: null,
      flight_ticket_stage_raw: null,
      is_historical: false,
      evidence_reasons: [],
    },
    ticket: {
      ticket_number: null,
      booking_reference: null,
      pnr: null,
      ticket_status: "Pending",
      airline: null,
      flight_number: null,
      flight_departure_date: null,
      flight_departure_time: null,
      flight_departure_raw: null,
      flight_ticket_panel_visible: false,
      ticket_itinerary_modal_open: false,
      missing_itinerary_fields: [],
      itinerary_complete: true,
    },
    needsAdditionalVerification: true,
    warnings: [],
  });

  const bodyEl = doc.body || doc.documentElement;
  if (!bodyEl) return emptyResult();

  const getSpacedText = (node: any): string => {
    if (!node) return "";
    if (
      typeof node.innerText === "string" &&
      node.innerText.trim().length > 0 &&
      node.innerText !== node.textContent
    ) {
      return cleanText(node.innerText);
    }
    if (node.childNodes && typeof node.childNodes.length === "number") {
      const parts: string[] = [];
      for (const child of Array.from(node.childNodes as ArrayLike<any>)) {
        if (typeof child === "string") {
          const t = cleanText(child);
          if (t) parts.push(t);
        } else if (child && child.nodeType === 3) {
          const t = cleanText(child.nodeValue ?? child.textContent);
          if (t) parts.push(t);
        } else if (child && typeof child === "object") {
          const tag = String(child.tagName || "").toLowerCase();
          if (tag === "script" || tag === "style") continue;
          const t = getSpacedText(child);
          if (t) parts.push(t);
        }
      }
      if (parts.length > 0) return cleanText(parts.join(" "));
    }
    if (node.children && typeof node.children.length === "number") {
      const chArr = Array.from(node.children as ArrayLike<any>);
      if (chArr.length > 0) {
        const parts = chArr
          .filter((c) => {
            const t = String(c?.tagName || "").toLowerCase();
            return t !== "script" && t !== "style";
          })
          .map((c) => getSpacedText(c))
          .filter(Boolean);
        if (parts.length > 0) return cleanText(parts.join(" "));
      }
    }
    return cleanText(node.textContent);
  };

  const fullPageText = getSpacedText(bodyEl);
  const fullPageLower = fullPageText.toLowerCase();

  // 1. Structural Applicant Detail verification (never fires on Contracts tables or generic sites)
  const TIMELINE_MARKERS = [
    "submitted on",
    "payment verified on",
    "checked on",
    "verified on",
    "issued on",
    "departed on",
  ];
  const DETAIL_CONTEXT_MARKERS = [
    "process timeline",
    "employment contract",
    "flight ticket",
    "flight tickets",
    "contract information",
    "emergency contact",
    "documents",
    "payment",
  ];

  const foundTimelineMarkers = TIMELINE_MARKERS.filter((m) => fullPageLower.includes(m));
  const foundContextMarkers = DETAIL_CONTEXT_MARKERS.filter((m) => fullPageLower.includes(m));

  const isContractsListDominant =
    /\bcontracts?\b/i.test(pageTitle) &&
    foundTimelineMarkers.length < 2 &&
    foundContextMarkers.length < 2;

  if (isContractsListDominant || foundTimelineMarkers.length < 2 || foundContextMarkers.length < 2) {
    return emptyResult([
      `Found ${foundTimelineMarkers.length} timeline marker(s) and ${foundContextMarkers.length} detail context section(s).`,
    ]);
  }

  // 2. Locate exact `Departed on` milestone element
  const SIBLING_MILESTONE_PATTERNS = [
    /\bsubmitted\s+on\b/i,
    /\bpayment\s+verified\s+on\b/i,
    /\bchecked\s+on\b/i,
    /\bverified\s+on\b/i,
    /\bissued\s+on\b/i,
    /\bprocess\s+timeline\b/i,
  ];

  const allNodes = Array.from(bodyEl.querySelectorAll("*"));
  const candidateStepNodes: Element[] = [];

  const explicitDepartedNodes = Array.from(
    bodyEl.querySelectorAll("[data-milestone='departed-on']")
  ).filter((el) => !SIBLING_MILESTONE_PATTERNS.some((re) => re.test(getSpacedText(el))));

  if (explicitDepartedNodes.length > 0) {
    candidateStepNodes.push(...explicitDepartedNodes);
  } else {
    for (const el of allNodes) {
      const tag = el.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "html" || tag === "body") continue;
      const text = getSpacedText(el);
      if (!/\bdeparted\s+on\b/i.test(text)) continue;
      if (text.length > 180) continue;
      if (SIBLING_MILESTONE_PATTERNS.some((re) => re.test(text))) continue;
      candidateStepNodes.push(el);
    }
  }

  const topStepContainers = candidateStepNodes.filter((el) => {
    const p = el.parentElement;
    return !p || !candidateStepNodes.includes(p);
  });

  // 3. Created Date year inference (ignores Date of Birth and clock times)
  let createdDateRaw = "";
  let createdYear = "";
  for (const dt of Array.from(bodyEl.querySelectorAll("dt"))) {
    const label = cleanText(dt.textContent).toLowerCase();
    if (/birth|dob/.test(label)) continue;
    if (/created|updated|registered|submitted/.test(label)) {
      const dd = dt.nextElementSibling;
      const val = dd && dd.tagName.toLowerCase() === "dd" ? getSpacedText(dd) : "";
      if (!createdDateRaw && /^created\s+date$/i.test(label) && val) {
        createdDateRaw = val;
      }
      const ym = val.match(/\b((?:19|20)\d{2})\b/);
      if (ym && !createdYear) {
        createdYear = ym[1];
      }
    }
  }
  if (!createdYear) {
    const createdMatch = fullPageText.match(
      /\b(?:created\s+date|last\s+update)\s*:?\s*([A-Za-z0-9,\s-]*?\b(20\d{2})\b)/i
    );
    if (createdMatch) {
      if (!createdDateRaw) createdDateRaw = cleanText(createdMatch[1]);
      createdYear = createdMatch[2];
    }
  }

  const MONTH_MAP: Record<string, number> = {
    jan: 1,
    january: 1,
    feb: 2,
    february: 2,
    mar: 3,
    march: 3,
    apr: 4,
    april: 4,
    may: 5,
    jun: 6,
    june: 6,
    jul: 7,
    july: 7,
    aug: 8,
    august: 8,
    sep: 9,
    sept: 9,
    september: 9,
    oct: 10,
    october: 10,
    nov: 11,
    november: 11,
    dec: 12,
    december: 12,
  };

  const isValidCalendarDate = (year: number, month: number, day: number): boolean => {
    if (!Number.isInteger(year) || year < 1900 || year > 2100) return false;
    if (!Number.isInteger(month) || month < 1 || month > 12) return false;
    if (!Number.isInteger(day) || day < 1 || day > 31) return false;
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const maxDays = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    return day <= maxDays;
  };

  const parseStrictDateAndTime = (
    rawValue: string
  ): {
    departureDate: string | null;
    departureTime: string | null;
    dateStatus: DepartureDateValidationStatus;
    timeStatus: DepartureTimeValidationStatus;
    yearSource: DepartureYearSource;
    validationReasons: string[];
  } => {
    const validationReasons: string[] = [];
    const text = cleanText(rawValue);
    if (!text) {
      return {
        departureDate: null,
        departureTime: null,
        dateStatus: "missing",
        timeStatus: "missing",
        yearSource: "not_applicable",
        validationReasons,
      };
    }

    let departureTime: string | null = null;
    let timeStatus: DepartureTimeValidationStatus = "missing";
    const timeMatch = text.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([ap]m))?\b/i);
    if (timeMatch) {
      let hh = Number(timeMatch[1]);
      const mm = Number(timeMatch[2]);
      const ss = timeMatch[3] !== undefined ? Number(timeMatch[3]) : 0;
      const meridiem = timeMatch[4]?.toLowerCase() || "";

      let validTime = mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59;
      if (meridiem) {
        validTime = validTime && hh >= 1 && hh <= 12;
        if (validTime) {
          if (meridiem === "am" && hh === 12) hh = 0;
          else if (meridiem === "pm" && hh < 12) hh += 12;
        }
      } else {
        validTime = validTime && hh >= 0 && hh <= 23;
      }

      if (validTime) {
        departureTime = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
        timeStatus = "valid";
      } else {
        timeStatus = "invalid";
        validationReasons.push(`Invalid clock time ('${timeMatch[0]}').`);
      }
    }

    const dateOnlyText = cleanText(
      text.replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?\b/gi, " ")
    );

    const resolveYear = (): { year: number; source: DepartureYearSource } => {
      if (createdYear) {
        return { year: Number(createdYear), source: "inferred_from_created_date" };
      }
      validationReasons.push(
        "Date omitted year and Created Date was unavailable; inferred current calendar year."
      );
      return { year: new Date().getFullYear(), source: "inferred_from_current_year" };
    };

    const formatIsoDate = (y: number, m: number, d: number): string =>
      `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

    const isoMatch = dateOnlyText.match(/\b((?:19|20)\d{2})[/-](\d{1,2})[/-](\d{1,2})\b/);
    if (isoMatch) {
      const y = Number(isoMatch[1]);
      const m = Number(isoMatch[2]);
      const d = Number(isoMatch[3]);
      if (isValidCalendarDate(y, m, d)) {
        return {
          departureDate: formatIsoDate(y, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: "explicit_in_milestone",
          validationReasons,
        };
      }
      validationReasons.push(`Invalid calendar date ('${isoMatch[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons,
      };
    }

    const slashMatch = dateOnlyText.match(/\b(\d{1,2})[/-](\d{1,2})[/-]((?:19|20)\d{2}|\d{2})\b/);
    if (slashMatch) {
      const p1 = Number(slashMatch[1]);
      const p2 = Number(slashMatch[2]);
      const y = Number(slashMatch[3].length === 2 ? `20${slashMatch[3]}` : slashMatch[3]);
      const month = p1 > 12 ? p2 : p1;
      const day = p1 > 12 ? p1 : p2;
      if (isValidCalendarDate(y, month, day)) {
        return {
          departureDate: formatIsoDate(y, month, day),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: "explicit_in_milestone",
          validationReasons,
        };
      }
      validationReasons.push(`Invalid calendar date ('${slashMatch[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons,
      };
    }

    const namedMonthFirstYear = dateOnlyText.match(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+((?:19|20)\d{2})\b/i
    );
    if (namedMonthFirstYear) {
      const m = MONTH_MAP[namedMonthFirstYear[1].toLowerCase()];
      const d = Number(namedMonthFirstYear[2]);
      const y = Number(namedMonthFirstYear[3]);
      if (m && isValidCalendarDate(y, m, d)) {
        return {
          departureDate: formatIsoDate(y, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: "explicit_in_milestone",
          validationReasons,
        };
      }
      validationReasons.push(`Invalid calendar date ('${namedMonthFirstYear[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons,
      };
    }

    const dayFirstYear = dateOnlyText.match(
      /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*,?\s+((?:19|20)\d{2})\b/i
    );
    if (dayFirstYear) {
      const d = Number(dayFirstYear[1]);
      const m = MONTH_MAP[dayFirstYear[2].toLowerCase()];
      const y = Number(dayFirstYear[3]);
      if (m && isValidCalendarDate(y, m, d)) {
        return {
          departureDate: formatIsoDate(y, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: "explicit_in_milestone",
          validationReasons,
        };
      }
      validationReasons.push(`Invalid calendar date ('${dayFirstYear[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons,
      };
    }

    const dayFirstNoYear = dateOnlyText.match(
      /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\b/i
    );
    if (dayFirstNoYear) {
      const d = Number(dayFirstNoYear[1]);
      const m = MONTH_MAP[dayFirstNoYear[2].toLowerCase()];
      const yr = resolveYear();
      if (m && isValidCalendarDate(yr.year, m, d)) {
        return {
          departureDate: formatIsoDate(yr.year, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: yr.source,
          validationReasons,
        };
      }
      validationReasons.push(`Invalid calendar date ('${dayFirstNoYear[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons,
      };
    }

    const monthFirstNoYear = dateOnlyText.match(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})\b/i
    );
    if (monthFirstNoYear) {
      const m = MONTH_MAP[monthFirstNoYear[1].toLowerCase()];
      const d = Number(monthFirstNoYear[2]);
      const yr = resolveYear();
      if (m && isValidCalendarDate(yr.year, m, d)) {
        return {
          departureDate: formatIsoDate(yr.year, m, d),
          departureTime,
          dateStatus: "valid",
          timeStatus,
          yearSource: yr.source,
          validationReasons,
        };
      }
      validationReasons.push(`Invalid calendar date ('${monthFirstNoYear[0]}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons,
      };
    }

    const strippedStatusWords = cleanText(
      dateOnlyText
        .replace(
          /\b(pending|completed|complete|done|departed|not\s+departed|status\s+unavailable|unavailable|unknown|delayed|on\s+hold|scheduled|awaiting)\b/gi,
          " "
        )
        .replace(/[,:;()[\]-]/g, " ")
    );
    if (/\d/.test(strippedStatusWords) || /\binvalid\s+date\b/i.test(dateOnlyText)) {
      validationReasons.push(`Unrecognized or invalid date expression ('${dateOnlyText}').`);
      return {
        departureDate: null,
        departureTime,
        dateStatus: "invalid",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons,
      };
    }

    if (departureTime && timeStatus === "valid") {
      validationReasons.push("Clock time present without a calendar date.");
      return {
        departureDate: null,
        departureTime,
        dateStatus: "time_only",
        timeStatus,
        yearSource: "not_applicable",
        validationReasons,
      };
    }

    return {
      departureDate: null,
      departureTime,
      dateStatus: "missing",
      timeStatus,
      yearSource: "not_applicable",
      validationReasons,
    };
  };

  const inspectDepartedNode = (node: Element): DepartureMilestoneDetails => {
    const stepText = getSpacedText(node);
    const childParagraphs = Array.from(node.querySelectorAll("p, span, div"))
      .map((el) => cleanText(el.textContent))
      .filter(Boolean);
    const headingMatch = childParagraphs.find((t) => /^departed\b/i.test(t));
    const milestoneLabel = headingMatch || "Departed on";

    const afterDepartedText = cleanText(
      stepText.replace(/^.*?\bdeparted(?:\s+on)?\b\s*:?\s*/i, "")
    );

    const ownAndChildElements = [node, ...Array.from(node.querySelectorAll("*"))];
    let domStatusAttribute: string | null = null;
    for (const el of ownAndChildElements) {
      const ds =
        el.getAttribute("data-status") ||
        el.getAttribute("data-milestone-status") ||
        el.getAttribute("data-state") ||
        "";
      if (cleanText(ds)) {
        domStatusAttribute = cleanText(ds).toLowerCase();
        break;
      }
    }

    const attrBlob = ownAndChildElements
      .map((el) => {
        const cls = el.getAttribute("class") || "";
        const status = el.getAttribute("data-status") || el.getAttribute("data-state") || "";
        const milestoneState = el.getAttribute("data-milestone-status") || "";
        const completedAttr = el.getAttribute("data-completed") || "";
        const ariaChecked = el.getAttribute("aria-checked") || "";
        const ariaLabel = el.getAttribute("aria-label") || "";
        const ariaDisabled = el.getAttribute("aria-disabled") || "";
        return `${cls} ${status} ${milestoneState} ${completedAttr} ${ariaChecked} ${ariaLabel} ${ariaDisabled}`;
      })
      .join(" ")
      .toLowerCase();

    const parsedDT = parseStrictDateAndTime(afterDepartedText);
    const reasons: string[] = [...parsedDT.validationReasons];

    const isExplicitNotDepartedText =
      /\b(not\s+departed|did\s+not\s+depart|no\s+departure)\b/i.test(afterDepartedText);
    const isExplicitPendingText =
      !isExplicitNotDepartedText &&
      /\b(pending|not\s+yet|awaiting|in\s+progress|incomplete|upcoming)\b/i.test(
        afterDepartedText
      );
    const isExplicitUnavailableText =
      /^(?:status\s+unavailable|unavailable|unknown|n\/?a|tbd|not\s+available|\?|-+|—)$/i.test(
        afterDepartedText
      ) || /\b(status\s+unavailable|unavailable|unknown)\b/i.test(afterDepartedText);
    const isExplicitCompletedWordText =
      !isExplicitNotDepartedText &&
      !isExplicitPendingText &&
      /\b(completed|complete|done|departed|traveled)\b/i.test(afterDepartedText);

    const hasCompletedAttr = ownAndChildElements.some((el) => {
      const ds = (el.getAttribute("data-status") || el.getAttribute("data-state") || "").toLowerCase();
      const ms = (el.getAttribute("data-milestone-status") || "").toLowerCase();
      return (
        ds === "completed" ||
        ds === "complete" ||
        ds === "done" ||
        ds === "departed" ||
        ms === "completed" ||
        ms === "complete" ||
        el.getAttribute("data-completed") === "true" ||
        el.getAttribute("aria-checked") === "true"
      );
    });

    const hasPendingAttr = ownAndChildElements.some((el) => {
      const ds = (el.getAttribute("data-status") || el.getAttribute("data-state") || "").toLowerCase();
      const ms = (el.getAttribute("data-milestone-status") || "").toLowerCase();
      return (
        ds === "pending" ||
        ms === "pending" ||
        el.getAttribute("aria-disabled") === "true" ||
        el.getAttribute("data-completed") === "false" ||
        el.getAttribute("aria-checked") === "false"
      );
    });

    const hasCompletedClass =
      /\b(completed|complete|done|is-completed|milestone-complete|checked|verified|emerald|bg-emerald|text-emerald|bg-green|text-green)\b/.test(
        attrBlob
      );
    const hasPendingClass =
      /\b(pending|inactive|incomplete|disabled|not-reached|gray|grey|slate)\b/.test(attrBlob);
    const hasUnknownClass =
      /\b(unknown|amber|bg-amber|border-amber|text-amber)\b/.test(attrBlob) ||
      childParagraphs.includes("?");

    const hasDateOrTime =
      Boolean(parsedDT.departureDate) ||
      Boolean(parsedDT.departureTime) ||
      parsedDT.dateStatus === "invalid" ||
      parsedDT.timeStatus === "invalid";

    const hasNonDateStatusText =
      Boolean(afterDepartedText) &&
      (isExplicitPendingText ||
        isExplicitNotDepartedText ||
        isExplicitUnavailableText ||
        isExplicitCompletedWordText ||
        !hasDateOrTime);

    const rawDepartureStatus: string | null = hasNonDateStatusText
      ? afterDepartedText
      : domStatusAttribute || null;

    const rawDatetimeText: string | null = emptyNull(afterDepartedText);

    if (domStatusAttribute) {
      reasons.push(`DOM milestone status attribute='${domStatusAttribute}'.`);
    }
    if (afterDepartedText) {
      reasons.push(`Milestone text='${afterDepartedText}'.`);
    }

    let normalizedStatus: NormalizedDepartureStatus;

    const hasContradiction =
      ((hasPendingAttr || isExplicitPendingText || isExplicitNotDepartedText) &&
        (hasCompletedAttr || isExplicitCompletedWordText || hasDateOrTime)) ||
      (isExplicitUnavailableText && (hasCompletedAttr || hasPendingAttr)) ||
      (hasCompletedAttr && !hasCompletedClass && hasPendingClass && !hasDateOrTime);

    if (hasContradiction) {
      normalizedStatus = "ambiguous";
      reasons.push("Conflicting completion, pending, or timestamp signals on Departed milestone.");
    } else if (isExplicitNotDepartedText) {
      normalizedStatus = "not_departed";
    } else if (isExplicitPendingText || (hasPendingAttr && !afterDepartedText && !hasUnknownClass)) {
      normalizedStatus = "pending";
    } else if (isExplicitUnavailableText || (hasUnknownClass && !hasCompletedAttr && !hasPendingAttr)) {
      normalizedStatus = "unknown";
    } else if (
      hasCompletedAttr ||
      isExplicitCompletedWordText ||
      (hasCompletedClass && (Boolean(parsedDT.departureDate) || Boolean(parsedDT.departureTime)))
    ) {
      normalizedStatus = "departed";
    } else if (!afterDepartedText && !domStatusAttribute) {
      normalizedStatus = "missing";
      reasons.push("Departed milestone rendered without status text or status attribute.");
    } else if (hasDateOrTime && !hasCompletedAttr && !hasCompletedClass && !isExplicitCompletedWordText) {
      normalizedStatus = "ambiguous";
      reasons.push(
        "Date/time present on Departed milestone without completion confirmation; refusing to infer Departed from date alone."
      );
    } else {
      normalizedStatus = "unknown";
      reasons.push(`Unrecognized Departed status text ('${afterDepartedText}').`);
    }

    const departureLocalDatetime =
      parsedDT.departureDate && parsedDT.departureTime
        ? `${parsedDT.departureDate}T${parsedDT.departureTime}:00`
        : null;

    return {
      milestone_label: milestoneLabel,
      raw_departure_status: rawDepartureStatus,
      normalized_departure_status: normalizedStatus,
      dom_status_attribute: domStatusAttribute,
      raw_datetime_text: rawDatetimeText,
      departure_date: parsedDT.departureDate,
      departure_time: parsedDT.departureTime,
      departure_local_datetime: departureLocalDatetime,
      timezone_in_source: null,
      date_validation_status: parsedDT.dateStatus,
      time_validation_status: parsedDT.timeStatus,
      year_source: parsedDT.yearSource,
      created_date_raw: emptyNull(createdDateRaw),
      flight_ticket_stage_raw: null,
      is_historical: false,
      evidence_reasons: reasons,
    };
  };

  let departure: DepartureMilestoneDetails;
  if (topStepContainers.length === 1) {
    departure = inspectDepartedNode(topStepContainers[0]);
  } else if (topStepContainers.length > 1) {
    const inspectedList = topStepContainers.map((n) => inspectDepartedNode(n));
    const distinctStatuses = new Set(inspectedList.map((d) => d.normalized_departure_status));
    const distinctDates = new Set(inspectedList.map((d) => d.departure_date || ""));
    if (distinctStatuses.size === 1 && distinctDates.size <= 1) {
      departure = inspectedList[0];
    } else {
      departure = {
        ...inspectedList[0],
        normalized_departure_status: "ambiguous",
        departure_date: null,
        departure_time: null,
        departure_local_datetime: null,
        evidence_reasons: [
          "Multiple conflicting 'Departed on' timeline nodes detected on page.",
        ],
      };
    }
  } else {
    departure = {
      milestone_label: null,
      raw_departure_status: null,
      normalized_departure_status: "missing",
      dom_status_attribute: null,
      raw_datetime_text: null,
      departure_date: null,
      departure_time: null,
      departure_local_datetime: null,
      timezone_in_source: null,
      date_validation_status: "missing",
      time_validation_status: "missing",
      year_source: "not_applicable",
      created_date_raw: emptyNull(createdDateRaw),
      flight_ticket_stage_raw: null,
      is_historical: false,
      evidence_reasons: ["No 'Departed on' milestone node was found in the Process Timeline."],
    };
  }

  // 4. Separate `Flight Ticket` horizontal process stepper badge
  let flightTicketStageRaw: string | null = null;
  for (const el of allNodes) {
    if (el.children.length === 2) {
      const c1 = cleanText(el.children[0].textContent);
      const c2 = cleanText(el.children[1].textContent);
      if (/^flight\s*ticket$/i.test(c1) && c2 && c2.length <= 40 && !/employment\s+contract/i.test(c2)) {
        flightTicketStageRaw = c2;
        break;
      }
    }
  }
  departure.flight_ticket_stage_raw = flightTicketStageRaw;

  // 5. Collect label-value pairs from sidebar, FlightTicketsPanel, tables, and modal tables
  const FORBIDDEN_FIELD_LABEL =
    /\b(phone|mobile|tel|gender|sex|age|date\s+of\s+birth|dob|birth|marital|medical|health|emergency|created(?:\s*at)?|paid(?:\s*at)?|ticketed(?:\s*at)?|expires(?:\s*at)?|last\s*updated|updated(?:\s*at)?|sponsor)\b/i;

  const isSectionHeading = (text: string): boolean => {
    const norm = text.toLowerCase();
    return [
      "process timeline",
      "employment contract",
      "contract",
      "flight ticket",
      "flight tickets",
      "contract information",
      "emergency contact",
      "documents",
      "payment",
      "lmis",
      "applicant details",
      "applicant profile",
    ].includes(norm);
  };

  const labelValuePairs: Array<{ label: string; value: string }> = [];

  for (const el of allNodes) {
    const df = el.getAttribute("data-field") || el.getAttribute("data-label") || "";
    if (!df || FORBIDDEN_FIELD_LABEL.test(df)) continue;
    const val = cleanText(el.textContent);
    if (val && val.length <= 120) {
      labelValuePairs.push({ label: cleanText(df.replace(/[_-]+/g, " ")), value: val });
    }
  }

  for (const el of Array.from(bodyEl.querySelectorAll("dt"))) {
    const dd = el.nextElementSibling;
    if (dd && dd.tagName.toLowerCase() === "dd") {
      const lbl = cleanText(el.textContent);
      const val = getSpacedText(dd) || cleanText(dd.textContent);
      if (lbl && val && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
        labelValuePairs.push({ label: lbl, value: val });
      }
    }
  }

  for (const tbl of Array.from(bodyEl.querySelectorAll("table"))) {
    const theadRow = tbl.querySelector("thead tr");
    if (theadRow) {
      const headers = Array.from(theadRow.querySelectorAll("th, td")).map((c) =>
        cleanText(c.textContent)
      );
      const bodyRows = Array.from(tbl.querySelectorAll("tbody tr"));
      for (const tr of bodyRows) {
        const cells = Array.from(tr.querySelectorAll("td, th")).map((c) =>
          cleanText(c.textContent)
        );
        headers.forEach((h, idx) => {
          const v = cells[idx] || "";
          if (h && v && !FORBIDDEN_FIELD_LABEL.test(h)) {
            labelValuePairs.push({ label: h, value: v });
          }
        });
      }
    }
    for (const tr of Array.from(tbl.querySelectorAll("tr"))) {
      const cells = Array.from(tr.querySelectorAll("th, td"));
      if (cells.length === 2) {
        const lbl = cleanText(cells[0].textContent);
        const val = cleanText(cells[1].textContent);
        if (lbl && val && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
          labelValuePairs.push({ label: lbl, value: val });
        }
      }
    }
  }

  for (const el of allNodes) {
    if (el.children.length === 2) {
      const c1 = cleanText(el.children[0].textContent);
      const c2 = cleanText(el.children[1].textContent);
      if (
        c1 &&
        c2 &&
        c1.length <= 40 &&
        c2.length <= 100 &&
        !FORBIDDEN_FIELD_LABEL.test(c1) &&
        !TIMELINE_MARKERS.some((m) => c1.toLowerCase().includes(m))
      ) {
        labelValuePairs.push({ label: c1.replace(/:$/, ""), value: c2 });
      }
    } else if (el.children.length === 0) {
      const txt = cleanText(el.textContent);
      const colonMatch = txt.match(/^([A-Za-z][A-Za-z0-9\s/_().-]{1,35}):\s*(.+)$/);
      if (colonMatch) {
        const lbl = cleanText(colonMatch[1]);
        const val = cleanText(colonMatch[2]);
        if (lbl && val && val.length <= 100 && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
          labelValuePairs.push({ label: lbl, value: val });
        }
      }
    }
  }

  const pickLabeled = (pattern: RegExp, rejectPlaceholder = false): string => {
    for (const pair of labelValuePairs) {
      const cleanLabel = pair.label.replace(/:$/, "").trim();
      if (
        pattern.test(cleanLabel) &&
        pair.value &&
        pair.value.toLowerCase() !== cleanLabel.toLowerCase()
      ) {
        if (rejectPlaceholder && isPlaceholderValue(pair.value)) {
          continue;
        }
        return pair.value;
      }
    }
    return "";
  };

  // 6. Extract applicant matching identifiers (string type + leading zeros preserved)
  const nameTestIdEl = bodyEl.querySelector("[data-testid='applicant-name']");
  const nameFromTestId = nameTestIdEl ? cleanText(nameTestIdEl.textContent) : "";
  let fullName =
    nameFromTestId && !isSectionHeading(nameFromTestId)
      ? nameFromTestId
      : pickLabeled(/^(?:full\s*name|applicant\s*name|worker\s*name|labor\s*name)$/i);
  if (!fullName) {
    const headings = Array.from(bodyEl.querySelectorAll("h1, h2, [data-testid='applicant-name']"));
    for (const h of headings) {
      const txt = cleanText(h.textContent);
      if (txt && txt.length >= 3 && txt.length <= 80 && !isSectionHeading(txt)) {
        fullName = txt;
        break;
      }
    }
  }
  if (!fullName) {
    fullName = pickLabeled(/^name$/i);
  }

  let laborId = pickLabeled(/^(?:labou?r\s*id|labou?r\s*ref(?:erence)?|labou?r\s*no\.?)$/i);
  const passportNumber = pickLabeled(/^(?:passport(?:\s*(?:no\.?|number|id))?)$/i, true);
  const jobPosition = pickLabeled(/^(?:job\s*position|occupation|position|job\s*title)$/i, true);
  const destinationCountry = pickLabeled(/^(?:destination(?:\s*country)?|country)$/i, true);

  let unclassifiedReference = "";
  const explicitRef = pickLabeled(
    /^(?:reference|ref(?:\s*no\.?)?|applicant\s*(?:id|no\.?|code)|code|id)$/i
  );
  const CANONICAL_LABOR_ID_PATTERN = /^(?:E[FM]-?[A-Z0-9]{4,}|LBR-[A-Z0-9-]+)$/i;

  if (explicitRef && explicitRef !== laborId && explicitRef !== passportNumber) {
    if (!laborId && CANONICAL_LABOR_ID_PATTERN.test(explicitRef)) {
      laborId = explicitRef;
    } else {
      unclassifiedReference = explicitRef;
    }
  } else if (!laborId && fullName) {
    const headings = Array.from(bodyEl.querySelectorAll("h1, h2, [data-testid='applicant-name']"));
    const nameEl = headings.find((h) => cleanText(h.textContent) === fullName);
    const nextSib = nameEl?.nextElementSibling;
    const sibText = cleanText(nextSib?.textContent);
    if (
      sibText &&
      sibText.length >= 3 &&
      sibText.length <= 40 &&
      /[A-Z0-9-]{3,}/i.test(sibText) &&
      !FORBIDDEN_FIELD_LABEL.test(sibText) &&
      !isSectionHeading(sibText) &&
      sibText !== passportNumber
    ) {
      if (CANONICAL_LABOR_ID_PATTERN.test(sibText)) {
        laborId = sibText;
      } else {
        unclassifiedReference = sibText;
      }
    }
  }

  // 7. Extract Flight Ticket card & Ticket PDF Viewer modal / QR modal fields
  const flightTicketPanelVisible =
    /\bflight\s+tickets\b/i.test(fullPageText) &&
    (/\bbooking\s+reference\b/i.test(fullPageText) || /\bpnr\b/i.test(fullPageText));

  const pdfViewerModal = bodyEl.querySelector("[aria-label='Flight Ticket PDF Viewer']");
  const qrModal = bodyEl.querySelector("[aria-label='Flight Ticket QR Code']");
  const ticketItineraryModalOpen = Boolean(pdfViewerModal);

  const pnr = pickLabeled(/^(?:pnr|reservation\s*code)$/i, true);
  const paymentReference = pickLabeled(/^payment\s*reference$/i, true);
  const bookingReference = flightTicketPanelVisible
    ? pickLabeled(/^booking\s*reference$/i, true)
    : "";

  const isEstablishedTicketReceipt = (rawVal: string): boolean => {
    const val = cleanText(rawVal);
    if (!val || isPlaceholderValue(val)) return false;
    if (pnr && val.toUpperCase() === pnr.toUpperCase()) return false;
    if (paymentReference && val.toUpperCase() === paymentReference.toUpperCase()) return false;
    // Numeric e-ticket / receipt pattern (10-15 digits, optional spaces/hyphens)
    const digitCount = val.replace(/\D/g, "").length;
    return /^\d[\d\s-]{8,19}\d$/.test(val) && digitCount >= 10 && digitCount <= 15;
  };

  let ticketNumber = pickLabeled(
    /^(?:e-?ticket(?:\s*(?:receipt(?:\(s\))?|no\.?|number))?|ticket\s*(?:no\.?|number|id))$/i,
    true
  );
  if (!ticketNumber && isEstablishedTicketReceipt(bookingReference)) {
    ticketNumber = bookingReference;
  }

  const airline = pickLabeled(/^(?:airline(?:\s*name)?|carrier(?:\s*name)?|airways)$/i, true);
  let flightNumber = pickLabeled(/^(?:flight\s*(?:no\.?|number|code))$/i, true);
  let flightDepartureRaw = pickLabeled(
    /^(?:flight\s*)?departure\s*(?:date(?:\s*(?:and|&|\/)\s*time)?|datetime|time)$/i,
    true
  );

  // Extract flight_number + departureDateTime specifically from the Origin/Departure leg of Flight Ticket PDF Viewer
  const normalizeFlightCode = (raw: string): string =>
    cleanText(raw).replace(/\s+/g, "").toUpperCase();

  if (pdfViewerModal) {
    const isToolbarContainer = (node: Element, text: string): boolean => {
      const lower = text.toLowerCase();
      if (
        lower.includes("download") ||
        lower.includes("print") ||
        lower.includes("zoom out") ||
        lower.includes("zoom in") ||
        /\b\d+\s*\/\s*\d+\b/.test(text) && text.length < 25 && /\b\d{2,3}%/.test(lower)
      ) {
        return true;
      }
      const btns = Array.from(node.querySelectorAll("button"));
      return btns.some((b) =>
        /^(download|print|close|−|\+)$/i.test(cleanText(b.textContent))
      );
    };

    const modalNodes = Array.from(pdfViewerModal.querySelectorAll("div"));
    // Prefer explicit `.grid-cols-3` itinerary rows first, then any valid 3-column flight-leg row
    const threeColNodes = modalNodes.filter(
      (n) =>
        n.children.length === 3 &&
        (n.classList.contains("grid-cols-3") ||
          !isToolbarContainer(n, getSpacedText(n)))
    );
    threeColNodes.sort(
      (a, b) =>
        Number(b.classList.contains("grid-cols-3")) -
        Number(a.classList.contains("grid-cols-3"))
    );

    for (const grid of threeColNodes) {
      const originEl = grid.children[0];
      const midEl = grid.children[1];
      const destEl = grid.children[2];
      const originColText = getSpacedText(originEl);
      const midText = getSpacedText(midEl);
      const destText = getSpacedText(destEl);
      if (!originColText || (!midText && !destText)) continue;

      const originParagraphs = Array.from(originEl.querySelectorAll("p"))
        .map((p) => cleanText(p.textContent))
        .filter(Boolean);

      let matchedFlight = "";
      let matchedDepRaw = "";

      for (const pText of originParagraphs) {
        if (!matchedFlight && /^[A-Z]{2}\s*\d{1,4}[A-Z]?$/i.test(pText)) {
          matchedFlight = normalizeFlightCode(pText);
        } else if (!matchedDepRaw) {
          const probe = parseStrictDateAndTime(pText);
          if (probe.departureDate && probe.departureTime) {
            matchedDepRaw = pText;
          } else if (probe.departureDate || probe.departureTime) {
            matchedDepRaw = pText;
          }
        }
      }

      if (!matchedFlight) {
        const fnMatch = originColText.match(/\b([A-Z]{2}\s?\d{1,4}[A-Z]?)\b/);
        if (fnMatch) matchedFlight = normalizeFlightCode(fnMatch[1]);
      }

      if (!matchedDepRaw) {
        const wholeProbe = parseStrictDateAndTime(originColText);
        if (wholeProbe.departureDate || wholeProbe.departureTime) {
          matchedDepRaw = originColText;
        }
      }

      // Only accept this 3-col block if it genuinely extracted a flight number or departure date/time
      if (matchedFlight || matchedDepRaw) {
        if (!flightNumber && matchedFlight) flightNumber = matchedFlight;
        if (!flightDepartureRaw && matchedDepRaw) flightDepartureRaw = matchedDepRaw;
        if (flightNumber && flightDepartureRaw) break;
      }
    }
  }

  // Fallback from QR modal if open (e.g., "PNR: JPBMK9 • Ref: 0715282907000" and "Saudi Arabia • ET402")
  if (qrModal) {
    const qrText = getSpacedText(qrModal);
    if (!ticketNumber) {
      const refMatch = qrText.match(/\bRef:\s*([A-Z0-9-]{4,})\b/i);
      if (refMatch && !isPlaceholderValue(refMatch[1]) && isEstablishedTicketReceipt(refMatch[1])) {
        ticketNumber = cleanText(refMatch[1]);
      }
    }
    if (!flightNumber) {
      const qrFlightMatch = qrText.match(/•\s*([A-Z]{2}\s?\d{1,4}[A-Z]?)\b/);
      if (qrFlightMatch) {
        flightNumber = normalizeFlightCode(qrFlightMatch[1]);
      }
    }
  }

  let flightDepartureDate: string | null = null;
  let flightDepartureTime: string | null = null;
  if (flightDepartureRaw) {
    const parsedFlightDT = parseStrictDateAndTime(flightDepartureRaw);
    flightDepartureDate = parsedFlightDT.departureDate;
    flightDepartureTime = parsedFlightDT.departureTime;
  }

  const ticketStatus: NormalizedTicketStatus = ticketNumber ? "Ticketed" : "Pending";

  // Check completeness of Ticketed itinerary fields (requires Get Ticket modal when not on main card)
  const missingItineraryFields: string[] = [];
  if (ticketStatus === "Ticketed") {
    if (!flightNumber) missingItineraryFields.push("flight_number");
    if (!flightDepartureDate) missingItineraryFields.push("departure_date");
    if (!flightDepartureTime) missingItineraryFields.push("departure_time");
  }
  const itineraryComplete = ticketStatus !== "Ticketed" || missingItineraryFields.length === 0;

  // Independent Departure status derived strictly from the vertical `Departed on` milestone.
  // Never infer Departed from Ticketed, never infer from past dates, and never map the
  // horizontal `Flight Ticket` stepper to Departure status.
  let independentDepartureStatus: IndependentDepartureStatus;
  if (departure.normalized_departure_status === "departed") {
    independentDepartureStatus = "Departed";
  } else if (departure.normalized_departure_status === "not_departed") {
    independentDepartureStatus = "Not departed";
  } else if (departure.normalized_departure_status === "ambiguous") {
    independentDepartureStatus = "Ambiguous";
  } else if (departure.normalized_departure_status === "unknown") {
    independentDepartureStatus = "Unknown";
  } else {
    independentDepartureStatus = "Pending";
  }

  // 8. Warnings & verification checks
  const warnings: string[] = [];
  const needsAdditionalVerification = !passportNumber && !laborId;
  if (needsAdditionalVerification) {
    warnings.push(
      "Both Passport No and Labor ID are missing from this view; additional verification is required before matching."
    );
  } else if (!passportNumber && laborId) {
    warnings.push(
      "Passport No is not visible on this LMIS view; applicant matching relies on Labor ID until Passport No is available."
    );
  }
  if (unclassifiedReference && !laborId) {
    warnings.push(
      `Profile reference '${unclassifiedReference}' is unlabeled and was kept separate from Labor ID and Passport No.`
    );
  }
  if (
    departure.normalized_departure_status === "missing" &&
    !flightTicketPanelVisible &&
    !ticketNumber
  ) {
    warnings.push("Departure milestone ('Departed on') was not found or has no status.");
  } else if (departure.normalized_departure_status === "unknown") {
    warnings.push(
      `Departure milestone status is '${departure.raw_departure_status || "unavailable"}'.`
    );
  } else if (departure.normalized_departure_status === "ambiguous") {
    warnings.push("Conflicting departure status or date signals were detected on the timeline.");
  }
  if (departure.date_validation_status === "invalid") {
    warnings.push("Departed milestone contains an invalid calendar date.");
  } else if (departure.date_validation_status === "time_only") {
    warnings.push("Departed milestone contains a clock time without a calendar date.");
  }
  if (departure.time_validation_status === "invalid") {
    warnings.push("Departed milestone contains an invalid clock time.");
  }
  if (ticketStatus === "Ticketed" && missingItineraryFields.length > 0) {
    warnings.push(
      "Open 'Get Ticket' on LMIS, then click Rescan to include the flight number and flight date."
    );
  }
  if (!flightTicketPanelVisible && departure.normalized_departure_status !== "departed" && !ticketNumber) {
    warnings.push(
      "Flight Ticket section is not open in this tab; click 'Flight Ticket' on LMIS if booked."
    );
  }

  return {
    isApplicantDetailPage: true,
    confidence: fullName ? "high" : "low",
    confidenceReasons: [
      `Detected Process Timeline (${foundTimelineMarkers.length} milestones) and detail sections (${foundContextMarkers.slice(0, 3).join(", ")}).`,
    ],
    pageUrl,
    pageTitle,
    sourceMode: "applicant_detail",
    departure_status: independentDepartureStatus,
    status: independentDepartureStatus,
    applicant: {
      applicant_name: emptyNull(fullName),
      passport_number: emptyNull(passportNumber),
      labor_id: emptyNull(laborId),
      unclassified_reference: emptyNull(unclassifiedReference),
      job_position: emptyNull(jobPosition),
      destination_country: emptyNull(destinationCountry),
    },
    departure,
    ticket: {
      ticket_number: emptyNull(ticketNumber),
      booking_reference: emptyNull(bookingReference),
      pnr: emptyNull(pnr),
      ticket_status: ticketStatus,
      airline: emptyNull(airline),
      flight_number: emptyNull(flightNumber),
      flight_departure_date: flightDepartureDate,
      flight_departure_time: flightDepartureTime,
      flight_departure_raw: emptyNull(flightDepartureRaw),
      flight_ticket_panel_visible: flightTicketPanelVisible,
      ticket_itinerary_modal_open: ticketItineraryModalOpen,
      missing_itinerary_fields: missingItineraryFields,
      itinerary_complete: itineraryComplete,
    },
    needsAdditionalVerification,
    warnings,
  };
}

/**
 * Waits briefly for dynamically rendered / hydrated LMIS detail content (including
 * `TicketPreviewModal` 240ms loading spinner) before returning the scan result.
 */
export async function waitForApplicantDepartureDetail(
  rootDoc?: Document,
  options: { timeoutMs?: number; pollIntervalMs?: number } = {}
): Promise<DepartureDetailScanResult> {
  const timeoutMs = Math.max(0, options.timeoutMs ?? 1500);
  const pollIntervalMs = Math.max(10, options.pollIntervalMs ?? 50);
  const start = Date.now();

  const isScanCompleteEnough = (res: DepartureDetailScanResult): boolean => {
    if (!res.isApplicantDetailPage) return false;
    if (res.departure.normalized_departure_status === "missing") return false;
    // Wait briefly if Ticket PDF Viewer modal is currently in its loading spinner state
    const doc = rootDoc || document;
    const modal = doc.body?.querySelector?.("[aria-label='Flight Ticket PDF Viewer']");
    if (modal && !res.ticket.flight_number && !res.ticket.flight_departure_date) {
      return false;
    }
    return true;
  };

  let latest = scanPageForApplicantDeparture(rootDoc);
  if (isScanCompleteEnough(latest)) {
    return latest;
  }

  while (Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    latest = scanPageForApplicantDeparture(rootDoc);
    if (isScanCompleteEnough(latest)) {
      return latest;
    }
  }

  return latest;
}

/**
 * Builds cleanly separated, non-conflated backend records matching the exact
 * agreed JSON schemas:
 * - Departure (`Departed` / `Pending`) from the Process Timeline `Departed on` milestone only.
 * - Ticket (`Ticketed` / `Pending`) from `Flight Tickets` / `Get Ticket` only.
 * Incomplete `Ticketed` records (missing `flight_number`, `departure_date`, or `departure_time`)
 * are included in `ticket` for local preview/inspection but omitted from `submittableRecords`
 * so the extension never silently submits an incomplete Ticketed payload.
 */
export function buildSeparatedDepartureTicketRecords(params: {
  scan: DepartureDetailScanResult;
}): SeparatedDepartureTicketBundle | null {
  const { scan } = params;
  if (!scan.isApplicantDetailPage) {
    return null;
  }

  const baseIds = {
    ...(scan.applicant.passport_number ? { passport_no: scan.applicant.passport_number } : {}),
    ...(scan.applicant.applicant_name ? { labor_name: scan.applicant.applicant_name } : {}),
    ...(scan.applicant.labor_id ? { labor_id: scan.applicant.labor_id } : {}),
  };

  let departureRecord: DeparturePendingRecord | DepartureCompletedRecord | null = null;
  if (scan.departure.normalized_departure_status === "departed") {
    departureRecord = {
      ...baseIds,
      status: "Departed",
      ...(scan.departure.departure_date && scan.departure.date_validation_status === "valid"
        ? { date: scan.departure.departure_date }
        : {}),
      ...(scan.departure.departure_time && scan.departure.time_validation_status === "valid"
        ? { time: scan.departure.departure_time }
        : {}),
    };
  } else if (scan.departure.normalized_departure_status === "pending") {
    departureRecord = {
      ...baseIds,
      status: "Pending",
    };
  }

  const hasTicketContext =
    scan.ticket.flight_ticket_panel_visible ||
    Boolean(scan.ticket.ticket_number) ||
    scan.ticket.ticket_itinerary_modal_open;

  let ticketRecord: TicketIssuedRecord | TicketPendingRecord | null = null;
  if (hasTicketContext) {
    if (scan.ticket.ticket_number) {
      ticketRecord = {
        ...baseIds,
        status: "Ticketed",
        ticket_status: "Ticketed",
        ticket_number: scan.ticket.ticket_number,
        ...(scan.ticket.airline ? { airline: scan.ticket.airline } : {}),
        ...(scan.ticket.flight_number ? { flight_number: scan.ticket.flight_number } : {}),
        ...(scan.ticket.flight_departure_date
          ? { departure_date: scan.ticket.flight_departure_date }
          : {}),
        ...(scan.ticket.flight_departure_time
          ? { departure_time: scan.ticket.flight_departure_time }
          : {}),
      };
    } else {
      ticketRecord = {
        ...baseIds,
        status: "Pending",
        ticket_status: "Pending",
      };
    }
  }

  const ticketComplete = !ticketRecord || scan.ticket.itinerary_complete;
  const missingTicketFields = [...scan.ticket.missing_itinerary_fields];
  const allRecords: DepartureExtractionRecord[] = [
    ...(departureRecord ? [departureRecord] : []),
    ...(ticketRecord ? [ticketRecord] : []),
  ];
  const submittableRecords: DepartureExtractionRecord[] = [
    ...(departureRecord ? [departureRecord] : []),
    ...(ticketRecord && ticketComplete ? [ticketRecord] : []),
  ];

  return {
    departure: departureRecord,
    ticket: ticketRecord,
    ticketComplete,
    missingTicketFields,
    submittableRecords,
    allRecords,
  };
}

/**
 * Convenience single-record accessor returning either the independent Departure record
 * or the independent Ticket record using the exact backend schemas.
 */
export function buildDepartureExtractionPayload(params: {
  scan: DepartureDetailScanResult;
  recordKind?: "departure" | "ticket" | "auto";
}): DepartureExtractionPayload | null {
  const bundle = buildSeparatedDepartureTicketRecords({ scan: params.scan });
  if (!bundle) {
    return null;
  }
  const kind = params.recordKind || "auto";
  if (kind === "departure") {
    return bundle.departure;
  }
  if (kind === "ticket") {
    return bundle.ticket;
  }
  return bundle.departure || bundle.ticket || null;
}
