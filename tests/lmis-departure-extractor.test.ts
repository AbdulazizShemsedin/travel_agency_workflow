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
import { submitLmisDepartureImport } from "../lmis-contracts-extension/src/lib/agencyClient";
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

describe("LMIS Applicant Detail Flight Ticket & Departure Backend Integration", () => {
  test("1. Exact Departure Pending JSON (no Flight Ticket context)", () => {
    const doc = buildLmisDetailFixture({
      name: "SELAMAWIT BEKELE WORKU",
      headerRef: "EF14009876",
      passportNo: "EQ7788990",
      departedStep: { mode: "pending", valueText: "Pending" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.deepEqual(buildDepartureExtractionPayload({ scan }), {
      passport_no: "EQ7788990",
      labor_name: "SELAMAWIT BEKELE WORKU",
      labor_id: "EF14009876",
      status: "Pending",
    });
  });

  test("2. Exact Departed JSON uses date and time keys cleanly", () => {
    const doc = buildLmisDetailFixture({
      name: "SELAMAWIT BEKELE WORKU",
      headerRef: "EF14009876",
      passportNo: "EQ7788990",
      createdDate: "Mon Jun 29 2026",
      departedStep: { mode: "completed", valueText: "15 Jul, 08:45" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.deepEqual(buildDepartureExtractionPayload({ scan }), {
      passport_no: "EQ7788990",
      labor_name: "SELAMAWIT BEKELE WORKU",
      labor_id: "EF14009876",
      status: "Departed",
      date: "2026-07-15",
      time: "08:45",
    });
  });

  test("3. Exact Ticketed JSON from Flight Ticket + Get Ticket modal", () => {
    const doc = buildLmisDetailFixture({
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
        arrivalDateTime: "Tue, Jul 21, 2026 01:35",
      },
      departedStep: { mode: "pending", valueText: "Pending" },
    });

    const scan = scanPageForApplicantDeparture(doc);
    assert.deepEqual(buildDepartureExtractionPayload({ scan }), {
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

  test("4. Exact Pending Ticket JSON when Flight Ticket panel has no ticket number", () => {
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
    assert.deepEqual(buildDepartureExtractionPayload({ scan }), {
      passport_no: "EQ7788990",
      labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
      labor_id: "EF10573645",
      status: "Pending",
      ticket_status: "Pending",
    });
  });

  test("5. submitLmisDepartureImport posts exact payload to placement.write?op=import_departure_report and resolves hidden passport safely", async () => {
    const originalFetch = globalThis.fetch;
    const sentRequests: Array<{ url: string; body: any }> = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      sentRequests.push({ url: urlStr, body: parsedBody });

      if (urlStr.includes("op=list_lmis_checks")) {
        return new Response(
          JSON.stringify({
            message: {
              rows: [
                {
                  applicant: "APP-00045",
                  full_name: "HAREGEWOYIN KEFELEGH ASFAWU",
                  labor_id: "EF10573645",
                  passport_number: "EQ7788990",
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (urlStr.includes("op=import_departure_report")) {
        return new Response(
          JSON.stringify({
            message: {
              ok: true,
              applicant: "APP-00045",
              placement: "PLM-00045",
              status: parsedBody.status,
              ticket_status: parsedBody.ticket_status || null,
              ticket_number: parsedBody.ticket_number || null,
              flight_number: parsedBody.flight_number || null,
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
      // A. With explicit passport_no, sends directly without lookup
      const ticketRes = await submitLmisDepartureImport({
        session,
        payload: {
          passport_no: "EQ7788990",
          labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
          labor_id: "EF10573645",
          status: "Ticketed",
          ticket_status: "Ticketed",
          ticket_number: "0715282907000",
          flight_number: "ET402",
          departure_date: "2026-07-20",
          departure_time: "21:55",
        },
      });
      assert.equal(ticketRes.ok, true);
      assert.equal(sentRequests.length, 1);
      assert.equal(
        sentRequests[0].url,
        "https://travel-agency-workflow-c9cp.vercel.app/api/method/agency_tracking.api.placement.write?op=import_departure_report"
      );
      assert.deepEqual(sentRequests[0].body, {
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

      // B. With hidden passport_no on LMIS, resolves passport_no by Labor ID before calling import_departure_report
      sentRequests.length = 0;
      const depRes = await submitLmisDepartureImport({
        session,
        payload: {
          labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
          labor_id: "EF10573645",
          status: "Departed",
          date: "2026-07-20",
          time: "22:10",
        },
      });
      assert.equal(depRes.ok, true);
      const importReq = sentRequests.find((r) => r.url.includes("op=import_departure_report"));
      assert.ok(importReq);
      assert.deepEqual(importReq.body, {
        passport_no: "EQ7788990",
        labor_name: "HAREGEWOYIN KEFELEGH ASFAWU",
        labor_id: "EF10573645",
        status: "Departed",
        date: "2026-07-20",
        time: "22:10",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("6. Frontend operational.ts maps backend-saved ticket & departure fields and auto-refreshes", async () => {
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
            status: "CV Generated",
            applicant_state: "CV Generated",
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
                departure_date: "2026-07-20",
                departure_time: "21:55",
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
      assert.equal(rows[0].departureStatus, "Ticketed");
      assert.equal(rows[0].ticketNumber, "0715282907000");
      assert.equal(rows[0].flightNumber, "ET402");
      assert.equal(rows[0].flightDate, "2026-07-20");
      assert.equal(rows[0].flightTime, "21:55");
    } finally {
      globalThis.fetch = originalFetch;
    }

    // Verify automatic frontend sync wiring (extension event invalidation + 30s background polling + detail Flight Number display)
    const queryProviderSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/providers/QueryProvider.tsx"),
      "utf8"
    );
    const followUpPageSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/applicants/[id]/follow-up/page.tsx"),
      "utf8"
    );
    const roleWsSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/operational/RoleWorkspaceContainer.tsx"),
      "utf8"
    );
    const popupTsSrc = fs.readFileSync(
      path.join(process.cwd(), "lmis-contracts-extension/src/popup/popup.ts"),
      "utf8"
    );

    assert.ok(queryProviderSrc.includes('"operations_dashboard_snapshot"'));
    assert.ok(queryProviderSrc.includes('"v2_departures"'));
    assert.ok(followUpPageSrc.includes("refetchInterval: 30000"));
    assert.ok(roleWsSrc.includes("refetchInterval: 30000"));
    assert.ok(popupTsSrc.includes("submitLmisDepartureImport"));
    assert.ok(popupTsSrc.includes("notifyOpenAgencyTabsOfImport"));
  });

  test("7. Extracts QR / spinner delay and ignores unrelated pages without false positives", async () => {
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
    assert.equal(scan.status, "Ticketed");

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
  });
});
