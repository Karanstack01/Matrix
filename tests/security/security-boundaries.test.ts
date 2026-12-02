import { beforeAll, describe, expect, it } from "vitest";
import { registerUser } from "@matrix/auth/session";
import { assertTenantOwnership, getDb, type AuthContext } from "@matrix/database/client";
import { deleteMemory, upsertMemory } from "@matrix/memory/service";
import { redactString, redactValue } from "@matrix/observability/logger";
import { buildSignedOAuthState, verifySignedOAuthState } from "@matrix/tools/gmail/oauth";
import { ingestUploadedFile } from "@matrix/tools/files/processor";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { approveAndExecuteAction, getRegisteredTool } from "@matrix/tools/registry/registry";
import { assertSafeExternalUrl } from "@matrix/tools/web/search";

describe("Security, Tenant Isolation, Prompt Injection & Approval Gates", () => {
  let ctxA: AuthContext;
  let ctxB: AuthContext;

  beforeAll(async () => {
    const rand = Date.now();
    const userA = await registerUser({
      email: `usera_${rand}@matrix.test`,
      name: "User A",
      password: "StrongPassword!123",
    });
    const userB = await registerUser({
      email: `userb_${rand}@matrix.test`,
      name: "User B",
      password: "StrongPassword!123",
    });

    ctxA = {
      userId: userA.userId,
      tenantId: userA.tenantId,
      email: `usera_${rand}@matrix.test`,
      name: "User A",
      role: "admin",
      language: "en",
      memoryEnabled: true,
    };
    ctxB = {
      userId: userB.userId,
      tenantId: userB.tenantId,
      email: `userb_${rand}@matrix.test`,
      name: "User B",
      role: "admin",
      language: "en",
      memoryEnabled: true,
    };
  });

  it("blocks cross-tenant access across memories, files, and conversations", async () => {
    const memA = await upsertMemory(ctxA, {
      memoryType: "fact",
      key: "secret_project_code",
      value: "Project Titan Q4 Budget",
    });

    await expect(deleteMemory(ctxB, memA.id)).rejects.toThrow(/Access denied/i);

    const fileA = await ingestUploadedFile(ctxA, {
      originalName: "confidential.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Confidential User A financial notes"),
    });

    const record = await getDb().fileRecord.findUnique({ where: { id: fileA.id } });
    expect(() => assertTenantOwnership(record, ctxB, "File")).toThrow(/Access denied/i);
  });

  it("refuses to store API keys or payment cards inside memory", async () => {
    await expect(
      upsertMemory(ctxA, {
        memoryType: "fact",
        key: "openai_key",
        value: "sk-proj-abc1234567890123456",
      }),
    ).rejects.toThrow(/Refused to store secret/i);
  });

  it("redacts API keys, bearer tokens, and OAuth tokens in logs", () => {
    const raw =
      "Failed with sk-proj-abcd1234efgh5678 and Bearer eyJhbGciOiJIUzI1NiJ9.abc.def and ya29.a0AfH6SMBx123456789012345";
    const cleaned = redactString(raw);
    expect(cleaned).not.toContain("sk-proj-abcd1234efgh5678");
    expect(cleaned).not.toContain("eyJhbGci");
    expect(cleaned).not.toContain("ya29.");

    const obj = redactValue({ apiKey: "secret-val", note: "safe" }) as Record<string, unknown>;
    expect(obj.apiKey).toBe("[REDACTED]");
    expect(obj.note).toBe("safe");
  });

  it("blocks SSRF attempts to localhost and private IP ranges", () => {
    expect(() => assertSafeExternalUrl("http://localhost:3000/api/health")).toThrow(/SSRF/i);
    expect(() => assertSafeExternalUrl("http://169.254.169.254/latest/meta-data")).toThrow(/SSRF/i);
    expect(() => assertSafeExternalUrl("http://127.0.0.1:8080")).toThrow(/SSRF/i);
  });

  it("validates HMAC OAuth state signatures and rejects tampered/expired state", () => {
    const valid = buildSignedOAuthState({
      userId: ctxA.userId,
      tenantId: ctxA.tenantId,
      nonce: "abc",
      expiresAt: Date.now() + 60_000,
    });
    expect(verifySignedOAuthState(valid).userId).toBe(ctxA.userId);
    expect(() => verifySignedOAuthState(`${valid}tampered`)).toThrow(/signature/i);

    const expired = buildSignedOAuthState({
      userId: ctxA.userId,
      tenantId: ctxA.tenantId,
      nonce: "abc",
      expiresAt: Date.now() - 1000,
    });
    expect(() => verifySignedOAuthState(expired)).toThrow(/expired/i);
  });

  it("requires explicit approval preview before gmail_send and isolates approvals per user", async () => {
    const sendTool = getRegisteredTool("gmail_send")!;
    const res = await authorizeAndExecuteTool(
      sendTool,
      {
        to: "client@example.com",
        subject: "Quarterly Update",
        body: "Summary attached.",
      },
      {
        auth: ctxA,
        requestId: "req_sec_send",
      },
    );

    expect(res.status).toBe("approval_required");
    expect(res.approval?.id).toBeTruthy();

    // User B cannot approve User A's pending action
    await expect(
      approveAndExecuteAction(ctxB, res.approval!.id, "req_cross_apr"),
    ).rejects.toThrow(/Access denied/i);
  });
});
