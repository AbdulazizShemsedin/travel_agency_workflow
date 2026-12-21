import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildDepartureExtractionPayload,
  scanPageForApplicantDeparture,
  waitForApplicantDepartureDetail,
  type DepartureExtractionPayload,
} from "../lmis-contracts-extension/src/lib/departureDetailScanner";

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

  return {
    location: { href: "https://demo-lmis.local/?view=detail" },
    title: "Ethiopian LMIS — Applicant Detail",
    body: el("body", {}, [
      el("aside", {}, [...asideHeader, el("dl", {}, sidebarItems)]),
      el("section", {}, [el("h2", {}, ["Process Timeline"]), ...stepperChildren]),
      centerSection,
      el("aside", { "aria-label": "Process Timeline" }, [
        el("ol", { "data-testid": "process-timeline" }, timelineItems),
      ]),
    ]),
  } as unknown as Document;
}

describe("LMIS Applicant Detail Flight Ticket & Departure Extractor", () => {
  test("1. Extracts Flight Ticket + Get Ticket modal details cleanly into concise Ticketed JSON", () => {
    const doc = buildLmisDetailFixture({
      name: "haregewoyin kefelegh asfawu",
      headerRef: "EF10573645",
      passportNo: null, // hidden in sidebar, visible inside FlightTicketsPanel!
      flightPanel: {
        bookingReference: "0715282907000",
        pnr: "JPBMK9",
        passportNo: "EQ7788990",
        openPdfModal: true,
        flightNumber: "ET402",
        departureDateTime: "Mon, Jul 20, 2026 21:55",
        arrivalDateTime: "Tue, Jul 21, 2026 01:35", // must NOT overwrite departureDateTime
      },
      departedStep: { mode: "pending", valueText: "Pending" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.equal(scan.isApplicantDetailPage, true);
    assert.equal(scan.status, "Ticketed");
    assert.equal(scan.ticket.ticket_status, "Ticketed");
    assert.equal(scan.ticket.ticket_number, "0715282907000");
    assert.equal(scan.ticket.pnr, "JPBMK9");
    assert.equal(scan.ticket.airline, null);
    assert.equal(scan.ticket.flight_number, "ET402");
    assert.equal(scan.ticket.flight_departure_date, "2026-07-20");
    assert.equal(scan.ticket.flight_departure_time, "21:55");
    assert.equal(scan.applicant.passport_number, "EQ7788990");

    const json = buildDepartureExtractionPayload({ scan });
    assert.deepEqual(json, {
      passport_no: "EQ7788990",
      labor_name: "haregewoyin kefelegh asfawu",
      labor_id: "EF10573645",
      status: "Ticketed",
      ticket_status: "Ticketed",
      ticket_number: "0715282907000",
      flight_number: "ET402",
      departure_date: "2026-07-20",
      departure_time: "21:55",
    });
    assert.equal("airline" in (json as object), false);
  });

  test("2. Extracts Airline when explicitly available and omits departure_time when date-only", () => {
    const doc = buildLmisDetailFixture({
      name: "KEDIJA AMAN ABESHA",
      headerRef: "EF13284276",
      flightPanel: {
        bookingReference: "0719988776655",
        airline: "Ethiopian Airlines",
        laborId: "EF13284276",
        passportNo: "EP8505260",
        destination: "Kuwait",
        openPdfModal: true,
        flightNumber: "ET620",
        departureDateTime: "Fri, Nov 20, 2026", // date only, no time
      },
      departedStep: { mode: "pending", valueText: "Pending" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    const json = buildDepartureExtractionPayload({ scan });
    assert.deepEqual(json, {
      passport_no: "EP8505260",
      labor_name: "KEDIJA AMAN ABESHA",
      labor_id: "EF13284276",
      status: "Ticketed",
      ticket_status: "Ticketed",
      ticket_number: "0719988776655",
      airline: "Ethiopian Airlines",
      flight_number: "ET620",
      departure_date: "2026-11-20",
    });
    assert.equal("departure_time" in (json as object), false);
  });

  test("3. When Booking Reference / Ticket Number is absent or Pending, ticket_status and status are Pending", () => {
    const doc = buildLmisDetailFixture({
      name: "TIGIST BEKELE TADESSE",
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
    assert.equal(scan.ticket.ticket_number, null);
    assert.equal(scan.ticket.ticket_status, "Pending");
    assert.equal(scan.status, "Pending");

    const json = buildDepartureExtractionPayload({ scan });
    assert.deepEqual(json, {
      passport_no: "EQ7788990",
      labor_name: "TIGIST BEKELE TADESSE",
      labor_id: "EF10573645",
      status: "Pending",
      ticket_status: "Pending",
    });
  });

  test("4. When Departed on milestone is completed, status is Departed and uses actual Departed date/time", () => {
    const doc = buildLmisDetailFixture({
      name: "TIGIST BEKELE TADESSE",
      headerRef: "EF10573645",
      passportNo: "00769798",
      createdDate: "Mon Jun 29 2026",
      flightPanel: {
        bookingReference: "0715282907000",
        openPdfModal: true,
        flightNumber: "ET402",
        departureDateTime: "Mon, Jul 20, 2026 21:55",
      },
      departedStep: { mode: "completed", valueText: "20 Jul, 22:10" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    const json = buildDepartureExtractionPayload({ scan });
    assert.deepEqual(json, {
      passport_no: "00769798",
      labor_name: "TIGIST BEKELE TADESSE",
      labor_id: "EF10573645",
      status: "Departed",
      ticket_status: "Ticketed",
      ticket_number: "0715282907000",
      flight_number: "ET402",
      departure_date: "2026-07-20",
      departure_time: "22:10",
    });
  });

  test("5. Extracts flight_number & ticket_number when QR modal is open instead of PDF modal", () => {
    const doc = buildLmisDetailFixture({
      flightPanel: {
        bookingReference: "0715282907000",
        openQrModal: true,
        flightNumber: "ET620",
        destination: "Kuwait",
      },
      departedStep: { mode: "pending", valueText: "Pending" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.equal(scan.ticket.ticket_number, "0715282907000");
    assert.equal(scan.ticket.flight_number, "ET620");
    assert.equal(scan.status, "Ticketed");
  });

  test("6. Waits for Ticket PDF Viewer 240ms loading spinner and delayed detail DOM", async () => {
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
    assert.equal(scan.ticket.flight_number, "ET402");
    assert.equal(scan.ticket.flight_departure_date, "2026-07-20");
    assert.equal(scan.ticket.flight_departure_time, "21:55");
  });

  test("7. Missing applicant IDs, unknown/ambiguous Departed statuses, and invalid dates never fabricate values", () => {
    const noIdDoc = buildLmisDetailFixture({
      passportNo: null,
      headerRef: "1654982",
      departedStep: { mode: "unknown", valueText: "Delayed" },
    });
    const noIdScan = scanPageForApplicantDeparture(noIdDoc);
    assert.equal(noIdScan.applicant.passport_number, null);
    assert.equal(noIdScan.applicant.labor_id, null);
    assert.equal(noIdScan.applicant.unclassified_reference, "1654982");
    assert.equal(noIdScan.needsAdditionalVerification, true);
    assert.equal(noIdScan.status, "Unknown");

    const invalidDtDoc = buildLmisDetailFixture({
      passportNo: "EQ7788990",
      departedStep: { mode: "completed", valueText: "2026-02-30 25:77" },
    });
    const invalidScan = scanPageForApplicantDeparture(invalidDtDoc);
    assert.equal(invalidScan.departure.departure_date, null);
    assert.equal(invalidScan.departure.departure_time, null);
    assert.equal(invalidScan.departure.date_validation_status, "invalid");
    assert.equal(invalidScan.departure.time_validation_status, "invalid");

    const ambiguousDoc = buildLmisDetailFixture({
      passportNo: "EQ7788990",
      departedStep: { mode: "ambiguous", valueText: "15 Jul, 08:45" },
    });
    assert.equal(scanPageForApplicantDeparture(ambiguousDoc).status, "Ambiguous");
  });

  test("8. Unrelated pages (Contracts Table) return null payload without matching", () => {
    const contractsTableDoc = {
      location: { href: "https://lmis.gov.et/contracts" },
      title: "Contracts",
      body: el("body", {}, [
        el("h1", {}, ["Contracts"]),
        el("table", {}, [
          el("thead", {}, [
            el("tr", {}, [el("th", {}, ["Labor Name"]), el("th", {}, ["Labor ID"]), el("th", {}, ["Passport No"])]),
          ]),
          el("tbody", {}, [
            el("tr", {}, [el("td", {}, ["EMAN AMINU"]), el("td", {}, ["EF13195427"]), el("td", {}, ["EQ1881726"])]),
          ]),
        ]),
      ]),
    } as unknown as Document;

    const scan = scanPageForApplicantDeparture(contractsTableDoc);
    assert.equal(scan.isApplicantDetailPage, false);
    assert.equal(buildDepartureExtractionPayload({ scan }), null);
  });

  test("9. Preserves leading zeros on passport_no, labor_id, and ticket_number as strings", () => {
    const doc = buildLmisDetailFixture({
      passportNo: "00769798",
      explicitLaborId: "00012345",
      flightPanel: {
        bookingReference: "0715282907000",
        openPdfModal: true,
        flightNumber: "ET402",
        departureDateTime: "Mon, Jul 20, 2026 21:55",
      },
    });
    const scan = scanPageForApplicantDeparture(doc);
    const json: DepartureExtractionPayload | null = buildDepartureExtractionPayload({ scan });
    assert.ok(json);
    assert.equal(typeof json.passport_no, "string");
    assert.equal(json.passport_no, "00769798");
    assert.equal(typeof json.labor_id, "string");
    assert.equal(json.labor_id, "00012345");
    assert.equal(typeof json.ticket_number, "string");
    assert.equal(json.ticket_number, "0715282907000");
  });

  test("10. Popup has Extract departure information + Copy JSON and sends zero backend requests", async () => {
    const extRoot = path.resolve(process.cwd(), "lmis-contracts-extension", "src");
    const popupHtml = fs.readFileSync(path.join(extRoot, "popup", "popup.html"), "utf8");
    const popupTs = fs.readFileSync(path.join(extRoot, "popup", "popup.ts"), "utf8");
    const clientTs = fs.readFileSync(path.join(extRoot, "lib", "agencyClient.ts"), "utf8");

    assert.ok(popupHtml.includes("btn-extract-departure"));
    assert.ok(popupHtml.includes("Extract departure information"));
    assert.ok(popupHtml.includes("departure-preview-card"));
    assert.ok(popupHtml.includes("btn-copy-departure-json"));
    assert.ok(popupHtml.includes("departure-json-pre"));

    const extractFnStart = popupTs.indexOf("async function handleExtractDepartureClick");
    const extractFnEnd = popupTs.indexOf("function buildCurrentContractsPackage", extractFnStart);
    assert.ok(extractFnStart > -1 && extractFnEnd > extractFnStart);
    const extractSection = popupTs.slice(extractFnStart, extractFnEnd);
    assert.ok(extractSection.includes("buildDepartureExtractionPayload"));
    assert.equal(extractSection.includes("submitLmisContractsImport"), false);
    assert.equal(extractSection.includes("submitLmisReportImport"), false);
    assert.equal(extractSection.includes("handleSaveToSystem"), false);
    assert.equal(extractSection.includes("maybeAutoSaveToSystem"), false);
    assert.equal(extractSection.includes("fetch("), false);
    assert.equal(clientTs.includes("record_ticket_details"), false);

    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      throw new Error("Departure extraction must not call fetch()");
    }) as typeof fetch;
    try {
      const doc = buildLmisDetailFixture({
        passportNo: "EQ7788990",
        flightPanel: {
          bookingReference: "0715282907000",
          openPdfModal: true,
          flightNumber: "ET402",
          departureDateTime: "Mon, Jul 20, 2026 21:55",
        },
      });
      const scan = await waitForApplicantDepartureDetail(doc, { timeoutMs: 50, pollIntervalMs: 10 });
      const payload = buildDepartureExtractionPayload({ scan });
      const serialized = JSON.stringify(payload, null, 2);
      assert.ok(serialized.includes('"ticket_status": "Ticketed"'));
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
