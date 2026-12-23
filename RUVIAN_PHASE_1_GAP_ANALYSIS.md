# RUVIAN CRM — STAGE 1: COMPLETE PHASE 1 GAP ANALYSIS

**Product:** Ruvian CRM (Multi-Tenant SaaS)  
**First Customer:** STARFAB Technical Services LLC  
**Audit Scope:** Phase 1 Business Workflow (Enquiry → Inspection → BOQ → Estimation → Sequential Approvals → Quotation → PDF & Client Delivery → Ageing)  
**Audit Date:** 2026-12-23  
**Codebase Constraint:** Read-only audit. No application code was modified or added.

---

## 1. Current Implementation Overview

Ruvian CRM is currently built on **Next.js 15.3.3 (App Router)**, **React 19.1.0**, **TypeScript 5.8.3**, **Tailwind CSS 3.4.17**, and **PostgreSQL + Prisma ORM 6.8.2**.

### What is currently built and working:
1. **Multi-Tenant Core & Authentication** ([src/lib/auth.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/auth.ts), [src/app/api/auth/*](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/auth/login/route.ts)):
   - Company registration (`/api/auth/register`) creates an isolated `Company` tenant, `User`, and `ADMIN` `Membership`, and seeds default branches, Cash/Petty Cash accounts, tax codes, expense headers, grade categories, and `NumberSequence` records.
   - HTTP-only `ruvian_session` cookie with HS256 JWT (`jose`) backed by a PostgreSQL `Session` table.
   - Multi-company workspace switching (`/api/auth/switch-company`), CSRF same-origin checks (`verifySameOrigin`), sliding-window rate limiting (`checkRateLimit`), and `AuditLog` tracking.
2. **CRM & Sales Module (UI + API + DB)**:
   - Single-page tabbed UI ([src/app/app/[companySlug]/crm/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/crm/page.tsx)) and monolithic API route ([src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts)) backed by `Client`, `Enquiry`, `Activity`, `SiteInspection`, `Estimation`, `EstimationLine`, `Boq`, `BoqLine`, `Quotation`, and `QuotationLine` models in [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma).
3. **Additional Modules (Phase 2 Scope)** — *Implemented in code and should be retained, not deleted*:
   - **Projects & Operations** (`/projects`, `src/app/api/v1/projects/route.ts`)
   - **Finance & Accounting** (`/finance`, `src/app/api/v1/finance/route.ts`)
   - **Procurement & Inventory** (`/procurement`, `src/app/api/v1/procurement/route.ts`)
   - **Workforce Management (HR, Attendance, Leave, Payroll, Fleet)** (`/workforce`, `src/app/api/v1/workforce/route.ts`)
   - **Reports & Analytics** (`/reports`, `src/app/api/v1/reports/route.ts`)
   - **Dashboard & Settings** (`/dashboard`, `/settings`)

---

## 2. Complete Requirement-by-Requirement Gap Analysis (Phase 1)

### Classification Legend
* **Implemented and verified**: Complete across DB, API, permissions, and UI.
* **Partially implemented**: Core model/API/UI exists, but missing required fields, validations, line-item UI, or workflow gates.
* **Needs modification**: Exists in a form that conflicts with STARFAB board rules and must be refactored.
* **Not implemented**: Missing across DB, API, and UI.
* **Requires management clarification**: Business rule ambiguity requiring STARFAB board sign-off before coding.
* **Phase 2**: Out of Phase 1 scope; retain existing implementation for Phase 2.

---

### Step 1: Enquiry Creation (Email / Manual)
* **Classification:** **Partially implemented**
* **What the board expects:** Ability to log enquiries manually and capture/ingest enquiries arriving via email (with attachments, sender metadata, client/site POC details, and auto-numbered enquiry reference).
* **What currently exists in code:**
  * Manual enquiry creation via `POST /api/v1/crm` (`entity: "enquiry"`) and modal form in `crm/page.tsx`.
  * Auto-generated `inquiryNo` via `nextDocNumber(ctx.companyId, "ENQUIRY", "INQ-")`.
  * Captures `clientType` (`NEW_LEAD` / `EXISTING_CLIENT`), `companyName`, `pocName`, `pocMobile`, `pocEmail`, `location`, `address`, `mapUrl`, `scopeOfWorks`, `leadSource`, `inspectionDate`.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`Enquiry`)
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L99-L137)
  * [src/app/app/[companySlug]/crm/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/crm/page.tsx#L397-L410)
* **What is missing or incorrect:**
  * **No email ingestion** (no inbound email webhook, IMAP/Microsoft 365/Gmail integration, or email-to-enquiry parser).
  * **UI modal omits fields** that exist in the schema/API: `clientId` dropdown when `EXISTING_CLIENT` is selected, `pocEmail`, `sitePersonName`, `siteContactNo`, `siteEmail`, `address`, `mapUrl`, `leadSource`, `inspectionDate`, and `branchId` (no branch association on `Enquiry`).
  * No attachment support for enquiry emails/drawings/RFQs at creation time.
* **Development required:**
  * Add `sourceChannel` (`MANUAL | EMAIL`), `emailMessageId`, `branchId`, and `EnquiryAttachment` model.
  * Complete the manual Enquiry form UI with existing-client selector and site contact fields.
  * Implement inbound email ingestion endpoint/connector (e.g., Resend/SendGrid/Postmark inbound webhook or IMAP poller) mapped to tenant inbox/alias.
* **How it should be tested:**
  * Manual creation with both `NEW_LEAD` and `EXISTING_CLIENT`, verifying auto-numbering and branch tagging.
  * Simulated inbound email webhook payload creating an Enquiry in `RECEIVED` / `DRAFT` state with attachments preserved.

---

### Step 2: Enquiry Clarification
* **Classification:** **Not implemented** *(Requires management clarification on exact SLA/checklist)*
* **What the board expects:** A structured clarification stage where sales/engineers can log missing technical/commercial information, send clarification queries to the client, record responses, and track clarification status before finalizing.
* **What currently exists in code:**
  * `Activity` model (`FOLLOW_UP | REMINDER | CALLBACK | AMC`) exists, but is a generic reminder list—not a structured enquiry clarification log or status gate.
  * `Enquiry.status` jumps directly from `RECEIVED` to `INSPECTION_SCHEDULED` without a clarification state.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`Enquiry`, `Activity`)
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L139-L163)
* **What is missing or incorrect:**
  * No `CLARIFICATION_REQUIRED` / `CLARIFICATION_RECEIVED` status on `Enquiry`.
  * No `EnquiryClarification` (Q&A / thread / client response / attachment) model, API, or UI tab/drawer.
* **Development required:**
  * Add `EnquiryClarification` model (`question`, `askedBy`, `askedAt`, `response`, `respondedAt`, `status`, `attachments`).
  * Add clarification workflow statuses to `Enquiry` and UI timeline inside an Enquiry Detail view.
* **How it should be tested:**
  * Log a clarification question on an enquiry, verify status transitions to `CLARIFICATION_REQUIRED`, record client response, and verify transition readiness to finalization.

---

### Step 3: Enquiry Finalization
* **Classification:** **Needs modification**
* **What the board expects:** Explicit finalization of an enquiry (confirming scope, whether site inspection is required, and locking core enquiry fields against unauthorized edits once finalized).
* **What currently exists in code:**
  * `Enquiry.status` is a free-form `String` (`RECEIVED`, `INSPECTION_SCHEDULED`, `INSPECTION_COMPLETED`, `ESTIMATED`, `QUOTED`, `APPROVED`, `REJECTED`, `CONVERTED`, `CLOSED`).
  * `PATCH /api/v1/crm` (`entity: "enquiry"` and `entity: "enquiry_status"`) allows any user with `crm:edit` to freely edit any field or jump to any status at any time.
* **Relevant file paths:**
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L438-L461)
  * [src/app/app/[companySlug]/crm/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/crm/page.tsx#L173-L179)
* **What is missing or incorrect:**
  * **No `FINALIZED` state**, no `finalizedAt` / `finalizedBy` audit fields, and no `inspectionRequired: Boolean` flag.
  * **No editing restrictions** on finalized enquiries (Critical Rule E.4 violated).
  * Frontend allows arbitrary status selection from a dropdown without workflow state machine validation.
* **Development required:**
  * Add `isFinalized`, `finalizedBy`, `finalizedAt`, `inspectionRequired` to `Enquiry`.
  * Enforce server-side state machine and edit lock: once finalized, only `Manager` / `General Manager` / `Branch Admin` (with audit reason) can unlock/amend, or amendments must be logged.
* **How it should be tested:**
  * Finalize an enquiry as `STAFF` → attempt `PATCH` to `scopeOfWorks` or `companyName` as `STAFF` → expect `403` / `409` locked error.

---

### Step 4: Site Inspection (If Required)
* **Classification:** **Partially implemented**
* **What the board expects:** Conditional site inspection (triggered only when `inspectionRequired = true`), assigned to a `Site Inspector` role, scheduled with date/time, site contact, and location.
* **What currently exists in code:**
  * `SiteInspection` model exists (`inspectorName`, `scheduledAt`, `actualDate`, `status`).
  * `POST /api/v1/crm` (`entity: "inspection"`) creates an inspection and sets `Enquiry.status = "INSPECTION_SCHEDULED"`.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`SiteInspection`)
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L165-L191)
  * [src/app/app/[companySlug]/crm/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/crm/page.tsx#L193-L220)
* **What is missing or incorrect:**
  * `inspectorName` is a free-text string instead of a foreign key (`inspectorUserId`) to a `User` with the `SITE_INSPECTOR` role.
  * No conditional bypass if site inspection is not required.
  * No check that the enquiry is finalized before scheduling inspection.
* **Development required:**
  * Link `SiteInspection` to `inspectorId` (`User`) and support `inspectionRequired` bypass directly to Scope Confirmation / BOQ.
* **How it should be tested:**
  * Test both paths: (a) `inspectionRequired = true` → assign `SITE_INSPECTOR` → inspect; (b) `inspectionRequired = false` → skip inspection cleanly.

---

### Step 5: Inspection Report Preparation
* **Classification:** **Partially implemented** (Missing evidence/media)
* **What the board expects:** Detailed inspection report with structured site measurements, photographs, voice notes, safety/access observations, and evidence attachments, plus verification.
* **What currently exists in code:**
  * `SiteInspection` has only plain text `findings` and `notes`, `status` (`SCHEDULED | COMPLETED | REPORT_CREATED | VERIFIED | REWORK_REQUIRED`), and `verifiedBy`/`verifiedAt`.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`SiteInspection`)
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L489-L504)
* **What is missing or incorrect:**
  * **No file/media upload infrastructure** (no S3/R2/local blob storage).
  * **No photographs, voice notes (audio), or structured measurements** (Critical Rule E.5).
  * UI does not even expose `REWORK_REQUIRED` or `REPORT_CREATED` transitions cleanly—only a `Verify` button for `canApprove` and a basic Edit modal with a 3-row `findings` textarea.
* **Development required:**
  * Add `InspectionMedia` / `InspectionMeasurement` models (`type: PHOTO | VOICE_NOTE | DOCUMENT | SKETCH`, `fileUrl`, `mimeType`, `caption`, `measurementsJson`).
  * Build file upload API + mobile-friendly inspection report form (photo capture, audio upload/recording, measurement grid) and printable Inspection Report view.
* **How it should be tested:**
  * Upload photos, a voice note, and structured dimensions as `SITE_INSPECTOR`; submit report; verify `Manager` can mark `VERIFIED` or `REWORK_REQUIRED`.

---

### Step 6: Client Scope Confirmation
* **Classification:** **Not implemented**
* **What the board expects:** Formal confirmation of the final scope of works with the client (after inspection/clarification) before BOQ and Estimation proceed.
* **What currently exists in code:**
  * `Quotation` has `scopeIncludes` and `scopeExcludes` text fields, and `Enquiry` has `scopeOfWorks`, but there is no dedicated Client Scope Confirmation step, document, or sign-off record between Inspection and BOQ.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`Enquiry`, `Quotation`)
* **What is missing or incorrect:**
  * No `ScopeConfirmation` record, client confirmation timestamp, method (email/signed PDF/portal), or workflow gate preventing BOQ/Estimation before scope confirmation.
* **Development required:**
  * Add `scopeConfirmed`, `scopeConfirmedAt`, `scopeConfirmedBy`, `scopeConfirmationRef` (or a `ScopeConfirmation` model with attachments) on `Enquiry`, plus UI action to confirm scope.
* **How it should be tested:**
  * Verify BOQ/Estimation cannot be finalized until client scope is confirmed (or explicitly overridden by Manager/GM if allowed).

---

### Step 7: BOQ Preparation
* **Classification:** **Partially implemented** *(Requires management clarification on BOQ vs POQ)*
* **What the board expects:** Detailed line-by-line Bill of Quantities (items, specifications, units, quantities, material/labour/subcontract/overhead breakdown) linked to the enquiry/inspection.
* **What currently exists in code:**
  * `Boq` and `BoqLine` models exist in Prisma (`service`, `head`, `unit`, `qty`, `unitPrice`, `totalAmount`, `poNumber`).
  * `POST /api/v1/crm` (`entity: "boq"`) creates a `Boq` header **only**—it completely ignores `BoqLine`!
  * `crm/page.tsx` BOQ modal only has 3 summary number inputs (`purchaseAmt`, `labourAmt`, `otherAmt`) and **no line-item table/editor**.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`Boq`, `BoqLine`)
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L228-L262)
  * [src/app/app/[companySlug]/crm/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/crm/page.tsx#L448-L460)
* **What is missing or incorrect:**
  * Backend `POST`/`PATCH` for `boq` does not accept, validate, or persist `lines` (`BoqLine`).
  * Frontend has no line-item builder, no `ServiceItem` catalog picker, and no `enquiryId` selector in the BOQ modal.
  * `BOQ` vs `POQ` distinction is flagged in UI as awaiting business rule confirmation.
* **Development required:**
  * Support nested `lines: BoqLine[]` in `POST`/`PATCH /api/v1/crm`, auto-calculating `purchaseAmt`, `labourAmt`, `otherAmt`, and `grandTotal` from lines.
  * Build a line-item BOQ editor in UI with `ServiceItem` lookup and CSV/Excel import.
* **How it should be tested:**
  * Create a BOQ linked to an Enquiry with 5+ `BoqLine` rows across Material/Labour/Overhead; verify totals compute accurately and persist across reload.

---

### Step 8: Estimation and Costing
* **Classification:** **Partially implemented**
* **What the board expects:** Detailed costing sheet derived from BOQ (material, labour, equipment/overhead, misc, margin/markup), supporting **revisions** and line-level breakdown.
* **What currently exists in code:**
  * `Estimation` and `EstimationLine` models exist in Prisma (with `version: Int @default(1)`).
  * `POST /api/v1/crm` (`entity: "estimation"`) creates an `Estimation` header with 4 flat totals (`purchaseTotal`, `labourTotal`, `overheadTotal`, `miscTotal`) and immediately sets `status: "SUBMITTED"` (skipping `DRAFT`).
  * `EstimationLine` is **never created or updated** by the API or UI.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`Estimation`, `EstimationLine`)
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L193-L226)
  * [src/app/app/[companySlug]/crm/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/crm/page.tsx#L431-L446)
* **What is missing or incorrect:**
  * No `EstimationLine` CRUD in API or UI.
  * No link from `Boq` → `Estimation` in the creation flow (currently `Boq` points to `estimationId`, not the reverse, and UI doesn't pre-fill from BOQ).
  * No margin/markup calculation fields.
  * **No revision workflow** (Critical Rule E.3): `version` is hardcoded to `1`, and editing overwrites the existing estimation instead of creating `v2` when already submitted/approved.
* **Development required:**
  * Add `EstimationLine` CRUD, BOQ-to-Estimation import, markup/margin %, `DRAFT` → `SUBMITTED` workflow, and immutable revisioning (`create_estimation_revision`).
* **How it should be tested:**
  * Import BOQ into Estimation, add/edit lines, submit for approval, create Revision 2 after rejection/change, and verify Revision 1 remains preserved.

---

### Step 9 & Step 10: Manager Approval → General Manager Approval (Sequential)
* **Classification:** **Needs modification** (Critical Gap)
* **What the board expects:** **Sequential two-stage approval** for Estimations:
  1. **Manager Approval** first.
  2. **General Manager Approval** second (blocked until Manager has approved).
  3. Full **approval history** per estimation revision (approver, role, timestamp, decision, comments/rejection reason).
* **What currently exists in code:**
  * Single-step approval: `PATCH /api/v1/crm` (`entity: "estimation_approve"`) sets `status: "APPROVED"`, `approvedBy: ctx.userName`, `approvedAt: new Date()`.
  * Any user with `crm:approve` (`MANAGER` or `ADMIN`) can approve in one click.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`Estimation`)
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L527-L535)
  * [src/lib/permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts)
* **What is missing or incorrect:**
  * **No `GENERAL_MANAGER` role** in `Role` enum.
  * **No sequential state machine**: e.g., `SUBMITTED` → `MANAGER_APPROVED` → `GM_APPROVED` (or `APPROVED`), and no `REJECTED` / `REVISION_REQUESTED` action in UI.
  * **No `ApprovalHistory` model** storing multi-step decisions and comments across revisions.
* **Development required:**
  * Add `MANAGER_APPROVED` and `GM_APPROVED` (or `PENDING_MANAGER`, `PENDING_GM`, `APPROVED`, `REJECTED`) statuses.
  * Add `ApprovalRecord` / `ApprovalHistory` table (`entityType`, `entityId`, `revision`, `stage`, `approverId`, `approverRole`, `decision`, `comments`, `decidedAt`).
  * Enforce strict backend guard: GM cannot approve before Manager; Manager cannot approve GM stage; self-approval checks if required.
* **How it should be tested:**
  * Attempt GM approval on `SUBMITTED` estimation → expect `409`/`403`.
  * Approve as `MANAGER` → status becomes `PENDING_GM` (`MANAGER_APPROVED`).
  * Approve as `GENERAL_MANAGER` → status becomes `APPROVED`; verify both entries in `ApprovalHistory`.

---

### Step 11: Quotation Preparation
* **Classification:** **Partially implemented**
* **What the board expects:** Prepare commercial quotation from an **approved** estimation, with line items (`QuotationLine`), validity date, scope inclusions/exclusions, payment terms (`TermsTemplate`), tax, and **revision support** (`Rev 1`, `Rev 2`, etc.).
* **What currently exists in code:**
  * `Quotation` and `QuotationLine` models exist (`revision`, `subtotal`, `taxRate`, `taxAmount`, `grandTotal`, `scopeIncludes`, `scopeExcludes`, `paymentTerms`).
  * `POST /api/v1/crm` (`entity: "quotation"`) creates a quotation with `approvalStatus: "PENDING"`, `clientStage: "OPEN"`, and flat `subtotal` only.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`Quotation`, `QuotationLine`, `TermsTemplate`)
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L264-L306)
  * [src/app/app/[companySlug]/crm/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/crm/page.tsx#L462-L476)
* **What is missing or incorrect:**
  * **No gate** requiring the linked `Estimation` to be GM-approved before creating/submitting a Quotation.
  * **No `QuotationLine` CRUD** in API or UI (only a single `subtotal` number input).
  * **No `TermsTemplate` selector** in UI, no `validUntil` / `validityDays` field, and no `subject` / `attentionTo` fields.
  * **No revision creation** (`Rev 2`, etc.) or revision history view.
* **Development required:**
  * Enforce approved-estimation gate (configurable if direct quote is ever allowed).
  * Add `QuotationLine` editor, `TermsTemplate` picker, `validUntil`, and `create_quotation_revision` endpoint.
* **How it should be tested:**
  * Attempt to create quotation from unapproved estimation → blocked.
  * Create quotation from GM-approved estimation with multiple `QuotationLine` items and terms template; create Revision 2 and verify Revision 1 is preserved.

---

### Step 12: Manager OR General Manager Quotation Approval
* **Classification:** **Needs modification**
* **What the board expects:** Quotation approval requires **either** `Manager` **OR** `General Manager` approval (parallel/either-or, unlike Estimation's sequential approval), with approval history logged.
* **What currently exists in code:**
  * `PATCH /api/v1/crm` (`entity: "quotation_status"`) allows `crm:approve` to set `approvalStatus: "APPROVED"`.
  * **Bug/Workflow Bypass:** `POST /api/v1/crm` (`entity: "convert_quote_to_project"`) allows converting an **unapproved** quotation and forcefully sets `approvalStatus: "APPROVED"` during conversion!
* **Relevant file paths:**
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L308-L398) (`convert_quote_to_project`)
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L589-L602) (`quotation_status`)
* **What is missing or incorrect:**
  * `GENERAL_MANAGER` role does not exist yet.
  * No `approvedBy`, `approvedByRole`, `approvedAt`, or `ApprovalHistory` record on `Quotation`.
  * `convert_quote_to_project` bypasses quotation approval and client sending!
* **Development required:**
  * Restrict quotation approval strictly to `MANAGER` or `GENERAL_MANAGER` (and `BRANCH_ADMIN` only if board permits—requires clarification).
  * Log decision in `ApprovalHistory`.
  * Block `convert_quote_to_project` unless `approvalStatus === "APPROVED"` and `clientStage === "SENT"` / `"CONFIRMED"`.
* **How it should be tested:**
  * Verify `STAFF`/`SITE_INSPECTOR` cannot approve (`403`).
  * Verify either `MANAGER` or `GENERAL_MANAGER` can approve independently, and `ApprovalHistory` records who approved it.

---

### Step 13: Quotation PDF Generation
* **Classification:** **Not implemented**
* **What the board expects:** Branded, client-ready Quotation PDF with company logo, header/footer images (`Company.headerImageUrl`, `Company.footerImageUrl`), TRN, quote number & revision, line items, VAT breakdown, scope inclusions/exclusions, and terms.
* **What currently exists in code:**
  * `Company` model has `logoUrl`, `headerImageUrl`, `footerImageUrl` fields, but they are **unused** in UI/API.
  * `crm/page.tsx` only has a generic `window.print()` button on the page header which prints the CRM data table, not a formatted Quotation PDF.
* **Relevant file paths:**
  * [prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma) (`Company`, `Quotation`)
  * [src/app/app/[companySlug]/crm/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/crm/page.tsx#L126)
* **What is missing or incorrect:**
  * No PDF generation endpoint (e.g., `/api/v1/crm/quotations/[id]/pdf`).
  * No quotation document template.
  * No upload/management UI for `logoUrl`, `headerImageUrl`, `footerImageUrl` in `settings/page.tsx`.
* **Development required:**
  * Implement server-side PDF generation (e.g., `@react-pdf/renderer` or headless Chromium/Playwright) or dedicated print-to-PDF template, gated on `approvalStatus === "APPROVED"` (with optional "DRAFT" watermark for unapproved previews).
* **How it should be tested:**
  * Generate PDF for an approved quotation; verify company branding, TRN, line items, VAT, and terms render cleanly without layout overflow.

---

### Step 14: Quotation Sending to the Client
* **Classification:** **Not implemented** *(Basic `clientStage` enum only)*
* **What the board expects:** Send the approved Quotation PDF directly to the client (email with PDF attachment, or tracked manual dispatch), recording recipient email, subject, timestamp, and delivery status. Phase 1 is **not complete** until generated & sent (Critical Rule E.6).
* **What currently exists in code:**
  * `Quotation.clientStage` (`OPEN | SENT | CONFIRMED | DECLINED`) and `sentAt: DateTime?` exist in Prisma.
  * `crm/page.tsx` does **not** even expose a "Send" button! `sentAt` can only be set by a raw `PATCH` to `quotation_status` with `clientStage: "SENT"`.
* **Relevant file paths:**
  * [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L589-L602)
  * [src/app/app/[companySlug]/crm/page.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/app/%5BcompanySlug%5D/crm/page.tsx#L298-L329)
* **What is missing or incorrect:**
  * No email delivery integration (SMTP / Resend / Microsoft Graph).
  * No `QuotationDispatch` / `EmailLog` model tracking recipient, CC, sent by, message ID, delivery status, or PDF snapshot.
  * No guard preventing sending an **unapproved** quotation.
* **Development required:**
  * Build `POST /api/v1/crm/quotations/[id]/send` requiring `approvalStatus === "APPROVED"`, generating/attaching the PDF, sending via configured email provider, logging `QuotationDispatch`, and setting `clientStage = "SENT"` and `sentAt = new Date()`.
* **How it should be tested:**
  * Attempt to send an unapproved quotation → blocked (`409`).
  * Send an approved quotation → email dispatched with PDF attachment, `sentAt` populated, `QuotationDispatch` logged.

---

### Step 15: Track Quotation Delivery & Workflow Ageing
* **Classification:** **Not implemented**
* **What the board expects:** Real-time visibility into quotation delivery status (Sent, Delivered, Bounced, Opened/Viewed if supported) and **workflow ageing** across every Phase 1 stage (e.g., days in Enquiry, Inspection, Estimation, Pending Manager/GM Approval, Pending Send, Days Since Sent).
* **What currently exists in code:**
  * `Dashboard` (`api/v1/dashboard/route.ts`) counts `openEnquiries`, `pendingApprovals`, and `pipelineStages`, but calculates **zero ageing metrics** (no SLA thresholds, no days-in-stage, no overdue stage alerts).
  * `Reports` (`api/v1/reports/route.ts`) has no quotation delivery or Phase 1 ageing report.
* **Relevant file paths:**
  * [src/app/api/v1/dashboard/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/dashboard/route.ts)
  * [src/app/api/v1/reports/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/reports/route.ts)
* **What is missing or incorrect:**
  * No stage transition timestamps (`stageEnteredAt` / `WorkflowStageLog`) to measure time spent in each Phase 1 step.
  * No delivery status tracking on quotations.
  * No ageing badges (`0-3d`, `4-7d`, `>7d`) or SLA breach notifications.
* **Development required:**
  * Add `stageUpdatedAt` on `Enquiry` / `Estimation` / `Quotation` and a `WorkflowTransitionLog` table.
  * Add delivery status fields (`deliveryStatus`, `deliveredAt`, `deliveryError`) on `QuotationDispatch`.
  * Add Phase 1 Ageing & Delivery widget on Dashboard and dedicated Ageing tab in Reports / CRM.
* **How it should be tested:**
  * Backdate test records at each stage (Enquiry, Estimation, Quotation) and verify ageing days and SLA warning badges compute accurately.

---

## 3. Existing Features That Can Be Reused (and Phase 2 Retention)

### Reusable for Phase 1
* **Multi-tenant session & security layer** (`src/lib/auth.ts`, `src/lib/security.ts`, `src/app/app/[companySlug]/layout.tsx`).
* **Dynamic document numbering** (`NumberSequence` & `nextDocNumber()`) and **AuditLog** (`logAudit()`).
* **Master catalogs** (`ServiceItem`, `TaxCode`, `GradeCategory`, `TermsTemplate`, `Branch`) and `settings/page.tsx`.
* **UI primitives** (`Modal`, `ConfirmDialog`, `Tabs`, `Badge`, `AlertBanner`, `downloadCsv`) in [src/components/ui/primitives.tsx](file:///c:/Users/harin/Documents/crm-ruhvion/src/components/ui/primitives.tsx).

### Existing Modules to Retain for Phase 2 (Do NOT Delete)
All post-sales and operational modules are already built and should be **retained** (optionally hidden behind feature flags or Phase 2 navigation toggles for STARFAB during Phase 1 rollout):
1. **Projects & Operations** (`/projects`, `Project`, `ProjectScheduleItem`, `WorkOrder`, `Drawing`, `Task`, `ProjectAssignment`)
2. **Finance & Accounting** (`/finance`, `FinancialAccount`, `AccountTransaction`, `Invoice`, `Payment`, `Cheque`, `Expense`)
3. **Procurement & Inventory** (`/procurement`, `Vendor`, `InventoryItem`, `StockMovement`, `PurchaseOrder`, `PurchaseBill`)
4. **Workforce Management** (`/workforce`, `Employee`, `Attendance`, `LeaveRequest`, `PayrollRun`, `Vehicle`, `DriverAssignment`)
5. **Reports & Analytics** (`/reports` — Cost Variance, VAT, Client/Vendor SOA, Daybook, Labour Cost)

---

## 4. Missing Features Summary

1. **Inbound Email-to-Enquiry ingestion** and attachments.
2. **Enquiry Clarification** Q&A log and status gate.
3. **Enquiry Finalization** lock (`isFinalized`) and edit restrictions.
4. **Inspection Media & Measurements** (photos, voice notes, structured measurements, file storage).
5. **Client Scope Confirmation** step and sign-off record.
6. **Line-Item Editors** in UI + API for `BoqLine`, `EstimationLine`, and `QuotationLine`.
7. **Sequential Estimation Approval** (`Manager` → `General Manager`).
8. **Revisioning & `ApprovalHistory`** for Estimations and Quotations.
9. **Branded Quotation PDF Generation** (using company header/footer/logo).
10. **Client Quotation Email Dispatch & Delivery Tracking**.
11. **Phase 1 Workflow Ageing & SLA Alerts**.
12. **Board-Aligned Roles & Branch Scoping** (`Branch Admin`, `Site Inspector`, `Manager`, `General Manager`, `System Administrator`).

---

## 5. Incorrect or Incomplete Business Workflows

1. **Single-step Estimation Approval:** `estimation_approve` approves in one step instead of sequential `Manager` → `General Manager`.
2. **Quotation Conversion Bypass:** `convert_quote_to_project` in [src/app/api/v1/crm/route.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/app/api/v1/crm/route.ts#L308-L398) converts unapproved/unsent quotations into Projects and retroactively sets `approvalStatus: "APPROVED"`.
3. **Unrestricted Enquiry Editing:** Finalized or converted enquiries can still be edited or reverted in status via `PATCH /api/v1/crm`.
4. **In-Place Overwrites Instead of Revisions:** Editing an `Estimation` or `Quotation` overwrites the existing row; `version` / `revision` are never incremented into new immutable records.
5. **Flat Totals Instead of Line-Item Rollups:** `Estimation`, `Boq`, and `Quotation` forms accept manual lump-sum totals without persisting `EstimationLine`, `BoqLine`, or `QuotationLine`.
6. **Premature `sentAt` / Missing Completion Gate:** Phase 1 has no enforcement that a Quotation PDF is generated and actually sent before being marked complete.

---

## 6. Role and Permission Gaps

### Current State ([prisma/schema.prisma](file:///c:/Users/harin/Documents/crm-ruhvion/prisma/schema.prisma), [src/lib/permissions.ts](file:///c:/Users/harin/Documents/crm-ruhvion/src/lib/permissions.ts))
* Prisma `Role` enum: `ADMIN`, `MANAGER`, `STAFF`, `SALES`, `ENGINEER`, `ESTIMATOR`, `PROJECT_MANAGER`, `ACCOUNTANT`, `VIEWER`.
* `permissions.ts` collapses `SALES`, `ENGINEER`, `ESTIMATOR`, `PROJECT_MANAGER`, and `ACCOUNTANT` into a single `STAFF` tier.
* The `RolePermission` model in `prisma/schema.prisma` is **completely unused** by `requireTenant()` and `canPerform()`.
* `Membership` is `companyId`-scoped only; there is **no `branchId` assignment** on `Membership` or `Enquiry`/`Estimation`/`Quotation`.

### Gap vs. STARFAB Board Requirements
| Board Role | Current Code Equivalent | Gap / Required Change |
| :--- | :--- | :--- |
| **System Administrator** | None (currently `ADMIN` is tenant-level) | Needs a **global platform-level** flag/role (`User.isSystemAdmin` or separate `SYSTEM_ADMIN` scope) for Ruvian SaaS administration across companies, separate from tenant `Branch Admin`. |
| **Branch Admin** | Incorrectly conflated with `ADMIN` | Must **NOT** map to global `System Administrator`. Needs `BRANCH_ADMIN` role scoped to assigned `branchId`(s) within a `Company` (can manage branch users, masters, and operations for their branch, but not global SaaS settings). |
| **Site Inspector** | None (`ENGINEER` maps to `STAFF`) | Needs dedicated `SITE_INSPECTOR` role: can view assigned enquiries, perform inspections, upload photos/voice notes/measurements, and submit inspection reports; cannot approve estimations/quotations or delete records. |
| **Manager** | `MANAGER` | Exists, but must be restricted to **Stage 1 Estimation Approval** (`MANAGER_APPROVED`) and **either-or Quotation Approval**, plus Inspection verification. |
| **General Manager** | Missing | Needs `GENERAL_MANAGER` role: required for **Stage 2 Estimation Approval** (`GM_APPROVED`) and **either-or Quotation Approval**, plus override/unlock powers on finalized enquiries. |

---

## 7. UI/UX Improvement Requirements

1. **Enquiry-Centric Pipeline / Stepper View:** Currently `crm/page.tsx` splits Enquiries, Inspections, Estimations, BOQs, and Quotations into disconnected flat tables. Users need a **unified Enquiry Detail Workspace** showing the 15-step progress stepper, linked inspection report, BOQ, estimation revisions, approval history, and quotation PDF/send status in one place.
2. **Line-Item Grids:** Replace flat lump-sum modals with dynamic line-item tables for BOQ, Estimation, and Quotation (with `ServiceItem` autocomplete, qty × rate auto-calculation, and VAT summary).
3. **Mobile-Friendly Site Inspection UI:** Site Inspectors need a clean form for uploading/capturing site photos, recording/attaching voice notes, and entering structured measurements.
4. **Quotation PDF Preview & Send Modal:** Add a branded PDF preview modal, "Send to Client" email composer (To, CC, Subject, Message, attached PDF), and delivery status badge.
5. **Ageing & SLA Visuals:** Display days-in-stage badges (`2d`, `5d`, `10d+`) and pending-approval queues on the Dashboard and CRM tabs.
6. **Company Branding Upload in Settings:** Expose `logoUrl`, `headerImageUrl`, and `footerImageUrl` upload/preview in `settings/page.tsx`.

---

## 8. DIP Tank No. 2 Case-Study Testing Plan

> **Note:** The physical/external DIP Tank No. 2 source documents were not present inside the repository workspace during this audit. The test plan below defines how those historical records must be structured and verified in Ruvian CRM once Phase 1 is implemented, **strictly without treating historical quotation values as current approved prices**.

### Representation & Guardrails
1. **Historical Flagging:** Import/seed the DIP Tank No. 2 case as a tagged historical test record (`isHistorical: true`, `priceReferenceOnly: true`, or dedicated `HISTORICAL_ARCHIVE` badge) with original historical dates preserved.
2. **No Rate-Master Pollution:** Historical unit rates from DIP Tank No. 2 must **not** overwrite `ServiceItem.defaultRate` or be auto-suggested as current approved pricing for new enquiries.
3. **End-to-End Walkthrough Verification:**
   * **Enquiry:** Log the DIP Tank No. 2 enquiry with client/site POC, scope, and `isHistorical` marker; run through Clarification → Finalization (verify edit lock).
   * **Inspection:** Attach DIP Tank No. 2 site measurements, photos, and findings as a `SiteInspection` report; verify `Manager` verification.
   * **Scope & BOQ:** Confirm client scope, then enter the DIP Tank No. 2 line items into `BoqLine`.
   * **Estimation & Sequential Approval:** Generate Estimation from BOQ; verify `Manager` approves Stage 1 → `General Manager` approves Stage 2; test a Revision 2 cycle and confirm `ApprovalHistory` logs both revisions.
   * **Quotation, PDF & Delivery:** Generate Quotation from approved Estimation; test Manager-or-GM approval; generate branded PDF; simulate client send (to a sandbox test email, never live client) and verify delivery + ageing tracking.

---

## 9. Technical Dependencies

1. **Object / File Storage:** S3 / Cloudflare R2 / Azure Blob (or local signed storage for dev) for inspection photos, voice notes, enquiry attachments, company header/footer images, and generated PDF snapshots.
2. **PDF Generation Engine:** Server-side PDF renderer (`@react-pdf/renderer`, `puppeteer`, or `playwright`) supporting custom company header/footer banners and multi-page line-item tables.
3. **Email Infrastructure:**
   * **Outbound:** SMTP / Resend / SendGrid / Microsoft Graph for sending Quotation PDFs and tracking delivery/bounces.
   * **Inbound:** Email webhook or IMAP/Graph polling for Email-to-Enquiry creation.
4. **RBAC & Branch Scoping Refactor:** Updating `prisma/schema.prisma` (`Role` enum, `branchId` on `Membership` & Phase 1 models, `ApprovalHistory`, `InspectionMedia`, `QuotationDispatch`) and `src/lib/permissions.ts`.
5. **Ageing & SLA Jobs:** Scheduled calculation or query-time computation using `stageUpdatedAt` timestamps.

---

## 10. Recommended Development Order & Staged Roadmap

### Priority Order
1. **P0 — Foundation (Roles, Branch Scoping, State Machine & Audit)**
2. **P0 — Enquiry Lifecycle (Email/Manual, Clarification, Finalization Lock)**
3. **P0 — Inspection Media, Measurements & Client Scope Confirmation**
4. **P1 — Line-Item BOQ & Estimation + Revisioning**
5. **P1 — Sequential Approvals (Manager → GM) & Approval History**
6. **P1 — Quotation Line Items, Revisions, Manager-or-GM Approval & PDF Generation**
7. **P1 — Client Email Dispatch, Delivery Tracking & Workflow Ageing**
8. **P2 — DIP Tank No. 2 End-to-End Case Study Verification & UAT**

---

### Staged Development Roadmap

* **Stage 2: Schema, RBAC & Branch Architecture**
  * Update `Role` enum (`SYSTEM_ADMIN`, `BRANCH_ADMIN`, `SITE_INSPECTOR`, `MANAGER`, `GENERAL_MANAGER`, etc.), separate `System Administrator` from `Branch Admin`, add `branchId` scoping, and add Phase 1 models (`EnquiryClarification`, `InspectionMedia`, `ApprovalHistory`, `QuotationDispatch`, `WorkflowTransitionLog`).
* **Stage 3: Enquiry, Clarification, Finalization & Inspection**
  * Implement email-to-enquiry ingestion, clarification thread, enquiry finalization edit-locks, conditional inspection routing, file storage for inspection photos/voice notes/measurements, and client scope confirmation.
* **Stage 4: BOQ, Estimation & Sequential Approvals**
  * Build line-item BOQ and Estimation editors, BOQ-to-Estimation import, immutable revisioning, and strict sequential `Manager` → `General Manager` approval with `ApprovalHistory`.
* **Stage 5: Quotation, PDF Generation, Client Sending & Ageing**
  * Build line-item Quotation editor with revisions, Manager-or-GM approval, branded PDF generator (using company header/footer/logo), outbound email dispatch, delivery tracking, and Phase 1 workflow ageing dashboard/reports.
* **Stage 6: DIP Tank No. 2 Verification & Phase 1 Sign-Off**
  * Execute full DIP Tank No. 2 test plan (with historical price safeguards), role-based security testing, and STARFAB board UAT before enabling Phase 2 modules.
