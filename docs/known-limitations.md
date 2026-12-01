# Known limitations & simplifications

**Scope / product**
* Single company, single currency (INR). Simplified GST (no cess, reverse charge or e-invoicing). Not a legally compliant accounting system.
* Inventory valuation at **standard cost** (product purchase price). Purchase price variances are avoided by a 0% three-way-match tolerance (configurable). No FIFO or weighted average.
* Sales orders are fulfilled in full in one shipment. Customer/vendor returns exist as a ledger movement type but have no UI workflow.
* Purchase requisitions are not a separate document: the DRAFT PO plays that role.
* Invoices are issued immediately (the `DRAFT` invoice state exists in the schema but is unused). There is no credit-note flow. Overdue is derived at read time.
* Approval workflow is single-level (department manager within limit, otherwise admin). There is no configurable multi-step chain.
* No user-management CRUD UI (users are seeded; the roles/permissions view is read-only).

**Integrations (all simulated)**: email is written to a log file; the vendor API is an in-process mock; document storage is the local filesystem; there is no payment gateway, and so no webhook verification.

**Security**: tokens in `localStorage`; per-process login throttling; no MFA; the FastAPI service trusts JWT role claims.

**Infrastructure**: not deployed (no HTTPS, DNS, cloud backups or monitoring). The Docker images and compose file are provided and the compose config validated, but the images were **not built in the authoring environment** (no Docker daemon there). All services were run natively and tested there instead. Demo data uses back-filled historical dates for charts, so ledger movement timestamps for seeded receipts are "today".
