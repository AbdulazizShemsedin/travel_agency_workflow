import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { toV1Call } from "../src/lib/api/v2/v1";
import {
  startVideoUploadV2,
  finishVideoUploadV2,
  uploadApplicantVideoV2,
  getApplicantMediaUrlV2,
  normalizeApplicantFields,
} from "../src/lib/api/v2/applicants";
import { uploadFileV2 } from "../src/lib/api/v2/documents";

function jsonResponse(body: any, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: {
      get: (h: string) =>
        h.toLowerCase() === "content-type"
          ? status >= 400
            ? "application/problem+json"
            : "application/json"
          : null,
    } as any,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

describe("Dedicated Applicant Video Upload Protocol (>4.5MB & /v1 Conformance)", () => {
  test("1. toV1Call maps start_video_upload and finish_video_upload to /v1/applicants/{name}/video/* with zero dropped fields", () => {
    const startCall = toV1Call(
      "/api/method/agency_tracking.api.applicant.write?op=start_video_upload",
      {
        applicant_name: "APP-00101",
        filename: "candidate_intro_10mb.mp4",
        size: 10 * 1024 * 1024,
      }
    );
    assert.ok(startCall);
    assert.equal(startCall.method, "POST");
    assert.equal(startCall.url, "/v1/applicants/APP-00101/video/start");
    assert.deepEqual(startCall.body, {
      filename: "candidate_intro_10mb.mp4",
      size: 10 * 1024 * 1024,
    });
    assert.deepEqual(startCall.dropped, []);

    const finishCall = toV1Call(
      "/api/method/agency_tracking.api.applicant.write?op=finish_video_upload",
      {
        applicant_name: "APP-00101",
        file_id: "file_99887766554433221100",
      }
    );
    assert.ok(finishCall);
    assert.equal(finishCall.method, "POST");
    assert.equal(finishCall.url, "/v1/applicants/APP-00101/video/finish");
    assert.deepEqual(finishCall.body, { file_id: "file_99887766554433221100" });
    assert.deepEqual(finishCall.dropped, []);
  });

  test("2. Dedicated video route requires applicant_name on /v1 and throws cleanly when missing", async () => {
    assert.throws(
      () =>
        toV1Call("/api/method/agency_tracking.api.applicant.write?op=start_video_upload", {
          filename: "test.mp4",
          size: 5_000_000,
        }),
      /missing applicant_name/i
    );

    await assert.rejects(
      () => startVideoUploadV2(undefined, "test.mp4", 5_000_000),
      /existing applicant record ID is required/i
    );
  });

  test("3. uploadFileV2 never falls back to /v1/files when /v1/uploads rejects video with start_video_upload (HTTP 417)", async () => {
    const originalFetch = globalThis.fetch;
    const calls: string[] = [];

    globalThis.fetch = (async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes("/v1/csrf-token")) {
        return jsonResponse({ csrf_token: "test_csrf" });
      }
      calls.push(urlStr);
      if (urlStr.includes("/v1/uploads")) {
        return jsonResponse(
          {
            status: 417,
            title: "Expectation Failed",
            detail: "A video is uploaded with applicant_api.start_video_upload.",
            kind: "ValidationError",
          },
          417
        );
      }
      return jsonResponse({ id: "file_should_not_happen" }, 201);
    }) as any;

    try {
      const smallVideo = new File([new Uint8Array(1024 * 1024)], "small_video.mp4", {
        type: "video/mp4",
      });
      await assert.rejects(
        () => uploadFileV2(smallVideo, false),
        (err: any) => {
          assert.equal(err?.statusCode, 417);
          assert.match(String(err?.message || ""), /start_video_upload/i);
          return true;
        }
      );
      assert.equal(
        calls.some((u) => u.includes("/v1/files") || u.includes("upload_file")),
        false,
        "uploadFileV2 must not fall back to /v1/files when backend requires start_video_upload"
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("4. Full >4.5MB dedicated video upload -> PUT -> finish -> experience_video -> playable URL", async () => {
    const originalFetch = globalThis.fetch;
    const originalXHR = globalThis.XMLHttpRequest;

    const apiCalls: Array<{ method: string; url: string; body: any }> = [];
    const xhrUploads: Array<{ method: string; url: string; headers: Record<string, string>; size: number }> = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes("/v1/csrf-token")) {
        return jsonResponse({ csrf_token: "test_csrf" });
      }
      const method = init?.method || "GET";
      const parsedBody =
        typeof init?.body === "string"
          ? JSON.parse(init.body)
          : init?.body;
      apiCalls.push({ method, url: urlStr, body: parsedBody });

      if (urlStr === "/v1/applicants/APP-00999/video/start") {
        return jsonResponse({
          upload_url: "https://r2-presigned.example.com/agency/APP-00999/video/large_10mb.mp4?X-Amz-Signature=abc",
          method: "PUT",
          headers: { "Content-Type": "video/mp4" },
          file_id: "file_aabbccddeeff00112233",
        });
      }

      if (urlStr === "/v1/applicants/APP-00999/video/finish") {
        return jsonResponse({
          name: "APP-00999",
          experience_video: "file_aabbccddeeff00112233",
          file_id: "file_aabbccddeeff00112233",
        });
      }

      if (urlStr === "/v1/applicants/APP-00999/media/experience_video/url") {
        return jsonResponse({
          url: "https://r2-presigned.example.com/signed-play/large_10mb.mp4?expires=7200",
          expires_in: 7200,
        });
      }

      throw new Error(`Unexpected fetch URL in video test: ${method} ${urlStr}`);
    }) as any;

    class MockXMLHttpRequest {
      method = "";
      url = "";
      headers: Record<string, string> = {};
      status = 200;
      statusText = "OK";
      responseText = "";
      upload: Record<string, any> = {};
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      open(m: string, u: string) {
        this.method = m;
        this.url = u;
      }
      setRequestHeader(k: string, v: string) {
        this.headers[k] = v;
      }
      send(data: File) {
        xhrUploads.push({
          method: this.method,
          url: this.url,
          headers: { ...this.headers },
          size: data.size,
        });
        if (this.upload?.onprogress) {
          this.upload.onprogress({ lengthComputable: true, loaded: data.size, total: data.size });
        }
        this.onload?.();
      }
    }

    globalThis.XMLHttpRequest = MockXMLHttpRequest as any;

    try {
      const largeBytes = 6 * 1024 * 1024; // 6 MB (> 4.5 MB proxy threshold)
      const largeVideo = new File([new Uint8Array(largeBytes)], "large_10mb.mp4", {
        type: "video/mp4",
      });

      const { fileId } = await uploadApplicantVideoV2("APP-00999", largeVideo);

      assert.equal(fileId, "file_aabbccddeeff00112233");
      assert.equal(apiCalls[0].method, "POST");
      assert.equal(apiCalls[0].url, "/v1/applicants/APP-00999/video/start");
      assert.deepEqual(apiCalls[0].body, {
        filename: "large_10mb.mp4",
        size: largeBytes,
      });

      assert.equal(xhrUploads.length, 1);
      assert.equal(xhrUploads[0].method, "PUT");
      assert.ok(xhrUploads[0].url.startsWith("https://r2-presigned.example.com/"));
      assert.equal(xhrUploads[0].headers["Content-Type"], "video/mp4");
      assert.equal(xhrUploads[0].size, largeBytes);

      assert.equal(apiCalls[1].method, "POST");
      assert.equal(apiCalls[1].url, "/v1/applicants/APP-00999/video/finish");
      assert.deepEqual(apiCalls[1].body, { file_id: "file_aabbccddeeff00112233" });

      // Ensure no generic upload endpoints were called
      assert.equal(
        apiCalls.some((c) => c.url.includes("/v1/uploads") || c.url.includes("/v1/files")),
        false
      );

      // Verify payload attachment & signed playback URL retrieval
      const normalized = normalizeApplicantFields({
        full_name: "FATUMA HASSEN",
        experience_video: fileId,
      });
      assert.equal(normalized.experience_video, "file_aabbccddeeff00112233");

      const media = await getApplicantMediaUrlV2("APP-00999", "experience_video");
      assert.equal(media.url, "https://r2-presigned.example.com/signed-play/large_10mb.mp4?expires=7200");
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.XMLHttpRequest = originalXHR;
    }
  });

  test("5. Form video handlers never call uploadFileV2 (generic /v1/uploads or /v1/files)", () => {
    const regFormSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/applicant/ApplicantRegistrationForm.tsx"),
      "utf8"
    );
    const step2Src = fs.readFileSync(
      path.join(process.cwd(), "src/components/applicant/steps/Step2EducationExperience.tsx"),
      "utf8"
    );

    const regVideoBlockMatch = regFormSrc.match(/const handleVideoUpload = async[\s\S]*?const handleFileUpload = async/);
    assert.ok(regVideoBlockMatch, "handleVideoUpload block must exist in ApplicantRegistrationForm.tsx");
    assert.equal(
      regVideoBlockMatch[0].includes("uploadFileV2"),
      false,
      "handleVideoUpload in ApplicantRegistrationForm.tsx must never call uploadFileV2"
    );

    assert.equal(
      step2Src.includes("uploadFileV2"),
      false,
      "Step2EducationExperience.tsx must never import or call uploadFileV2 for candidate video"
    );
  });
});
