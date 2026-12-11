// src/lib/validator.ts
function validateSelectedApplicant(input) {
  if (!input || typeof input !== "object") {
    return { valid: false, error: "Invalid payload: applicant must be a non-null object." };
  }
  const obj = input;
  if (typeof obj.applicantId !== "string" || !obj.applicantId.trim()) {
    return { valid: false, error: "Missing or invalid required field 'applicantId'." };
  }
  if (typeof obj.fullName !== "string" || !obj.fullName.trim()) {
    return { valid: false, error: "Missing or invalid required field 'fullName'." };
  }
  const sanitized = {
    applicantId: obj.applicantId.trim(),
    fullName: obj.fullName.trim(),
    firstName: typeof obj.firstName === "string" ? obj.firstName.trim() : void 0,
    middleName: typeof obj.middleName === "string" ? obj.middleName.trim() : void 0,
    lastName: typeof obj.lastName === "string" ? obj.lastName.trim() : void 0,
    passportNumber: typeof obj.passportNumber === "string" ? obj.passportNumber.trim() : void 0,
    passportExpiry: typeof obj.passportExpiry === "string" ? obj.passportExpiry.trim() : void 0,
    passportIssueDate: typeof obj.passportIssueDate === "string" ? obj.passportIssueDate.trim() : void 0,
    placeOfIssue: typeof obj.placeOfIssue === "string" ? obj.placeOfIssue.trim() : void 0,
    nationalId: typeof obj.nationalId === "string" ? obj.nationalId.trim() : void 0,
    labourId: typeof obj.labourId === "string" ? obj.labourId.trim() : void 0,
    destinationCountry: typeof obj.destinationCountry === "string" ? obj.destinationCountry.trim() : void 0,
    applicantState: typeof obj.applicantState === "string" ? obj.applicantState.trim() : void 0,
    applicantType: typeof obj.applicantType === "string" ? obj.applicantType.trim() : void 0,
    jobApplied: typeof obj.jobApplied === "string" ? obj.jobApplied.trim() : void 0,
    visaType: typeof obj.visaType === "string" ? obj.visaType.trim() : void 0,
    gender: typeof obj.gender === "string" ? obj.gender.trim() : void 0,
    dateOfBirth: typeof obj.dateOfBirth === "string" ? obj.dateOfBirth.trim() : void 0,
    age: typeof obj.age === "number" || typeof obj.age === "string" ? obj.age : void 0,
    religion: typeof obj.religion === "string" ? obj.religion.trim() : void 0,
    placeOfBirth: typeof obj.placeOfBirth === "string" ? obj.placeOfBirth.trim() : void 0,
    leavingTown: typeof obj.leavingTown === "string" ? obj.leavingTown.trim() : void 0,
    maritalStatus: typeof obj.maritalStatus === "string" ? obj.maritalStatus.trim() : void 0,
    nationality: typeof obj.nationality === "string" ? obj.nationality.trim() : void 0,
    email: typeof obj.email === "string" ? obj.email.trim() : void 0,
    phone: typeof obj.phone === "string" ? obj.phone.trim() : void 0,
    alternatePhone: typeof obj.alternatePhone === "string" ? obj.alternatePhone.trim() : void 0,
    city: typeof obj.city === "string" ? obj.city.trim() : void 0,
    country: typeof obj.country === "string" ? obj.country.trim() : void 0,
    addressLine1: typeof obj.addressLine1 === "string" ? obj.addressLine1.trim() : void 0,
    medicalStatus: typeof obj.medicalStatus === "string" ? obj.medicalStatus.trim() : void 0,
    photoUrl: typeof obj.photoUrl === "string" ? obj.photoUrl.trim() : void 0,
    monthlySalary: typeof obj.monthlySalary === "number" || typeof obj.monthlySalary === "string" ? obj.monthlySalary : void 0,
    salaryCurrency: typeof obj.salaryCurrency === "string" ? obj.salaryCurrency.trim() : void 0,
    contractPeriod: typeof obj.contractPeriod === "string" ? obj.contractPeriod.trim() : void 0,
    sponsorName: typeof obj.sponsorName === "string" ? obj.sponsorName.trim() : void 0,
    sponsorId: typeof obj.sponsorId === "string" ? obj.sponsorId.trim() : void 0,
    sponsorPhone: typeof obj.sponsorPhone === "string" ? obj.sponsorPhone.trim() : void 0,
    visaNumber: typeof obj.visaNumber === "string" ? obj.visaNumber.trim() : void 0,
    contractNumber: typeof obj.contractNumber === "string" ? obj.contractNumber.trim() : void 0,
    contractorName: typeof obj.contractorName === "string" ? obj.contractorName.trim() : void 0,
    motherName: typeof obj.motherName === "string" ? obj.motherName.trim() : void 0,
    injazNumber: typeof obj.injazNumber === "string" ? obj.injazNumber.trim() : void 0,
    mission: typeof obj.mission === "string" ? obj.mission.trim() : void 0,
    educationLevel: typeof obj.educationLevel === "string" ? obj.educationLevel.trim() : void 0,
    selectedAt: typeof obj.selectedAt === "string" && obj.selectedAt.trim() ? obj.selectedAt.trim() : (/* @__PURE__ */ new Date()).toISOString()
  };
  return { valid: true, applicant: sanitized };
}

// src/lib/storage.ts
var STORAGE_KEY_SELECTED_APPLICANT = "travel_agency_selected_applicant";
var STORAGE_KEY_LAST_UPDATED = "travel_agency_last_updated";
async function getSelectedApplicant() {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get([STORAGE_KEY_SELECTED_APPLICANT], (result) => {
      if (chrome.runtime.lastError) {
        return reject(new Error(chrome.runtime.lastError.message));
      }
      const stored = result[STORAGE_KEY_SELECTED_APPLICANT];
      if (!stored) {
        return resolve(null);
      }
      const validation = validateSelectedApplicant(stored);
      if (validation.valid && validation.applicant) {
        resolve(validation.applicant);
      } else {
        chrome.storage.local.remove([STORAGE_KEY_SELECTED_APPLICANT]);
        resolve(null);
      }
    });
  });
}
async function clearSelectedApplicant() {
  return new Promise((resolve, reject) => {
    chrome.storage.local.remove([STORAGE_KEY_SELECTED_APPLICANT, STORAGE_KEY_LAST_UPDATED], () => {
      if (chrome.runtime.lastError) {
        return reject(new Error(chrome.runtime.lastError.message));
      }
      try {
        if (chrome.action) {
          chrome.action.setBadgeText({ text: "" });
        }
      } catch {
      }
      resolve();
    });
  });
}
function onSelectedApplicantChange(callback) {
  const listener = (changes, areaName) => {
    if (areaName === "local" && STORAGE_KEY_SELECTED_APPLICANT in changes) {
      const newVal = changes[STORAGE_KEY_SELECTED_APPLICANT].newValue;
      if (!newVal) {
        callback(null);
      } else {
        const val = validateSelectedApplicant(newVal);
        callback(val.valid && val.applicant ? val.applicant : null);
      }
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => {
    chrome.storage.onChanged.removeListener(listener);
  };
}

// src/lib/autofillEngine.ts
function executeAutofill(applicant) {
  if (!applicant) {
    return {
      success: false,
      filledCount: 0,
      fieldsFilled: [],
      message: "No candidate profile loaded in memory."
    };
  }
  const firstName = (applicant.firstName || (applicant.fullName ? applicant.fullName.split(" ")[0] : "")).trim();
  const middleName = (applicant.middleName || (applicant.fullName ? applicant.fullName.split(" ")[1] : "")).trim();
  const rawLastName = (applicant.lastName || (applicant.fullName ? applicant.fullName.split(" ").slice(1).join(" ") : "")).trim();
  let lastName = rawLastName;
  if (!lastName && middleName) {
    lastName = middleName;
  } else if (middleName && rawLastName && !rawLastName.includes(middleName)) {
    lastName = `${middleName} ${rawLastName}`.trim();
  }
  const fullName = (applicant.fullName || `${firstName} ${lastName}`).trim();
  const passportNumber = (applicant.passportNumber || "").trim().toUpperCase();
  const passportIssueDate = (applicant.passportIssueDate || "").trim();
  const passportExpiry = (applicant.passportExpiry || "").trim();
  const placeOfIssue = (applicant.placeOfIssue || applicant.city || "Addis Ababa").trim();
  const dateOfBirth = (applicant.dateOfBirth || "").trim();
  const age = applicant.age ? String(applicant.age).trim() : "25";
  const gender = (applicant.gender || "Female").trim();
  const nationality = (applicant.nationality || applicant.country || "Ethiopia").trim();
  const maritalStatus = (applicant.maritalStatus || "Single").trim();
  const religion = (applicant.religion || "Muslim").trim();
  const originCountry = (applicant.country || "Ethiopia").trim();
  const originCity = (applicant.city || applicant.placeOfBirth || "Addis Ababa").trim();
  const destinationCountry = (applicant.destinationCountry || "Saudi Arabia").trim();
  const visaType = (applicant.visaType || "Work").trim();
  const jobApplied = (applicant.jobApplied || "Housemaid").trim();
  const rawPhone = (applicant.phone || applicant.alternatePhone || "0911223344").replace(/[^\d+]/g, "");
  const phone = rawPhone || "0911223344";
  const nationalId = (applicant.nationalId || applicant.labourId || "").trim();
  const cleanFirst = firstName.toLowerCase().replace(/[^a-z0-9]/g, "") || "candidate";
  const cleanPass = passportNumber.toLowerCase().replace(/[^a-z0-9]/g, "") || "app";
  const email = applicant.email && applicant.email.includes("@") ? applicant.email.trim() : `${cleanFirst}.${cleanPass}@gmail.com`;
  const sponsorName = (applicant.sponsorName || applicant.contractorName || "").trim();
  const sponsorId = (applicant.sponsorId || "").trim();
  const sponsorPhone = (applicant.sponsorPhone || "").trim();
  const visaNumber = (applicant.visaNumber || "").trim();
  const contractNumber = (applicant.contractNumber || "").trim();
  const address = (applicant.addressLine1 || originCity || "Addis Ababa, Ethiopia").trim();
  const motherName = (applicant.motherName || "Ayesha Mohammed").trim();
  const injazNumber = (applicant.injazNumber || `E${passportNumber.replace(/\D/g, "") || "4982104"}`).trim();
  const mission = (applicant.mission || "Addis Ababa").trim();
  const educationLevel = (applicant.educationLevel || "Primary School").trim();
  function getElementDescriptor(el) {
    const directParts = [];
    const contextParts = [];
    if (el.id) directParts.push(el.id);
    const name = el.getAttribute("name");
    if (name) directParts.push(name);
    const placeholder = el.getAttribute("placeholder");
    if (placeholder) directParts.push(placeholder);
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) directParts.push(ariaLabel);
    const title = el.getAttribute("title");
    if (title) directParts.push(title);
    const dataField = el.getAttribute("data-field") || el.getAttribute("data-name");
    if (dataField) directParts.push(dataField);
    if (el.id) {
      try {
        const labelEl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (labelEl && labelEl.textContent) directParts.push(labelEl.textContent);
      } catch {
      }
    }
    const parentLabel = el.closest("label");
    if (parentLabel && parentLabel.textContent) {
      directParts.push(parentLabel.textContent);
    }
    const prev = el.previousElementSibling;
    if (prev && ["LABEL", "SPAN", "P", "H4", "H5", "H6", "DIV"].includes(prev.tagName) && prev.textContent) {
      directParts.push(prev.textContent);
    }
    const colContainer = el.closest(
      ".form-group, .form-field, .col, [class*='col-'], .field, .input-group, .v-input, .el-form-item, td"
    );
    if (colContainer && colContainer !== document.body) {
      const heading = colContainer.querySelector("label, .label, span.title, h5, h6, .control-label, p.field-title");
      if (heading && heading !== el && !heading.contains(el) && heading.textContent) {
        contextParts.push(heading.textContent);
      }
    }
    const clean = (arr) => arr.join(" ").replace(/[\u2116\u2117]/g, "no").replace(/[^\w\s@.\u0600-\u06FF-]/gi, " ").toLowerCase().replace(/\s+/g, " ").trim();
    const direct = clean(directParts);
    const context = clean(contextParts);
    const all = `${direct} ${context}`.trim();
    return { direct, context, all };
  }
  const RULES = [
    // 1. Confirm Passport Number (Must have 'confirm' or 're-enter' + 'pass')
    {
      fieldName: "Confirm Passport \u2116",
      targetValue: passportNumber,
      calculateScore: (d) => {
        const hasConfirm = /confirm|re[_\s-]?enter|verify|repeat/i.test(d.all);
        const hasPass = /pass|doc/i.test(d.all);
        if (hasConfirm && hasPass) return 200;
        if (hasConfirm) return 120;
        return 0;
      }
    },
    // 2. Passport Issue Place
    {
      fieldName: "Passport Issue Place",
      targetValue: placeOfIssue,
      calculateScore: (d) => {
        const hasIssue = /issue|issued/i.test(d.all);
        const hasPlace = /place|city|authority|location|where/i.test(d.all);
        const isDate = /date|expiry|expir/i.test(d.all);
        if (hasIssue && hasPlace && !isDate) return 190;
        if (/place[_\s-]?of[_\s-]?issue|issue[_\s-]?place/i.test(d.all)) return 190;
        return 0;
      }
    },
    // 3. Passport Issue Date
    {
      fieldName: "Passport Issue Date",
      targetValue: passportIssueDate,
      isDate: true,
      calculateScore: (d) => {
        const hasIssue = /issue|issued/i.test(d.all);
        const hasDate = /date|day/i.test(d.all);
        const hasExpiry = /expir|valid/i.test(d.all);
        const hasPlace = /place|city/i.test(d.all);
        if (hasIssue && (hasDate || /passport/i.test(d.all)) && !hasExpiry && !hasPlace) return 185;
        if (/issue[_\s-]?date|passport[_\s-]?issue/i.test(d.all) && !hasExpiry) return 185;
        return 0;
      }
    },
    // 4. Passport Expiry Date
    {
      fieldName: "Passport Expiry Date",
      targetValue: passportExpiry,
      isDate: true,
      calculateScore: (d) => {
        const hasExpiry = /expir|expiration|valid[_\s-]?until|valid[_\s-]?to/i.test(d.all);
        const hasIssue = /issue/i.test(d.all);
        if (hasExpiry && !hasIssue) return 185;
        return 0;
      }
    },
    // 5. Passport Number (Standard)
    {
      fieldName: "Passport Number",
      targetValue: passportNumber,
      calculateScore: (d) => {
        const isConfirm = /confirm|re[_\s-]?enter|verify/i.test(d.all);
        const isIssue = /issue|issued|place/i.test(d.all);
        const isExpiry = /expir|valid/i.test(d.all);
        if (isConfirm || isIssue || isExpiry) return 0;
        if (/passport[_\s-]?no|passport[_\s-]?number|enter[_\s-]?passport/i.test(d.all)) return 170;
        if (/passport/i.test(d.direct)) return 150;
        if (/passport/i.test(d.all)) return 130;
        return 0;
      }
    },
    // 6. Country Traveling To (Destination)
    {
      fieldName: "Country Traveling To",
      targetValue: destinationCountry,
      isSelect: true,
      calculateScore: (d) => {
        const hasTravel = /travel|travelling|traveling|destination|target|visiting/i.test(d.all);
        const hasCountry = /country/i.test(d.all);
        if (hasTravel && hasCountry) return 180;
        if (/travel[_\s-]?to|travelling[_\s-]?to|destination[_\s-]?country/i.test(d.all)) return 180;
        if (hasTravel) return 140;
        return 0;
      }
    },
    // 7. Appointment Location Country (Origin)
    {
      fieldName: "Appointment Country",
      targetValue: originCountry,
      isSelect: true,
      calculateScore: (d) => {
        const isTravelTo = /travel|travelling|traveling|destination|target/i.test(d.all);
        const isCity = /city|town/i.test(d.all);
        if (isTravelTo || isCity) return 0;
        if (/appointment[_\s-]?country|origin[_\s-]?country|select[_\s-]?country/i.test(d.all)) return 160;
        if (/^country$|country/i.test(d.direct)) return 140;
        if (/country/i.test(d.all)) return 110;
        return 0;
      }
    },
    // 8. Appointment Location City
    {
      fieldName: "Appointment City",
      targetValue: originCity,
      isSelect: true,
      calculateScore: (d) => {
        const isBirth = /birth|pob/i.test(d.all);
        const isIssue = /issue/i.test(d.all);
        if (isBirth || isIssue) return 0;
        if (/appointment[_\s-]?city|location[_\s-]?city|select[_\s-]?city/i.test(d.all)) return 160;
        if (/^city$|city/i.test(d.direct)) return 140;
        if (/city/i.test(d.all)) return 110;
        return 0;
      }
    },
    // 9. First Name
    {
      fieldName: "First Name",
      targetValue: firstName,
      calculateScore: (d) => {
        const hasFirst = /first|given|fname|forename/i.test(d.all);
        const hasLast = /last|sur|family|father/i.test(d.all);
        const hasFull = /full/i.test(d.all);
        const hasPass = /passport|father|sponsor/i.test(d.all);
        if (hasFirst && !hasLast && !hasPass) return 175;
        if (/^first[_\s-]?name$|^first$/i.test(d.direct)) return 175;
        return 0;
      }
    },
    // 10. Last Name / Family Name
    {
      fieldName: "Last Name",
      targetValue: lastName,
      calculateScore: (d) => {
        const hasLast = /last|sur|family|father|grandfather|lname/i.test(d.all);
        const hasFirst = /first|given/i.test(d.all);
        const hasPass = /passport|sponsor/i.test(d.all);
        if (hasLast && !hasFirst && !hasPass) return 175;
        if (/^last[_\s-]?name$|^last$/i.test(d.direct)) return 175;
        return 0;
      }
    },
    // 11. Full Name (Only when not explicitly first or last)
    {
      fieldName: "Full Name",
      targetValue: fullName,
      calculateScore: (d) => {
        const hasFirst = /first|fname/i.test(d.all);
        const hasLast = /last|lname/i.test(d.all);
        if (hasFirst || hasLast) return 0;
        if (/full[_\s-]?name|applicant[_\s-]?name|candidate[_\s-]?name|employee[_\s-]?name/i.test(d.all)) return 150;
        if (/^name$/i.test(d.direct)) return 120;
        return 0;
      }
    },
    // 12. Date of Birth
    {
      fieldName: "Date of Birth",
      targetValue: dateOfBirth,
      isDate: true,
      calculateScore: (d) => {
        const hasBirth = /birth|dob|birthday/i.test(d.all);
        const hasIssue = /issue/i.test(d.all);
        const hasExpiry = /expir/i.test(d.all);
        if (hasBirth && !hasIssue && !hasExpiry) return 180;
        if (/date[_\s-]?of[_\s-]?birth/i.test(d.all)) return 180;
        return 0;
      }
    },
    // 13. Nationality
    {
      fieldName: "Nationality",
      targetValue: nationality,
      isSelect: true,
      calculateScore: (d) => {
        if (/select[_\s-]?nationality|nationality|citizenship/i.test(d.all)) return 170;
        if (/national/i.test(d.all) && !/id|nid|identity/i.test(d.all)) return 140;
        return 0;
      }
    },
    // 14. Gender
    {
      fieldName: "Gender",
      targetValue: gender,
      isSelect: true,
      calculateScore: (d) => {
        if (/gender|^sex$/i.test(d.all)) return 170;
        return 0;
      }
    },
    // 15. Marital Status
    {
      fieldName: "Marital Status",
      targetValue: maritalStatus,
      isSelect: true,
      calculateScore: (d) => {
        if (/marital[_\s-]?status|marital|marriage|civil[_\s-]?status/i.test(d.all)) return 170;
        return 0;
      }
    },
    // 16. Visa Type
    {
      fieldName: "Visa Type",
      targetValue: visaType,
      isSelect: true,
      calculateScore: (d) => {
        if (/visa[_\s-]?type|visa[_\s-]?category|select[_\s-]?visa/i.test(d.all)) return 170;
        if (/visa/i.test(d.all) && !/no|number|issue|expir/i.test(d.all)) return 130;
        return 0;
      }
    },
    // 17. Email Address
    {
      fieldName: "Email Address",
      targetValue: email,
      calculateScore: (d, el) => {
        if (el.type === "email") return 190;
        if (/email|e-mail|mail[_\s-]?address|your@mail/i.test(d.all)) return 170;
        return 0;
      }
    },
    // 18. Phone Number
    {
      fieldName: "Phone Number",
      targetValue: phone,
      calculateScore: (d, el) => {
        if (el.type === "tel") return 190;
        if (/phone[_\s-]?no|phone[_\s-]?number|mobile[_\s-]?no|mobile[_\s-]?number/i.test(d.all)) return 175;
        if (/phone|mobile|tel|cell|contact[_\s-]?no/i.test(d.all) && !/sponsor/i.test(d.all)) return 140;
        return 0;
      }
    },
    // 19. National ID
    {
      fieldName: "National ID",
      targetValue: nationalId,
      calculateScore: (d) => {
        const isPass = /pass/i.test(d.all);
        const isSponsor = /sponsor|kafeel/i.test(d.all);
        if (isPass || isSponsor) return 0;
        if (/national[_\s-]?id|nid|citizen[_\s-]?id/i.test(d.all)) return 175;
        if (/id[_\s-]?number|identity[_\s-]?number|id[_\s-]?no/i.test(d.all)) return 140;
        return 0;
      }
    },
    // 20. Position Applied For
    {
      fieldName: "Position Applied For",
      targetValue: jobApplied,
      isSelect: true,
      calculateScore: (d) => {
        if (/position[_\s-]?applied|job[_\s-]?applied|applied[_\s-]?for/i.test(d.all)) return 175;
        if (/profession|occupation|designation|position/i.test(d.all)) return 140;
        return 0;
      }
    },
    // 21. Religion
    {
      fieldName: "Religion",
      targetValue: religion,
      isSelect: true,
      calculateScore: (d) => {
        if (/religion|relig|faith|sect/i.test(d.all)) return 170;
        return 0;
      }
    },
    // 22. Sponsor Name
    {
      fieldName: "Sponsor Name",
      targetValue: sponsorName,
      calculateScore: (d) => {
        if (/sponsor[_\s-]?name|kafeel[_\s-]?name|employer[_\s-]?name|اسم[_\s-]?الكفيل|اسم[_\s-]?صاحب[_\s-]?العمل|صاحب[_\s-]?العمل|الكفيل/i.test(d.all) && !/id|no|هوية|سجل|رقم/i.test(d.all)) return 195;
        return 0;
      }
    },
    // 23. Sponsor ID / Iqama / National ID
    {
      fieldName: "Sponsor ID",
      targetValue: sponsorId,
      calculateScore: (d) => {
        if (/sponsor[_\s-]?id|kafeel[_\s-]?id|employer[_\s-]?id|sponsor[_\s-]?nid|رقم[_\s-]?الهوية|رقم[_\s-]?السجل|هوية[_\s-]?الكفيل|السجل[_\s-]?المدني|سجل[_\s-]?مدني|الاقامة|الإقامة|iqama/i.test(d.all)) return 195;
        return 0;
      }
    },
    // 24. Sponsor Phone
    {
      fieldName: "Sponsor Phone",
      targetValue: sponsorPhone,
      calculateScore: (d) => {
        if (/sponsor[_\s-]?phone|sponsor[_\s-]?mobile|kafeel[_\s-]?mobile|جوال[_\s-]?الكفيل|هاتف[_\s-]?الكفيل|رقم[_\s-]?جوال[_\s-]?الكفيل/i.test(d.all)) return 195;
        return 0;
      }
    },
    // 25. Visa Number
    {
      fieldName: "Visa Number",
      targetValue: visaNumber,
      calculateScore: (d) => {
        if (/visa[_\s-]?no|visa[_\s-]?number|entry[_\s-]?visa|visano|رقم[_\s-]?التأشيرة|رقم[_\s-]?التاشيرة|التأشيرة/i.test(d.all) && !/type|نوع/i.test(d.all)) return 195;
        if (/visa|تأشيرة/i.test(d.all) && !/type|نوع|issue|expir/i.test(d.all)) return 140;
        return 0;
      }
    },
    // 26. Contract Number
    {
      fieldName: "Contract Number",
      targetValue: contractNumber,
      calculateScore: (d) => {
        if (/contract[_\s-]?no|contract[_\s-]?number|agreement[_\s-]?no|رقم[_\s-]?العقد|عقد/i.test(d.all)) return 190;
        return 0;
      }
    },
    // 27. Address
    {
      fieldName: "Address",
      targetValue: address,
      calculateScore: (d) => {
        if (/address[_\s-]?line|street[_\s-]?address|applicant[_\s-]?address|^address$|العنوان/i.test(d.all)) return 150;
        return 0;
      }
    },
    // 28. Mother's Name (MOFA / Visa Platform specific)
    {
      fieldName: "Mother's Name",
      targetValue: motherName,
      calculateScore: (d) => {
        if (/mother[_\s-]?name|mother|اسم[_\s-]?الأم|اسم[_\s-]?الام|والدة/i.test(d.all)) return 195;
        return 0;
      }
    },
    // 29. MOFA Application Number / Barcode / Injaz Number
    {
      fieldName: "MOFA / Injaz Barcode Number",
      targetValue: injazNumber,
      calculateScore: (d) => {
        if (/injaz[_\s-]?no|injaz[_\s-]?number|mofa[_\s-]?app|application[_\s-]?no|app[_\s-]?no|barcode|رقم[_\s-]?الطلب|رقم[_\s-]?انجاز|إنجاز/i.test(d.all)) return 195;
        return 0;
      }
    },
    // 30. Mission / Embassy / Consulate / Port of Entry
    {
      fieldName: "Mission / Embassy",
      targetValue: mission,
      isSelect: true,
      calculateScore: (d) => {
        if (/mission|embassy|consulate|port[_\s-]?of[_\s-]?entry|جهة[_\s-]?القدوم|القنصلية|الممثلية/i.test(d.all)) return 185;
        return 0;
      }
    },
    // 31. Education Level / Qualification
    {
      fieldName: "Education Level",
      targetValue: educationLevel,
      isSelect: true,
      calculateScore: (d) => {
        if (/education[_\s-]?level|qualification|academic|degree|المؤهل|المؤهل[_\s-]?التعليمي/i.test(d.all)) return 180;
        return 0;
      }
    }
  ];
  function formatDate(rawDateStr, desc, placeholder) {
    if (!rawDateStr) return "";
    try {
      const d = new Date(rawDateStr);
      if (isNaN(d.getTime())) return rawDateStr;
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      const combined = `${desc} ${placeholder}`.toLowerCase();
      if (combined.includes("yyyy-mm-dd") || combined.includes("yyyy/mm/dd")) {
        return `${yyyy}-${mm}-${dd}`;
      }
      if (combined.includes("mm/dd") || combined.includes("mm-dd")) {
        return `${mm}/${dd}/${yyyy}`;
      }
      return `${dd}/${mm}/${yyyy}`;
    } catch {
      return rawDateStr;
    }
  }
  function setTextInput(el, value) {
    if (!value) return;
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) {
      desc.set.call(el, value);
    } else {
      el.value = value;
    }
    try {
      const tracker = el._valueTracker;
      if (tracker) tracker.setValue("");
    } catch {
    }
    try {
      if (el._flatpickr) {
        el._flatpickr.setDate(value, true);
      }
    } catch {
    }
    el.dispatchEvent(new Event("focus", { bubbles: true }));
    el.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new Event("change", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    el.style.transition = "all 0.3s ease";
    el.style.outline = "2px solid #10b981";
    el.style.backgroundColor = "rgba(16, 185, 129, 0.08)";
    setTimeout(() => {
      el.style.outline = "";
      el.style.backgroundColor = "";
    }, 2500);
  }
  function setSelectDropdown(select, targetValue) {
    if (!targetValue) return false;
    const targetLower = targetValue.toLowerCase().trim();
    const aliases = {
      ethiopia: ["ethiopia", "ethiopian", "eth", "et", "\u0625\u062B\u064A\u0648\u0628\u064A\u0627", "\u0627\u062B\u064A\u0648\u0628\u064A\u0627"],
      ethiopian: ["ethiopian", "ethiopia", "eth", "et", "\u0625\u062B\u064A\u0648\u0628\u064A", "\u0625\u062B\u064A\u0648\u0628\u064A\u0629"],
      "saudi arabia": ["saudi arabia", "saudi", "ksa", "kingdom of saudi arabia", "sa", "\u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629"],
      kuwait: ["kuwait", "kwt", "kw", "\u0627\u0644\u0643\u0648\u064A\u062A"],
      qatar: ["qatar", "qat", "qa", "\u0642\u0637\u0631"],
      uae: ["uae", "united arab emirates", "dubai", "emirates", "\u0627\u0644\u0625\u0645\u0627\u0631\u0627\u062A"],
      female: ["female", "f", "woman", "\u0623\u0646\u062B\u0649", "\u0627\u0646\u062B\u0649"],
      male: ["male", "m", "man", "\u0630\u0643\u0631"],
      single: ["unmarried", "single", "never married", "\u0623\u0639\u0632\u0628", "\u0639\u0632\u0628\u0627\u0621"],
      unmarried: ["unmarried", "single", "never married", "\u0623\u0639\u0632\u0628", "\u0639\u0632\u0628\u0627\u0621"],
      married: ["married", "\u0645\u062A\u0632\u0648\u062C", "\u0645\u062A\u0632\u0648\u062C\u0629"],
      divorced: ["divorced", "\u0645\u0637\u0644\u0642", "\u0645\u0637\u0644\u0642\u0629"],
      work: ["work visa", "work", "employment", "employment visa", "labor", "labour", "\u0639\u0645\u0644", "\u062A\u0623\u0634\u064A\u0631\u0629 \u0639\u0645\u0644"],
      housemaid: ["house maid", "housemaid", "domestic worker", "maid", "cleaner", "\u0639\u0627\u0645\u0644\u0629 \u0645\u0646\u0632\u0644\u064A\u0629", "\u062E\u0627\u062F\u0645\u0629"],
      driver: ["driver", "chauffeur", "\u0633\u0627\u0626\u0642"],
      muslim: ["muslim", "islam", "moslem", "\u0645\u0633\u0644\u0645"],
      christian: ["christian", "orthodox", "protestant", "catholic", "\u0645\u0633\u064A\u062D\u064A"]
    };
    const searchAliases = aliases[targetLower] || [targetLower];
    for (let i = 0; i < select.options.length; i++) {
      const opt = select.options[i];
      const optVal = opt.value.toLowerCase().trim();
      const optText = opt.text.toLowerCase().trim();
      for (const alias of searchAliases) {
        if (optVal === alias || optText === alias || optText.startsWith(alias) || optVal.startsWith(alias) || optText.includes(alias) || alias.includes(optText)) {
          select.selectedIndex = i;
          select.dispatchEvent(new Event("focus", { bubbles: true }));
          select.dispatchEvent(new Event("input", { bubbles: true }));
          select.dispatchEvent(new Event("change", { bubbles: true }));
          select.dispatchEvent(new Event("blur", { bubbles: true }));
          select.style.outline = "2px solid #10b981";
          setTimeout(() => select.style.outline = "", 2500);
          return true;
        }
      }
    }
    return false;
  }
  function setRadioGroup(radios, targetValue) {
    if (!targetValue) return false;
    const targetLower = targetValue.toLowerCase().trim();
    for (const radio of radios) {
      const val = (radio.value || "").toLowerCase().trim();
      const desc = getElementDescriptor(radio).all;
      if (val === targetLower || desc.includes(targetLower) || targetLower === "female" && (val === "f" || val === "female" || desc.includes("female") || desc.includes("\u0623\u0646\u062B\u0649")) || targetLower === "male" && (val === "m" || val === "male" || desc.includes("male") || desc.includes("\u0630\u0643\u0631")) || targetLower === "single" && (val.includes("unmarried") || val.includes("single") || desc.includes("unmarried") || desc.includes("single")) || targetLower === "married" && (val.includes("married") || desc.includes("married"))) {
        radio.checked = true;
        radio.dispatchEvent(new Event("input", { bubbles: true }));
        radio.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
    }
    return false;
  }
  let filledCount = 0;
  const fieldsFilled = [];
  const processedElements = /* @__PURE__ */ new Set();
  function processDocument(doc) {
    const inputs = Array.from(
      doc.querySelectorAll(
        "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset])"
      )
    );
    const textareas = Array.from(doc.querySelectorAll("textarea"));
    const selects = Array.from(doc.querySelectorAll("select"));
    const radioGroups = {};
    for (const input of inputs) {
      if (input.type === "radio" && input.name) {
        if (!radioGroups[input.name]) radioGroups[input.name] = [];
        radioGroups[input.name].push(input);
      }
    }
    for (const [groupName, radios] of Object.entries(radioGroups)) {
      const desc = getElementDescriptor(radios[0]);
      let bestRule = null;
      let highestScore = 0;
      for (const rule of RULES) {
        if (!rule.targetValue) continue;
        const score = rule.calculateScore(desc, radios[0]);
        if (score > highestScore && score >= 100) {
          highestScore = score;
          bestRule = rule;
        }
      }
      if (bestRule) {
        if (setRadioGroup(radios, bestRule.targetValue)) {
          filledCount++;
          fieldsFilled.push(bestRule.fieldName);
          radios.forEach((r) => processedElements.add(r));
        }
      }
    }
    for (const select of selects) {
      if (processedElements.has(select)) continue;
      const desc = getElementDescriptor(select);
      let bestRule = null;
      let highestScore = 0;
      for (const rule of RULES) {
        if (!rule.targetValue) continue;
        const score = rule.calculateScore(desc, select);
        if (score > highestScore && score >= 100) {
          highestScore = score;
          bestRule = rule;
        }
      }
      if (bestRule) {
        if (setSelectDropdown(select, bestRule.targetValue)) {
          filledCount++;
          fieldsFilled.push(bestRule.fieldName);
          processedElements.add(select);
        }
      }
    }
    const standardInputs = [...inputs.filter((i) => i.type !== "radio" && i.type !== "checkbox"), ...textareas];
    for (const el of standardInputs) {
      if (processedElements.has(el)) continue;
      const desc = getElementDescriptor(el);
      let bestRule = null;
      let highestScore = 0;
      for (const rule of RULES) {
        if (!rule.targetValue) continue;
        const score = rule.calculateScore(desc, el);
        if (score > highestScore && score >= 100) {
          highestScore = score;
          bestRule = rule;
        }
      }
      if (bestRule) {
        let finalVal = bestRule.targetValue;
        if (el.type === "date" || bestRule.isDate || desc.all.includes("date") || desc.all.includes("dob") || desc.all.includes("calendar")) {
          finalVal = formatDate(finalVal, desc.all, el.getAttribute("placeholder") || "");
        }
        setTextInput(el, finalVal);
        filledCount++;
        fieldsFilled.push(bestRule.fieldName);
        processedElements.add(el);
      }
    }
  }
  processDocument(document);
  try {
    const iframes = Array.from(document.querySelectorAll("iframe"));
    for (const frame of iframes) {
      try {
        if (frame.contentDocument) processDocument(frame.contentDocument);
      } catch {
      }
    }
  } catch {
  }
  return {
    success: filledCount > 0,
    filledCount,
    fieldsFilled,
    message: filledCount > 0 ? `\u2713 Accurately filled ${filledCount} field${filledCount > 1 ? "s" : ""} on page (${fieldsFilled.slice(0, 4).join(", ")}${fieldsFilled.length > 4 ? "..." : ""})` : "No matching form fields detected on this page."
  };
}

// src/lib/lmisConfig.ts
var DEFAULT_APPROVED_LMIS_HOSTS = [
  "lmis.gov.et",
  "elmis.gov.et",
  "molsa.gov.et",
  "mols.gov.et"
];
var STORAGE_KEY_APPROVED_HOSTS = "travel_agency_approved_lmis_hosts";
var STORAGE_KEY_SAVED_MAPPINGS = "travel_agency_lmis_column_mappings";
function extractHostname(urlString) {
  if (!urlString) return "";
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "";
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return "";
  }
}
function normalizeHostPattern(input) {
  let raw = input.trim().toLowerCase();
  if (!raw) return "";
  if (raw.includes("://")) {
    try {
      raw = new URL(raw).hostname.toLowerCase();
    } catch {
      return "";
    }
  }
  raw = raw.replace(/^\*\./, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  if (!raw || !/^[a-z0-9.-]+$/.test(raw)) return "";
  return raw;
}
function toOriginPermissionPattern(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return null;
  }
}
function isHostInAllowlist(hostname, allowlist) {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  return allowlist.some((patternRaw) => {
    const pattern = normalizeHostPattern(patternRaw);
    if (!pattern) return false;
    return host === pattern || host.endsWith(`.${pattern}`);
  });
}
function isApprovedLmisHost(urlOrHost, customHosts = []) {
  const hostname = urlOrHost.includes("://") ? extractHostname(urlOrHost) : normalizeHostPattern(urlOrHost);
  if (!hostname) return false;
  return isHostInAllowlist(hostname, [...DEFAULT_APPROVED_LMIS_HOSTS, ...customHosts]);
}
function getChromeApi() {
  return globalThis.chrome;
}
async function getApprovedCustomLmisHosts() {
  return new Promise((resolve) => {
    const c = getChromeApi();
    if (!c?.storage?.local) {
      return resolve([]);
    }
    c.storage.local.get([STORAGE_KEY_APPROVED_HOSTS], (res) => {
      const list = res?.[STORAGE_KEY_APPROVED_HOSTS];
      resolve(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
    });
  });
}
async function addApprovedCustomLmisHost(hostInput) {
  const normalized = normalizeHostPattern(hostInput);
  if (!normalized) {
    throw new Error("Invalid host name.");
  }
  const existing = await getApprovedCustomLmisHosts();
  if (existing.includes(normalized) || DEFAULT_APPROVED_LMIS_HOSTS.includes(normalized)) {
    return existing;
  }
  const next = [...existing, normalized];
  const c = getChromeApi();
  if (!c?.storage?.local) return next;
  return new Promise((resolve, reject) => {
    c.storage.local.set({ [STORAGE_KEY_APPROVED_HOSTS]: next }, () => {
      if (c.runtime?.lastError) {
        return reject(new Error(c.runtime.lastError.message));
      }
      resolve(next);
    });
  });
}
async function getSavedLmisMappingsForHost(hostname) {
  const host = normalizeHostPattern(hostname);
  if (!host) return {};
  return new Promise((resolve) => {
    const c = getChromeApi();
    if (!c?.storage?.local) {
      return resolve({});
    }
    c.storage.local.get([STORAGE_KEY_SAVED_MAPPINGS], (res) => {
      const all = res?.[STORAGE_KEY_SAVED_MAPPINGS] || {};
      const matched = {};
      for (const entry of Object.values(all)) {
        if (entry && entry.host === host && entry.headerSignature && entry.mapping) {
          matched[entry.headerSignature] = entry.mapping;
        }
      }
      resolve(matched);
    });
  });
}
async function saveLmisLayoutMapping(entry) {
  const host = normalizeHostPattern(entry.host);
  if (!host || !entry.headerSignature) return;
  const key = `${host}|${entry.headerSignature}`;
  const c = getChromeApi();
  if (!c?.storage?.local) return;
  return new Promise((resolve, reject) => {
    c.storage.local.get([STORAGE_KEY_SAVED_MAPPINGS], (res) => {
      const existing = res?.[STORAGE_KEY_SAVED_MAPPINGS] || {};
      const next = {
        ...existing,
        [key]: {
          ...entry,
          host,
          confirmedAt: (/* @__PURE__ */ new Date()).toISOString()
        }
      };
      c.storage.local.set({ [STORAGE_KEY_SAVED_MAPPINGS]: next }, () => {
        if (c.runtime?.lastError) {
          return reject(new Error(c.runtime.lastError.message));
        }
        resolve();
      });
    });
  });
}

// src/lib/lmisExtractor.ts
var REQUIRED_CONTRACT_FIELDS = [
  "laborName",
  "laborId",
  "passportNo"
];
function scanPageDomForContracts(savedMappingsBySig = {}, rootDoc) {
  const doc = rootDoc || document;
  const cleanText = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const normalizeHeader = (h) => cleanText(h).toLowerCase().replace(/[_-]+/g, " ").replace(/[^\w\s]/g, "").replace(/\s+/g, " ");
  const ALIASES = {
    laborName: [
      "labor name",
      "labour name",
      "worker name",
      "employee name",
      "candidate name",
      "applicant name",
      "full name",
      "worker",
      "employee",
      "name"
    ],
    laborId: [
      "labor id",
      "labour id",
      "worker id",
      "labor reference",
      "labour reference",
      "labor no",
      "labour no",
      "labor number",
      "labour number"
    ],
    jobPosition: [
      "job position",
      "occupation",
      "position",
      "job title",
      "profession",
      "job",
      "role"
    ],
    passportNo: [
      "passport no",
      "passport number",
      "passport",
      "passport id",
      "pp no",
      "pp number"
    ],
    returnStatus: [
      "return status",
      "return information",
      "return info",
      "return"
    ]
  };
  const matchHeaderToField = (headerText) => {
    const norm = normalizeHeader(headerText);
    if (!norm) return null;
    for (const key of Object.keys(ALIASES)) {
      if (ALIASES[key].some((alias) => normalizeHeader(alias) === norm)) {
        return key;
      }
    }
    if (/\blabou?r\b/.test(norm) && /\b(id|ref|reference|no|number)\b/.test(norm)) {
      return "laborId";
    }
    if (/\bworker\b/.test(norm) && /\bid\b/.test(norm)) {
      return "laborId";
    }
    if (/\bpassport\b/.test(norm) && !/\b(issue|expiry|exp|date|place)\b/.test(norm)) {
      return "passportNo";
    }
    if (/\b(labou?r|worker|employee)\b/.test(norm) && /\bname\b/.test(norm)) {
      return "laborName";
    }
    if (/\b(job\s*position|occupation|profession)\b/.test(norm)) {
      return "jobPosition";
    }
    if (/\breturn\b/.test(norm) && /\b(status|info|information)\b/.test(norm)) {
      return "returnStatus";
    }
    return null;
  };
  const getContextForElement = (el) => {
    const snippets = [];
    if (el.tagName.toLowerCase() === "table") {
      const cap = el.querySelector("caption");
      if (cap?.textContent) snippets.push(cleanText(cap.textContent));
    }
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) snippets.push(cleanText(ariaLabel));
    let cur = el;
    for (let depth = 0; depth < 4 && cur; depth++) {
      let prev = cur.previousElementSibling;
      let checkedSibs = 0;
      while (prev && checkedSibs < 3) {
        if (/^H[1-6]$/.test(prev.tagName) || prev.getAttribute("role") === "heading") {
          const txt = cleanText(prev.textContent);
          if (txt) snippets.push(txt);
        } else {
          const innerHeading = prev.querySelector("h1,h2,h3,h4,[role='heading']");
          if (innerHeading?.textContent) snippets.push(cleanText(innerHeading.textContent));
        }
        prev = prev.previousElementSibling;
        checkedSibs++;
      }
      const ownHeading = cur.querySelector(
        ":scope > h1, :scope > h2, :scope > h3, :scope > .card-header, :scope > .panel-heading"
      );
      if (ownHeading?.textContent) {
        snippets.push(cleanText(ownHeading.textContent));
      }
      cur = cur.parentElement;
    }
    const activeNav = doc.querySelector(
      "[aria-current='page'], .active[role='tab'], .nav-link.active, .ant-tabs-tab-active"
    );
    if (activeNav?.textContent) snippets.push(cleanText(activeNav.textContent));
    if (doc.title) snippets.push(cleanText(doc.title));
    const uniqueSnippets = Array.from(new Set(snippets.filter(Boolean)));
    const label = uniqueSnippets[0] || "Detected Table";
    const combined = `${uniqueSnippets.join(" ")} ${doc.location?.pathname || ""}`.toLowerCase();
    const hasContractsContext = /\bcontracts?\b|\bemployment\s+requests?\b/.test(combined);
    return { label, hasContractsContext };
  };
  const detectPaginationAndScroll = (tableEl) => {
    let container = tableEl.parentElement;
    let virtualScrollDetected = false;
    for (let d = 0; d < 3 && container; d++) {
      const styleOverflow = container.style?.overflowY || "";
      if (styleOverflow === "auto" || styleOverflow === "scroll" || container.scrollHeight > 0 && container.clientHeight > 0 && container.scrollHeight > container.clientHeight + 24) {
        virtualScrollDetected = true;
      }
      container = container.parentElement;
    }
    const searchScope = tableEl.parentElement?.parentElement || tableEl.parentElement || doc.body;
    const controls = Array.from(
      searchScope.querySelectorAll("button, a, [role='button']")
    );
    for (const ctrl of controls) {
      if (ctrl.closest("table")) continue;
      const txt = cleanText(ctrl.textContent);
      const aria = cleanText(ctrl.getAttribute("aria-label"));
      const combined = `${txt} ${aria}`.trim().toLowerCase();
      if (/^(next|load more|show more|more rows|›|»|>)$/.test(combined) || /\bnext page\b|\bload more\b/.test(combined)) {
        const disabled = ctrl.disabled || ctrl.getAttribute("aria-disabled") === "true" || ctrl.classList.contains("disabled");
        if (!disabled) {
          return {
            paginationDetected: true,
            paginationControlLabel: txt || aria || "Next",
            virtualScrollDetected
          };
        }
      }
    }
    return { paginationDetected: false, virtualScrollDetected };
  };
  const rawGrids = [];
  const seenElements = /* @__PURE__ */ new Set();
  for (const table of Array.from(doc.querySelectorAll("table"))) {
    if (seenElements.has(table)) continue;
    seenElements.add(table);
    let headers = [];
    const rawRows = [];
    const theadHeaders = Array.from(table.querySelectorAll("thead tr")).pop();
    if (theadHeaders) {
      headers = Array.from(theadHeaders.querySelectorAll("th, td")).map(
        (c) => cleanText(c.textContent)
      );
    }
    const bodyRows = theadHeaders ? Array.from(table.querySelectorAll("tbody tr")) : Array.from(table.querySelectorAll("tr"));
    for (let rIdx = 0; rIdx < bodyRows.length; rIdx++) {
      const tr = bodyRows[rIdx];
      if (tr.closest("thead") || tr.closest("tfoot")) continue;
      const cells = Array.from(tr.querySelectorAll("th, td"));
      if (cells.length === 0) continue;
      if (headers.length === 0 && rIdx === 0) {
        const allTh = cells.every((c) => c.tagName.toLowerCase() === "th");
        if (allTh || cells.length >= 3) {
          headers = cells.map((c) => cleanText(c.textContent));
          continue;
        }
      }
      const rowVals = cells.map((c) => cleanText(c.textContent));
      if (rowVals.some(Boolean)) {
        rawRows.push(rowVals);
      }
    }
    if (headers.length >= 3 && rawRows.length > 0) {
      rawGrids.push({ el: table, structureType: "html_table", headers, rawRows });
    }
  }
  for (const grid of Array.from(
    doc.querySelectorAll("[role='table'], [role='grid'], [role='treegrid']")
  )) {
    if (seenElements.has(grid) || grid.closest("table")) continue;
    seenElements.add(grid);
    const headerCells = Array.from(grid.querySelectorAll("[role='columnheader']"));
    const headers = headerCells.map((c) => cleanText(c.textContent));
    const allAriaRows = Array.from(grid.querySelectorAll("[role='row']"));
    const rawRows = [];
    for (const r of allAriaRows) {
      if (r.querySelector("[role='columnheader']")) continue;
      const cells = Array.from(r.querySelectorAll("[role='cell'], [role='gridcell']"));
      if (cells.length === 0) continue;
      const vals = cells.map((c) => cleanText(c.textContent));
      if (vals.some(Boolean)) rawRows.push(vals);
    }
    if (headers.length >= 3 && rawRows.length > 0) {
      rawGrids.push({ el: grid, structureType: "aria_grid", headers, rawRows });
    }
  }
  for (const container of Array.from(
    doc.querySelectorAll("[data-table], .data-table, .contracts-table, [class*='table-container'], [class*='datagrid']")
  )) {
    if (seenElements.has(container) || container.querySelector("table, [role='table'], [role='grid']")) {
      continue;
    }
    const headerRow = container.querySelector("[data-row='header'], .table-header, .grid-header, thead");
    const dataRowEls = Array.from(
      container.querySelectorAll("[data-row='item'], .table-row, .grid-row")
    );
    if (!headerRow || dataRowEls.length === 0) continue;
    const headers = Array.from(headerRow.children).map((c) => cleanText(c.textContent));
    const rawRows = dataRowEls.map((r) => Array.from(r.children).map((c) => cleanText(c.textContent))).filter((vals) => vals.some(Boolean));
    if (headers.length >= 3 && rawRows.length > 0) {
      seenElements.add(container);
      rawGrids.push({ el: container, structureType: "div_grid", headers, rawRows });
    }
  }
  const candidates = rawGrids.map((grid, idx) => {
    const headerSignature = grid.headers.map(normalizeHeader).join("|");
    const remembered = savedMappingsBySig[headerSignature];
    let mapping = {};
    let mappingSource = "auto";
    if (remembered && Object.keys(remembered).length > 0) {
      mapping = { ...remembered };
      mappingSource = "remembered";
    } else {
      const usedCols = /* @__PURE__ */ new Set();
      grid.headers.forEach((h, colIdx) => {
        const matched = matchHeaderToField(h);
        if (matched && mapping[matched] === void 0 && !usedCols.has(colIdx)) {
          mapping[matched] = colIdx;
          usedCols.add(colIdx);
        }
      });
    }
    const unresolvedRequiredFields = ["laborName", "laborId", "passportNo"].filter((f) => mapping[f] === void 0);
    const { label, hasContractsContext } = getContextForElement(grid.el);
    const { paginationDetected, paginationControlLabel, virtualScrollDetected } = detectPaginationAndScroll(grid.el);
    const mappedCount = Object.keys(mapping).length;
    const hasPassportPattern = mapping.passportNo !== void 0 && grid.rawRows.some((r) => /^[A-Z]{1,2}\d{5,9}$/i.test((r[mapping.passportNo] || "").replace(/[\s-]/g, "")));
    const hasLaborIdPattern = mapping.laborId !== void 0 && grid.rawRows.some((r) => /\d{4,}/.test(r[mapping.laborId] || ""));
    let score = mappedCount * 15;
    if (hasContractsContext) score += 25;
    if (mapping.laborId !== void 0) score += 15;
    if (mapping.returnStatus !== void 0) score += 10;
    if (mapping.jobPosition !== void 0) score += 10;
    if (hasPassportPattern) score += 5;
    if (hasLaborIdPattern) score += 5;
    const reasons = [];
    if (hasContractsContext) {
      reasons.push("Contracts heading/context detected");
    } else {
      reasons.push("No explicit 'Contracts' heading context found");
    }
    if (unresolvedRequiredFields.length > 0) {
      reasons.push(`Unresolved required field(s): ${unresolvedRequiredFields.join(", ")}`);
    } else {
      reasons.push("All required columns (Labor Name, Labor ID, Passport No) mapped");
    }
    if (mappingSource === "remembered") {
      reasons.push("Using remembered host layout mapping");
    }
    let confidence;
    if (mappingSource === "remembered" && unresolvedRequiredFields.length === 0) {
      confidence = "high";
    } else if (unresolvedRequiredFields.length === 0 && (hasContractsContext || mapping.jobPosition !== void 0 && mapping.returnStatus !== void 0)) {
      confidence = "high";
    } else if (unresolvedRequiredFields.length === 0) {
      confidence = "needs_confirmation";
    } else if (mappedCount >= 2 || hasContractsContext) {
      confidence = "needs_mapping";
    } else {
      confidence = "low";
    }
    return {
      candidateId: `table-${idx + 1}`,
      structureType: grid.structureType,
      contextLabel: label,
      hasContractsContext,
      headers: grid.headers,
      headerSignature,
      rowCount: grid.rawRows.length,
      rawRows: grid.rawRows,
      autoMapping: mapping,
      mappingSource,
      unresolvedRequiredFields,
      confidence,
      confidenceReasons: reasons,
      score,
      paginationDetected,
      paginationControlLabel,
      virtualScrollDetected
    };
  });
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  const recommendedCandidateId = top && top.confidence !== "low" ? top.candidateId : null;
  return {
    pageUrl: doc.location?.href || "",
    pageTitle: cleanText(doc.title),
    candidates,
    recommendedCandidateId
  };
}
function buildRecordsFromCandidate(candidate, mapping) {
  const unresolvedRequired = REQUIRED_CONTRACT_FIELDS.filter(
    (field) => mapping[field] === void 0 || mapping[field] === null || mapping[field] < 0
  );
  if (unresolvedRequired.length > 0) {
    return { records: [], unresolvedRequired };
  }
  const readCell = (row, colIdx) => {
    if (colIdx === void 0 || colIdx === null || colIdx < 0 || colIdx >= row.length) {
      return "";
    }
    return String(row[colIdx] ?? "").trim();
  };
  const records = [];
  const seenKeys = /* @__PURE__ */ new Set();
  candidate.rawRows.forEach((rawRow) => {
    const laborName = readCell(rawRow, mapping.laborName);
    const laborId = readCell(rawRow, mapping.laborId);
    const jobPosition = readCell(rawRow, mapping.jobPosition);
    const passportNo = readCell(rawRow, mapping.passportNo).toUpperCase().replace(/[\s-]+/g, "");
    const returnStatus = readCell(rawRow, mapping.returnStatus);
    if (!laborName && !laborId && !passportNo) return;
    const dedupeKey = `${passportNo}|${laborId}|${laborName.toUpperCase()}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    records.push({
      line: records.length + 1,
      labor_name: laborName,
      labor_id: laborId,
      job_position: jobPosition,
      passport_no: passportNo,
      return_status: returnStatus
    });
  });
  return { records, unresolvedRequired: [] };
}
function mergeExtractedContractRecords(existing, incoming) {
  const seen = new Set(
    existing.map(
      (r) => `${r.passport_no.toUpperCase()}|${r.labor_id.trim()}|${r.labor_name.trim().toUpperCase()}`
    )
  );
  const merged = [...existing];
  let addedCount = 0;
  for (const row of incoming) {
    const key = `${row.passport_no.toUpperCase()}|${row.labor_id.trim()}|${row.labor_name.trim().toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({
      ...row,
      line: merged.length + 1
    });
    addedCount++;
  }
  return { merged, addedCount };
}
function advanceContractsTablePageInTab(rootDoc) {
  const doc = rootDoc || document;
  const cleanText = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const tables = Array.from(doc.querySelectorAll("table, [role='table'], [role='grid']"));
  for (const table of tables) {
    const scope = table.parentElement?.parentElement || table.parentElement || doc.body;
    const controls = Array.from(scope.querySelectorAll("button, a, [role='button']"));
    for (const ctrl of controls) {
      if (ctrl.closest("table")) continue;
      const combined = `${cleanText(ctrl.textContent)} ${cleanText(
        ctrl.getAttribute("aria-label")
      )}`.trim().toLowerCase();
      const isDisabled = ctrl.disabled || ctrl.getAttribute("aria-disabled") === "true" || ctrl.classList.contains("disabled");
      if (!isDisabled && (/^(next|load more|show more|›|»|>)$/.test(combined) || /\bnext page\b|\bload more\b/.test(combined))) {
        ctrl.click();
        return {
          advanced: true,
          mode: "pagination",
          detail: `Clicked '${cleanText(ctrl.textContent) || "Next"}'. Re-scanning rows...`
        };
      }
    }
    let container = table.parentElement;
    for (let d = 0; d < 3 && container; d++) {
      if (container.scrollHeight > container.clientHeight + 24) {
        const prevTop = container.scrollTop;
        container.scrollTop = Math.min(
          container.scrollHeight,
          container.scrollTop + Math.max(container.clientHeight * 0.85, 300)
        );
        if (container.scrollTop > prevTop) {
          return {
            advanced: true,
            mode: "scroll",
            detail: "Scrolled scrollable table container to load more rows."
          };
        }
      }
      container = container.parentElement;
    }
  }
  return {
    advanced: false,
    mode: "none",
    detail: "No enabled Next Page, Load More, or scrollable container was found."
  };
}
function buildLmisContractsExportBundle(params) {
  return {
    format: "ethiopian_lmis_contracts_v1",
    source: "ethiopian_lmis_contracts",
    exported_at: (/* @__PURE__ */ new Date()).toISOString(),
    source_host: params.sourceHost,
    source_url: params.sourceUrl,
    mapping_mode: params.mappingMode,
    confirmed_contracts_table: true,
    records: params.records.map((r, i) => ({
      ...r,
      line: i + 1
    }))
  };
}
function escapeCsvCell(val) {
  if (/[",\n\r]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}
function buildLmisContractsCsv(records) {
  const header = "Labor Name,Labor ID,Job Position,Passport No,Return Status";
  const lines = records.map(
    (r) => [
      escapeCsvCell(r.labor_name),
      escapeCsvCell(r.labor_id),
      escapeCsvCell(r.job_position),
      escapeCsvCell(r.passport_no),
      escapeCsvCell(r.return_status)
    ].join(",")
  );
  return [header, ...lines].join("\r\n");
}

// src/popup/popup.ts
var tabBtnContracts = document.getElementById("tab-btn-contracts");
var tabBtnAutofill = document.getElementById("tab-btn-autofill");
var panelContracts = document.getElementById("panel-contracts");
var panelAutofill = document.getElementById("panel-autofill");
var autofillBanner = document.getElementById("autofill-banner");
var autofillBannerText = document.getElementById("autofill-banner-text");
var lmisHostLabel = document.getElementById("lmis-host-label");
var lmisHostBadge = document.getElementById("lmis-host-badge");
var lmisHostUnapproved = document.getElementById("lmis-host-unapproved");
var btnApproveHost = document.getElementById("btn-approve-host");
var btnScanContracts = document.getElementById("btn-scan-contracts");
var btnCollectMore = document.getElementById("btn-collect-more");
var candidatePickerBox = document.getElementById("candidate-picker-box");
var candidateSelect = document.getElementById("candidate-select");
var candidateMeta = document.getElementById("candidate-meta");
var mappingBox = document.getElementById("mapping-box");
var mappingWarning = document.getElementById("mapping-warning");
var mapSelects = {
  laborName: document.getElementById("map-laborName"),
  laborId: document.getElementById("map-laborId"),
  passportNo: document.getElementById("map-passportNo"),
  jobPosition: document.getElementById("map-jobPosition"),
  returnStatus: document.getElementById("map-returnStatus")
};
var chkConfirmTable = document.getElementById("chk-confirm-contracts-table");
var chkRememberMapping = document.getElementById("chk-remember-mapping");
var btnApplyMapping = document.getElementById("btn-apply-mapping");
var previewSection = document.getElementById("contracts-preview-section");
var previewCountLabel = document.getElementById("preview-count-label");
var previewTbody = document.getElementById("contracts-preview-tbody");
var btnClearExtracted = document.getElementById("btn-clear-extracted");
var btnCopyContracts = document.getElementById("btn-copy-contracts");
var btnDownloadJson = document.getElementById("btn-download-json");
var btnDownloadCsv = document.getElementById("btn-download-csv");
var loadingState = document.getElementById("loading-state");
var emptyState = document.getElementById("empty-state");
var selectedState = document.getElementById("selected-state");
var applicantAvatar = document.getElementById("applicant-avatar");
var applicantFullName = document.getElementById("applicant-fullname");
var applicantId = document.getElementById("applicant-id");
var applicantPassport = document.getElementById("applicant-passport");
var applicantDestination = document.getElementById("applicant-destination");
var applicantJob = document.getElementById("applicant-job");
var applicantPob = document.getElementById("applicant-pob");
var applicantReligion = document.getElementById("applicant-religion");
var applicantDob = document.getElementById("applicant-dob");
var applicantTimestamp = document.getElementById("applicant-timestamp");
var btnAutofill = document.getElementById("btn-autofill");
var btnClear = document.getElementById("btn-clear");
var copyNameBtn = document.getElementById("copy-name");
var copyPassportBtn = document.getElementById("copy-passport");
var copyDobBtn = document.getElementById("copy-dob");
var currentApplicant = null;
var activeTabId = null;
var activeTabUrl = "";
var activeHostname = "";
var hostApproved = false;
var latestScanResult = null;
var selectedCandidate = null;
var verifiedMapping = {};
var verifiedMappingMode = "auto";
var extractedRecords = [];
var hasExplicitTableConfirmation = false;
function showBanner(message, isError = false) {
  if (!autofillBanner || !autofillBannerText) return;
  autofillBannerText.textContent = message;
  autofillBanner.style.display = "block";
  autofillBanner.style.backgroundColor = isError ? "rgba(225, 29, 72, 0.1)" : "var(--brand-emerald-light)";
  autofillBanner.style.color = isError ? "var(--danger-color)" : "var(--brand-emerald)";
  autofillBanner.style.borderColor = isError ? "rgba(225, 29, 72, 0.3)" : "var(--brand-emerald-border)";
  setTimeout(() => {
    autofillBanner.style.display = "none";
  }, 4500);
}
function switchTab(mode) {
  const isContracts = mode === "contracts";
  tabBtnContracts.classList.toggle("active", isContracts);
  tabBtnAutofill.classList.toggle("active", !isContracts);
  tabBtnContracts.setAttribute("aria-selected", String(isContracts));
  tabBtnAutofill.setAttribute("aria-selected", String(!isContracts));
  panelContracts.style.display = isContracts ? "flex" : "none";
  panelAutofill.style.display = isContracts ? "none" : "block";
}
function getInitials(name) {
  if (!name) return "AA";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
function formatTime(isoStr) {
  try {
    return new Date(isoStr).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "Just now";
  }
}
async function copyToClipboard(text, btn) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const originalHTML = btn.innerHTML;
      btn.innerHTML = `<span style="color:#10b981; font-size:10px; font-weight:bold;">\u2713</span>`;
      setTimeout(() => {
        btn.innerHTML = originalHTML;
      }, 1500);
    }
  } catch {
    const input = document.createElement("textarea");
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand("copy");
    document.body.removeChild(input);
  }
}
function downloadFile(filename, mimeType, content) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
async function refreshActiveHostStatus() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  activeTabUrl = tab?.url || "";
  activeHostname = extractHostname(activeTabUrl);
  if (!activeHostname) {
    lmisHostLabel.textContent = activeTabUrl.startsWith("chrome://") ? "Browser Internal Page" : "Unsupported Page";
    lmisHostBadge.textContent = "Unavailable";
    lmisHostBadge.className = "pill pill-muted";
    lmisHostUnapproved.style.display = "none";
    hostApproved = false;
    btnScanContracts.disabled = true;
    return;
  }
  lmisHostLabel.textContent = activeHostname;
  const customHosts = await getApprovedCustomLmisHosts();
  hostApproved = isApprovedLmisHost(activeHostname, customHosts);
  const originPattern = toOriginPermissionPattern(activeTabUrl);
  let hasPermission = hostApproved;
  if (hostApproved && originPattern && chrome.permissions?.contains) {
    try {
      hasPermission = await chrome.permissions.contains({ origins: [originPattern] });
    } catch {
      hasPermission = hostApproved;
    }
  }
  if (hostApproved && hasPermission) {
    lmisHostBadge.textContent = "Approved Host";
    lmisHostBadge.className = "pill pill-ok";
    lmisHostUnapproved.style.display = "none";
    btnScanContracts.disabled = false;
  } else {
    lmisHostBadge.textContent = "Approval Required";
    lmisHostBadge.className = "pill pill-warn";
    lmisHostUnapproved.style.display = "flex";
    btnScanContracts.disabled = true;
  }
}
function populateMappingDropdowns(candidate) {
  const fields = [
    "laborName",
    "laborId",
    "passportNo",
    "jobPosition",
    "returnStatus"
  ];
  fields.forEach((field) => {
    const selectEl = mapSelects[field];
    selectEl.innerHTML = "";
    const emptyOpt = document.createElement("option");
    emptyOpt.value = "";
    emptyOpt.textContent = "\u2014 Select Column \u2014";
    selectEl.appendChild(emptyOpt);
    candidate.headers.forEach((header, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = `${header || "(Unnamed)"} [Col ${idx + 1}]`;
      selectEl.appendChild(opt);
    });
    const mappedIdx = candidate.autoMapping[field];
    selectEl.value = mappedIdx !== void 0 ? String(mappedIdx) : "";
  });
}
function renderExtractedPreview() {
  if (!hasExplicitTableConfirmation || extractedRecords.length === 0) {
    previewSection.style.display = "none";
    return;
  }
  previewSection.style.display = "flex";
  previewCountLabel.textContent = `${extractedRecords.length} record${extractedRecords.length === 1 ? "" : "s"} ready for import`;
  previewTbody.innerHTML = "";
  extractedRecords.slice(0, 50).forEach((rec) => {
    const tr = document.createElement("tr");
    const cells = [
      String(rec.line),
      rec.passport_no || "\u2014",
      rec.labor_name || "\u2014",
      rec.labor_id || "\u2014",
      rec.return_status || "\u2014"
    ];
    cells.forEach((val, idx) => {
      const td = document.createElement("td");
      td.textContent = val;
      if (idx === 1 || idx === 3) td.className = "font-mono";
      tr.appendChild(td);
    });
    previewTbody.appendChild(tr);
  });
  if (extractedRecords.length > 50) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.textContent = `...and ${extractedRecords.length - 50} more extracted records included in export.`;
    tr.appendChild(td);
    previewTbody.appendChild(tr);
  }
}
function selectCandidateTable(candidate, mergeMode = false) {
  selectedCandidate = candidate;
  candidateMeta.textContent = `Structure: ${candidate.structureType} \u2022 Rows: ${candidate.rowCount} \u2022 ${candidate.confidenceReasons.join(
    " \u2022 "
  )}`;
  btnCollectMore.style.display = candidate.paginationDetected || candidate.virtualScrollDetected ? "inline-flex" : "none";
  populateMappingDropdowns(candidate);
  if (candidate.confidence === "high" && candidate.unresolvedRequiredFields.length === 0) {
    mappingBox.style.display = "none";
    verifiedMapping = { ...candidate.autoMapping };
    verifiedMappingMode = candidate.mappingSource;
    hasExplicitTableConfirmation = true;
    const { records } = buildRecordsFromCandidate(candidate, verifiedMapping);
    if (mergeMode) {
      const merged = mergeExtractedContractRecords(extractedRecords, records);
      extractedRecords = merged.merged;
      showBanner(`Collected ${merged.addedCount} additional row(s) (${extractedRecords.length} total).`);
    } else {
      extractedRecords = records;
      showBanner(`Detected Contracts table with ${records.length} record(s).`);
    }
    renderExtractedPreview();
  } else {
    hasExplicitTableConfirmation = false;
    if (!mergeMode) extractedRecords = [];
    renderExtractedPreview();
    mappingBox.style.display = "flex";
    chkConfirmTable.checked = candidate.hasContractsContext && candidate.unresolvedRequiredFields.length === 0;
    if (candidate.unresolvedRequiredFields.length > 0) {
      mappingWarning.textContent = `Unfamiliar layout or missing required fields (${candidate.unresolvedRequiredFields.join(
        ", "
      )}). Map the columns below and confirm this is the Contracts table before copying.`;
    } else {
      mappingWarning.textContent = "This table could not be confirmed automatically as the LMIS Contracts table. Review the column mapping and confirm explicitly before copying.";
    }
  }
}
async function handleScanContractsClick(mergeMode = false) {
  if (!activeTabId || !hostApproved) {
    showBanner("Approve this LMIS host before scanning.", true);
    return;
  }
  btnScanContracts.disabled = true;
  try {
    const savedMappings = await getSavedLmisMappingsForHost(activeHostname);
    const execResults = await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      func: scanPageDomForContracts,
      args: [savedMappings]
    });
    const scanResult = execResults?.[0]?.result;
    if (!scanResult || scanResult.candidates.length === 0) {
      candidatePickerBox.style.display = "none";
      mappingBox.style.display = "none";
      if (!mergeMode) {
        extractedRecords = [];
        hasExplicitTableConfirmation = false;
        renderExtractedPreview();
      }
      showBanner("No tables with applicant columns were found on this page.", true);
      return;
    }
    latestScanResult = scanResult;
    candidatePickerBox.style.display = "flex";
    candidateSelect.innerHTML = "";
    scanResult.candidates.forEach((cand) => {
      const opt = document.createElement("option");
      opt.value = cand.candidateId;
      opt.textContent = `${cand.contextLabel} (${cand.rowCount} rows \u2022 ${cand.confidence})`;
      candidateSelect.appendChild(opt);
    });
    const targetId = mergeMode && selectedCandidate ? selectedCandidate.candidateId : scanResult.recommendedCandidateId || scanResult.candidates[0].candidateId;
    candidateSelect.value = targetId;
    const chosen = scanResult.candidates.find((c) => c.candidateId === targetId) || scanResult.candidates[0];
    selectCandidateTable(chosen, mergeMode);
  } catch (err) {
    showBanner(err?.message || "Unable to read the active page table.", true);
  } finally {
    btnScanContracts.disabled = !hostApproved;
  }
}
async function handleCollectMoreClick() {
  if (!activeTabId || !hostApproved) return;
  btnCollectMore.disabled = true;
  try {
    const stepRes = await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      func: advanceContractsTablePageInTab
    });
    const outcome = stepRes?.[0]?.result;
    if (!outcome?.advanced) {
      showBanner(outcome?.detail || "No additional page or scroll rows found.", true);
      return;
    }
    await new Promise((r) => setTimeout(r, 750));
    await handleScanContractsClick(true);
  } catch (err) {
    showBanner(err?.message || "Failed to advance table pagination.", true);
  } finally {
    btnCollectMore.disabled = false;
  }
}
function renderAutofillUI(applicant) {
  currentApplicant = applicant;
  loadingState.style.display = "none";
  if (!applicant) {
    emptyState.style.display = "flex";
    selectedState.style.display = "none";
    return;
  }
  emptyState.style.display = "none";
  selectedState.style.display = "flex";
  applicantAvatar.textContent = getInitials(applicant.fullName);
  applicantFullName.textContent = applicant.fullName;
  applicantId.textContent = applicant.applicantId;
  applicantPassport.textContent = applicant.passportNumber || "\u2014";
  applicantDestination.textContent = applicant.destinationCountry || "Saudi Arabia";
  applicantJob.textContent = applicant.jobApplied || "Housemaid";
  applicantPob.textContent = applicant.placeOfBirth || "\u2014";
  applicantReligion.textContent = applicant.religion || "\u2014";
  applicantDob.textContent = applicant.dateOfBirth || "\u2014";
  applicantTimestamp.textContent = formatTime(applicant.selectedAt);
}
async function handleAutofillClick() {
  if (!currentApplicant) {
    showBanner("No candidate loaded in memory.", true);
    return;
  }
  btnAutofill.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      showBanner("No active browser tab found.", true);
      return;
    }
    if (tab.url?.startsWith("chrome://") || tab.url?.startsWith("edge://") || tab.url?.startsWith("about:")) {
      showBanner("Cannot autofill on internal browser pages.", true);
      return;
    }
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: executeAutofill,
      args: [currentApplicant]
    });
    const result = results?.[0]?.result;
    if (result?.success) {
      showBanner(`\u2713 Filled ${result.filledCount} field${result.filledCount > 1 ? "s" : ""} on page!`);
    } else {
      showBanner(result?.message || "No matching form fields found on this page.", true);
    }
  } catch (err) {
    showBanner(err?.message || "Failed to access active page for autofill.", true);
  } finally {
    btnAutofill.disabled = false;
  }
}
async function init() {
  await refreshActiveHostStatus();
  try {
    const current = await getSelectedApplicant();
    renderAutofillUI(current);
  } catch {
    renderAutofillUI(null);
  }
}
tabBtnContracts?.addEventListener("click", () => switchTab("contracts"));
tabBtnAutofill?.addEventListener("click", () => switchTab("autofill"));
btnApproveHost?.addEventListener("click", async () => {
  if (!activeHostname || !activeTabUrl) return;
  const originPattern = toOriginPermissionPattern(activeTabUrl);
  try {
    if (originPattern && chrome.permissions?.request) {
      const granted = await chrome.permissions.request({ origins: [originPattern] });
      if (!granted) {
        showBanner("Browser host permission was declined.", true);
        return;
      }
    }
    await addApprovedCustomLmisHost(activeHostname);
    await refreshActiveHostStatus();
    showBanner(`Approved LMIS host: ${activeHostname}`);
  } catch (err) {
    showBanner(err?.message || "Could not approve host.", true);
  }
});
btnScanContracts?.addEventListener("click", () => handleScanContractsClick(false));
btnCollectMore?.addEventListener("click", handleCollectMoreClick);
candidateSelect?.addEventListener("change", () => {
  if (!latestScanResult) return;
  const found = latestScanResult.candidates.find((c) => c.candidateId === candidateSelect.value);
  if (found) selectCandidateTable(found, false);
});
btnApplyMapping?.addEventListener("click", async () => {
  if (!selectedCandidate) return;
  if (!chkConfirmTable.checked) {
    showBanner("Please confirm this is the Ethiopian LMIS Contracts table.", true);
    return;
  }
  const manualMap = {};
  Object.keys(mapSelects).forEach((field) => {
    const val = mapSelects[field].value;
    if (val !== "") manualMap[field] = Number(val);
  });
  const built = buildRecordsFromCandidate(selectedCandidate, manualMap);
  if (built.unresolvedRequired.length > 0) {
    showBanner(
      `Map required column(s) first: ${built.unresolvedRequired.join(", ")}`,
      true
    );
    return;
  }
  verifiedMapping = manualMap;
  verifiedMappingMode = "manual_confirmed";
  hasExplicitTableConfirmation = true;
  extractedRecords = built.records;
  if (chkRememberMapping.checked && activeHostname && selectedCandidate.headerSignature) {
    await saveLmisLayoutMapping({
      host: activeHostname,
      headerSignature: selectedCandidate.headerSignature,
      headers: selectedCandidate.headers,
      mapping: manualMap
    });
  }
  mappingBox.style.display = "none";
  renderExtractedPreview();
  showBanner(`Prepared ${extractedRecords.length} Contracts record(s).`);
});
btnClearExtracted?.addEventListener("click", () => {
  extractedRecords = [];
  hasExplicitTableConfirmation = false;
  renderExtractedPreview();
});
btnCopyContracts?.addEventListener("click", async () => {
  if (!hasExplicitTableConfirmation || extractedRecords.length === 0) return;
  const bundle = buildLmisContractsExportBundle({
    sourceHost: activeHostname,
    sourceUrl: activeTabUrl,
    mappingMode: verifiedMappingMode,
    records: extractedRecords
  });
  await copyToClipboard(JSON.stringify(bundle, null, 2));
  showBanner(`Copied ${extractedRecords.length} LMIS Contracts record(s) to clipboard!`);
});
btnDownloadJson?.addEventListener("click", () => {
  if (!hasExplicitTableConfirmation || extractedRecords.length === 0) return;
  const bundle = buildLmisContractsExportBundle({
    sourceHost: activeHostname,
    sourceUrl: activeTabUrl,
    mappingMode: verifiedMappingMode,
    records: extractedRecords
  });
  downloadFile(
    `lmis_contracts_${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`,
    "application/json",
    JSON.stringify(bundle, null, 2)
  );
  showBanner("Downloaded JSON export.");
});
btnDownloadCsv?.addEventListener("click", () => {
  if (!hasExplicitTableConfirmation || extractedRecords.length === 0) return;
  const csv = buildLmisContractsCsv(extractedRecords);
  downloadFile(
    `lmis_contracts_${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.csv`,
    "text/csv;charset=utf-8",
    csv
  );
  showBanner("Downloaded CSV export.");
});
btnAutofill?.addEventListener("click", handleAutofillClick);
btnClear?.addEventListener("click", async () => {
  btnClear.disabled = true;
  try {
    await clearSelectedApplicant();
    renderAutofillUI(null);
  } finally {
    btnClear.disabled = false;
  }
});
copyNameBtn?.addEventListener("click", () => {
  if (currentApplicant?.fullName) copyToClipboard(currentApplicant.fullName, copyNameBtn);
});
copyPassportBtn?.addEventListener("click", () => {
  if (currentApplicant?.passportNumber) copyToClipboard(currentApplicant.passportNumber, copyPassportBtn);
});
copyDobBtn?.addEventListener("click", () => {
  if (currentApplicant?.dateOfBirth) copyToClipboard(currentApplicant.dateOfBirth, copyDobBtn);
});
onSelectedApplicantChange((updatedApplicant) => {
  renderAutofillUI(updatedApplicant);
});
document.addEventListener("DOMContentLoaded", init);
//# sourceMappingURL=popup.js.map
