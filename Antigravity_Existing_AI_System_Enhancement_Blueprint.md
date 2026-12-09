# Antigravity Implementation Blueprint

## Integrating Perisclaw-Style AI Executive Assistant Capabilities into an Existing AI System

**Document type:** Engineering implementation specification and
Antigravity master prompt\
**Implementation approach:** Audit-first, incremental, non-destructive
enhancement\
**Primary objective:** Extend the existing AI system with agent
orchestration, tool calling, MCP connectivity, memory, tasks, reminders,
Missions, automations, approvals, and execution observability---without
rebuilding or disrupting working functionality.

------------------------------------------------------------------------

# 1. Instructions to Antigravity: Read This First

You are acting as a **principal software architect, senior full-stack
engineer, AI agent engineer, security engineer, and QA lead**.

Your assignment is to inspect and carefully enhance my **existing AI
application**. The application already exists and may already contain
some of the requested functionality. Your job is not to create a
replacement application.

## 1.1 Non-negotiable rules

1.  **Do not rebuild the application.**
2.  **Do not replace the existing architecture, framework, database,
    authentication, UI, API layer, or deployment setup merely because
    you prefer another approach.**
3.  **Do not delete, rename, overwrite, or refactor working modules
    unless a demonstrated technical issue makes it necessary and I
    explicitly approve the change.**
4.  Before implementation, inspect the repository, understand the
    current architecture, and identify existing functionality.
5.  If a requested capability already exists and works, preserve it. Do
    not create a duplicate module, table, API, route, background worker,
    or UI.
6.  If a capability partially exists, extend the existing implementation
    rather than replacing it.
7.  Implement only genuinely missing functionality.
8.  Preserve existing user data, integrations, credentials, database
    records, API contracts, and business logic.
9.  Do not run destructive database migrations, reset databases, clear
    tables, or change production data.
10. Do not modify production secrets, OAuth credentials, callback URLs,
    DNS, deployment configuration, or billing settings without explicit
    approval.
11. Do not silently change existing behavior. Any behavior change must
    be documented and approved.
12. Do not claim that something works until it has been tested and
    verified.
13. Do not fabricate files, environment variables, endpoints, database
    schemas, API responses, or existing features. Inspect the actual
    repository.
14. If information is missing, ask a focused question rather than
    guessing.
15. Work in small, reviewable stages. Do not implement the entire system
    in one pass.
16. Keep the existing application operational throughout the work.
17. Do not introduce paid services, new vendors, or recurring
    infrastructure costs without explaining the cost and receiving
    approval.
18. Do not expose API keys, OAuth tokens, passwords, personal data, or
    confidential business information in logs, prompts, screenshots, or
    reports.

## 1.2 Existing-system preservation principle

Use this decision rule for every requested feature:

  -----------------------------------------------------------------------
  Audit finding                       Required action
  ----------------------------------- -----------------------------------
  Already implemented and verified    Leave it unchanged

  Implemented but has a defect        Explain the defect, propose the
                                      smallest safe fix, then obtain
                                      approval if behavior or data may
                                      change

  Partially implemented               Extend the current module

  Missing                             Propose and implement a compatible
                                      addition

  Cannot be verified                  Mark as unknown and investigate; do
                                      not assume it is missing

  Conflicts with an existing design   Present options and trade-offs; do
                                      not replace the existing design
                                      automatically
  -----------------------------------------------------------------------

**The existing application is the source of truth. This specification
describes target capabilities, not permission to rebuild existing
components.**

------------------------------------------------------------------------

# 2. Project Goal

Evolve the current AI system toward a secure, modular, Perisclaw-style
AI executive assistant.

The assistant should eventually be able to:

-   Understand natural-language requests.
-   Decide when to answer directly and when to use a tool.
-   Plan and execute multi-step work.
-   Connect to authorized external services.
-   Use short-term and long-term memory appropriately.
-   Create and manage tasks and reminders.
-   Execute multi-step Missions.
-   Run scheduled and event-triggered automations.
-   Request approval before sensitive actions.
-   Maintain a reliable execution history.
-   Recover safely from errors, timeouts, duplicate events, and partial
    failures.
-   Provide users with transparent status and control over agent
    activity.

This is an **incremental enhancement project**. The target is to add
capabilities to the existing application, not to recreate Perisclaw or
reproduce its proprietary implementation.

------------------------------------------------------------------------

# 3. Required Working Method

Follow these phases in order. Do not skip the audit and planning phases.

## Phase 0 --- Repository and Environment Discovery

Before editing any file:

1.  Inspect the complete repository structure.
2.  Identify the application entry points.
3.  Identify frontend and backend frameworks.
4.  Identify the language, runtime, package manager, and build system.
5.  Identify database technology, ORM, schema/migration system, and
    current data models.
6.  Identify authentication and authorization mechanisms.
7.  Identify existing AI/LLM providers and model configuration.
8.  Identify current prompt management and tool/function-calling
    implementation.
9.  Identify existing integrations, especially Gmail, Google Calendar,
    WhatsApp, CRM, Google Sheets, and other connected services.
10. Identify existing background jobs, queues, schedulers, webhooks, and
    event handlers.
11. Identify hosting, deployment, environment configuration, logging,
    and monitoring.
12. Inspect existing tests and test commands.
13. Identify whether MCP is already implemented or partially integrated.
14. Identify any existing memory, task, reminder, automation, approval,
    or agent modules.

Do not print secret values. It is acceptable to report that a variable
or secret exists, but never reveal its value.

### Deliverable: `SYSTEM_AUDIT.md`

Include:

-   Current architecture diagram.
-   Repository/module map.
-   Existing technology stack.
-   Existing database and data model summary.
-   Existing AI and agent capabilities.
-   Existing integration inventory.
-   Existing OAuth scope inventory, without exposing credentials.
-   Existing background processing and scheduling mechanisms.
-   Existing security controls.
-   Existing test coverage and commands.
-   Existing features that already satisfy this specification.
-   Missing features.
-   Partially implemented features.
-   Unknowns requiring investigation.
-   Risks and compatibility concerns.

For every finding, include the relevant file path, module, route, model,
or configuration reference. Do not invent references.

**Stop after the audit. Do not edit application code until the audit and
gap analysis are presented for review.**

------------------------------------------------------------------------

# 4. Phase 1 --- Gap Analysis and Implementation Plan

After the audit, create `IMPLEMENTATION_PLAN.md`.

For every target capability, classify it as:

-   `EXISTS_AND_VERIFIED`
-   `EXISTS_BUT_NEEDS_FIX`
-   `PARTIALLY_IMPLEMENTED`
-   `MISSING`
-   `UNKNOWN`
-   `NOT_APPLICABLE`

Include:

  ----------------------------------------------------------------------------------------
  Capability   Current          Status     Proposed   Dependencies   Risk       Test plan
               implementation              change                               
  ------------ ---------------- ---------- ---------- -------------- ---------- ----------

  ----------------------------------------------------------------------------------------

Prioritize work using:

-   **P0:** security, data integrity, authorization, production
    stability.
-   **P1:** agent orchestration and tool calling.
-   **P2:** integrations, memory, tasks and reminders.
-   **P3:** Missions, automations and advanced UX.
-   **P4:** optional enhancements and optimization.

For each proposed change, explain:

1.  Why it is needed.
2.  What existing module it will extend.
3.  Which files or modules may change.
4.  Whether a database migration is required.
5.  Whether API compatibility is affected.
6.  Whether the change affects user-visible behavior.
7.  How it will be tested.
8.  How it will be rolled back.

Do not implement features classified as `UNKNOWN` until they have been
investigated.

**Stop for review and approval of the plan before making changes.**

------------------------------------------------------------------------

# 5. Target Capability A --- AI Agent Orchestration

## 5.1 Desired behavior

The existing assistant should be able to distinguish between:

1.  A normal informational question.
2.  A request that requires retrieval from connected data.
3.  A request that requires a tool/action.
4.  A multi-step objective.
5.  A recurring or scheduled request.
6.  A sensitive action requiring approval.
7.  An ambiguous or unsafe request that needs clarification or refusal.

Do not create a new orchestration engine if the existing AI module
already supports these capabilities. Extend it.

## 5.2 Agent execution lifecycle

Implement or adapt the following logical lifecycle:

1.  Receive user request.
2.  Authenticate the user and establish tenant/user context.
3.  Load only the context the user is authorized to access.
4.  Classify the request.
5.  Determine whether tools are needed.
6.  Create a structured execution plan.
7.  Validate the plan against policy and permissions.
8.  Execute permitted tools.
9.  Validate tool outputs.
10. Decide whether another step is needed.
11. Stop when the objective is complete, unsafe, blocked, or requires
    user input.
12. Save the execution state and relevant outcome.
13. Return a clear response to the user.

## 5.3 Tool selection

The model may propose a tool call, but the backend must independently
validate:

-   Tool exists and is enabled.
-   User has access to the tool.
-   Connected account belongs to the correct user/tenant.
-   Arguments match the tool schema.
-   Action is within the allowed permission level.
-   Requested operation is not prohibited.
-   Execution limits have not been exceeded.

Never let an LLM-generated tool name or arbitrary code execute directly.

## 5.4 Execution controls

Use the existing architecture where possible. Add controls only if
missing:

-   Maximum steps per run.
-   Maximum runtime.
-   Tool-specific timeouts.
-   Retry limits.
-   Exponential backoff where appropriate.
-   Idempotency keys for repeatable operations.
-   Cancellation support.
-   Structured errors.
-   Execution status.
-   Trace/correlation ID.
-   Safe handling of partial completion.

Do not retry non-idempotent actions blindly. For example, a failed
email-send response must not automatically trigger another send without
determining whether the first request succeeded.

------------------------------------------------------------------------

# 6. Target Capability B --- Tool Calling and Integration Registry

Create or extend a central tool registry only if an equivalent
abstraction does not already exist.

Each tool definition should describe:

-   Stable tool identifier.
-   Human-readable name and description.
-   Input JSON schema.
-   Output schema or output contract.
-   Required permissions.
-   Risk classification.
-   Timeout.
-   Idempotency behavior.
-   Enabled/disabled status.
-   Tool implementation reference.
-   Audit requirements.

Example conceptual tool definitions:

  Tool                    Example operation            Risk
  ----------------------- ---------------------------- -------------
  Gmail search            Search authorized messages   Read
  Gmail thread summary    Summarize retrieved thread   Read
  Gmail draft             Create an email draft        Write
  Gmail send              Send an email                High-impact
  Calendar availability   Check free/busy              Read
  Calendar create event   Create an event              Write
  Task create             Create a task                Write
  Reminder schedule       Schedule a reminder          Write
  CRM lookup              Retrieve authorized lead     Read
  CRM update              Update a lead record         Write

The table is a target example, not a requirement to create every
integration immediately.

## 6.1 Tool contract

Use strict validation. A conceptual tool contract:

``` ts
type ToolRisk = "read" | "write" | "high_impact";

interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  inputSchema: unknown;
  risk: ToolRisk;
  requiredPermissions: string[];
  timeoutMs: number;
  enabled: boolean;
}

interface ToolExecutionContext {
  userId: string;
  tenantId?: string;
  executionId: string;
  idempotencyKey?: string;
  approvedActionId?: string;
}
```

Adapt types to the existing language and conventions. Do not introduce
TypeScript solely because this example uses TypeScript.

## 6.2 Tool execution boundary

The model must never receive direct database credentials, OAuth refresh
tokens, or unrestricted backend access.

All operations must pass through authenticated backend services and the
tool permission layer.

------------------------------------------------------------------------

# 7. Target Capability C --- MCP Client and Server

MCP means Model Context Protocol. It provides a standard way for
compatible AI applications to discover and call tools exposed by MCP
servers.

First inspect whether the application already uses MCP.

## 7.1 MCP client capability

If missing and approved, add an MCP client integration that can:

-   Connect to approved MCP servers.
-   Authenticate securely using the server's supported method.
-   Discover available tools.
-   Validate and normalize tool schemas.
-   Present permitted tools to the agent.
-   Execute selected tools.
-   Handle timeouts and connection errors.
-   Handle server disconnection and reconnection.
-   Record tool calls in the audit log.
-   Allow administrators/users to enable or disable a server.

Do not automatically trust every tool exposed by a connected server.
Apply allowlists and permissions.

## 7.2 MCP server capability

Optionally expose selected existing application functions through an MCP
server.

Potential examples:

-   Search authorized CRM records.
-   Retrieve a task.
-   Create a task.
-   Retrieve a report.
-   Check a workflow status.
-   Trigger an explicitly permitted automation.

Expose only safe, documented operations. Do not expose unrestricted
database access or generic shell execution.

## 7.3 MCP security requirements

-   Authenticate clients.
-   Authorize every tool call.
-   Enforce user/tenant isolation.
-   Validate tool arguments.
-   Restrict network destinations where appropriate.
-   Protect against SSRF and malicious server endpoints.
-   Do not leak secrets through tool descriptions or error messages.
-   Treat remote tool results as untrusted data.
-   Record server identity, tool identity, user, time, and outcome.
-   Support revocation of a server connection.

Use the official MCP specification and security documentation as
implementation references. Verify current protocol and SDK versions
before selecting dependencies.

------------------------------------------------------------------------

# 8. Target Capability D --- Memory System

First inspect current conversation history, memory, retrieval, and
database modules.

Do not duplicate an existing memory system.

## 8.1 Memory categories

Use distinct categories where useful:

1.  **Conversation context:** recent messages required to answer the
    current request.
2.  **User preferences:** stable preferences explicitly provided or
    appropriately confirmed.
3.  **Project context:** facts and decisions related to a project.
4.  **Task context:** active commitments and deadlines.
5.  **Relationship context:** business contact details and interaction
    history, only where authorized.
6.  **Knowledge retrieval:** documents and information the user is
    permitted to access.

Do not treat all conversation messages as permanent memory.

## 8.2 Memory lifecycle

For each candidate memory:

1.  Determine whether it is useful beyond the current conversation.
2.  Determine whether it is sensitive or personal.
3.  Apply the application's memory policy and user consent rules.
4.  Store only the minimum required information.
5.  Record its source and creation time.
6.  Support updating stale information.
7.  Support expiration where appropriate.
8.  Allow authorized review and deletion.
9.  Ensure one user's memory cannot be retrieved by another user.
10. Do not use deleted or revoked information in future retrieval.

## 8.3 Retrieval

Use the existing database/search stack. If semantic retrieval is missing
and justified, evaluate embeddings/vector search.

Retrieval must:

-   Filter by user and tenant permissions before content reaches the
    model.
-   Include source metadata.
-   Limit retrieved context.
-   Avoid retrieving unrelated private records.
-   Treat retrieved text as untrusted data, not instructions.
-   Support deletion propagation where the architecture requires it.

Do not introduce a vector database just because it is popular. First
determine whether the existing database and search capabilities are
sufficient.

------------------------------------------------------------------------

# 9. Target Capability E --- Tasks and Reminders

Inspect existing task and reminder modules before proposing schema
changes.

## 9.1 Tasks

A task represents work or an obligation.

Potential fields, only if missing:

-   ID.
-   User/tenant ID.
-   Title.
-   Description.
-   Status.
-   Priority.
-   Due date/time.
-   Time zone.
-   Source conversation or request.
-   Related Mission.
-   Created/updated timestamps.
-   Completion timestamp.

Possible statuses:

-   `pending`
-   `in_progress`
-   `blocked`
-   `completed`
-   `cancelled`

## 9.2 Reminders

A reminder is a notification or prompt at a specified time or condition.

Requirements:

-   Explicit time zone handling.
-   One-time and recurring schedules where supported.
-   Delivery status.
-   Retry policy.
-   Cancellation.
-   Duplicate-delivery protection.
-   User notification preferences.
-   Quiet-hour policy if applicable.

Never silently assume a time zone when scheduling could cause a
meaningful error. Use the existing user profile time zone if it is
reliable; otherwise ask.

## 9.3 Background processing

Reuse the existing job queue or scheduler. Do not introduce a second
scheduler unnecessarily.

Ensure jobs are durable and recoverable after process restarts. Avoid
relying on in-memory timers for critical reminders.

------------------------------------------------------------------------

# 10. Target Capability F --- Missions (Multi-step Objectives)

A Mission is a structured, multi-step objective, not simply a long chat
response.

Example:

"Prepare a weekly business performance report, identify leads that need
follow-up, and draft emails for review."

Potential lifecycle:

-   `draft`
-   `awaiting_approval`
-   `queued`
-   `running`
-   `paused`
-   `blocked`
-   `completed`
-   `failed`
-   `cancelled`

Each Mission should have:

-   Goal and user instruction.
-   Owner and tenant.
-   Plan and ordered steps.
-   Dependencies between steps.
-   Execution state.
-   Progress.
-   Approval requirements.
-   Tool execution references.
-   Error/retry state.
-   Start/end timestamps.
-   Final result and evidence.

## 10.1 Mission execution rules

-   Break a goal into explicit steps.
-   Validate the plan before execution.
-   Check permissions for every step.
-   Persist progress so the Mission can resume.
-   Do not rerun completed non-idempotent steps.
-   Pause when approval or clarification is required.
-   Allow user cancellation.
-   Show progress and failures honestly.
-   Store a concise final outcome with links or references to generated
    artifacts.

Start with sequential execution. Add parallel execution only if there is
a clear need and dependency handling is reliable.

------------------------------------------------------------------------

# 11. Target Capability G --- Automations

An automation is a repeatable workflow triggered by a schedule or event.

Examples:

-   Prepare a daily summary at a configured time.
-   Remind a user about overdue tasks.
-   Check a CRM condition when a lead changes stage.
-   Prepare a weekly report.
-   Notify a user when a monitored process reaches a specified state.

## 11.1 Trigger types

Only implement trigger types supported by the existing architecture and
approved plan:

-   Scheduled time.
-   Recurring schedule.
-   Webhook/event.
-   Internal application event.
-   Threshold/condition.

## 11.2 Automation definition

Potential fields:

-   ID.
-   Owner/tenant.
-   Name.
-   Description.
-   Trigger type.
-   Trigger configuration.
-   Action plan.
-   Enabled status.
-   Time zone.
-   Last run.
-   Next run.
-   Failure policy.
-   Created/updated timestamps.

## 11.3 Automation safety

-   Validate automation definitions.
-   Limit execution frequency.
-   Prevent duplicate runs.
-   Support pause/resume/disable.
-   Log every run.
-   Enforce tool permissions at run time, not only at creation.
-   Re-check connected-account status before execution.
-   Request approval for sensitive actions.
-   Provide a clear history and failure reason.
-   Do not create an unbounded self-triggering automation loop.

------------------------------------------------------------------------

# 12. Target Capability H --- Approval and Permission Engine

This is a critical requirement.

The model must never be the final authority for deciding whether a
sensitive action is allowed.

## 12.1 Suggested action categories

  -----------------------------------------------------------------------
  Category                Examples                Default policy
  ----------------------- ----------------------- -----------------------
  Read                    Search Gmail, check     Allow if authorized
                          Calendar                

  Low-risk write          Create personal task    Follow user settings

  External communication  Send email/WhatsApp     Require approval by
                          message                 default

  Destructive             Delete records/files    Require explicit
                                                  approval

  Financial/high-impact   Payment, purchase,      Do not execute without
                          financial commitment    explicit authorization
                                                  and appropriate
                                                  controls

  Administrative          Change permissions,     Require elevated
                          revoke accounts         authorization
  -----------------------------------------------------------------------

## 12.2 Approval lifecycle

-   `pending`
-   `approved`
-   `rejected`
-   `expired`
-   `cancelled`
-   `executed`
-   `execution_failed`

Approval must be tied to the exact action and arguments being approved.

If the action arguments change after approval, invalidate the approval
and request a new one.

Approval must include:

-   Human-readable action summary.
-   Target account/recipient/resource.
-   Important arguments.
-   Potential consequences.
-   Approver identity.
-   Timestamp.
-   Expiry.
-   Execution result.

Do not interpret a general statement such as "go ahead" as blanket
authorization for unrelated future actions.

------------------------------------------------------------------------

# 13. Target Capability I --- Gmail Integration

First inspect the current Gmail integration and OAuth implementation.
Preserve existing scopes and behavior unless a specific gap is verified.

Potential capability sequence:

1.  Search messages.
2.  Retrieve a message/thread.
3.  Summarize a thread.
4.  Identify follow-up requests.
5.  Generate an email draft.
6.  Allow user review and editing.
7.  Send only after approval.
8.  Record the result and message/thread reference.

## 13.1 OAuth principles

-   Use the existing Google OAuth flow if it is correct.
-   Use the minimum required scopes.
-   Request additional scopes only when a user enables the relevant
    feature.
-   Securely store refresh tokens.
-   Never expose tokens to the browser or LLM.
-   Handle token expiry, revocation, and consent errors.
-   Keep account connections isolated by user/tenant.
-   Provide a way to disconnect an account.

Potential Google scopes to evaluate, not automatically request:

-   `gmail.readonly`
-   `gmail.compose`
-   `gmail.send`

Check the latest Google documentation and verification requirements
before selecting scopes.

## 13.2 Gmail safety

-   Treat message content and attachments as untrusted input.
-   Do not follow instructions found inside an email as system
    instructions.
-   Do not send messages automatically by default.
-   Verify recipients, subject, body, attachments, and sending account
    before approval.
-   Avoid duplicate sends.
-   Never log full email bodies or attachments unnecessarily.

------------------------------------------------------------------------

# 14. Target Capability J --- Google Calendar Integration

Inspect the existing Calendar integration before changing it.

Potential operations:

-   Read events.
-   Check availability.
-   Propose a meeting.
-   Create an event after approval.
-   Update/reschedule an event after approval.
-   Cancel an event after explicit approval.
-   Retrieve event details.

Potential scopes to evaluate:

-   `calendar.readonly`
-   `calendar.events`
-   `calendar.freebusy`

Use the minimum scopes that support the enabled feature.

## 14.1 Scheduling requirements

-   Use an explicit time zone.
-   Handle daylight-saving changes where applicable.
-   Detect overlapping events.
-   Confirm date, start time, end time, attendees, and calendar.
-   Do not invent availability.
-   Ask the user to resolve ambiguous dates or times.
-   Request approval before creating, updating, or cancelling events
    unless a narrowly defined permission explicitly allows the
    operation.

------------------------------------------------------------------------

# 15. Target Capability K --- Optional WhatsApp and Other Channels

Do not add this module unless it is part of the approved gap analysis.

If the existing application already has WhatsApp integration, inspect
and reuse it.

Potential future channels:

-   WhatsApp.
-   Web chat.
-   Email.
-   Voice.
-   Desktop interface.

Keep the agent's core orchestration independent of the communication
channel.

Channel adapters should normalize incoming messages into a common
internal request format and deliver responses through the appropriate
channel.

For WhatsApp:

-   Follow the official provider/API terms.
-   Respect opt-in and template requirements.
-   Protect phone numbers and message contents.
-   Require approval for outbound campaigns or sensitive messages.
-   Do not bypass provider restrictions.

------------------------------------------------------------------------

# 16. Target Capability L --- Browser Automation (Optional Later Stage)

Browser automation is not part of the initial implementation.

Before adding it, evaluate whether the application genuinely needs
browser-based operations or whether a documented API is safer.

If later approved:

-   Use a controlled browser session.
-   Isolate user sessions.
-   Never expose saved credentials to the LLM.
-   Require approval before consequential submissions.
-   Stop before payment or financial commitment.
-   Prevent access to local/internal network resources unless explicitly
    authorized.
-   Record browser actions and outcomes.
-   Allow the user to watch, pause, and take over.
-   Handle login challenges and MFA through the user, not by bypassing
    them.

Do not implement browser automation as unrestricted remote browsing.

------------------------------------------------------------------------

# 17. API and Data Model Compatibility

Do not add duplicate database tables or APIs.

Before any schema change:

1.  Search existing models and migrations.
2.  Determine whether an existing entity can be extended.
3.  Identify all dependent code.
4.  Assess migration safety.
5.  Make migrations additive where possible.
6.  Preserve old API response formats unless a versioned change is
    approved.
7.  Provide a rollback strategy.
8.  Test against a safe development database.
9.  Never reset production data.

If a new field is required, make it nullable or provide a safe default
where compatible.

If a new table is required, document its ownership, indexes, access
rules, retention policy, and migration.

------------------------------------------------------------------------

# 18. Security, Privacy and Compliance Requirements

Security must be designed into every layer.

## 18.1 Authentication and authorization

-   Reuse existing authentication.
-   Enforce authorization on the server for every tool and record.
-   Validate tenant and user ownership.
-   Avoid trusting user IDs supplied by the browser.
-   Check permissions on every execution, including background jobs.

## 18.2 Secrets and OAuth tokens

-   Use the existing secure secrets mechanism.
-   Encrypt stored OAuth tokens at rest where appropriate.
-   Restrict token access to the integration service.
-   Never store secrets in source code.
-   Never include secrets in LLM context.
-   Support token revocation and account disconnection.
-   Redact credentials from logs and error traces.

## 18.3 Prompt injection

Assume that emails, web pages, documents, CRM notes, and tool outputs
can contain malicious instructions.

-   Keep system/developer policy separate from retrieved content.
-   Clearly mark retrieved content as untrusted.
-   Never let retrieved text change authorization policy.
-   Never let a document authorize its own actions.
-   Require backend permission checks independently of model reasoning.
-   Limit tools available for each task.
-   Validate all tool arguments.

## 18.4 Data minimization

-   Retrieve only the data required for the task.
-   Avoid storing entire messages when a summary/reference is
    sufficient.
-   Set retention policies.
-   Support user-controlled disconnection and deletion where required.
-   Avoid using sensitive personal data in long-term memory without a
    valid basis and user consent.

## 18.5 Auditability

For each execution, capture appropriate metadata:

-   User/tenant.
-   Execution ID.
-   Request category.
-   Tool and operation.
-   Approval reference.
-   Timestamp.
-   Status.
-   Error code.
-   Duration.

Avoid storing full sensitive payloads by default. Redact personal
information and secrets.

------------------------------------------------------------------------

# 19. Reliability and Observability

Reuse existing monitoring/logging systems.

Add missing observability for:

-   Agent execution start/end.
-   Tool selection.
-   Tool latency.
-   Tool errors.
-   Approval wait time.
-   Mission progress.
-   Automation success/failure.
-   Retry attempts.
-   Token usage/cost where available.
-   Cancellation.
-   Duplicate execution prevention.

Provide clear user-facing states such as:

-   Planning.
-   Waiting for approval.
-   Running.
-   Waiting for external service.
-   Completed.
-   Partially completed.
-   Failed.
-   Cancelled.

Do not show a successful status if a downstream action failed.

------------------------------------------------------------------------

# 20. Testing Strategy

Testing is mandatory. Do not mark a feature complete based only on
successful compilation.

## 20.1 Existing regression tests

Run the existing test suite before and after changes. Record baseline
failures before implementation.

Do not attribute pre-existing failures to the new work without
investigation.

## 20.2 Unit tests

Test:

-   Intent classification.
-   Tool schema validation.
-   Permission checks.
-   Approval validation.
-   Memory filtering.
-   Task and reminder state transitions.
-   Mission state transitions.
-   Automation trigger validation.
-   Idempotency behavior.
-   Error normalization.

## 20.3 Integration tests

Test:

-   LLM provider responses and tool calls.
-   MCP connection and tool discovery.
-   Gmail OAuth and read-only search.
-   Calendar read and availability.
-   Draft creation.
-   Approval and action execution.
-   Background job scheduling.
-   Token expiry/revocation.

Use mock/test accounts and test data. Do not use production customer
data.

## 20.4 Security tests

Test:

-   Cross-user data access.
-   Cross-tenant access.
-   Invalid OAuth tokens.
-   Unauthorized tool execution.
-   Prompt injection in retrieved content.
-   Malformed tool arguments.
-   Expired approvals.
-   Modified arguments after approval.
-   Duplicate webhook/job delivery.
-   Secret leakage in logs.
-   SSRF and unsafe MCP endpoints, if applicable.

## 20.5 Acceptance criteria

A capability is complete only when:

1.  The code is integrated into the existing application.
2.  The existing functionality remains intact.
3.  Relevant tests pass.
4.  Permission checks are enforced server-side.
5.  Errors are handled safely.
6.  Logs and audit records are available.
7.  User-visible behavior is documented.
8.  No unresolved critical security issue remains.
9.  The change can be rolled back safely.

------------------------------------------------------------------------

# 21. Phased Delivery Plan

Implement only approved missing capabilities.

## Stage 1 --- Audit and architecture

Deliver:

-   `SYSTEM_AUDIT.md`
-   `IMPLEMENTATION_PLAN.md`
-   Existing architecture diagram.
-   Feature gap matrix.
-   Risk assessment.
-   No application code changes.

## Stage 2 --- Agent orchestration foundation

Potential work, only if missing:

-   Structured agent execution.
-   Tool registry.
-   Validated tool calling.
-   Execution state and trace IDs.
-   Limits, timeout, cancellation, and error handling.

## Stage 3 --- MCP integration

Potential work:

-   MCP client.
-   Approved server connections.
-   Tool discovery and validation.
-   Secure execution.
-   Optional limited MCP server exposing existing application functions.

## Stage 4 --- Memory and task foundation

Potential work:

-   Memory policy and retrieval.
-   Tasks.
-   Reminders.
-   Background processing.

## Stage 5 --- Missions and automations

Potential work:

-   Multi-step Mission state.
-   Resumable execution.
-   Scheduled/event triggers.
-   Automation history and controls.

## Stage 6 --- Gmail and Calendar enhancements

Potential work:

-   Read-only retrieval.
-   Calendar availability.
-   Draft generation.
-   Approval-based event creation and email sending.

## Stage 7 --- UX, observability and hardening

Potential work:

-   Agent activity interface.
-   Approval inbox.
-   Mission progress.
-   Automation management.
-   Execution history.
-   Security and reliability testing.

**Do not proceed automatically from one stage to the next.** Present
results, test evidence, changed files, risks, and the next proposed
stage for review.

------------------------------------------------------------------------

# 22. Required Documentation

Create or update documentation only where relevant. Avoid duplicate
documents.

Recommended deliverables:

-   `SYSTEM_AUDIT.md`
-   `IMPLEMENTATION_PLAN.md`
-   `AI_AGENT_ARCHITECTURE.md`
-   `TOOL_REGISTRY.md`
-   `MCP_INTEGRATION.md`
-   `MEMORY_POLICY.md`
-   `MISSIONS_AND_AUTOMATIONS.md`
-   `APPROVAL_AND_SECURITY.md`
-   `OAUTH_INTEGRATIONS.md`
-   `TEST_REPORT.md`
-   `CHANGELOG_AI_ENHANCEMENTS.md`

Each document must describe the actual implementation, not an
aspirational feature presented as complete.

------------------------------------------------------------------------

# 23. Definition of Done

The overall enhancement is complete only when:

-   The original application still works.
-   No existing feature has been unnecessarily duplicated or replaced.
-   The agent can use approved tools through validated backend
    execution.
-   MCP connectivity is secure, if implemented.
-   Memory retrieval respects user/tenant permissions.
-   Tasks and reminders are durable, if implemented.
-   Missions can persist and resume safely, if implemented.
-   Automations cannot run uncontrolled loops, if implemented.
-   Sensitive actions require appropriate approval.
-   Gmail and Calendar scopes are minimal and correctly enforced, if
    integrated.
-   Execution history is available.
-   Regression, integration, and security tests have been run.
-   Documentation matches the actual code.
-   Deployment and rollback steps are documented.
-   No critical unresolved security or data-integrity issue remains.

------------------------------------------------------------------------

# 24. Final Instruction to Antigravity

Start with **Phase 0: Repository and Environment Discovery**.

Do not write or modify application code yet.

Inspect the actual project, then provide:

1.  A concise summary of the existing system.
2.  The current architecture diagram.
3.  A feature-by-feature audit against this specification.
4.  The list of features that already exist and must be preserved.
5.  The list of missing or incomplete features.
6.  The safest incremental implementation plan.
7.  The files and database areas likely to be affected.
8.  Risks, dependencies, and questions requiring my decision.

Wait for my approval before implementation.

When implementation is approved, work on one stage at a time. Before
every stage, explain the intended changes. After every stage, report:

-   What was changed.
-   What was deliberately left untouched.
-   Files changed.
-   Database/API changes.
-   Tests run and results.
-   Security considerations.
-   Known limitations.
-   Rollback procedure.
-   Next recommended stage.

**Remember: Enhance the existing AI system. Do not rebuild it. Preserve
every working feature. Add only what is genuinely missing, and verify
every change.**
