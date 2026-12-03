import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as approveRoute } from "@/app/api/actions/[id]/approve/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import {
  DELETE as driveDelete,
  GET as driveGet,
  PATCH as drivePatch,
  POST as drivePost,
} from "@/app/api/tools/drive/route";
import { SESSION_COOKIE_NAME } from "@matrix/auth/session";
import { encryptSecret } from "@matrix/config/crypto";
import { getDb, type AuthContext } from "@matrix/database/client";
import { classifyIntentDeterministically } from "@matrix/orchestrator/intent-classifier";

function makeJsonReq(url: string, method: string, body?: unknown, cookie?: string): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function makeMultipartReq(url: string, fd: FormData, cookie?: string): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      ...(cookie ? { cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {}),
    },
    body: fd,
  });
}

describe("Module 4: Google Drive Integration (drive.file Minimum Scope, Upload/Create/Read/Edit & Approval Delete)", () => {
  let ctxA: AuthContext;
  let cookieA = "";
  let cookieB = "";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeAll(async () => {
    const suffix = Date.now();
    const password = "StrongPassword!2026";
    const emailA = `drive_a_${suffix}@matrix.test`;
    const emailB = `drive_b_${suffix}@matrix.test`;

    const regA = await registerRoute(
      makeJsonReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailA,
        name: "Drive User A",
        password,
      }),
    );
    cookieA = regA.cookies.get(SESSION_COOKIE_NAME)!.value;

    const uA = await getDb().user.findUniqueOrThrow({
      where: { email: emailA },
      include: { memberships: true },
    });
    ctxA = {
      userId: uA.id,
      tenantId: uA.memberships[0]!.tenantId,
      email: uA.email,
      name: uA.name,
      role: "admin",
      language: "en",
      memoryEnabled: true,
    };

    const regB = await registerRoute(
      makeJsonReq("http://localhost:3000/api/auth/register", "POST", {
        email: emailB,
        name: "Drive User B",
        password,
      }),
    );
    cookieB = regB.cookies.get(SESSION_COOKIE_NAME)!.value;

    // Seed Org A Google integration initially WITHOUT Drive scopes
    const encAccess = encryptSecret("ya29.drive-fake-access");
    const encRefresh = encryptSecret("1//drive-fake-refresh");
    const integration = await getDb().integration.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        provider: "google",
        googleAccountId: `goog-drv-${suffix}`,
        accountEmail: "docs@orga.example",
        scopes: "https://www.googleapis.com/auth/gmail.readonly",
        status: "connected",
        lastSyncedAt: new Date(),
      },
    });
    await getDb().oAuthCredential.create({
      data: {
        tenantId: ctxA.tenantId,
        userId: ctxA.userId,
        integrationId: integration.id,
        accessCiphertext: encAccess.ciphertext,
        accessIv: encAccess.iv,
        accessTag: encAccess.authTag,
        refreshCiphertext: encRefresh.ciphertext,
        refreshIv: encRefresh.iv,
        refreshTag: encRefresh.authTag,
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: "https://www.googleapis.com/auth/gmail.readonly",
      },
    });
  });

  async function setOrgAScopes(scopeStr: string) {
    await getDb().integration.update({
      where: {
        tenantId_userId_provider: {
          tenantId: ctxA.tenantId,
          userId: ctxA.userId,
          provider: "google",
        },
      },
      data: { scopes: scopeStr },
    });
    await getDb().oAuthCredential.updateMany({
      where: { tenantId: ctxA.tenantId, userId: ctxA.userId },
      data: { scopes: scopeStr },
    });
  }

  it("enforces drive.file vs drive.readonly least-privilege permissions and supports full Drive lifecycle", async () => {
    // 1. Without any Drive scope, GET /api/tools/drive returns 403 MISSING_SCOPE
    const denyNoScope = await driveGet(
      makeJsonReq("http://localhost:3000/api/tools/drive?q=SOP", "GET", undefined, cookieA),
    );
    expect(denyNoScope.status).toBe(403);
    expect(((await denyNoScope.json()) as { error: { code: string } }).error.code).toBe("MISSING_SCOPE");

    const calls: Array<{ url: string; method: string; bodyText?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const bodyText =
          typeof init?.body === "string"
            ? init.body
            : init?.body instanceof Uint8Array
              ? Buffer.from(init.body).toString("utf8")
              : undefined;
        calls.push({ url, method, bodyText });

        if (url.includes("/drive/v3/files?") && method === "GET") {
          return new Response(
            JSON.stringify({
              files: [
                {
                  id: "drv_doc_1",
                  name: "Q4 Textile SOP",
                  mimeType: "application/vnd.google-apps.document",
                  modifiedTime: "2026-12-03T05:00:00Z",
                  webViewLink: "https://docs.google.com/document/d/drv_doc_1/edit",
                  size: "4096",
                },
                {
                  id: "drv_txt_2",
                  name: "dispatch-notes.md",
                  mimeType: "text/markdown",
                  modifiedTime: "2026-12-03T06:00:00Z",
                  size: "512",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/drive/v3/files/drv_doc_1/export")) {
          return new Response(
            "Section 1: Quality Inspection\nAll fabric lots require AQL 2.5 sampling before dispatch.",
            { status: 200, headers: { "Content-Type": "text/plain" } },
          );
        }

        if (url.includes("/drive/v3/files/drv_doc_1?") && method === "GET") {
          return new Response(
            JSON.stringify({
              id: "drv_doc_1",
              name: "Q4 Textile SOP",
              mimeType: "application/vnd.google-apps.document",
              webViewLink: "https://docs.google.com/document/d/drv_doc_1/edit",
              size: "4096",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/upload/drive/v3/files?uploadType=multipart") && method === "POST") {
          return new Response(
            JSON.stringify({
              id: "drv_created_99",
              name: bodyText?.includes("dispatch-upload.txt")
                ? "dispatch-upload.txt"
                : "New Q4 Checklist.md",
              mimeType: "text/markdown",
              webViewLink: "https://drive.google.com/file/d/drv_created_99/view",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/drive/v3/files/drv_txt_2?") && method === "PATCH") {
          const bodyObj = bodyText ? (JSON.parse(bodyText) as { name?: string }) : {};
          return new Response(
            JSON.stringify({
              id: "drv_txt_2",
              name: bodyObj.name || "dispatch-notes-v2.md",
              mimeType: "text/markdown",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/drive/v3/files/drv_doc_1") && method === "PATCH") {
          return new Response(
            JSON.stringify({ id: "drv_doc_1", trashed: true }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.includes("/drive/v3/files/drv_doc_1") && method === "DELETE") {
          return new Response(null, { status: 204 });
        }

        return new Response("{}", { status: 404 });
      }),
    );

    // 2. Grant restricted drive.readonly ONLY -> reads work (full_drive), writes blocked with 403 MISSING_SCOPE
    await setOrgAScopes("https://www.googleapis.com/auth/drive.readonly");

    const roSearch = await driveGet(
      makeJsonReq("http://localhost:3000/api/tools/drive?q=SOP", "GET", undefined, cookieA),
    );
    expect(roSearch.status).toBe(200);
    const roSearchJson = (await roSearch.json()) as {
      scopeMode: string;
      files: Array<{ id: string }>;
    };
    expect(roSearchJson.scopeMode).toBe("full_drive");
    expect(roSearchJson.files).toHaveLength(2);

    const denyWriteWithReadonly = await drivePost(
      makeJsonReq(
        "http://localhost:3000/api/tools/drive",
        "POST",
        { action: "create", name: "ShouldFail.md", content: "hello" },
        cookieA,
      ),
    );
    expect(denyWriteWithReadonly.status).toBe(403);
    expect(((await denyWriteWithReadonly.json()) as { error: { code: string } }).error.code).toBe(
      "MISSING_SCOPE",
    );

    // 3. Grant minimum Phase 3D scope ONLY: https://www.googleapis.com/auth/drive.file
    await setOrgAScopes("https://www.googleapis.com/auth/drive.file");

    const appSearch = await driveGet(
      makeJsonReq("http://localhost:3000/api/tools/drive?q=SOP", "GET", undefined, cookieA),
    );
    expect(appSearch.status).toBe(200);
    const appSearchJson = (await appSearch.json()) as {
      connected: boolean;
      scopeMode: string;
      files: Array<{ id: string; name: string }>;
    };
    expect(appSearchJson.connected).toBe(true);
    expect(appSearchJson.scopeMode).toBe("app_files");
    expect(appSearchJson.files[0]!.name).toBe("Q4 Textile SOP");

    // Read/export Google Doc
    const readDoc = await driveGet(
      makeJsonReq("http://localhost:3000/api/tools/drive?fileId=drv_doc_1", "GET", undefined, cookieA),
    );
    expect(readDoc.status).toBe(200);
    const readDocJson = (await readDoc.json()) as {
      file: { id: string; contentText: string; scopeMode: string };
    };
    expect(readDocJson.file.contentText).toContain("AQL 2.5");
    expect(readDocJson.file.scopeMode).toBe("app_files");

    // AI summarize fallback/snapshot (quarantined untrusted data)
    const sumRes = await drivePost(
      makeJsonReq(
        "http://localhost:3000/api/tools/drive",
        "POST",
        { action: "ai_summarize", fileId: "drv_doc_1" },
        cookieA,
      ),
    );
    expect(sumRes.status).toBe(200);
    const sumJson = (await sumRes.json()) as { ok: boolean; summary: string };
    expect(sumJson.ok).toBe(true);
    expect(sumJson.summary).toContain("Q4 Textile SOP");

    // JSON create file (multipart to Google Drive)
    const createRes = await drivePost(
      makeJsonReq(
        "http://localhost:3000/api/tools/drive",
        "POST",
        {
          action: "create",
          name: "New Q4 Checklist.md",
          mimeType: "text/markdown",
          content: "# Q4 Checklist\n- Verify loom calibration",
        },
        cookieA,
      ),
    );
    expect(createRes.status).toBe(201);
    const createJson = (await createRes.json()) as { created: boolean; file: { id: string } };
    expect(createJson.created).toBe(true);
    expect(createJson.file.id).toBe("drv_created_99");

    // Multipart upload via FormData
    const fd = new FormData();
    fd.append(
      "file",
      new File(["Uploaded lot certificate payload"], "dispatch-upload.txt", {
        type: "text/plain",
      }),
    );
    const uploadRes = await drivePost(
      makeMultipartReq("http://localhost:3000/api/tools/drive", fd, cookieA),
    );
    expect(uploadRes.status).toBe(201);
    const uploadJson = (await uploadRes.json()) as { uploaded: boolean; file: { name: string } };
    expect(uploadJson.uploaded).toBe(true);
    expect(uploadJson.file.name).toBe("dispatch-upload.txt");

    // PATCH rename permitted file
    const patchRes = await drivePatch(
      makeJsonReq(
        "http://localhost:3000/api/tools/drive",
        "PATCH",
        { fileId: "drv_txt_2", name: "dispatch-notes-v2.md" },
        cookieA,
      ),
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { updated: boolean; file: { name: string } };
    expect(patchJson.updated).toBe(true);
    expect(patchJson.file.name).toBe("dispatch-notes-v2.md");

    // DELETE MUST return 202 approval_required and NOT mutate Google Drive yet
    const deleteCallsBefore = calls.filter(
      (c) => c.method === "DELETE" || (c.method === "PATCH" && c.url.includes("drv_doc_1")),
    );
    expect(deleteCallsBefore).toHaveLength(0);

    const queueDel = await driveDelete(
      makeJsonReq(
        "http://localhost:3000/api/tools/drive?fileId=drv_doc_1",
        "DELETE",
        undefined,
        cookieA,
      ),
    );
    expect(queueDel.status).toBe(202);
    const delApprovalId = ((await queueDel.json()) as { approval: { id: string } }).approval.id;

    // Cross-tenant security: Org B CANNOT approve Org A's Drive deletion
    const crossTenantApprove = await approveRoute(
      makeJsonReq(`http://localhost:3000/api/actions/${delApprovalId}/approve`, "POST", {}, cookieB),
      { params: Promise.resolve({ id: delApprovalId }) },
    );
    expect(crossTenantApprove.status).toBe(403);
    expect(
      calls.filter(
        (c) => c.method === "DELETE" || (c.method === "PATCH" && c.url.includes("drv_doc_1")),
      ),
    ).toHaveLength(0);

    // Org A approves deletion -> executes Drive trash PATCH
    const approveDel = await approveRoute(
      makeJsonReq(`http://localhost:3000/api/actions/${delApprovalId}/approve`, "POST", {}, cookieA),
      { params: Promise.resolve({ id: delApprovalId }) },
    );
    expect(approveDel.status).toBe(200);
    const approveJson = (await approveDel.json()) as {
      result: { output: { deleted: boolean; mode: string } };
    };
    expect(approveJson.result.output.deleted).toBe(true);
    expect(approveJson.result.output.mode).toBe("trashed");
  });

  it("routes Google Drive search, create, summarize, and delete intents cleanly", () => {
    const searchIntent = classifyIntentDeterministically("Search my Google Drive for vendor contracts");
    expect(searchIntent.suggestedTools).toContain("drive_search");

    const summarizeIntent = classifyIntentDeterministically("Read and summarize the Google Doc from my Drive");
    expect(summarizeIntent.suggestedTools).toContain("drive_read_file");

    const createIntent = classifyIntentDeterministically("Create a new Google Doc for onboarding");
    expect(createIntent.suggestedTools).toContain("drive_create_file");

    const deleteIntent = classifyIntentDeterministically("Delete the old draft file from my Google Drive");
    expect(deleteIntent.suggestedTools).toContain("drive_delete_file");
    expect(deleteIntent.risk).toBe("high");
  });
});
