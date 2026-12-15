/**
 * Mode B: Semantic Individual Applicant Detail Page Detector & Minimal Extractor.
 *
 * Strictly self-contained inside `scanPageForApplicantDetail` so Chrome can inject
 * `func.toString()` directly via `chrome.scripting.executeScript` without missing closures.
 */

export type IssuedMilestoneState = "completed" | "pending" | "unknown";

export interface ApplicantDetailExtractedFields {
  fullName: string;
  laborId: string;
  passportNumber: string;
  jobPosition: string;
  unclassifiedReference: string;
}

export interface ApplicantDetailScanResult {
  isApplicantDetailPage: boolean;
  confidence: "high" | "low" | "none";
  confidenceReasons: string[];
  pageUrl: string;
  pageTitle: string;
  sourceMode: "applicant_detail";
  issuedMilestoneState: IssuedMilestoneState;
  issuedDate: string;
  issuedEvidenceReasons: string[];
  applicant: ApplicantDetailExtractedFields;
  needsAdditionalVerification: boolean;
  warnings: string[];
}

export function scanPageForApplicantDetail(rootDoc?: Document): ApplicantDetailScanResult {
  const doc = rootDoc || document;

  const cleanText = (v: string | null | undefined): string =>
    String(v ?? "")
      .replace(/\s+/g, " ")
      .trim();

  const pageUrl = doc.location?.href || "";
  const pageTitle = cleanText(doc.title);

  const emptyResult = (
    reasons: string[] = ["Page does not match an LMIS Applicant Detail view."]
  ): ApplicantDetailScanResult => ({
    isApplicantDetailPage: false,
    confidence: "none",
    confidenceReasons: reasons,
    pageUrl,
    pageTitle,
    sourceMode: "applicant_detail",
    issuedMilestoneState: "unknown",
    issuedDate: "",
    issuedEvidenceReasons: [],
    applicant: {
      fullName: "",
      laborId: "",
      passportNumber: "",
      jobPosition: "",
      unclassifiedReference: "",
    },
    needsAdditionalVerification: true,
    warnings: [],
  });

  const bodyEl = doc.body || doc.documentElement;
  if (!bodyEl) return emptyResult();

  const fullPageText = cleanText(bodyEl.textContent);
  const fullPageLower = fullPageText.toLowerCase();

  // 1. Verify structural applicant-detail signals before touching fields or milestones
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
    "contract information",
    "emergency contact",
    "documents",
    "payment",
  ];

  const foundTimelineMarkers = TIMELINE_MARKERS.filter((m) => fullPageLower.includes(m));
  const foundContextMarkers = DETAIL_CONTEXT_MARKERS.filter((m) => fullPageLower.includes(m));
  const hasIssuedHeading = /\bissued\s+on\b/i.test(fullPageText);

  if (!hasIssuedHeading || foundTimelineMarkers.length < 2 || foundContextMarkers.length < 2) {
    return emptyResult([
      `Found ${foundTimelineMarkers.length} timeline marker(s) and ${foundContextMarkers.length} detail context section(s).`,
    ]);
  }

  // 2. Locate exact `Issued on` milestone container without confusing other milestones
  const OTHER_MILESTONE_PATTERNS = [
    /\bsubmitted\s+on\b/i,
    /\bpayment\s+verified\s+on\b/i,
    /\bchecked\s+on\b/i,
    /\bverified\s+on\b/i,
    /\bdeparted\s+on\b/i,
    /\bflight\s+ticket\b/i,
  ];

  const allNodes = Array.from(bodyEl.querySelectorAll("*"));
  const candidateStepNodes: Element[] = [];

  for (const el of allNodes) {
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "html" || tag === "body") continue;
    const text = cleanText(el.textContent);
    if (!/\bissued\s+on\b/i.test(text)) continue;
    if (text.length > 180) continue;

    // Exclude containers that wrap sibling milestones (we want the single `Issued on` step node)
    const wrapsSiblingMilestone = OTHER_MILESTONE_PATTERNS.some((re) => re.test(text));
    if (wrapsSiblingMilestone) continue;

    candidateStepNodes.push(el);
  }

  // Keep minimal step container nodes (ancestors within the step that don't wrap other milestones)
  // Prefer structured step items (`li`, `[data-milestone]`, `[role='listitem']`) or the highest non-milestone wrapper
  const topStepContainers = candidateStepNodes.filter((el) => {
    const p = el.parentElement;
    return !p || !candidateStepNodes.includes(p);
  });

  const extractDateString = (text: string): string => {
    const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (iso) return iso[1];
    const slash = text.match(/\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/);
    if (slash) return slash[1];
    const namedMonth = text.match(
      /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}\b/i
    );
    if (namedMonth) return namedMonth[0];
    const dayFirst = text.match(
      /\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\b/i
    );
    if (dayFirst) return dayFirst[0];
    return "";
  };

  const inspectIssuedNode = (
    node: Element
  ): { state: IssuedMilestoneState; date: string; reasons: string[] } => {
    const stepText = cleanText(node.textContent);
    const afterIssuedText = stepText.replace(/^.*?\bissued\s+on\b[:\s-]*/i, "").trim();
    const date = extractDateString(afterIssuedText) || extractDateString(stepText);
    const reasons: string[] = [];

    const ownAndChildElements = [node, ...Array.from(node.querySelectorAll("*"))];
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

    const hasPendingText =
      /\b(pending|not\s+yet|not\s+issued|awaiting|in\s+progress|incomplete|upcoming)\b/i.test(
        stepText
      );
    const hasPendingSemantics =
      /\b(pending|inactive|incomplete|disabled|not-reached|gray|grey|slate)\b/.test(attrBlob) ||
      ownAndChildElements.some(
        (el) =>
          el.getAttribute("data-status") === "pending" ||
          el.getAttribute("data-state") === "pending" ||
          el.getAttribute("aria-disabled") === "true" ||
          el.getAttribute("data-completed") === "false"
      );

    const hasCompletedStatusAttr = ownAndChildElements.some((el) => {
      const ds = (el.getAttribute("data-status") || el.getAttribute("data-state") || "").toLowerCase();
      const ms = (el.getAttribute("data-milestone-status") || "").toLowerCase();
      return (
        ds === "completed" ||
        ds === "complete" ||
        ds === "done" ||
        ms === "completed" ||
        ms === "complete" ||
        el.getAttribute("data-completed") === "true" ||
        el.getAttribute("aria-checked") === "true"
      );
    });

    const hasCompletedClass =
      /\b(completed|complete|done|is-completed|milestone-complete|checked|verified|emerald|bg-emerald|text-emerald|bg-green|text-green)\b/.test(
        attrBlob
      );

    const hasCheckIcon = ownAndChildElements.some((el) => {
      if (el.tagName.toLowerCase() !== "svg") return false;
      const svgAria = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("class") || ""} ${
        el.getAttribute("data-icon") || ""
      }`.toLowerCase();
      if (/\b(check|tick|done|completed)\b/.test(svgAria)) return true;
      const paths = Array.from(el.querySelectorAll("path, polyline"));
      return paths.some((p) => {
        const d = (p.getAttribute("d") || "").toLowerCase();
        return d.includes("5 13l4 4") || d.includes("20 6 9 17") || p.tagName.toLowerCase() === "polyline";
      });
    });

    let hasGreenComputedStyle = false;
    if (typeof globalThis.getComputedStyle === "function") {
      try {
        for (const el of ownAndChildElements.slice(0, 8)) {
          const cs = globalThis.getComputedStyle(el);
          for (const prop of [cs?.color, cs?.backgroundColor, cs?.borderColor]) {
            const m = String(prop || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            if (m) {
              const r = Number(m[1]);
              const g = Number(m[2]);
              const b = Number(m[3]);
              if (g > r + 20 && g >= b) {
                hasGreenComputedStyle = true;
              }
            }
          }
        }
      } catch {
        // Ignore computed style issues in detached frames
      }
    }

    const explicitCompletedText = /\b(completed|done|issued\s+on\s*[:-]?\s*\S*\d)\b/i.test(stepText);
    const hasPositiveSemantic =
      hasCompletedStatusAttr || hasCompletedClass || hasCheckIcon || hasGreenComputedStyle;
    const hasContradiction =
      (hasPendingText || hasPendingSemantics) && (hasCompletedStatusAttr || hasCheckIcon || Boolean(date));

    if (hasPendingText) reasons.push("Pending status label found on Issued milestone.");
    if (hasPendingSemantics) reasons.push("Inactive/pending milestone indicator found.");
    if (date) reasons.push(`Issued milestone date detected (${date}).`);
    if (hasCompletedStatusAttr) reasons.push("Completed milestone status attribute verified.");
    if (hasCheckIcon) reasons.push("Completion checkmark icon present on Issued milestone.");
    if (hasCompletedClass || hasGreenComputedStyle) {
      reasons.push("Completed visual styling matches milestone state.");
    }

    if (hasContradiction) {
      reasons.push("Conflicting completion and pending signals on Issued milestone.");
      return { state: "unknown", date, reasons };
    }

    // Completed requires explicit completion evidence + non-pending state (never just color alone or bare 'Issued on' text)
    if (
      !hasPendingText &&
      !hasPendingSemantics &&
      ((Boolean(date) && (hasPositiveSemantic || explicitCompletedText)) ||
        (hasCompletedStatusAttr && (hasCompletedClass || hasCheckIcon || Boolean(date))))
    ) {
      return { state: "completed", date, reasons };
    }

    if (hasPendingText || hasPendingSemantics) {
      return { state: "pending", date: "", reasons };
    }

    reasons.push("Issued milestone state could not be confirmed from available DOM evidence.");
    return { state: "unknown", date, reasons };
  };

  let issuedMilestoneState: IssuedMilestoneState = "unknown";
  let issuedDate = "";
  let issuedEvidenceReasons: string[] = [];

  if (topStepContainers.length === 1) {
    const inspected = inspectIssuedNode(topStepContainers[0]);
    issuedMilestoneState = inspected.state;
    issuedDate = inspected.date;
    issuedEvidenceReasons = inspected.reasons;
  } else if (topStepContainers.length > 1) {
    const outcomes = topStepContainers.map((n) => inspectIssuedNode(n));
    const distinctStates = new Set(outcomes.map((o) => o.state));
    if (distinctStates.size === 1 && !distinctStates.has("unknown")) {
      issuedMilestoneState = outcomes[0].state;
      issuedDate = outcomes.find((o) => o.date)?.date || "";
      issuedEvidenceReasons = outcomes[0].reasons;
    } else {
      issuedMilestoneState = "unknown";
      issuedEvidenceReasons = [
        "Multiple conflicting 'Issued on' timeline elements found on page.",
      ];
    }
  } else {
    issuedEvidenceReasons = ["No isolated 'Issued on' timeline node was detected."];
  }

  // 3. Extract ONLY minimal identification fields; never touch personal/medical/contact data
  const FORBIDDEN_FIELD_LABEL =
    /\b(phone|mobile|tel|gender|sex|age|date\s+of\s+birth|dob|birth|marital|medical|health|emergency|created|sponsor)\b/i;

  const isSectionHeading = (text: string): boolean => {
    const norm = text.toLowerCase();
    return [
      "process timeline",
      "employment contract",
      "contract",
      "flight ticket",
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

  // Scan explicit data-field attributes first (except forbidden fields)
  for (const el of allNodes) {
    const df = el.getAttribute("data-field") || el.getAttribute("data-label") || "";
    if (!df || FORBIDDEN_FIELD_LABEL.test(df)) continue;
    const val = cleanText(el.textContent);
    if (val && val.length <= 120) {
      labelValuePairs.push({ label: cleanText(df.replace(/[_-]+/g, " ")), value: val });
    }
  }

  // Scan label/value rows (dt/dd, th/td, 2-child rows, "Label: Value" text lines)
  for (const el of Array.from(bodyEl.querySelectorAll("dt"))) {
    const dd = el.nextElementSibling;
    if (dd && dd.tagName.toLowerCase() === "dd") {
      const lbl = cleanText(el.textContent);
      const val = cleanText(dd.textContent);
      if (lbl && val && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
        labelValuePairs.push({ label: lbl, value: val });
      }
    }
  }

  for (const tr of Array.from(bodyEl.querySelectorAll("tr"))) {
    const cells = Array.from(tr.querySelectorAll("th, td"));
    if (cells.length === 2) {
      const lbl = cleanText(cells[0].textContent);
      const val = cleanText(cells[1].textContent);
      if (lbl && val && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
        labelValuePairs.push({ label: lbl, value: val });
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
      const colonMatch = txt.match(/^([A-Za-z][A-Za-z0-9\s/_-]{1,35}):\s*(.+)$/);
      if (colonMatch) {
        const lbl = cleanText(colonMatch[1]);
        const val = cleanText(colonMatch[2]);
        if (lbl && val && val.length <= 100 && !FORBIDDEN_FIELD_LABEL.test(lbl)) {
          labelValuePairs.push({ label: lbl, value: val });
        }
      }
    }
  }

  const pickLabeled = (pattern: RegExp): string => {
    for (const pair of labelValuePairs) {
      const cleanLabel = pair.label.replace(/:$/, "").trim();
      if (pattern.test(cleanLabel) && pair.value && pair.value.toLowerCase() !== cleanLabel.toLowerCase()) {
        return pair.value;
      }
    }
    return "";
  };

  let fullName = pickLabeled(/^(?:full\s*name|applicant\s*name|worker\s*name|labor\s*name|name)$/i);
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

  // Verified Labor ID ONLY when explicitly labeled Labor ID / Labour ID
  const laborId = pickLabeled(/^(?:labou?r\s*id|labou?r\s*ref(?:erence)?|labou?r\s*no\.?)$/i);

  // Passport Number ONLY if clearly visible & explicitly labeled on the current view
  const passportNumber = pickLabeled(/^(?:passport(?:\s*(?:no\.?|number|id))?)$/i);

  const jobPosition = pickLabeled(/^(?:job\s*position|occupation|position|job\s*title)$/i);

  // Identifier displayed beneath applicant's name — keep unclassified unless clearly labeled Labor ID
  let unclassifiedReference = "";
  const explicitRef = pickLabeled(/^(?:reference|ref(?:\s*no\.?)?|applicant\s*(?:id|no\.?|code)|code|id)$/i);
  if (explicitRef && explicitRef !== laborId && explicitRef !== passportNumber) {
    unclassifiedReference = explicitRef;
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
      unclassifiedReference = sibText;
    }
  }

  const warnings: string[] = [];
  if (issuedMilestoneState === "pending") {
    warnings.push("The applicant's Issued status is not yet confirmed.");
  } else if (issuedMilestoneState === "unknown") {
    warnings.push("Issued milestone status could not be confirmed reliably on this page.");
  }

  const needsAdditionalVerification = !passportNumber && !laborId;
  if (needsAdditionalVerification) {
    warnings.push(
      "Some applicant identification information is missing. Additional verification is required."
    );
  } else if (!passportNumber && laborId) {
    warnings.push(
      "Passport number is not shown on this view; matching depends on verified Labor ID."
    );
  }
  if (unclassifiedReference && !laborId) {
    warnings.push(
      `Profile reference '${unclassifiedReference}' is unlabeled and was kept separate from Labor ID.`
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
    issuedMilestoneState,
    issuedDate,
    issuedEvidenceReasons,
    applicant: {
      fullName,
      laborId,
      passportNumber,
      jobPosition,
      unclassifiedReference,
    },
    needsAdditionalVerification,
    warnings,
  };
}
