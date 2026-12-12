import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { prepareBackendSpreadsheetDownload } from "../src/lib/utils/reportExport";
import { exportGroupScheduleBioXlsV2 } from "../src/lib/api/v2/reports";

describe("Export for Te'shir spreadsheet format detection & normalization", () => {
  test("1. Aligns OOXML (.xlsx) bytes returned under a .xls server filename to .xlsx without BOM tampering", async () => {
    const pkBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]);
    const blob = new Blob([pkBytes], { type: "application/vnd.ms-excel" });
    Object.defineProperty(blob, "filename", {
      value: "Group_Schedule_Bio_Applicants_2026-12-07.xls",
    });

    const prepared = await prepareBackendSpreadsheetDownload(
      blob,
      "Group_Schedule_Bio_Applicants_2026-12-07"
    );
    assert.equal(prepared.format, "xlsx");
    assert.equal(prepared.filename, "Group_Schedule_Bio_Applicants_2026-12-07.xlsx");

    const outBytes = new Uint8Array(await prepared.blob.arrayBuffer());
    assert.deepEqual(Array.from(outBytes), Array.from(pkBytes));
  });

  test("2. Preserves legacy BIFF (.xls) OLE2 bytes without prepending UTF-8 BOM", async () => {
    const ole2Bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const blob = new Blob([ole2Bytes], { type: "application/vnd.ms-excel" });
    Object.defineProperty(blob, "filename", {
      value: "Group_Schedule_Bio_Applicants_2026-12-07.xls",
    });

    const prepared = await prepareBackendSpreadsheetDownload(
      blob,
      "Group_Schedule_Bio_Applicants_2026-12-07"
    );
    assert.equal(prepared.format, "xls");
    assert.equal(prepared.filename, "Group_Schedule_Bio_Applicants_2026-12-07.xls");

    const outBytes = new Uint8Array(await prepared.blob.arrayBuffer());
    assert.deepEqual(Array.from(outBytes), Array.from(ole2Bytes));
  });

  test("3. Preserves HTML/SpreadsheetML .xls content cleanly as .xls without CSV re-wrapping", async () => {
    const html = "<html><body><table><tr><th>Name</th><th>Passport</th></tr><tr><td>AMINA</td><td>EP123</td></tr></table></body></html>";
    const blob = new Blob([html], { type: "application/vnd.ms-excel" });

    const prepared = await prepareBackendSpreadsheetDownload(
      blob,
      "Group_Schedule_Bio_Applicants_2026-12-07"
    );
    assert.equal(prepared.format, "xls");
    assert.equal(prepared.filename, "Group_Schedule_Bio_Applicants_2026-12-07.xls");
    assert.equal(await prepared.blob.text(), html);
  });

  test("4. Unwraps JSON byte-array or base64 filecontent responses back into valid workbook bytes", async () => {
    const pkBytes = [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00];
    const byteArrayBlob = new Blob([JSON.stringify(pkBytes)], { type: "application/vnd.ms-excel" });

    const fromByteArray = await prepareBackendSpreadsheetDownload(
      byteArrayBlob,
      "Group_Schedule_Bio_Applicants_2026-12-07"
    );
    assert.equal(fromByteArray.format, "xlsx");
    assert.equal(fromByteArray.filename, "Group_Schedule_Bio_Applicants_2026-12-07.xlsx");
    assert.deepEqual(Array.from(new Uint8Array(await fromByteArray.blob.arrayBuffer())), pkBytes);

    const b64 = Buffer.from(pkBytes).toString("base64");
    const jsonObjBlob = new Blob([JSON.stringify({ filecontent: b64 })], {
      type: "application/vnd.ms-excel",
    });
    const fromBase64 = await prepareBackendSpreadsheetDownload(
      jsonObjBlob,
      "Group_Schedule_Bio_Applicants_2026-12-07"
    );
    assert.equal(fromBase64.format, "xlsx");
    assert.deepEqual(Array.from(new Uint8Array(await fromBase64.blob.arrayBuffer())), pkBytes);
  });

  test("5. Throws on JSON error payloads instead of downloading corrupt spreadsheet files", async () => {
    const errBlob = new Blob([JSON.stringify({ detail: "No Saudi candidates found" })], {
      type: "application/octet-stream",
    });

    await assert.rejects(
      () => prepareBackendSpreadsheetDownload(errBlob, "Group_Schedule_Bio_Applicants_2026-12-07"),
      /No Saudi candidates found/
    );
  });

  test("6. exportGroupScheduleBioXlsV2 calls /v1/exports/group-schedule-bio.xls and extracts Content-Disposition filename", async () => {
    const originalFetch = globalThis.fetch;
    let calledUrl = "";
    const pkBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);

    globalThis.fetch = (async (url: any) => {
      calledUrl = String(url);
      return new Response(pkBytes, {
        status: 200,
        headers: {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": 'attachment; filename="Group_Schedule_Bio_Applicants_2026-12-07.xls"',
        },
      });
    }) as any;

    try {
      const blob = await exportGroupScheduleBioXlsV2(["APP-0001", "APP-0002"]);
      assert.equal(calledUrl, "/v1/exports/group-schedule-bio.xls?applicants=APP-0001%2CAPP-0002");
      const prepared = await prepareBackendSpreadsheetDownload(blob, "fallback");
      assert.equal(prepared.format, "xlsx");
      assert.equal(prepared.filename, "Group_Schedule_Bio_Applicants_2026-12-07.xlsx");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
