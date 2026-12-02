import { getEnv } from "../src/config/env";
import { getDb } from "../src/database/client";
import { hashPassword } from "../src/auth/password";

async function main() {
  getEnv();
  const prisma = getDb();

  const demoEmail = "alex@matrix.local";
  let user = await prisma.user.findUnique({ where: { email: demoEmail } });

  if (!user) {
    const passwordHash = await hashPassword("MatrixDemo!2026");
    user = await prisma.user.create({
      data: {
        email: demoEmail,
        name: "Alex Morgan",
        passwordHash,
        role: "admin",
        language: "en",
      },
    });
  }

  let tenant = await prisma.tenant.findUnique({
    where: { slug: "matrix-demo-workspace" },
  });
  if (!tenant) {
    tenant = await prisma.tenant.create({
      data: {
        name: "Matrix Core Workspace",
        slug: "matrix-demo-workspace",
        plan: "pro",
      },
    });
  }

  await prisma.membership.upsert({
    where: { userId_tenantId: { userId: user.id, tenantId: tenant.id } },
    create: { userId: user.id, tenantId: tenant.id, role: "owner" },
    update: {},
  });

  const existingProject = await prisma.project.findFirst({
    where: { tenantId: tenant.id, userId: user.id, name: "Q4 Operations & Finance" },
  });
  const project =
    existingProject ??
    (await prisma.project.create({
      data: {
        tenantId: tenant.id,
        userId: user.id,
        name: "Q4 Operations & Finance",
        description:
          "Cash-flow modeling, supplier sourcing comparisons, and operational SOP standardization.",
        industry: "Manufacturing & SaaS Operations",
        location: "Delhi NCR",
        currency: "INR",
        instructions:
          "Use INR for domestic procurement comparisons unless USD is explicitly requested.",
      },
    }));

  const existingMemory = await prisma.memory.findFirst({
    where: { tenantId: tenant.id, userId: user.id, key: "preferred_reporting_style" },
  });
  if (!existingMemory) {
    await prisma.memory.create({
      data: {
        tenantId: tenant.id,
        userId: user.id,
        projectId: project.id,
        memoryType: "preference",
        key: "preferred_reporting_style",
        value: "Concise executive summary followed by deterministic tables and verifiable action items.",
        source: "user_explicit",
        confidence: 1.0,
        confirmed: true,
        enabled: true,
      },
    });
  }

  console.log("Seeded development workspace:");
  console.log("  Email:    alex@matrix.local");
  console.log("  Password: MatrixDemo!2026");
  console.log(`  TenantId: ${tenant.id}`);
  console.log(`  Project:  ${project.name}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
