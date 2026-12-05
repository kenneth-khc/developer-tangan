"use strict";

const MOCK = {
  platforms: [
    { name: "GitHub", host: "github.com", icon: "github.svg" },
    { name: "GitLab", host: "gitlab.com", icon: "gitlab.svg" },
    { name: "CTFtime", host: "ctftime.org", icon: "ctftime.png" },
    { name: "Kaggle", host: "kaggle.com", icon: "kaggle.svg" },
    { name: "Hugging Face", host: "huggingface.co", icon: "huggingface.svg" },
    { name: "itch.io", host: "itch.io", icon: "itchdotio.svg" },
    { name: "Credly", host: "credly.com", icon: "credly.svg" },
    { name: "LeetCode", host: "leetcode.com", icon: "leetcode.svg" },
    { name: "Devpost", host: "devpost.com", icon: "devpost.svg" },
    { name: "Stack Overflow", host: "stackoverflow.com", icon: "stackoverflow.svg" },
    { name: "Codeforces", host: "codeforces.com", icon: "codeforces.svg" }
  ],
  // Platforms we can no longer read (mirrors RETIRED_PLATFORMS in backend/app/scrapers/registry.py).
  retired_platforms: [
    { name: "picoCTF", hosts: ["picoctf.org", "picoctf.com", "cylabacademy.org"], message: "picoCTF moved to CyLab Security Academy, which blocks automated readers, so it can't be read. Add your picoCTF results to your resume, or link your CTFtime team instead." }
  ],
  states: ["Kuala Lumpur", "Selangor", "Penang", "Johor", "Perak", "Kedah", "Kelantan", "Melaka", "Negeri Sembilan", "Pahang", "Perlis", "Sabah", "Sarawak", "Terengganu", "Putrajaya", "Labuan"],
  niches: [
    { name: "AI / Machine learning", demand: 840, supply: 410 },
    { name: "Web development", demand: 1250, supply: 1080 },
    { name: "Cybersecurity", demand: 580, supply: 270 },
    { name: "Cloud / DevOps", demand: 720, supply: 310 },
    { name: "Data engineering", demand: 640, supply: 290 },
    { name: "Game development", demand: 160, supply: 230 }
  ],
  types: ["Workshop", "Meetup", "Hackathon", "Conference", "Study group"],
  sample: {
    profiles: "https://github.com/aisyah-dev\nhttps://www.kaggle.com/aisyahr\nhttps://huggingface.co/aisyah-dev",
    job: "Junior Machine Learning Engineer — Kuala Lumpur\nRequirements: Python, data preparation with pandas, model evaluation, deploying models with FastAPI, and Docker."
  },
  // Demo data for the Analyze session flow: what a linked account exposes for "Projects to evaluate".
  // Real linking would list these through each platform's API after the user authorizes DeveloperTangan.
  linked_projects: {
    GitHub: [
      { name: "ml-starter", description: "Feature pipeline and model evaluation for a retail dataset", language: "Python", stars: 14, pinned: true },
      { name: "taskboard", description: "Accessible React task board with form validation", language: "TypeScript", stars: 9, pinned: true },
      { name: "booking-api", description: "REST booking API with auth, migrations and tests", language: "TypeScript", stars: 6, pinned: true },
      { name: "log-triage", description: "Script that groups suspicious log lines for review", language: "Python", stars: 3, pinned: false },
      { name: "uni-assignments", description: "Coursework from first and second year", language: "Java", stars: 0, pinned: false },
      { name: "dotfiles", description: "Editor and shell configuration", language: "Shell", stars: 1, pinned: false }
    ],
    Kaggle: [
      { name: "retail-demand", description: "Notebook: demand forecasting, data prep and evaluation", language: "Notebook", stars: 21, pinned: true },
      { name: "titanic-baseline", description: "Notebook: first competition baseline", language: "Notebook", stars: 2, pinned: false }
    ],
    "Hugging Face": [
      { name: "sentiment-playground", description: "Space: try a fine-tuned sentiment model in the browser", language: "Space", stars: 5, pinned: true }
    ]
  },
  // How each platform is linked. OAuth: the platform asks the user to authorize read-only access.
  // Bio code: the user puts a one-time code in their public profile and we check it's there.
  oauth_platforms: ["GitHub", "GitLab", "Hugging Face", "Stack Overflow"],
  assessments: {
    ml: {
      title: "Machine Learning Engineer", niche: "AI / Machine learning",
      skills: [
        { name: "Python", tier: 3, requirement: "Write maintainable Python for data and model code", coverage: "2 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "ml-starter/src/features.py", url: "https://github.com/aisyah-dev/ml-starter", snippet: "Typed functions with docstrings and pure transformations.", note: "Matches the maintainable-code requirement." },
          { source: "GitHub", label: "ml-starter/tests", url: "https://github.com/aisyah-dev/ml-starter/tree/main/tests", snippet: "24 pytest cases covering edge cases and error paths.", note: "Shows testing discipline the posting asks for." }
        ] },
        { name: "Data preparation", tier: 3, requirement: "Clean and prepare tabular data with pandas", coverage: "2 of 2 requirements covered", evidence: [
          { source: "Kaggle", label: "retail-demand — Data prep", url: "https://www.kaggle.com/code/aisyahr/retail-demand", snippet: "Missing-value handling, feature engineering and time-based splits.", note: "Same pandas techniques named in the posting." },
          { source: "GitHub", label: "ml-starter/reproducibility", url: "https://github.com/aisyah-dev/ml-starter/tree/main/config", snippet: "Seed control and versioned data config files.", note: "Covers the reproducible-pipeline requirement." }
        ] },
        { name: "Model evaluation", tier: 2, requirement: "Evaluate models with cross-validation and error analysis", coverage: "1 of 2 requirements covered", evidence: [
          { source: "Kaggle", label: "retail-demand — Evaluation", url: "https://www.kaggle.com/code/aisyahr/retail-demand", snippet: "Three baselines compared with 5-fold cross-validation.", note: "Covers cross-validation, but no error analysis or drift check." }
        ] },
        { name: "Model deployment", tier: 1, requirement: "Deploy a model behind an API with FastAPI", coverage: "No matching evidence", evidence: [
          { source: "Hugging Face", label: "sentiment-playground", url: "https://huggingface.co/spaces/aisyah-dev/sentiment-playground", snippet: "A hosted playground that loads the model locally.", note: "Not a FastAPI service; no API contract, latency test or versioning." }
        ] },
        { name: "Docker & CI", tier: 1, requirement: "Containerize services and run automated builds", coverage: "No matching evidence", evidence: [] }
      ],
      projects: [
        { title: "Build a production-ready sentiment API", tags: ["Model deployment", "Docker & CI"], duration: "2–3 weeks", description: "Turn a trained model into a small, reliable service.", steps: ["Serve predictions through FastAPI with input validation.", "Add a Dockerfile, health endpoint and automated tests.", "Measure p95 latency and document the deployment."] },
        { title: "Build your own experiment tracker", tags: ["Model evaluation"], duration: "1–2 weeks", description: "Compare experiments instead of losing results in notebooks.", steps: ["Record parameters, metrics and dataset versions in SQLite.", "Compare a baseline against two candidate models.", "Publish a reproducible evaluation report and leakage checks."] }
      ],
      resources: [
        { title: "FastAPI learning path", type: "Course", description: "Routing, validation, testing and serving a model.", duration: "4 hours · Free" },
        { title: "Docker foundations", type: "Learning path", description: "Images, containers and a reproducible local environment.", duration: "3 hours · Free" }
      ],
      jobs: [
        { title: "Data Analyst Intern", company: "Rimba Analytics", location: "Kuala Lumpur · Hybrid", salary: "RM 1,800–2,400 / month", tier: 3, description: "Python, SQL and exploratory analysis, with notebooks that strongly evidence the data preparation requirements." },
        { title: "Junior Python Developer", company: "Kita Labs", location: "Selangor · Remote", salary: "RM 3,200–4,500 / month", tier: 2, description: "Build and test internal Python services; the portfolio covers Python and testing while API deployment remains a growth area." }
      ]
    },
    web: {
      title: "Frontend Developer", niche: "Web development",
      skills: [
        { name: "JavaScript & TypeScript", tier: 3, requirement: "Strong TypeScript in modern frontend code", coverage: "3 of 3 requirements covered", evidence: [
          { source: "GitHub", label: "taskboard/src", url: "https://github.com/aisyah-dev/taskboard", snippet: "Strict TypeScript with typed API models and component props.", note: "Directly matches the typed frontend requirement." },
          { source: "GitHub", label: "taskboard/src/api.ts", url: "https://github.com/aisyah-dev/taskboard/blob/main/src/api.ts", snippet: "Async requests with loading and error handling.", note: "Covers the async data requirement." },
          { source: "GitHub", label: "taskboard/src/form", url: "https://github.com/aisyah-dev/taskboard/tree/main/src/form", snippet: "Client-side validation for every form field.", note: "Covers the form validation requirement." }
        ] },
        { name: "React & state management", tier: 3, requirement: "Build reusable React components", coverage: "2 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "taskboard/src/components", url: "https://github.com/aisyah-dev/taskboard/tree/main/src/components", snippet: "Reusable components using hooks and composition.", note: "Matches the reusable component requirement." },
          { source: "GitHub", label: "taskboard/src/state", url: "https://github.com/aisyah-dev/taskboard/tree/main/src/state", snippet: "Shared state via context with derived selectors.", note: "Covers the shared state requirement." }
        ] },
        { name: "Responsive CSS", tier: 3, requirement: "Deliver responsive, mobile-first layouts", coverage: "2 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "taskboard/src/styles/tokens.css", url: "https://github.com/aisyah-dev/taskboard/blob/main/src/styles/tokens.css", snippet: "A spacing and color token system reused across screens.", note: "Shows the design system the posting asks for." },
          { source: "GitHub", label: "taskboard/src/styles/responsive.css", url: "https://github.com/aisyah-dev/taskboard/blob/main/src/styles/responsive.css", snippet: "Breakpoint rules for mobile, tablet and desktop.", note: "Covers the mobile-first requirement." }
        ] },
        { name: "Accessibility", tier: 2, requirement: "Meet WCAG basics: labels, keyboard and focus", coverage: "1 of 3 requirements covered", evidence: [
          { source: "GitHub", label: "taskboard/src/form/Field.tsx", url: "https://github.com/aisyah-dev/taskboard/blob/main/src/form/Field.tsx", snippet: "Inputs are associated with labels and error text.", note: "Covers labels; keyboard and contrast checks are missing." }
        ] },
        { name: "Automated testing", tier: 1, requirement: "Browser tests for core user journeys", coverage: "No matching evidence", evidence: [
          { source: "GitHub", label: "taskboard/src/__tests__", url: "https://github.com/aisyah-dev/taskboard/tree/main/src/__tests__", snippet: "Two component render tests.", note: "Component tests only; no user journey is tested end to end." }
        ] }
      ],
      projects: [
        { title: "Build an accessible community directory", tags: ["Accessibility", "Responsive CSS"], duration: "2 weeks", description: "A searchable, keyboard-friendly directory for local communities.", steps: ["Implement search, filtering and an accessible details dialog.", "Test with keyboard-only navigation and a screen reader.", "Publish an accessibility checklist with before-and-after results."] },
        { title: "Build your own UI test harness", tags: ["Automated testing"], duration: "1 week", description: "Prove the happy path and the cases that usually break.", steps: ["Write browser tests for form validation and navigation.", "Cover mobile layouts and empty states.", "Run tests on every pull request."] }
      ],
      resources: [
        { title: "Web accessibility essentials", type: "Learning path", description: "Semantic HTML, focus, keyboard navigation and WCAG basics.", duration: "3 hours · Free" },
        { title: "Browser testing fundamentals", type: "Course", description: "User-focused testing, fixtures and reliable assertions.", duration: "4 hours · Free" }
      ],
      jobs: [
        { title: "Frontend Intern", company: "Kita Labs", location: "Selangor · Hybrid", salary: "RM 1,500–2,000 / month", tier: 3, description: "Build responsive UI with React and CSS under mentorship; current components meet the core requirements." },
        { title: "Junior Web Developer", company: "Ruang Digital", location: "Penang · On-site", salary: "RM 3,000–4,200 / month", tier: 2, description: "JavaScript, responsive layouts and API integration; adding automated tests would strengthen the application." }
      ]
    },
    security: {
      title: "Cybersecurity Analyst", niche: "Cybersecurity",
      skills: [
        { name: "Linux & networking", tier: 3, requirement: "Analyze network traffic and Linux permissions", coverage: "2 of 2 requirements covered", evidence: [
          { source: "picoCTF", label: "Write-up: packet capture", url: "https://play.picoctf.org/users/aisyah", snippet: "Identifies protocols and anomalous connections from a capture.", note: "Covers the packet analysis requirement." },
          { source: "picoCTF", label: "Write-up: permissions escalation", url: "https://play.picoctf.org/users/aisyah", snippet: "Documents Linux permission flaws step by step.", note: "Covers the Linux permissions requirement." }
        ] },
        { name: "Security fundamentals", tier: 3, requirement: "Apply core security concepts and frameworks", coverage: "2 of 2 requirements covered", evidence: [
          { source: "Credly", label: "Security Foundations badge", url: "https://www.credly.com/users/aisyah", snippet: "Verified completion of the foundations pathway.", note: "Matches the theory requirement." },
          { source: "CTFtime", label: "Team archive", url: "https://ctftime.org/team/1", snippet: "CTF placements and challenge categories.", note: "Shows applied practice beyond theory." }
        ] },
        { name: "Incident investigation", tier: 2, requirement: "Build incident timelines with evidence", coverage: "1 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "log-triage/triage.py", url: "https://github.com/aisyah-dev/log-triage", snippet: "Groups authentication failures by source IP.", note: "Shows analysis, but there is no full incident timeline or containment case." }
        ] },
        { name: "SIEM & detection", tier: 1, requirement: "Write and tune detection rules in a SIEM", coverage: "No matching evidence", evidence: [] },
        { name: "Technical reporting", tier: 1, requirement: "Report findings with business impact and remediation", coverage: "No matching evidence", evidence: [
          { source: "picoCTF", label: "Challenge notes", url: "https://play.picoctf.org/users/aisyah", snippet: "Brief notes on individual challenges.", note: "Does not connect findings to business impact or remediation." }
        ] }
      ],
      projects: [
        { title: "Build a defensive log-analysis lab", tags: ["SIEM & detection", "Incident investigation"], duration: "2–3 weeks", description: "Investigate synthetic security events in your own isolated lab.", steps: ["Ingest synthetic authentication and network logs.", "Write rules that identify suspicious activity.", "Create a timeline with evidence and containment recommendations."] },
        { title: "Write a blue-team case study", tags: ["Technical reporting"], duration: "1 week", description: "Turn a lab investigation into a readable incident report.", steps: ["Define scope and document the synthetic scenario.", "Separate observed evidence from assumptions.", "Prioritize remediation and explain the business impact."] }
      ],
      resources: [
        { title: "Security monitoring foundations", type: "Course", description: "Log sources, alert triage and investigation workflows.", duration: "6 hours · Free" },
        { title: "Incident report writing", type: "Learning path", description: "Evidence, timelines and actionable recommendations.", duration: "2 hours · Free" }
      ],
      jobs: [
        { title: "SOC Analyst Intern", company: "Sentinel MY", location: "Kuala Lumpur · On-site", salary: "RM 1,800–2,300 / month", tier: 3, description: "Foundational networking, Linux and alert triage, supported by practical challenge write-ups." },
        { title: "IT Security Trainee", company: "Rimba Systems", location: "Johor · Hybrid", salary: "RM 2,800–3,500 / month", tier: 2, description: "Security fundamentals and communication skills with guided investigation training." }
      ]
    },
    backend: {
      title: "Backend Developer", niche: "Web development",
      skills: [
        { name: "API development", tier: 3, requirement: "Design REST endpoints with authentication", coverage: "3 of 3 requirements covered", evidence: [
          { source: "GitHub", label: "booking-api/src/routes", url: "https://github.com/aisyah-dev/booking-api/tree/main/src/routes", snippet: "RESTful routes for bookings, rooms and availability.", note: "Matches the REST endpoint requirement." },
          { source: "GitHub", label: "booking-api/src/middleware/validate.ts", url: "https://github.com/aisyah-dev/booking-api/blob/main/src/middleware/validate.ts", snippet: "Schema validation on each request body.", note: "Covers the input validation requirement." },
          { source: "GitHub", label: "booking-api/src/auth.ts", url: "https://github.com/aisyah-dev/booking-api/blob/main/src/auth.ts", snippet: "Signed session tokens with role checks.", note: "Covers the authentication requirement." }
        ] },
        { name: "SQL & data modeling", tier: 3, requirement: "Model relational data with migrations", coverage: "2 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "booking-api/migrations", url: "https://github.com/aisyah-dev/booking-api/tree/main/migrations", snippet: "Versioned migrations for rooms, bookings and invoices.", note: "Matches the migration requirement." },
          { source: "GitHub", label: "booking-api/src/db.ts", url: "https://github.com/aisyah-dev/booking-api/blob/main/src/db.ts", snippet: "Parameterized queries and a shared connection pool.", note: "Covers the relational query requirement." }
        ] },
        { name: "Testing", tier: 2, requirement: "Integration tests for transactions and errors", coverage: "1 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "booking-api/tests", url: "https://github.com/aisyah-dev/booking-api/tree/main/tests", snippet: "18 unit tests for services and helpers.", note: "Covers unit tests, but no database integration coverage." }
        ] },
        { name: "Docker & CI", tier: 1, requirement: "Reproducible builds and staging deploys", coverage: "No matching evidence", evidence: [
          { source: "GitHub", label: "booking-api/Dockerfile", url: "https://github.com/aisyah-dev/booking-api/blob/main/Dockerfile", snippet: "A local image definition.", note: "No CI workflow or deployment pipeline accompanies it." }
        ] },
        { name: "System design", tier: 1, requirement: "Document design tradeoffs, scale and caching", coverage: "No matching evidence", evidence: [] }
      ],
      projects: [
        { title: "Build your own job queue", tags: ["System design", "Testing"], duration: "2–3 weeks", description: "A small worker system with retries and observable behavior.", steps: ["Implement a persistent queue with idempotent workers.", "Test retries, duplicate jobs and worker failures.", "Benchmark throughput and document the tradeoffs."] },
        { title: "Ship a containerized booking API", tags: ["Docker & CI"], duration: "1–2 weeks", description: "Take an API from local-only to a repeatable deployment.", steps: ["Create containers for the API and database.", "Run integration tests in CI.", "Add health checks, structured logs and a deployment guide."] }
      ],
      resources: [
        { title: "Database performance basics", type: "Learning path", description: "Indexes, query plans and measuring before optimizing.", duration: "4 hours · Free" },
        { title: "Containers and continuous integration", type: "Course", description: "Build, test and deploy a small service reliably.", duration: "5 hours · Free" }
      ],
      jobs: [
        { title: "Backend Engineering Intern", company: "Rimba Systems", location: "Kuala Lumpur · Hybrid", salary: "RM 1,800–2,500 / month", tier: 3, description: "REST APIs and SQL fundamentals, with a booking project that demonstrates the core requirements." },
        { title: "Junior API Developer", company: "Kita Labs", location: "Selangor · Remote", salary: "RM 3,300–4,500 / month", tier: 2, description: "Build and maintain small services; more integration tests would make the portfolio stronger." }
      ]
    }
  },
  communities: [
    { title: "AI / ML Malaysia", niche: "AI / Machine learning", platform: "Meetup", location: "Kuala Lumpur", description: "Talks, practical workshops and conversations about applied machine learning." },
    { title: "Build With AI", niche: "AI / Machine learning", platform: "Luma", location: "Selangor", description: "Hands-on sessions that take an idea from notebook to working prototype." },
    { title: "AI Tinkerers", niche: "AI / Machine learning", platform: "Community events", location: "Kuala Lumpur", description: "Show-and-tell sessions for people building with AI." },
    { title: "AWS User Group · AI / ML", niche: "Cloud / DevOps", platform: "Meetup", location: "Kuala Lumpur", description: "Cloud infrastructure, deployment patterns and production ML discussions." },
    { title: "KrackedDevs", niche: "Web development", platform: "Discord", location: "Online", description: "A Malaysian developer community for building, learning and sharing." },
    { title: "MY Blue Team Circle", niche: "Cybersecurity", platform: "Discord", location: "Online", description: "A study group for defensive security labs and incident-response practice." },
    { title: "Penang Data Builders", niche: "Data engineering", platform: "Meetup", location: "Penang", description: "A community focused on pipelines, analytics and data quality." },
    { title: "KL Indie Game Circle", niche: "Game development", platform: "Discord", location: "Kuala Lumpur", description: "A group for game jams, playtesting and developer feedback." }
  ],
  events: [
    { id: "event-1", title: "From notebook to API", niche: "AI / Machine learning", type: "Workshop", date: "2026-12-05", state: "Kuala Lumpur", price: "Free", description: "A hands-on session covering FastAPI, model serving and deployment. Bring a laptop and a Python project.", status: "verified" },
    { id: "event-2", title: "Containerize your first service", niche: "Cloud / DevOps", type: "Workshop", date: "2026-12-08", state: "Selangor", price: "Free", description: "A beginner workshop on Docker images, health checks and repeatable development environments.", status: "verified" },
    { id: "event-3", title: "Accessible interfaces, together", niche: "Web development", type: "Meetup", date: "2026-12-12", state: "Penang", price: "Free", description: "A community meetup with keyboard testing, focus management and peer reviews.", status: "verified" },
    { id: "event-4", title: "Blue-team investigation lab", niche: "Cybersecurity", type: "Study group", date: "2026-12-13", state: "Online", price: "Free", description: "A guided defensive investigation using logs in an isolated lab.", status: "verified" },
    { id: "event-5", title: "Data pipeline builders night", niche: "Data engineering", type: "Meetup", date: "2026-12-15", state: "Johor", price: "Free", description: "An evening of pipeline demos, data quality checks and networking.", status: "verified" },
    { id: "event-6", title: "Weekend indie game jam", niche: "Game development", type: "Hackathon", date: "2026-12-19", state: "Kuala Lumpur", price: "Free", description: "A weekend jam to build and publish a small playable game with a team.", status: "verified" }
  ],
  contributions: [
    { id: "contrib-1", title: "From notebook to API", niche: "AI / Machine learning", type: "Workshop", date: "2026-12-05", state: "Kuala Lumpur", status: "verified", note: "Validation complete. Published to the public feed. +50 points awarded." },
    { id: "contrib-2", title: "Containerize your first service", niche: "Cloud / DevOps", type: "Workshop", date: "2026-12-08", state: "Selangor", status: "verified", note: "Validation complete. Published to the public feed. +50 points awarded." },
    { id: "contrib-3", title: "Community portfolio clinic", niche: "Web development", type: "Meetup", date: "2026-12-21", state: "Online", status: "reviewing", note: "Awaiting a reviewer. Complete the review to finish validation." },
    { id: "contrib-4", title: "Unconfirmed coding night", niche: "Web development", type: "Meetup", date: "2026-12-22", state: "Penang", status: "rejected", note: "The organizer could not confirm the event. No points awarded." }
  ],
  // Institutions that train talent in each state (real institutions; the niches they feed are indicative).
  institutions: [
    { name: "Universiti Malaya", type: "Public university", state: "Kuala Lumpur", niches: ["AI / Machine learning", "Data engineering", "Web development", "Cybersecurity"] },
    { name: "Asia Pacific University (APU)", type: "Private university", state: "Kuala Lumpur", niches: ["Cybersecurity", "AI / Machine learning", "Web development", "Cloud / DevOps", "Game development"] },
    { name: "Universiti Kebangsaan Malaysia", type: "Public university", state: "Selangor", niches: ["AI / Machine learning", "Data engineering", "Cybersecurity"] },
    { name: "Universiti Putra Malaysia", type: "Public university", state: "Selangor", niches: ["Data engineering", "Web development", "AI / Machine learning"] },
    { name: "Multimedia University (Cyberjaya)", type: "Private university", state: "Selangor", niches: ["Game development", "Web development", "Cloud / DevOps", "Cybersecurity"] },
    { name: "Sunway University", type: "Private university", state: "Selangor", niches: ["Data engineering", "AI / Machine learning", "Web development"] },
    { name: "Taylor's University", type: "Private university", state: "Selangor", niches: ["Web development", "Game development", "Cloud / DevOps"] },
    { name: "Universiti Sains Malaysia", type: "Public university", state: "Penang", niches: ["AI / Machine learning", "Data engineering", "Cybersecurity"] },
    { name: "Penang Skills Development Centre", type: "Skills centre", state: "Penang", niches: ["Cloud / DevOps", "Data engineering"] },
    { name: "Universiti Teknologi Malaysia", type: "Public university", state: "Johor", niches: ["AI / Machine learning", "Cybersecurity", "Data engineering", "Web development"] },
    { name: "Universiti Teknologi PETRONAS", type: "Private university", state: "Perak", niches: ["Data engineering", "AI / Machine learning"] },
    { name: "Universiti Tunku Abdul Rahman (Kampar)", type: "Private university", state: "Perak", niches: ["Web development", "Game development", "Cloud / DevOps"] },
    { name: "Universiti Utara Malaysia", type: "Public university", state: "Kedah", niches: ["Data engineering", "Web development"] },
    { name: "Universiti Malaysia Kelantan", type: "Public university", state: "Kelantan", niches: ["Data engineering", "Web development"] },
    { name: "Universiti Teknikal Malaysia Melaka", type: "Public university", state: "Melaka", niches: ["Cybersecurity", "Cloud / DevOps", "Web development"] },
    { name: "Multimedia University (Melaka)", type: "Private university", state: "Melaka", niches: ["Web development", "Data engineering", "Game development"] },
    { name: "Universiti Sains Islam Malaysia", type: "Public university", state: "Negeri Sembilan", niches: ["Cybersecurity", "Web development"] },
    { name: "Politeknik Port Dickson", type: "Polytechnic", state: "Negeri Sembilan", niches: ["Web development", "Cloud / DevOps"] },
    { name: "Universiti Malaysia Pahang Al-Sultan Abdullah", type: "Public university", state: "Pahang", niches: ["Data engineering", "Web development", "Cloud / DevOps"] },
    { name: "Universiti Malaysia Perlis", type: "Public university", state: "Perlis", niches: ["Cloud / DevOps", "AI / Machine learning"] },
    { name: "Universiti Malaysia Sabah", type: "Public university", state: "Sabah", niches: ["Web development", "Data engineering", "AI / Machine learning"] },
    { name: "Universiti Malaysia Sarawak", type: "Public university", state: "Sarawak", niches: ["AI / Machine learning", "Data engineering", "Web development", "Cybersecurity"] },
    { name: "Swinburne University of Technology Sarawak", type: "Private university", state: "Sarawak", niches: ["Web development", "Game development", "Cloud / DevOps"] },
    { name: "Curtin University Malaysia (Miri)", type: "Private university", state: "Sarawak", niches: ["Data engineering", "Cloud / DevOps"] },
    { name: "Universiti Malaysia Terengganu", type: "Public university", state: "Terengganu", niches: ["Data engineering", "Web development"] },
    { name: "UMS Labuan International Campus", type: "Public university", state: "Labuan", niches: ["Web development", "Data engineering"] }
  ],
  // Rewards shop: tech event tickets bought with contributor points. Events and dates are placeholders.
  rewards: [
    { id: "devfest-kl", title: "DevFest Kuala Lumpur 2026", organizer: "Google Developer Groups", date: "2026-12-12", state: "Kuala Lumpur", cost: 150, icon: "code", hue: 140, featured: true, description: "A full day of talks and codelabs on Android, web, cloud and AI, run by the local Google Developer Groups community." },
    { id: "gh-penang", title: "GitHub Community Meetup Penang", organizer: "GitHub", date: "2026-12-19", state: "Penang", cost: 80, icon: "chat", hue: 260, description: "An evening of lightning talks on open source, Actions and Copilot, with time to meet maintainers." },
    { id: "aws-hack", title: "AWS Cloud Club Hack Night", organizer: "AWS User Group Malaysia", date: "2026-12-17", state: "Johor", cost: 90, icon: "cloud", hue: 35, description: "A student hack night: build and deploy a small serverless app with mentors on hand." },
    { id: "gcp-jam", title: "Google Cloud Study Jam: Generative AI", organizer: "Google Developer Groups", date: "2027-01-09", state: "Johor", cost: 70, icon: "cloud", hue: 120, description: "A guided study jam with hands-on labs on building generative AI apps on Google Cloud." },
    { id: "mdec-fair", title: "Digital Talent Career Fair", organizer: "MDEC", date: "2027-01-16", state: "Kuala Lumpur", cost: 60, icon: "people", hue: 220, description: "Meet hiring tech companies, join CV clinics and attend graduate talks in one day." },
    { id: "aws-day", title: "AWS Community Day Malaysia", organizer: "AWS User Group Malaysia", date: "2027-01-23", state: "Selangor", cost: 200, icon: "cloud", hue: 30, featured: true, description: "A community-run conference with tracks on serverless, containers, data and generative AI." },
    { id: "ms-hackday", title: "Microsoft Student Ambassadors Hackday", organizer: "Microsoft", date: "2027-01-30", state: "Sarawak", cost: 120, icon: "ticket", hue: 210, description: "A one-day hackathon for students using Azure and GitHub, with prizes for the best builds." },
    { id: "unity-meetup", title: "Unity Game Dev Meetup", organizer: "Unity", date: "2027-02-06", state: "Penang", cost: 100, icon: "gamepad", hue: 290, description: "Talks and playtests from local studios, plus a portfolio review corner for students." },
    { id: "ms-ai-tour", title: "Microsoft AI Tour Kuala Lumpur", organizer: "Microsoft", date: "2027-02-18", state: "Kuala Lumpur", cost: 250, icon: "cpu", hue: 205, featured: true, description: "Keynotes, workshops and demos on building AI apps and agents with Microsoft tools." },
    { id: "nvidia-day", title: "NVIDIA AI Developer Day", organizer: "NVIDIA", date: "2027-03-05", state: "Selangor", cost: 300, icon: "cpu", hue: 95, description: "Technical sessions on GPU computing, model training and deployment, with hands-on labs." },
    { id: "mdec-sabah", title: "Digital Talent Roadshow Sabah", organizer: "MDEC", date: "2027-03-13", state: "Sabah", cost: 50, icon: "people", hue: 180, description: "Career talks, employer booths and upskilling advice for students and graduates in Sabah." },
    { id: "pycon-tut", title: "PyCon MY tutorial day pass", organizer: "PyCon MY", date: "2027-03-19", state: "Penang", cost: 120, icon: "book", hue: 55, description: "Half-day tutorials before the main conference: testing, data tools and web APIs in Python." },
    { id: "pycon", title: "PyCon Malaysia 2027", organizer: "PyCon MY", date: "2027-03-20", state: "Penang", cost: 180, icon: "code", hue: 50, description: "The community Python conference: two days of talks, sprints and hallway conversations." },
    { id: "gdg-ai", title: "Build with AI Penang", organizer: "Google Developer Groups", date: "2027-04-10", state: "Penang", cost: 130, icon: "cpu", hue: 160, description: "A workshop day on building with Gemini and other AI APIs, ending with a mini demo day." }
  ]
};
