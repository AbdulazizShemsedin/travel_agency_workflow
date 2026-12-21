import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildDepartureExtractionPayload,
  buildSeparatedDepartureTicketRecords,
  scanPageForApplicantDeparture,
  waitForApplicantDepartureDetail,
  type SeparatedDepartureTicketBundle,
} from "../lmis-contracts-extension/src/lib/departureDetailScanner";
import { scanPageForContractsTables } from "../lmis-contracts-extension/src/lib/contractsDomScanner";
import {
  evaluateDepartureImportResponse,
  submitLmisDepartureImport,
} from "../lmis-contracts-extension/src/lib/agencyClient";
import type { ExtensionAuthSession } from "../lmis-contracts-extension/src/lib/extensionAuth";
import { fetchOperationalWorkspaceDataV2 } from "../src/lib/api/v2/operational";

interface MockAttrs {
  [k: string]: string;
}

class MockElement {
  tagName: string;
  attrs: MockAttrs;
  children: MockElement[] = [];
  parentElement: MockElement | null = null;
  private _text = "";

  constructor(tagName: string, attrs: MockAttrs = {}, text = "") {
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this._text = text;
  }

  get classList() {
    const classes = (this.attrs.class || "").split(/\s+/).filter(Boolean);
    return {
      contains: (c: string) => classes.includes(c),
    };
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    const childText = this.children.map((c) => c.textContent).filter(Boolean);
    const parts = [this._text, ...childText].filter(Boolean);
    return parts.join(" ");
  }

  set textContent(v: string) {
    this._text = v;
    this.children = [];
  }

  get innerText(): string {
    return this.textContent;
  }

  get nextElementSibling(): MockElement | null {
    if (!this.parentElement) return null;
    const siblings = this.parentElement.children;
    const idx = siblings.indexOf(this);
    return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
  }

  get previousElementSibling(): MockElement | null {
    if (!this.parentElement) return null;
    const siblings = this.parentElement.children;
    const idx = siblings.indexOf(this);
    return idx > 0 ? siblings[idx - 1] : null;
  }

  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  closest(selector: string): MockElement | null {
    const selectors = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    let cur: MockElement | null = this;
    while (cur) {
      if (selectors.some((sel) => cur!.matchesSimpleSelector(sel))) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  appendChild(child: MockElement): MockElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  private matchesSimpleSelector(sel: string): boolean {
    const s = sel.trim();
    if (!s) return false;
    if (s === "*") return true;

    const attrMatch = s.match(/^([a-zA-Z0-9_-]*)\[([a-zA-Z0-9_-]+)=['"]([^'"]+)['"]\]$/);
    if (attrMatch) {
      const [, tag, attr, val] = attrMatch;
      if (tag && this.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      return this.getAttribute(attr) === val;
    }

    if (s.startsWith(".")) {
      return this.classList.contains(s.slice(1));
    }
    return this.tagName.toLowerCase() === s.toLowerCase();
  }

  querySelectorAll(selector: string): MockElement[] {
    const selectors = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const out: MockElement[] = [];
    const visit = (node: MockElement) => {
      for (const ch of node.children) {
        if (selectors.some((sel) => ch.matchesSimpleSelector(sel))) {
          out.push(ch);
        }
        visit(ch);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function el(tag: string, attrs: MockAttrs = {}, children: Array<MockElement | string> = []): MockElement {
  const node = new MockElement(tag, attrs);
  for (const ch of children) {
    if (typeof ch === "string") {
      node.appendChild(new MockElement("#text", {}, ch));
    } else {
      node.appendChild(ch);
    }
  }
  return node;
}

function buildFlightTicketsPanel(opts: {
  fullName?: string;
  laborId?: string;
  passportNo?: string | null;
  destination?: string;
  pnr?: string | null;
  bookingReference?: string | null;
  airline?: string | null;
  openPdfModal?: boolean;
  pdfSpinnerLoading?: boolean;
  flightNumber?: string;
  departureDateTime?: string;
  arrivalDateTime?: string;
  openQrModal?: boolean;
}): MockElement {
  const bookingDetails: MockElement[] = [];
  if (opts.bookingReference !== null) {
    bookingDetails.push(
      el("div", {}, [
        el("dt", {}, ["Booking Reference"]),
        el("dd", {}, [opts.bookingReference ?? "0715282907000"]),
      ])
    );
  }
  if (opts.airline) {
    bookingDetails.push(
      el("div", {}, [el("dt", {}, ["Airline"]), el("dd", {}, [opts.airline])])
    );
  }
  bookingDetails.push(
    el("div", {}, [el("dt", {}, ["Payment Reference"]), el("dd", {}, ["DKC83QU8XI"])]),
    el("div", {}, [el("dt", {}, ["Ticketed At"]), el("dd", {}, ["12 Jul 2026, 20:25"])])
  );

  const passengerDl: MockElement[] = [
    el("div", {}, [el("dt", {}, ["Full Name"]), el("dd", {}, [opts.fullName ?? "HAREGEWOYIN KEFELEGH ASFAWU"])]),
    el("div", {}, [el("dt", {}, ["Labor ID"]), el("dd", {}, [opts.laborId ?? "EF10573645"])]),
  ];
  if (opts.passportNo !== null) {
    passengerDl.push(
      el("div", {}, [el("dt", {}, ["Passport No."]), el("dd", {}, [opts.passportNo ?? "EQ7788990"])])
    );
  }
  passengerDl.push(
    el("div", {}, [el("dt", {}, ["Destination"]), el("dd", {}, [opts.destination ?? "Saudi Arabia"])])
  );

  const panelChildren: MockElement[] = [
    el("div", {}, [
      el("h3", {}, ["Flight Tickets"]),
      el("button", {}, ["Already Booked"]),
    ]),
    el("div", {}, [
      el("div", {}, [
        el("span", {}, ["Flight Ticket"]),
        ...(opts.pnr !== null ? [el("p", {}, [`PNR: ${opts.pnr ?? "JPBMK9"}`])] : []),
      ]),
      el("h4", {}, ["Passenger Information"]),
      el("dl", {}, passengerDl),
      el("h4", {}, ["Booking & Payment Details"]),
      el("dl", {}, bookingDetails),
    ]),
  ];

  if (opts.openPdfModal) {
    if (opts.pdfSpinnerLoading) {
      panelChildren.push(
        el("div", { role: "dialog", "aria-label": "Flight Ticket PDF Viewer" }, [
          el("div", { "aria-label": "Loading ticket" }, []),
        ])
      );
    } else {
      panelChildren.push(
        el("div", { role: "dialog", "aria-label": "Flight Ticket PDF Viewer" }, [
          // Mirror real FlightTicketsPanel PDF Viewer Toolbar (3 children) BEFORE the itinerary leg grid
          el("div", { class: "flex items-center justify-between" }, [
            el("div", { class: "flex items-center gap-3" }, [el("span", {}, ["📄"]), el("span", {}, ["1 / 1"])]),
            el("div", { class: "flex items-center gap-2" }, [
              el("button", { "aria-label": "Zoom out" }, ["−"]),
              el("span", {}, ["90%"]),
              el("button", { "aria-label": "Zoom in" }, ["+"]),
            ]),
            el("div", { class: "flex items-center gap-1.5" }, [
              el("button", {}, ["Download"]),
              el("button", {}, ["Print"]),
              el("button", {}, ["Close"]),
            ]),
          ]),
          el("p", {}, [`RESERVATION CODE: ${opts.pnr ?? "JPBMK9"}`]),
          el("p", {}, ["DEPARTURE"]),
          el("div", { class: "grid grid-cols-3" }, [
            el("div", {}, [
              el("span", {}, []),
              el("div", {}, [
                el("p", {}, ["ADD"]),
                el("p", {}, ["Addis Ababa"]),
                el("p", {}, [opts.departureDateTime ?? "Mon, Jul 20, 2026 21:55"]),
                el("p", {}, [opts.flightNumber ?? "ET402"]),
              ]),
            ]),
            el("div", {}, [el("span", {}, ["3h 40m"])]),
            el("div", {}, [
              el("p", {}, ["RUH"]),
              el("p", {}, ["Riyadh"]),
              el("p", {}, [opts.arrivalDateTime ?? "Tue, Jul 21, 2026 01:35"]),
            ]),
          ]),
          el("table", {}, [
            el("thead", {}, [
              el("tr", {}, [
                el("th", {}, ["Passenger Name"]),
                el("th", {}, ["Seats"]),
                el("th", {}, ["Frequent Flyer #"]),
                el("th", {}, ["eTicket Receipt(s)"]),
              ]),
            ]),
            el("tbody", {}, [
              el("tr", {}, [
                el("td", {}, [opts.fullName ?? "Ms HAREGEWOYIN KEFELEGH ASFAWU"]),
                el("td", {}, ["—"]),
                el("td", {}, ["—"]),
                el("td", {}, [opts.bookingReference ?? "0715282907000"]),
              ]),
            ]),
          ]),
        ])
      );
    }
  }

  if (opts.openQrModal) {
    panelChildren.push(
      el("div", { role: "dialog", "aria-label": "Flight Ticket QR Code" }, [
        el("h3", {}, ["Flight Ticket QR Code"]),
        el("p", {}, [`PNR: ${opts.pnr ?? "JPBMK9"} • Ref: ${opts.bookingReference ?? "0715282907000"}`]),
        el("p", {}, [`${opts.destination ?? "Saudi Arabia"} • ${opts.flightNumber ?? "ET402"}`]),
      ])
    );
  }

  return el("div", {}, panelChildren);
}

function buildLmisDetailFixture(opts: {
  name?: string | null;
  headerRef?: string | null;
  explicitLaborId?: string | null;
  passportNo?: string | null;
  country?: string | null;
  jobPosition?: string | null;
  createdDate?: string | null;
  flightTicketBadge?: string | null;
  flightPanel?: Parameters<typeof buildFlightTicketsPanel>[0] | null;
  departedStep?:
    | {
        mode: "completed" | "pending" | "unknown" | "not_departed" | "ambiguous" | "date_only_no_attr" | "missing_attr_empty";
        label?: string;
        valueText?: string;
        extraClass?: string;
      }
    | "omit";
} = {}): Document {
  const sidebarItems: MockElement[] = [];

  if (opts.explicitLaborId) {
    sidebarItems.push(el("div", {}, [el("dt", {}, ["Labor ID"]), el("dd", {}, [opts.explicitLaborId])]));
  }
  if (opts.passportNo) {
    sidebarItems.push(el("div", {}, [el("dt", {}, ["Passport No"]), el("dd", {}, [opts.passportNo])]));
  }
  sidebarItems.push(el("div", {}, [el("dt", {}, ["Gender"]), el("dd", {}, ["Female"])]));
  sidebarItems.push(el("div", {}, [el("dt", {}, ["Date of Birth"]), el("dd", {}, ["2003-01-18"])]));
  if (opts.country !== null) {
    sidebarItems.push(
      el("div", {}, [
        el("dt", {}, ["Country"]),
        el("dd", {}, [el("div", {}, [opts.country ?? "Saudi Arabia"])]),
      ])
    );
  }
  if (opts.jobPosition !== null) {
    sidebarItems.push(
      el("div", {}, [
        el("dt", {}, ["Job Position"]),
        el("dd", {}, [el("div", {}, [opts.jobPosition ?? "House Maid"])]),
      ])
    );
  }
  if (opts.createdDate !== null) {
    sidebarItems.push(
      el("div", {}, [
        el("dt", {}, ["Created Date"]),
        el("dd", {}, [el("div", {}, [opts.createdDate ?? "Mon Jun 29 2026"])]),
      ])
    );
  }

  const timelineItems: MockElement[] = [
    el("li", { "data-status": "completed", "aria-checked": "true" }, [
      el("p", {}, ["Submitted on"]),
      el("p", {}, ["29 Jun, 10:15"]),
    ]),
    el("li", { "data-status": "completed", "aria-checked": "true" }, [
      el("p", {}, ["Payment Verified on"]),
      el("p", {}, ["09 Jul, 15:29"]),
    ]),
    el("li", { "data-status": "completed", "aria-checked": "true" }, [
      el("p", {}, ["Checked on"]),
      el("p", {}, ["11 Jul, 20:36"]),
    ]),
    el("li", { "data-status": "completed", "aria-checked": "true" }, [
      el("p", {}, ["Verified on"]),
      el("p", {}, ["11 Jul, 21:07"]),
    ]),
    el("li", { "data-milestone": "issued-on", "data-status": "completed", "aria-checked": "true" }, [
      el("p", {}, ["Issued on"]),
      el("p", {}, ["11 Jul, 21:16"]),
    ]),
  ];

  if (opts.departedStep !== "omit") {
    const step = opts.departedStep ?? {
      mode: "pending",
      label: "Departed on",
      valueText: "Pending",
    };
    const lbl = step.label ?? "Departed on";
    const val = step.valueText ?? "";
    if (step.mode === "completed") {
      timelineItems.push(
        el(
          "li",
          {
            "data-milestone": "departed-on",
            "data-status": "completed",
            "aria-checked": "true",
            class: `border-emerald-500 bg-emerald-50 ${step.extraClass || ""}`.trim(),
          },
          [el("p", {}, [lbl]), ...(val ? [el("p", {}, [val])] : [])]
        )
      );
    } else if (step.mode === "pending") {
      timelineItems.push(
        el(
          "li",
          {
            "data-milestone": "departed-on",
            "data-status": "pending",
            "aria-checked": "false",
            class: "border-gray-300 bg-gray-50",
          },
          [el("p", {}, [lbl]), el("p", {}, [val || "Pending"])]
        )
      );
    } else if (step.mode === "unknown") {
      timelineItems.push(
        el(
          "li",
          { "data-milestone": "departed-on", class: "border-amber-300 bg-amber-50" },
          [el("p", {}, [lbl]), el("p", {}, [val || "Status unavailable"])]
        )
      );
    } else if (step.mode === "not_departed") {
      timelineItems.push(
        el("li", { "data-milestone": "departed-on" }, [
          el("p", {}, [lbl]),
          el("p", {}, [val || "Not departed"]),
        ])
      );
    } else if (step.mode === "ambiguous") {
      timelineItems.push(
        el(
          "li",
          { "data-milestone": "departed-on", "data-status": "pending", "aria-checked": "false" },
          [el("p", {}, [lbl]), el("p", {}, [val || "15 Jul, 08:45"])]
        )
      );
    } else if (step.mode === "date_only_no_attr") {
      timelineItems.push(
        el("li", { "data-milestone": "departed-on" }, [
          el("p", {}, [lbl]),
          el("p", {}, [val || "2024-01-10"]),
        ])
      );
    } else {
      timelineItems.push(
        el("li", { "data-milestone": "departed-on" }, [
          el("p", {}, [lbl]),
          ...(val ? [el("p", {}, [val])] : []),
        ])
      );
    }
  }

  const stepperChildren: MockElement[] = [
    el("button", {}, [el("div", {}, ["Employment Contract"]), el("span", {}, ["Completed"])]),
    el("button", {}, [el("div", {}, ["Contract"]), el("span", {}, ["Completed"])]),
  ];
  if (opts.flightTicketBadge !== null) {
    stepperChildren.push(
      el("button", {}, [
        el("div", {}, ["Flight Ticket"]),
        el("span", {}, [opts.flightTicketBadge ?? "In Progress"]),
      ])
    );
  }

  const asideHeader: MockElement[] = [];
  if (opts.name !== null) {
    asideHeader.push(
      el("h1", { "data-testid": "applicant-name" }, [opts.name ?? "haregewoyin kefelegh asfawu"])
    );
  }
  if (opts.headerRef !== null) {
    asideHeader.push(el("p", {}, [opts.headerRef ?? "EF10573645"]));
  }

  const centerSection = opts.flightPanel
    ? el("section", {}, [buildFlightTicketsPanel(opts.flightPanel)])
    : el("section", {}, [
        el("nav", {}, ["Contract Information", "Emergency Contact", "Documents", "Payment"]),
      ]);

  const body = el("body", {}, [
    el("aside", {}, [...asideHeader, el("dl", {}, sidebarItems)]),
    el("section", {}, [el("h2", {}, ["Process Timeline"]), ...stepperChildren]),
    centerSection,
    el("aside", { "aria-label": "Process Timeline" }, [
      el("ol", { "data-testid": "process-timeline" }, timelineItems),
    ]),
  ]);

  return {
    location: { href: "https://demo-lmis.local/?view=detail" },
    title: "Ethiopian LMIS — Applicant Detail",
    body,
    querySelector: (selector: string) => body.querySelector(selector),
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
  } as unknown as Document;
}

describe("LMIS Applicant Detail Flight Ticket & Departure Separation and Sync", () => {
  test("1. Departure Pending extraction (no ticket panel)", () => {
    const doc = buildLmisDetailFixture({
      name: "SELAMAWIT BEKELE WORKU",
      headerRef: "EF14009876",
      passportNo: "EQ7788990",
      departedStep: { mode: "pending", valueText: "Pending" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.equal(scan.isApplicantDetailPage, true);
    assert.equal(scan.departure_status, "Pending");
    assert.equal(scan.status, "Pending");

    const bundle = buildSeparatedDepartureTicketRecords({ scan }) as SeparatedDepartureTicketBundle;
    assert.deepEqual(bundle.departure, {
      passport_no: "EQ7788990",
      labor_name: "SELAMAWIT BEKELE WORKU",
      labor_id: "EF14009876",
      status: "Pending",
    });
    assert.equal(bundle.ticket, null);
    assert.deepEqual(bundle.submittableRecords, [bundle.departure]);
  });

  test("2. Departure Departed extraction with valid date and time", () => {
    const doc = buildLmisDetailFixture({
      name: "SELAMAWIT BEKELE WORKU",
      headerRef: "EF14009876",
      passportNo: "EQ7788990",
      createdDate: "Mon Jun 29 2026",
      departedStep: { mode: "completed", valueText: "15 Jul, 08:45" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.equal(scan.departure_status, "Departed");
    assert.equal(scan.status, "Departed");

    const bundle = buildSeparatedDepartureTicketRecords({ scan }) as SeparatedDepartureTicketBundle;
    assert.deepEqual(bundle.departure, {
      passport_no: "EQ7788990",
      labor_name: "SELAMAWIT BEKELE WORKU",
      labor_id: "EF14009876",
      status: "Departed",
      date: "2026-07-15",
      time: "08:45",
    });
    assert.equal("departure_date" in bundle.departure!, false);

    // Date alone without completion signal must NOT infer Departed (even if past date)
    const pastDateDoc = buildLmisDetailFixture({
      departedStep: { mode: "date_only_no_attr", valueText: "2024-01-10" },
    });
    assert.notEqual(scanPageForApplicantDeparture(pastDateDoc).departure_status, "Departed");
  });

  test("3 & 5. Ticketed + Departure Pending stay strictly independent (never DEPARTURE = Ticketed)", () => {
    const doc = buildLmisDetailFixture({
      name: "HAREGEWOYIN KEFELEGH ASFAWU",
      headerRef: "EF10573645",
      passportNo: null,
      flightTicketBadge: "In Progress",
      departedStep: { mode: "pending", valueText: "Pending" },
      flightPanel: {
        bookingReference: "0715282907000",
        pnr: "JPBMK9",
        passportNo: "EQ7788990",
        openPdfModal: true,
        flightNumber: "ET402",
        departureDateTime: "Mon, Jul 20, 2026 21:55",
        arrivalDateTime: "Tue, Jul 21, 2026 01:35",
      },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.equal(scan.departure_status, "Pending");
    assert.equal(scan.status, "Pending");
    assert.equal(scan.ticket.ticket_status, "Ticketed");
    assert.equal(scan.ticket.itinerary_complete, true);
    assert.deepEqual(scan.ticket.missing_itinerary_fields, []);

    const bundle = buildSeparatedDepartureTicketRecords({ scan }) as SeparatedDepartureTicketBundle;
    assert.deepEqual(bundle.departure, {
      passport_no: "EQ7788990",
      labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
      labor_id: "EF10573645",
      status: "Pending",
    });
    assert.deepEqual(bundle.ticket, {
      passport_no: "EQ7788990",
      labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
      labor_id: "EF10573645",
      status: "Ticketed",
      ticket_status: "Ticketed",
      ticket_number: "0715282907000",
      flight_number: "ET402",
      departure_date: "2026-07-20",
      departure_time: "21:55",
    });
    assert.deepEqual(bundle.submittableRecords, [bundle.departure, bundle.ticket]);
  });

  test("4. Pending ticket extraction emits exact Pending Ticket schema", () => {
    const doc = buildLmisDetailFixture({
      name: "HAREGEWOYIN KEFELEGH ASFAWU",
      headerRef: "EF10573645",
      passportNo: "EQ7788990",
      flightPanel: {
        bookingReference: "",
        pnr: "Pending",
        passportNo: "EQ7788990",
      },
      departedStep: { mode: "pending", valueText: "Pending" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.equal(scan.ticket.ticket_status, "Pending");
    assert.equal(scan.ticket.itinerary_complete, true);

    const bundle = buildSeparatedDepartureTicketRecords({ scan }) as SeparatedDepartureTicketBundle;
    assert.deepEqual(bundle.ticket, {
      passport_no: "EQ7788990",
      labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
      labor_id: "EF10573645",
      status: "Pending",
      ticket_status: "Pending",
    });
  });

  test("6. Departed + Ticketed combination emits both exact separated records without conflation", () => {
    const doc = buildLmisDetailFixture({
      name: "HAREGEWOYIN KEFELEGH ASFAWU",
      headerRef: "EF10573645",
      passportNo: "EQ7788990",
      departedStep: { mode: "completed", valueText: "20 Jul, 22:05" },
      flightPanel: {
        bookingReference: "0715282907000",
        openPdfModal: true,
        flightNumber: "ET402",
        departureDateTime: "Mon, Jul 20, 2026 21:55",
      },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.equal(scan.departure_status, "Departed");
    assert.equal(scan.ticket.ticket_status, "Ticketed");

    const bundle = buildSeparatedDepartureTicketRecords({ scan }) as SeparatedDepartureTicketBundle;
    assert.deepEqual(bundle.departure, {
      passport_no: "EQ7788990",
      labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
      labor_id: "EF10573645",
      status: "Departed",
      date: "2026-07-20",
      time: "22:05",
    });
    assert.deepEqual(bundle.ticket, {
      passport_no: "EQ7788990",
      labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
      labor_id: "EF10573645",
      status: "Ticketed",
      ticket_status: "Ticketed",
      ticket_number: "0715282907000",
      flight_number: "ET402",
      departure_date: "2026-07-20",
      departure_time: "21:55",
    });
  });

  test("7, 8 & 9. Get Ticket not opened holds incomplete Ticketed record cleanly and reports exact missing fields", () => {
    const docBeforeGetTicket = buildLmisDetailFixture({
      name: "HAREGEWOYIN KEFELEGH ASFAWU",
      headerRef: "EF10573645",
      passportNo: "EQ7788990",
      departedStep: { mode: "pending", valueText: "Pending" },
      flightPanel: {
        bookingReference: "0715282907000",
        openPdfModal: false,
      },
    });

    const scan = scanPageForApplicantDeparture(docBeforeGetTicket);
    assert.equal(scan.departure_status, "Pending");
    assert.equal(scan.ticket.ticket_status, "Ticketed");
    assert.equal(scan.ticket.itinerary_complete, false);
    assert.deepEqual(scan.ticket.missing_itinerary_fields, [
      "flight_number",
      "departure_date",
      "departure_time",
    ]);

    const bundle = buildSeparatedDepartureTicketRecords({ scan }) as SeparatedDepartureTicketBundle;
    // Preview contains ticket, but submittableRecords MUST NOT include the incomplete Ticketed record
    assert.equal(bundle.ticket?.ticket_status, "Ticketed");
    assert.equal(bundle.ticketComplete, false);
    assert.deepEqual(bundle.submittableRecords, [bundle.departure]);
    assert.ok(scan.warnings.some((w) => w.includes("Get Ticket")));
  });

  test("10 & 11. Booking Reference vs Ticket Number and Ticketed At vs Flight Departure Date", () => {
    const docAlphaRef = buildLmisDetailFixture({
      name: "HAREGEWOYIN KEFELEGH ASFAWU",
      headerRef: "EF10573645",
      passportNo: "EQ7788990",
      departedStep: { mode: "pending", valueText: "Pending" },
      flightPanel: {
        bookingReference: "BOOK-XY99",
        pnr: "JPBMK9",
        openPdfModal: false,
      },
    });
    const scanAlpha = scanPageForApplicantDeparture(docAlphaRef);
    assert.equal(scanAlpha.ticket.booking_reference, "BOOK-XY99");
    assert.equal(scanAlpha.ticket.pnr, "JPBMK9");
    assert.equal(scanAlpha.ticket.ticket_number, null);
    assert.equal(scanAlpha.ticket.ticket_status, "Pending");

    // Ticketed At ("12 Jul 2026, 20:25") must NEVER populate flight_departure_date
    assert.equal(scanAlpha.ticket.flight_departure_date, null);
    assert.equal(scanAlpha.ticket.flight_departure_time, null);
  });

  test("12, 13 & 14. submitLmisDepartureImport wraps records in { report: [...] }, posts to import_departure_report, resolves missing passport, and never calls import_lmis_report", async () => {
    const originalFetch = globalThis.fetch;
    const sentRequests: Array<{ url: string; method: string; body: any }> = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      sentRequests.push({ url: urlStr, method: init?.method || "GET", body: parsedBody });

      if (urlStr.includes("op=list_lmis_checks")) {
        return new Response(
          JSON.stringify({
            message: {
              rows: [
                {
                  applicant: "APP-00045",
                  full_name: "HAREGEWOYIN KEFELEGH ASFAWU",
                  labor_id: "EF10573645",
                  passport_number: "007788990",
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (urlStr.includes("op=import_departure_report")) {
        const rows = Array.isArray(parsedBody?.report)
          ? parsedBody.report.map((row: any, i: number) => ({
              line: i + 1,
              type: row.ticket_status ? "ticket" : "departure",
              passport_no: row.passport_no,
              result: "updated",
              departure_status: row.ticket_status ? undefined : row.status,
              ticket_status: row.ticket_status || undefined,
              ticket_number: row.ticket_number || undefined,
              flight_number: row.flight_number || undefined,
            }))
          : [];
        return new Response(
          JSON.stringify({
            message: {
              ok: true,
              dry_run: false,
              summary: { total: rows.length, updated: rows.length, unchanged: 0, failed: 0 },
              rows,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ message: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const session: ExtensionAuthSession = {
      agencyOrigin: "https://travel-agency-workflow-c9cp.vercel.app",
      csrfToken: "test-csrf",
      user: { email: "staff@agency.com", fullName: "Staff User", roles: ["Ticketer"] },
    };

    try {
      // A. Acceptance Case: Separated Departure Pending + Ticketed records for SAME passport
      //    MUST NOT collide on line 1 vs line 2 ("The same passport is on line 1").
      //    Wave 1 sends Ticketed ([ticketRecord]), Wave 2 sends Departure Pending ([departureRecord]).
      const resA = await submitLmisDepartureImport({
        session,
        records: [
          {
            passport_no: "007788990",
            labor_name: "BUSSER FOZIYA AMAN",
            labor_id: "EF10573645",
            status: "Pending",
          },
          {
            passport_no: "007788990",
            labor_name: "BUSSER FOZIYA AMAN",
            labor_id: "EF10573645",
            status: "Ticketed",
            ticket_status: "Ticketed",
            ticket_number: "0715282907000",
            flight_number: "ET402",
            departure_date: "2026-12-26",
            departure_time: "21:55",
          },
        ],
      });
      assert.equal(resA.ok, true);
      assert.equal(sentRequests.length, 2);
      assert.equal(
        sentRequests[0].url,
        "https://travel-agency-workflow-c9cp.vercel.app/api/method/agency_tracking.api.placement.write?op=import_departure_report"
      );
      assert.equal(sentRequests[0].method, "POST");
      // Wave 1: Ticketed alone (never blocked by Pending departure on line 1)
      assert.deepEqual(sentRequests[0].body, {
        report: [
          {
            passport_no: "007788990",
            labor_name: "BUSSER FOZIYA AMAN",
            labor_id: "EF10573645",
            status: "Ticketed",
            ticket_status: "Ticketed",
            ticket_number: "0715282907000",
            flight_number: "ET402",
            departure_date: "2026-12-26",
            departure_time: "21:55",
          },
        ],
      });
      // Wave 2: Departure Pending
      assert.deepEqual(sentRequests[1].body, {
        report: [
          {
            passport_no: "007788990",
            labor_name: "BUSSER FOZIYA AMAN",
            labor_id: "EF10573645",
            status: "Pending",
          },
        ],
      });
      assert.equal(resA.evaluation?.ticketOutcome, "updated");
      assert.equal(resA.evaluation?.departureOutcome, "updated");
      assert.equal(
        sentRequests.some((r) => r.url.includes("import_lmis_report") || r.url.includes("import_lmis_contracts")),
        false
      );

      // B. Multiple applicants in one batch keep distinct passports in one request per type,
      //    while genuine duplicate rows of the SAME type stay together for duplicate rejection.
      sentRequests.length = 0;
      const resMulti = await submitLmisDepartureImport({
        session,
        records: [
          {
            passport_no: "EQ1111111",
            labor_name: "APPLICANT ONE",
            labor_id: "EF11111111",
            status: "Ticketed",
            ticket_status: "Ticketed",
            ticket_number: "0710000000001",
            flight_number: "ET401",
            departure_date: "2026-12-26",
            departure_time: "10:00",
          },
          {
            passport_no: "EQ2222222",
            labor_name: "APPLICANT TWO",
            labor_id: "EF22222222",
            status: "Ticketed",
            ticket_status: "Ticketed",
            ticket_number: "0710000000002",
            flight_number: "ET402",
            departure_date: "2026-12-27",
            departure_time: "12:00",
          },
        ],
      });
      assert.equal(resMulti.ok, true);
      assert.equal(sentRequests.length, 1);
      assert.equal(sentRequests[0].body.report.length, 2);

      // C. Hidden passport_no on LMIS is resolved by Labor ID and preserves leading zeros
      sentRequests.length = 0;
      const resB = await submitLmisDepartureImport({
        session,
        records: [
          {
            labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
            labor_id: "EF10573645",
            status: "Departed",
            date: "2026-07-20",
            time: "22:10",
          },
        ],
      });
      assert.equal(resB.ok, true);
      const importCall = sentRequests.find((r) => r.url.includes("op=import_departure_report"));
      assert.ok(importCall);
      assert.equal(importCall.body.report[0].passport_no, "007788990");

      // D. Rejects name-only submission when passport_no cannot be resolved
      sentRequests.length = 0;
      const resNoPassport = await submitLmisDepartureImport({
        session,
        records: [
          {
            labor_name: "UNKNOWN WORKER",
            status: "Pending",
          },
        ],
      });
      assert.equal(resNoPassport.ok, false);
      assert.equal(sentRequests.some((r) => r.url.includes("op=import_departure_report")), false);

      // E. Rejects Labor ID mismatch when hidden passport_no resolves to a completely different applicant name
      sentRequests.length = 0;
      const resMismatch = await submitLmisDepartureImport({
        session,
        records: [
          {
            labor_name: "BUSSER FOZIYA AMAN",
            labor_id: "EF10573645",
            status: "Pending",
          },
        ],
      });
      assert.equal(resMismatch.ok, false);
      assert.equal(resMismatch.statusCode, 409);
      assert.ok(resMismatch.message.includes("HAREGEWOYIN"));
      assert.equal(sentRequests.some((r) => r.url.includes("op=import_departure_report")), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("14b. HTTP 200 not_departed + partial-failure / dry-run / genuine duplicate handling", async () => {
    const emptyEval = evaluateDepartureImportResponse({}, [{ status: "Pending" }]);
    assert.equal(emptyEval.persisted, false);
    assert.ok(emptyEval.errorMessage?.includes("without confirming"));

    const dryRunEval = evaluateDepartureImportResponse({ dry_run: true, summary: { updated: 0 } }, [
      { status: "Pending" },
    ]);
    assert.equal(dryRunEval.persisted, false);
    assert.equal(dryRunEval.isDryRun, true);

    // Exact live backend shape for Pending departure (`not_departed` = valid unchanged confirmation)
    const pendingNotDepartedEval = evaluateDepartureImportResponse(
      {
        dry_run: false,
        summary: { total: 1, not_departed: 1, updated: 0 },
        rows: [
          {
            line: 1,
            type: "departure",
            result: "not_departed",
            reason: "Not departed yet. Nothing was changed.",
          },
        ],
      },
      [{ passport_no: "EQ1991143", status: "Pending" }]
    );
    assert.equal(pendingNotDepartedEval.persisted, true);
    assert.equal(pendingNotDepartedEval.allSucceeded, true);
    assert.equal(pendingNotDepartedEval.departureOutcome, "unchanged");

    // Partial failure when backend returns not_departed on departure AND needs_attention on ticket
    const partialRealScreenshotEval = evaluateDepartureImportResponse(
      {
        dry_run: false,
        summary: { total: 2, not_departed: 1, needs_attention: 1 },
        rows: [
          {
            line: 1,
            result: "not_departed",
            reason: "Not departed yet. Nothing was changed.",
          },
          {
            line: 2,
            result: "needs_attention",
            reason: "The same passport is on line 1: this row was skipped.",
          },
        ],
      },
      [
        { passport_no: "EQ1991143", status: "Pending" },
        { passport_no: "EQ1991143", status: "Ticketed", ticket_status: "Ticketed", ticket_number: "0715282907000" },
      ]
    );
    assert.equal(partialRealScreenshotEval.allSucceeded, false);
    assert.equal(partialRealScreenshotEval.partialFailure, true);
    assert.equal(partialRealScreenshotEval.departureOutcome, "unchanged");
    assert.equal(partialRealScreenshotEval.ticketOutcome, "failed");

    // Acceptance End-to-End Mocked Flow: Ticket wave updated + Departure wave returns not_departed
    const originalFetch = globalThis.fetch;
    const waveCalls: any[] = [];
    globalThis.fetch = (async (_url: any, init?: any) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      waveCalls.push(body);
      const first = body?.report?.[0];
      if (first?.ticket_status === "Ticketed") {
        // Reject genuine duplicate ticket rows in same batch cleanly
        if (body.report.length === 2 && body.report[0].passport_no === body.report[1].passport_no) {
          return new Response(
            JSON.stringify({
              message: {
                dry_run: false,
                summary: { total: 2, updated: 1, needs_attention: 1 },
                rows: [
                  { line: 1, type: "ticket", result: "updated", ticket_status: "Ticketed", ticket_number: first.ticket_number },
                  { line: 2, type: "ticket", result: "needs_attention", reason: "The same passport is on line 1: this row was skipped." },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            message: {
              dry_run: false,
              summary: { total: 1, updated: 1 },
              rows: [
                {
                  line: 1,
                  type: "ticket",
                  result: "updated",
                  ticket_status: "Ticketed",
                  ticket_number: first.ticket_number,
                  flight_number: first.flight_number,
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          message: {
            dry_run: false,
            summary: { total: 1, not_departed: 1 },
            rows: [
              {
                line: 1,
                type: "departure",
                result: "not_departed",
                reason: "Not departed yet. Nothing was changed.",
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;

    const session: ExtensionAuthSession = {
      agencyOrigin: "https://travel-agency-workflow-c9cp.vercel.app",
      csrfToken: "test-csrf",
      user: { email: "staff@agency.com", fullName: "Staff User", roles: ["Ticketer"] },
    };

    try {
      const acceptanceRes = await submitLmisDepartureImport({
        session,
        records: [
          {
            passport_no: "EQ1991143",
            labor_name: "BUSSER FOZIYA AMAN",
            labor_id: "EF10573645",
            status: "Pending",
          },
          {
            passport_no: "EQ1991143",
            labor_name: "BUSSER FOZIYA AMAN",
            labor_id: "EF10573645",
            status: "Ticketed",
            ticket_status: "Ticketed",
            ticket_number: "0715282907000",
            flight_number: "ET402",
            departure_date: "2026-12-26",
            departure_time: "21:55",
          },
        ],
      });
      assert.equal(waveCalls.length, 2);
      assert.equal(acceptanceRes.ok, true);
      assert.equal(acceptanceRes.evaluation?.allSucceeded, true);
      assert.equal(acceptanceRes.evaluation?.ticketOutcome, "updated");
      assert.equal(acceptanceRes.evaluation?.departureOutcome, "unchanged");

      // Genuine duplicate rows (two Ticket records with the same passport) stay in ONE batch and trigger duplicate warning
      waveCalls.length = 0;
      const genuineDupRes = await submitLmisDepartureImport({
        session,
        records: [
          {
            passport_no: "EQ1991143",
            labor_name: "BUSSER FOZIYA AMAN",
            status: "Ticketed",
            ticket_status: "Ticketed",
            ticket_number: "0715282907000",
          },
          {
            passport_no: "EQ1991143",
            labor_name: "BUSSER FOZIYA AMAN",
            status: "Ticketed",
            ticket_status: "Ticketed",
            ticket_number: "0715282907000",
          },
        ],
      });
      assert.equal(waveCalls.length, 1);
      assert.equal(genuineDupRes.evaluation?.partialFailure, true);
      assert.equal(genuineDupRes.evaluation?.allSucceeded, false);
    } finally {
      globalThis.fetch = originalFetch;
    }

    // Verify submitLmisDepartureImport turns HTTP 200 not_found into ok: false
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          message: {
            dry_run: false,
            summary: { total: 1, updated: 0, not_found: 1 },
            rows: [{ line: 1, result: "not_found", reason: "Applicant not found in Placement" }],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )) as typeof fetch;

    try {
      const res = await submitLmisDepartureImport({
        session,
        records: [{ passport_no: "EQ7788990", status: "Pending" }],
      });
      assert.equal(res.ok, false);
      assert.ok(res.message.includes("Applicant not found in Placement"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("15, 16 & 17. Popup enforces honest partial-error banner, deduplication retry, and separated UI groups", () => {
    const popupTs = fs.readFileSync(
      path.join(process.cwd(), "lmis-contracts-extension/src/popup/popup.ts"),
      "utf8"
    );
    const popupHtml = fs.readFileSync(
      path.join(process.cwd(), "lmis-contracts-extension/src/popup/popup.html"),
      "utf8"
    );
    const clientTs = fs.readFileSync(
      path.join(process.cwd(), "lmis-contracts-extension/src/lib/agencyClient.ts"),
      "utf8"
    );

    assert.ok(popupHtml.includes("ticket-status-pill"));
    assert.ok(popupHtml.includes("DEPARTURE &amp; TICKET"));
    // Streamlined automatic mode: no manual Extract Departure button, Copy JSON, or Inspect JSON clutter
    assert.equal(popupHtml.includes("btn-extract-departure"), false);
    assert.equal(popupHtml.includes("btn-copy-departure-json"), false);
    assert.equal(popupHtml.includes("departure-json-details"), false);
    assert.ok(popupTs.includes('appendDetailGroupTitle(departureDetailsGrid, "Departure")'));
    assert.ok(popupTs.includes('appendDetailGroupTitle(departureDetailsGrid, "Ticket")'));
    assert.ok(popupTs.includes("LMIS check saved — Departure/Ticket sync failed"));
    assert.ok(popupTs.includes("LMIS check saved — Open Get Ticket for flight details"));
    assert.ok(popupTs.includes("lastSubmittedDepartureKey = dedupKey"));
    assert.ok(
      popupTs.indexOf("if (!depRes.ok || !depRes.data)") <
        popupTs.indexOf("lastSubmittedDepartureKey = dedupKey")
    );
    const depFn = clientTs.slice(clientTs.indexOf("export async function submitLmisDepartureImport"));
    assert.equal(depFn.includes("import_lmis_report"), false);
    assert.equal(depFn.includes("import_lmis_contracts"), false);

    // Get Ticket modal (with toolbar + Passenger Name/eTicket table) must NEVER trigger Contracts Table / Match table columns
    const getTicketDetailDoc = buildLmisDetailFixture({
      name: "HAREGEWOYIN KEFELEGH ASFAWU",
      headerRef: "EF10573645",
      passportNo: null,
      flightPanel: {
        bookingReference: "0715282907000",
        pnr: "JPBMK9",
        passportNo: "EQ7788990",
        openPdfModal: true,
        flightNumber: "ET402",
        departureDateTime: "Mon, Jul 20, 2026 21:55",
      },
      departedStep: { mode: "pending", valueText: "Pending" },
    });
    const contractsScan = scanPageForContractsTables({}, getTicketDetailDoc);
    assert.equal(contractsScan.candidates.length, 0);
  });

  test("18. Frontend operational.ts preserves scheduled flight vs LMIS departure distinction and invalidation wiring", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("/v1/csrf-token")) {
        return new Response(JSON.stringify({ csrf_token: "t" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (urlStr === "/v1/applicants/APP-00045") {
        return new Response(
          JSON.stringify({
            name: "APP-00045",
            full_name: "HAREGEWOYIN KEFELEGH ASFAWU",
            passport_number: "EQ7788990",
            labor_id: "EF10573645",
            status: "Ticketed",
            applicant_state: "Ticketed",
            destination_country: "Saudi Arabia",
            active_placement: "PLM-00045",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (urlStr.startsWith("/v1/placements?")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                name: "PLM-00045",
                applicant: "APP-00045",
                contractor: "Riyadh Future Office",
                destination_country: "Saudi Arabia",
                status: "Ticketed",
                ticket_status: "Ticketed",
                ticket_number: "0715282907000",
                flight_number: "ET402",
                flight_date: "2026-07-20",
                flight_time: "21:55",
                departure_status: "Pending",
                departure_date: "2026-07-21",
                departure_time: "06:30",
              },
            ],
            total: 1,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (urlStr.startsWith("/v1/clearance-steps")) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    }) as any;

    try {
      const rows = await fetchOperationalWorkspaceDataV2("follow_up", "All", "APP-00045");
      assert.equal(rows.length, 1);
      assert.equal(rows[0].ticketStatus, "Booked");
      assert.equal(rows[0].departureStatus, "Pending");
      assert.equal(rows[0].ticketNumber, "0715282907000");
      assert.equal(rows[0].flightNumber, "ET402");
      // Scheduled flight date remains 2026-07-20 (distinct from departure_date 2026-07-21)
      assert.equal(rows[0].flightDate, "2026-07-20");
      assert.equal(rows[0].flightTime, "21:55");
      assert.equal((rows[0].departure as any)?.departure_status, "Pending");
      assert.equal((rows[0].departure as any)?.departure_date, "2026-07-21");
    } finally {
      globalThis.fetch = originalFetch;
    }

    const queryProviderSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/providers/QueryProvider.tsx"),
      "utf8"
    );
    const followUpPageSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/applicants/[id]/follow-up/page.tsx"),
      "utf8"
    );
    assert.ok(queryProviderSrc.includes('"operations_dashboard_snapshot"'));
    assert.ok(queryProviderSrc.includes('"v2_departures"'));
    assert.ok(followUpPageSrc.includes("refetchInterval: 30000"));
  });

  test("19. Handles modal loading delay and excludes unrelated tables", async () => {
    const loadingDoc = buildLmisDetailFixture({
      flightPanel: {
        bookingReference: "0715282907000",
        openPdfModal: true,
        pdfSpinnerLoading: true,
      },
      departedStep: { mode: "pending", valueText: "Pending" },
    });

    setTimeout(() => {
      const readyDoc = buildLmisDetailFixture({
        flightPanel: {
          bookingReference: "0715282907000",
          openPdfModal: true,
          pdfSpinnerLoading: false,
          flightNumber: "ET402",
          departureDateTime: "Mon, Jul 20, 2026 21:55",
        },
        departedStep: { mode: "pending", valueText: "Pending" },
      });
      (loadingDoc as any).body = readyDoc.body;
    }, 60);

    const scan = await waitForApplicantDepartureDetail(loadingDoc, {
      timeoutMs: 500,
      pollIntervalMs: 20,
    });
    assert.equal(scan.departure_status, "Pending");
    assert.equal(scan.ticket.ticket_status, "Ticketed");
    assert.equal(scan.ticket.flight_number, "ET402");

    const contractsDoc = {
      location: { href: "https://lmis.gov.et/contracts" },
      title: "Contracts",
      body: el("body", {}, [el("h1", {}, ["Contracts"]), el("table", {}, [])]),
    } as unknown as Document;
    assert.equal(scanPageForApplicantDeparture(contractsDoc).isApplicantDetailPage, false);
    assert.equal(
      buildDepartureExtractionPayload({ scan: scanPageForApplicantDeparture(contractsDoc) }),
      null
    );
    assert.equal(
      buildSeparatedDepartureTicketRecords({ scan: scanPageForApplicantDeparture(contractsDoc) }),
      null
    );
  });
});
