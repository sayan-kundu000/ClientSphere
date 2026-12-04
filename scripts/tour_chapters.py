"""Structured chapters for the ClientSphere male-voice website tour and explainer video."""

CHAPTERS = [
    {
        "id": "01_intro_overview",
        "kind": "slide",
        "slide_id": "slide-01",
        "title": "Welcome to ClientSphere",
        "narration": (
            "Hello and welcome to ClientSphere, an enterprise customer relationship, sales pipeline, "
            "and workflow automation platform built for fast-moving teams. "
            "Most growing companies start tracking customers inside scattered spreadsheets, chat threads, and isolated inboxes. "
            "Soon, duplicate leads waste salesperson time, private phone numbers sit exposed without permission tracking, "
            "and promising deals stall quietly because nobody followed up on schedule. "
            "ClientSphere solves every one of those problems inside a single calm, modern command center. "
            "From initial marketing lead intake all the way through signed enterprise contracts and audit compliance, "
            "every interaction stays organized, searchable, automated, and fully explainable."
        ),
    },
    {
        "id": "02_roles_domain",
        "kind": "slide",
        "slide_id": "slide-02",
        "title": "Five Roles & Enterprise Domain Design",
        "narration": (
            "Every action inside ClientSphere respects clear multi-tenant organization boundaries and five distinct user roles. "
            "CRM Admins govern audit logs, sharing policies, custom fields, and webhook secrets. "
            "Sales Managers supervise team pipelines, revenue forecasts, workflow rules, and bulk CSV imports. "
            "Sales Reps own accounts, qualify prospects, move Kanban deals forward, and manage collaborative deal teams. "
            "Marketing Users capture inbound web leads, clean duplicates, and tune automated scoring models. "
            "Finally, Support Agents manage omnichannel timelines and opt-out consent preferences while staying blocked from private deal margins. "
            "Notice how contacts connect many-to-many with companies, so one executive can advise two different companies at once."
        ),
    },
    {
        "id": "03_tech_stack",
        "kind": "slide",
        "slide_id": "slide-03",
        "title": "Full-Stack Architecture & Technology Stack",
        "narration": (
            "Let us take a quick, simple look under the hood at the technologies powering ClientSphere. "
            "The user interface is built with Next.js fourteen App Router, React eighteen, strict TypeScript, and Tailwind CSS, "
            "using TanStack Query for smooth data caching and Zod schemas to validate every form cleanly. "
            "Behind the browser, a Node.js Express core API server enforces authentication, role permissions, transactional database writes, and immutable audit logs. "
            "Sitting right beside Node.js is a dedicated Python three point twelve FastAPI intelligence microservice. "
            "Python handles high-speed CSV normalization, fuzzy duplicate matching, lead scoring, funnel conversions, and revenue forecasting at over seven thousand five hundred rows per second. "
            "PostgreSQL sixteen stores relational CRM records with full ACID integrity, while Redis and BullMQ power reliable background automation retries, "
            "with an automatic zero-setup PGlite and PostgreSQL queue mode so developers can run everything locally with zero extra installations. "
            "The whole platform ships in six Docker containers, tested by Playwright, Vitest, and Pytest, and deploys smoothly to Railway cloud."
        ),
    },
    {
        "id": "04_login_auth",
        "kind": "route",
        "path": "/login",
        "action": "login_tour",
        "title": "Role-Based Login & Session Security",
        "narration": (
            "Now let us step directly into the live running ClientSphere application. "
            "We start at the login screen, which includes a handy one-click role switcher for testing every permission level right away. "
            "When we sign in as the system admin, the Node.js Express server checks passwords stored with salted scrypt hashing, "
            "issues a short-lived fifteen-minute JSON Web Token, and stores a rotated SHA-256 refresh token inside PostgreSQL. "
            "If an old stolen refresh token is ever replayed, ClientSphere spots the mismatch immediately and revokes the active session to block intruders automatically."
        ),
    },
    {
        "id": "05_dashboard",
        "kind": "route",
        "path": "/dashboard",
        "action": "dashboard_tour",
        "title": "Executive Dashboard & Revenue Snapshot",
        "narration": (
            "Right after signing in, we land on the main ClientSphere executive dashboard. "
            "At the top, real-time summary cards show Total Leads, Active Deals, Open Pipeline dollar value, and Weighted Revenue Forecast. "
            "Below, visual conversion bars compare stage-by-stage drop-off, while the sales velocity panel translates active deals, win rate, average value, and cycle days into daily expected revenue. "
            "On the right, our Python intelligence engine ranks the hottest leads so reps immediately know who to call first each morning."
        ),
    },
    {
        "id": "06_leads_scoring",
        "kind": "route",
        "path": "/leads",
        "action": "leads_tour",
        "title": "Lead Management & Explainable AI Scoring",
        "narration": (
            "Moving to the Leads workspace, sales reps capture prospects from web forms, spreadsheets, or inbound campaigns. "
            "Instead of showing a mysterious black-box rating, clicking the Score button calls Python FastAPI to compute an explainable zero-to-one-hundred score "
            "broken clearly into five human-readable pillars: Company Fit, Role Seniority, Channel Quality, Budget Intent, and Recency. "
            "Once a prospect qualifies, one click executes an atomic database transaction that converts the lead into a linked Company, Contact, and Opportunity simultaneously."
        ),
    },
    {
        "id": "07_contacts_pii",
        "kind": "route",
        "path": "/contacts",
        "action": "contacts_tour",
        "title": "Many-to-Many Contacts & Audited PII Protection",
        "narration": (
            "Next we visit the Contacts directory and open an individual executive contact record. "
            "Because ClientSphere models contacts and companies with a dedicated many-to-many join table, one person can serve as Chief Operating Officer at one company and Board Advisor at another. "
            "Notice how sensitive private details like direct phone, personal email, and tax identifiers remain masked by default. "
            "Clicking Reveal Sensitive Data logs an immutable compliance audit entry with user identity, timestamp, and reason before displaying the plaintext field."
        ),
    },
    {
        "id": "08_companies_360",
        "kind": "route",
        "path": "/companies",
        "action": "companies_tour",
        "title": "Company Account 360 & Relationship Integrity",
        "narration": (
            "Switching over to Companies gives teams a complete three-sixty degree view of every corporate account. "
            "Opening an account reveals annual revenue, industry sector, every associated stakeholder, open and closed deals, and historical interactions in one place. "
            "Built-in relationship integrity checks stop users from accidentally deleting or archiving companies that still hold open sales deals or active contacts, protecting revenue history cleanly."
        ),
    },
    {
        "id": "09_pipeline_dealteam",
        "kind": "route",
        "path": "/pipeline",
        "action": "pipeline_tour",
        "title": "Visual Sales Pipeline & Collaborative Deal Teams",
        "narration": (
            "Now let us explore the interactive Sales Pipeline board. "
            "Deals move across six clear enterprise stages from Discovery and Qualification through Proposal, Negotiation, and Closed Won or Lost. "
            "Opening any opportunity reveals our collaborative Deal Team table, where a Lead Rep, Solution Architect, and Executive Sponsor share visibility and fair commission split percentages. "
            "Smart validation rules also guard stage transitions, requiring verified close reasons before marking any deal closed."
        ),
    },
    {
        "id": "10_activities_imports",
        "kind": "route",
        "path": "/activities",
        "action": "activities_and_imports_tour",
        "title": "Omnichannel Activities & High-Speed CSV Import",
        "narration": (
            "In the Activities timeline, reps and support agents record phone calls, meetings, notes, and sandboxed outbound emails while honoring strict TCPA opt-out consent rules. "
            "Next, jumping to the CSV Import Wizard, operations teams can drop raw spreadsheet exports with broken spacing, mixed phone formats, and accidental duplicates. "
            "Our FastAPI cleaning engine normalizes emails, converts phone numbers to international standards, flags fuzzy spelling matches, and upserts clean records transactionally with round-robin rep assignment."
        ),
    },
    {
        "id": "11_automations",
        "kind": "route",
        "path": "/automations",
        "action": "automations_tour",
        "title": "Workflow Automation Engine & Loop Protection",
        "narration": (
            "ClientSphere's Workflow Automations screen lets managers build automated follow-ups without writing a single line of code. "
            "When a deal reaches Proposal or a lead crosses an eighty-point score, queued background jobs create follow-up tasks or send notifications automatically. "
            "To prevent catastrophic runaway feedback storms, every rule execution passes through an event-chain depth cap, a duplicate event hash check, and a per-entity sixty-second cooldown guard before running."
        ),
    },
    {
        "id": "12_intelligence_integrations",
        "kind": "route",
        "path": "/intelligence",
        "action": "intelligence_and_integrations_tour",
        "title": "Sales Intelligence & Cryptographic Webhook Integrations",
        "narration": (
            "Inside Sales Intelligence, managers study clear conversion funnels, stage velocity bottlenecks, weighted forecasts, and transparent statistical assumptions. "
            "Over in the Integrations Hub, teams inspect Email and Calendar Sandboxes, generate public Web Lead Capture keys, "
            "and test simulated CloudVoice telephony webhooks verified end-to-end with HMAC SHA-256 cryptographic signatures and timestamp replay protection."
        ),
    },
    {
        "id": "13_admin_governance",
        "kind": "route",
        "path": "/admin",
        "action": "admin_tour",
        "title": "Enterprise Admin, RBAC Sharing & Audit Trails",
        "narration": (
            "Our final stop inside the web application is the Admin Governance workspace. "
            "Here, administrators configure dynamic cross-team sharing policies without touching code and search immutable audit logs covering every login, lead merge, PII reveal, and CSV export. "
            "Both the Node Express API at slash api-docs and Python FastAPI at slash docs also expose interactive OpenAPI Swagger documentation for developers."
        ),
    },
    {
        "id": "14_usecases_closing",
        "kind": "slide",
        "slide_id": "slide-04",
        "title": "Real-World Use Cases & Production Readiness",
        "narration": (
            "ClientSphere adapts effortlessly to real-world industries. "
            "Software companies manage complex enterprise buying committees, multi-role deal splits, and weighted quarterly forecasts. "
            "Healthcare networks protect patient coordinator phone numbers behind mandatory audited PII reveals and consent gates. "
            "Logistics providers connect multi-branch warehouse companies with shared contacts and automated territory handoffs. "
            "Combined with documented incident root-cause safeguards, full test coverage, and a comprehensive thirty-seven page technical guide, ClientSphere is ready for production. "
            "Thank you for touring ClientSphere."
        ),
    },
]
