# MATRIX Data Model

See `prisma/schema.prisma` (local SQLite) and `prisma/schema.postgres.prisma` (production PostgreSQL + pgvector).
Core entities: `User`, `Tenant`, `Membership`, `Session`, `Project`, `Conversation`, `Message`, `FileRecord`, `FileChunk`, `Memory`, `ModelProvider`, `EncryptedSecret`, `ModelUsage`, `Integration`, `OAuthCredential`, `ToolPermission`, `ToolExecution`, `Approval`, `AuditLog`, `Evaluation`, `FollowupSuggestion`, `Feedback`, `Job`, `WaitlistEntry`.
Every tenant-scoped entity includes `tenantId` and `userId` ownership checked via `assertTenantOwnership`.
