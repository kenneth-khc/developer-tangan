"use strict";

// Acceptance criteria are fixed when a suggestion is made and must be pass/fail. Each says how it is checked:
// static: read from the repository without running anything (the MVP check-in);
// runtime: run in a one-shot isolated VM (Phase 2; simulated in this demo);
// result: read back from a bound competition account (never self-reported).
// Integrity checks (bound author, not a fork, commit history) run on every build check-in, so they aren't listed here.
const staticCheck = (text) => ({ text, check: "static" });
const runtimeCheck = (text) => ({ text, check: "runtime" });
const resultCheck = (text) => ({ text, check: "result" });

const MOCK = {
  // practical: the platform yields evidence of real work that a deep scan can verify. The flow requires at least
  // one bound platform of this kind. mode: how a suggestion can close a gap (build: GitHub/GitLab only).
  platforms: [
    { name: "GitHub", host: "github.com", icon: "github.svg", profile: "https://github.com/{handle}", practical: true, mode: "build", evidence: "source code and commit history" },
    { name: "GitLab", host: "gitlab.com", icon: "gitlab.svg", profile: "https://gitlab.com/{handle}", practical: true, mode: "build", evidence: "source code and commit history" },
    { name: "CTFtime", host: "ctftime.org", icon: "ctftime.png", profile: "https://ctftime.org/team/{handle}", practical: true, mode: "competition", evidence: "competition results and points" },
    { name: "Kaggle", host: "kaggle.com", icon: "kaggle.svg", profile: "https://www.kaggle.com/{handle}", practical: true, mode: "competition", evidence: "notebooks and competition scores" },
    { name: "Hugging Face", host: "huggingface.co", icon: "huggingface.svg", profile: "https://huggingface.co/{handle}", practical: false, mode: "record", evidence: "models and demos" },
    { name: "itch.io", host: "itch.io", icon: "itchdotio.svg", profile: "https://{handle}.itch.io", practical: true, mode: "artifact", evidence: "a shipped game or app" },
    { name: "Credly", host: "credly.com", icon: "credly.svg", profile: "https://www.credly.com/users/{handle}", practical: false, mode: "record", evidence: "verified badges" },
    { name: "LeetCode", host: "leetcode.com", icon: "leetcode.svg", profile: "https://leetcode.com/u/{handle}", practical: false, mode: "record", evidence: "solved problems" },
    { name: "Devpost", host: "devpost.com", icon: "devpost.svg", profile: "https://devpost.com/{handle}", practical: false, mode: "record", evidence: "hackathon projects" },
    { name: "Stack Overflow", host: "stackoverflow.com", icon: "stackoverflow.svg", profile: "https://stackoverflow.com/users/{handle}", practical: false, mode: "record", evidence: "answers and reputation" },
    { name: "Codeforces", host: "codeforces.com", icon: "codeforces.svg", profile: "https://codeforces.com/profile/{handle}", practical: false, mode: "record", evidence: "contest ratings" }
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
    // Pasted as a user would copy it from a job board: blank lines between sections, bullets, salary and perks.
    job: "Junior Machine Learning Engineer\nTanjung Forecasting Sdn. Bhd. · Kuala Lumpur, Malaysia (Hybrid)\nFull-time · RM 4,500 – RM 6,000 a month\nPosted 3 days ago · 48 applicants\n\nAbout us\nTanjung Forecasting builds demand-forecasting tools for retailers across Southeast Asia. Our applied ML team of six ships models that plan stock for more than 400 stores every week.\n\nWhat you'll do\n• Pull and join sales data from our PostgreSQL warehouse using SQL\n• Clean and prepare tabular data with pandas for forecasting models\n• Train, evaluate and compare models using cross-validation and error analysis\n• Package models as FastAPI services and deploy them with Docker\n• Keep our CI pipeline (GitHub Actions) green and add tests for new features\n• Explain model results to the product team and to clients\n\nWhat we're looking for\n• Degree in Computer Science, Data Science, Statistics or a related field (fresh graduates welcome)\n• 0–2 years of experience; internships and personal projects count\n• Good Python, with hands-on pandas and scikit-learn\n• Able to write SQL queries to pull training data\n• Some experience deploying a model behind an API\n• Comfortable with Docker and Git\n\nNice to have\n• Experiment tracking (MLflow or similar)\n• Monitoring models in production\n• Kaggle or open-source contributions\n\nWhat we offer\n• Hybrid work: 3 days a week in our Bangsar South office\n• RM 2,000 yearly learning budget\n• Medical and dental coverage\n• 18 days of annual leave\n\nTanjung Forecasting is an equal opportunity employer. To apply, send your CV and a link to your GitHub or Kaggle profile.\nShow less"
  },
  // Demo data for the Analyze session flow: the past work a linked account exposes for the deep-scan picker.
  // Real linking would list these through each platform's API after the user authorizes DeveloperTangan.
  // fork and commits (GitHub/GitLab only) feed the integrity flags: forks can't be deep-scanned as your work.
  linked_projects: {
    GitHub: [
      { name: "ml-starter", description: "Feature pipeline and model evaluation for a retail dataset", language: "Python", stars: 14, pinned: true, commits: 86 },
      { name: "taskboard", description: "Accessible React task board with form validation", language: "TypeScript", stars: 9, pinned: true, commits: 54 },
      { name: "booking-api", description: "REST booking API with auth, migrations and tests", language: "TypeScript", stars: 6, pinned: true, commits: 41 },
      { name: "fastapi-ml-template", description: "Production template for serving ML models with FastAPI and Docker", language: "Python", stars: 0, pinned: false, fork: true, commits: 2 },
      { name: "log-triage", description: "Script that groups suspicious log lines for review", language: "Python", stars: 3, pinned: false, commits: 1 },
      { name: "uni-assignments", description: "Coursework from first and second year", language: "Java", stars: 0, pinned: false, commits: 12 },
      { name: "dotfiles", description: "Editor and shell configuration", language: "Shell", stars: 1, pinned: false, commits: 30 },
      { name: "portfolio-site", description: "Personal site built with Astro and TypeScript", language: "TypeScript", stars: 2, pinned: false, commits: 33 },
      { name: "algo-practice", description: "Data structures and algorithm exercises with tests", language: "Python", stars: 4, pinned: false, commits: 120 },
      { name: "hackathon-bot-2025", description: "Telegram bot that answers event FAQs, built in 24 hours", language: "Python", stars: 7, pinned: false, commits: 9 },
      { name: "data-viz-notes", description: "Charts and notes from a data visualisation course", language: "Jupyter", stars: 0, pinned: false, commits: 5 },
      { name: "react-hooks-cookbook", description: "Collection of React hook recipes", language: "TypeScript", stars: 0, pinned: false, fork: true, commits: 1 }
    ],
    GitLab: [
      { name: "pipeline-kit", description: "CI pipeline templates and deployment notes for small services", language: "YAML", stars: 4, pinned: true, commits: 19 },
      { name: "uni-capstone", description: "Final-year project: clinic queue system with a Spring backend", language: "Java", stars: 1, pinned: false, commits: 48 },
      { name: "infra-notes", description: "Terraform experiments and notes on cloud networking", language: "HCL", stars: 0, pinned: false, commits: 6 }
    ],
    Kaggle: [
      { name: "retail-demand", description: "Demand forecasting, data prep and evaluation", language: "Notebook", stars: 21, pinned: true },
      { name: "titanic-baseline", description: "First competition baseline", language: "Notebook", stars: 2, pinned: false },
      { name: "sql-retail-joins", description: "Notebook: SQL joins and aggregations on retail transactions", language: "Notebook", stars: 9, pinned: true },
      { name: "store-sales-eda", description: "Exploratory analysis of store sales and holidays", language: "Notebook", stars: 6, pinned: false },
      { name: "house-prices-baseline", description: "Regression baseline with feature engineering", language: "Notebook", stars: 3, pinned: false }
    ],
    "Hugging Face": [
      { name: "sentiment-playground", description: "Try a fine-tuned sentiment model in the browser", language: "Space", stars: 5, pinned: true },
      { name: "text-classifier-v2", description: "Fine-tuned DistilBERT for support-ticket routing", language: "Model", stars: 3, pinned: false }
    ],
    CTFtime: [
      { name: "blue-team-ctf-2025", description: "Team result in a forensics and incident-response CTF", language: "CTF", stars: 0, pinned: true },
      { name: "uni-ctf-2026", description: "Team result in a university jeopardy CTF (web and crypto)", language: "CTF", stars: 0, pinned: false }
    ],
    "itch.io": [
      { name: "harbour-light", description: "Shipped narrative game with a public page", language: "Game", stars: 0, pinned: true }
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
          { source: "GitHub", label: "ml-starter/src/features.py", url: "https://github.com/aisyah-dev/ml-starter", snippet: "Typed functions with docstrings and pure transformations.", note: "Matches the maintainable-code requirement.",
            static: { file: "ml-starter/src/features.py", code: "def build_features(frame: DataFrame) -> DataFrame:\n    \"\"\"Clean, join and type the retail table.\"\"\"\n    return frame.pipe(drop_missing).pipe(add_returns)", reasoning: "Static scan found typed, documented, pure transformations in the data pipeline." } },
          { source: "GitHub", label: "ml-starter/tests", url: "https://github.com/aisyah-dev/ml-starter/tree/main/tests", snippet: "24 pytest cases covering edge cases and error paths.", note: "Shows testing discipline the posting asks for.",
            static: { file: "ml-starter/tests/test_features.py", code: "def test_build_features_handles_empty_frame():\n    assert build_features(empty_frame()).empty", reasoning: "pytest collection counted 24 tests, including empty and malformed input cases." } }
        ] },
        { name: "Data preparation", tier: 3, requirement: "Clean and prepare tabular data with pandas", coverage: "2 of 2 requirements covered", evidence: [
          { source: "Kaggle", label: "retail-demand — Data prep", url: "https://www.kaggle.com/code/aisyahr/retail-demand", snippet: "Missing-value handling, feature engineering and time-based splits.", note: "Same pandas techniques named in the posting.",
            static: { file: "retail-demand.ipynb · cell 7", code: "df = df.fillna({\"sales\": 0})\nX_train, X_test = train_test_split(df, test_size=0.2, shuffle=False)", reasoning: "Notebook scan found missing-value handling and a time-ordered split." } },
          { source: "GitHub", label: "ml-starter/reproducibility", url: "https://github.com/aisyah-dev/ml-starter/tree/main/config", snippet: "Seed control and versioned data config files.", note: "Covers the reproducible-pipeline requirement.",
            static: { file: "ml-starter/config/train.yaml", code: "seed: 42\ndata:\n  version: 2026-11-18\ndecision_threshold: 0.55", reasoning: "The config pins the seed, the dataset version and the decision threshold." } }
        ] },
        { name: "Model evaluation", tier: 2, requirement: "Evaluate models with cross-validation and error analysis", coverage: "1 of 2 requirements covered", evidence: [
          { source: "Kaggle", label: "retail-demand — Evaluation", url: "https://www.kaggle.com/code/aisyahr/retail-demand", snippet: "Three baselines compared with 5-fold cross-validation.", note: "Covers cross-validation, but no error analysis or drift check.",
            static: { file: "retail-demand.ipynb · cell 14", code: "scores = cross_val_score(model, X, y, cv=KFold(5, shuffle=False))\nprint(scores.mean(), scores.std())", reasoning: "The evaluation cell compares three baselines with five time-ordered folds." } }
        ] },
        { name: "Model deployment", tier: 1, requirement: "Deploy a model behind an API with FastAPI", coverage: "No matching evidence", evidence: [
          { source: "Hugging Face", label: "sentiment-playground", url: "https://huggingface.co/spaces/aisyah-dev/sentiment-playground", snippet: "A hosted playground that loads the model locally.", note: "Not a FastAPI service; no API contract, latency test or versioning.",
            static: { file: "sentiment-playground/app.py", code: "import gradio as gr\nmodel = pipeline(\"sentiment-analysis\")\ngr.Interface(fn=predict, inputs=\"text\")", reasoning: "Static scan found a Gradio demo, not a FastAPI service or an API contract." } }
        ] },
        { name: "Docker & CI", tier: 1, requirement: "Containerize services and run automated builds", coverage: "No matching evidence", evidence: [] },
        { name: "SQL & data access", tier: 2, requirement: "Pull and join training data with SQL", coverage: "1 of 2 requirements covered", evidence: [
          { source: "Kaggle", label: "sql-retail-joins — Queries", url: "https://www.kaggle.com/code/aisyahr/sql-retail-joins", snippet: "Joins, GROUP BY aggregations and date filters over three retail tables.", note: "Covers joins and aggregation, but no window functions or query tuning.",
            static: { file: "sql-retail-joins.ipynb · cell 4", code: "SELECT s.store_id, SUM(t.amount) AS revenue\nFROM transactions t JOIN stores s USING (store_id)\nGROUP BY s.store_id", reasoning: "The notebook joins three tables and aggregates revenue per store." } }
        ] }
      ],
      projects: [
        { title: "Build a production-ready sentiment API", tags: ["Model deployment", "Docker & CI"], impact: { "Model deployment": 2, "Docker & CI": 2 }, duration: "2–3 weeks", description: "Turn a trained model into a small, reliable service.", steps: ["Serve predictions through FastAPI with input validation.", "Add a Dockerfile, health endpoint and automated tests.", "Measure p95 latency and document the deployment."],
          proof: "A running /predict endpoint, a Dockerfile and passing tests in a public repository.",
          diff: "diff --git a/app/main.py b/app/main.py\n--- a/app/main.py\n+++ b/app/main.py\n@@ -18,4 +18,10 @@\n+@app.get(\"/health\")\n+def health():\n+    return {\"status\": \"ok\"}\n+\n+@app.post(\"/predict\")\n+def predict(payload: Payload):\n+    return {\"label\": model.predict(payload.text)}",
          criteria: [
            staticCheck("A Dockerfile is present at the repository root"),
            staticCheck("The app declares GET /health and POST /predict routes"),
            staticCheck("A test file calls the /predict route"),
            staticCheck("A sample request and response are checked in under examples/"),
            staticCheck("README has a Setup section that lists every environment variable"),
            runtimeCheck("The Docker image builds"),
            runtimeCheck("GET /health returns HTTP 200"),
            runtimeCheck("POST /predict returns a label for the sample request"),
            runtimeCheck("The test suite passes")
          ] },
        { title: "Build your own experiment tracker", tags: ["Model evaluation"], impact: { "Model evaluation": 1 }, duration: "1–2 weeks", description: "Compare experiments instead of losing results in notebooks.", steps: ["Record parameters, metrics and dataset versions in SQLite.", "Compare a baseline against two candidate models.", "Publish a reproducible evaluation report and leakage checks."],
          proof: "A reproducible report that compares three experiments from one command.",
          diff: "diff --git a/tracker/report.py b/tracker/report.py\n--- a/tracker/report.py\n+++ b/tracker/report.py\n@@ -1,3 +1,12 @@\n+def build_report(run_ids):\n+    runs = [load_run(run_id) for run_id in run_ids]\n+    return {\n+        \"params\": [run.params for run in runs],\n+        \"metrics\": [run.metrics for run in runs],\n+        \"dataset\": runs[0].dataset_version,\n+    }",
          criteria: [
            staticCheck("Each run record stores its parameters, metrics and dataset version"),
            staticCheck("A sample experiment and its metrics are checked in"),
            staticCheck("The report compares a baseline with at least two candidate runs"),
            staticCheck("README has an Evaluation section that names the leakage checks"),
            runtimeCheck("One command rebuilds the report from a clean checkout")
          ] },
        { title: "Build a model monitoring service with drift alerts", tags: ["Model evaluation", "Model deployment"], impact: { "Model evaluation": 2, "Model deployment": 1 }, duration: "2–3 weeks", description: "Watch a deployed model's inputs and errors, and raise an alert when they drift.", steps: ["Log predictions and inputs from a small model service.", "Compute population stability and error slices daily.", "Alert when drift crosses a documented threshold."],
          proof: "A drift report and alert history generated from logged predictions.",
          criteria: [
            staticCheck("Prediction logs are written with inputs, outputs and timestamps"),
            staticCheck("Drift is computed per feature with a documented threshold"),
            staticCheck("Error slices are reported for at least three segments"),
            staticCheck("README has a Monitoring section explaining each alert"),
            runtimeCheck("A seeded drift scenario triggers an alert"),
            runtimeCheck("The daily job produces a report from the sample logs")
          ] },
        { title: "Build a batch scoring pipeline in CI", tags: ["Docker & CI", "Model deployment"], impact: { "Docker & CI": 2, "Model deployment": 1 }, duration: "1 week", description: "Score a dataset on a schedule in a container and publish the results as an artifact.", steps: ["Package the model and scorer in a Docker image.", "Run scoring in a scheduled CI workflow.", "Publish the scored file and a run summary."],
          proof: "A scheduled CI workflow that builds the image and publishes scored output.",
          criteria: [
            staticCheck("A Dockerfile packages the model and the scoring script"),
            staticCheck("A CI workflow runs on a schedule and on pull requests"),
            staticCheck("The workflow uploads the scored file as an artifact"),
            runtimeCheck("The Docker image builds"),
            runtimeCheck("Scoring the sample file produces one prediction per row")
          ] },
        { title: "Build an error-analysis report for a public dataset", tags: ["Model evaluation"], impact: { "Model evaluation": 2 }, duration: "1–2 weeks", description: "Go beyond one accuracy number: find where and why a model fails.", steps: ["Train a baseline and a stronger model.", "Slice errors by feature ranges and classes.", "Write up the three biggest failure modes and fixes."],
          proof: "A reproducible report that slices errors and explains the main failure modes.",
          criteria: [
            staticCheck("The report compares a baseline with a stronger model"),
            staticCheck("Errors are sliced by at least three features or classes"),
            staticCheck("A confusion matrix or residual plot is committed"),
            staticCheck("README lists the top three failure modes with proposed fixes"),
            runtimeCheck("One command regenerates the report from a clean checkout")
          ] },
        { title: "Build a SQL feature store for a bike-share dataset", tags: ["SQL & data access", "Data preparation"], impact: { "SQL & data access": 1 }, duration: "1–2 weeks", description: "Turn raw trip records into reusable, tested features with SQL.", steps: ["Load trips into SQLite or DuckDB.", "Write feature queries with window functions.", "Test each feature against hand-checked rows."],
          proof: "Versioned SQL feature queries with tests that check known rows.",
          criteria: [
            staticCheck("Feature queries are committed as .sql files"),
            staticCheck("At least two queries use window functions"),
            staticCheck("A test file checks each feature against expected rows"),
            runtimeCheck("The feature tests pass")
          ] },
        { title: "Build a containerized model registry API", tags: ["Model deployment", "Docker & CI"], impact: { "Model deployment": 2, "Docker & CI": 1 }, duration: "3 weeks", description: "Register, version and serve models through one small API.", steps: ["Store model versions with metadata and metrics.", "Serve the active version behind a FastAPI route.", "Promote or roll back a version through the API."],
          proof: "A registry API that serves the promoted model version and can roll back.",
          criteria: [
            staticCheck("The app declares routes to register, promote and serve a model"),
            staticCheck("Each model version stores its metrics and training data version"),
            staticCheck("A Dockerfile and a compose file are present"),
            staticCheck("Tests cover promote and rollback"),
            runtimeCheck("Promoting a version changes the served model"),
            runtimeCheck("The test suite passes")
          ] }
      ],
      competitions: [
        { platform: "Kaggle", title: "Retail demand forecasting — late entry", impact: { "Model evaluation": 1 }, description: "Enter a past tabular competition after it closed. Kaggle keeps the public score for late submissions (they get no leaderboard rank), so the score stays checkable.", duration: "1–2 weekends", difficulty: "Public score 0.430 (about the top 40% of the final leaderboard)", score: { target: 0.43, top: 40 }, tags: ["Data preparation", "Model evaluation"],
          criteria: [
            resultCheck("A late submission is recorded under your bound Kaggle account"),
            resultCheck("Its stored public score reaches 0.430, about the top 40% of the final leaderboard")
          ] },
        { platform: "Kaggle", title: "Tabular playground — robust validation", impact: { "Model evaluation": 1 }, description: "Use a playground competition to show cross-validation, leakage checks and a documented evaluation rather than one lucky split.", duration: "1 weekend", difficulty: "Public score 0.780 (about the top 50% of the final leaderboard)", score: { target: 0.78, top: 50 }, tags: ["Data preparation", "Model evaluation"],
          criteria: [
            resultCheck("A late submission is recorded under your bound Kaggle account"),
            resultCheck("Its stored public score reaches 0.780, about the top 50% of the final leaderboard")
          ] },
        { platform: "Kaggle", title: "Store sales time series — late entry", description: "Forecast daily store sales in a past competition. The late score is stored, so the evaluation is checkable.", duration: "2 weekends", difficulty: "Public score 0.520 (about the top 45% of the final leaderboard)", score: { target: 0.52, top: 45 }, tags: ["Model evaluation"], impact: { "Model evaluation": 1 },
          criteria: [
            resultCheck("A late submission is recorded under your bound Kaggle account"),
            resultCheck("Its stored public score reaches 0.520, about the top 45% of the final leaderboard"),
            staticCheck("Your public notebook shows time-based validation folds")
          ] }
      ],
      resources: [
        { title: "FastAPI learning path", type: "Course", description: "Routing, validation, testing and serving a model.", duration: "4 hours · Free" },
        { title: "Docker foundations", type: "Learning path", description: "Images, containers and a reproducible local environment.", duration: "3 hours · Free" },
        { title: "SQL for data science", type: "Course", description: "Joins, window functions and query plans on real datasets.", duration: "5 hours · Free" },
        { title: "Model monitoring in practice", type: "Learning path", description: "Drift, data quality and alerting for deployed models.", duration: "3 hours · Free" }
      ],
      jobs: [
        { title: "Data Analyst Intern", company: "Rimba Analytics", location: "Kuala Lumpur · Hybrid", salary: "RM 1,800–2,400 / month", tier: 3, description: "Python, SQL and exploratory analysis, with notebooks that strongly evidence the data preparation requirements." },
        { title: "Junior Python Developer", company: "Kita Labs", location: "Selangor · Remote", salary: "RM 3,200–4,500 / month", tier: 2, description: "Build and test internal Python services; the portfolio covers Python and testing while API deployment remains a growth area." },
        { title: "Machine Learning Intern", company: "Seri Data", location: "Penang · Hybrid", salary: "RM 1,800–2,200 / month", tier: 2, description: "Train and evaluate forecasting models; deployment experience is a plus." },
        { title: "AI Engineer (Graduate)", company: "Awan Cloudworks", location: "Kuala Lumpur · On-site", salary: "RM 4,000–5,500 / month", tier: 1, description: "Serve LLM and classic ML models behind APIs with Docker and CI; production deployment is required." },
        { title: "Data Scientist Trainee", company: "Teras Fintech", location: "Remote", salary: "RM 3,000–4,000 / month", tier: 2, description: "SQL, pandas and model evaluation for credit-risk models.", remote: true }
      ]
    },
    web: {
      title: "Frontend Developer", niche: "Web development",
      skills: [
        { name: "JavaScript & TypeScript", tier: 3, requirement: "Strong TypeScript in modern frontend code", coverage: "3 of 3 requirements covered", evidence: [
          { source: "GitHub", label: "taskboard/src", url: "https://github.com/aisyah-dev/taskboard", snippet: "Strict TypeScript with typed API models and component props.", note: "Directly matches the typed frontend requirement.",
            static: { file: "taskboard/tsconfig.json", code: "\"strict\": true,\n\"noUncheckedIndexedAccess\": true,\n\"exactOptionalPropertyTypes\": true", reasoning: "The compiler config enables strict type checking across the app." } },
          { source: "GitHub", label: "taskboard/src/api.ts", url: "https://github.com/aisyah-dev/taskboard/blob/main/src/api.ts", snippet: "Async requests with loading and error handling.", note: "Covers the async data requirement.",
            static: { file: "taskboard/src/api.ts", code: "export async function loadTasks(): Promise<Task[]> {\n  const response = await fetch(\"/api/tasks\");\n  if (!response.ok) throw new ApiError(response.status);\n  return response.json();\n}", reasoning: "Every API call returns a typed result and throws a typed error." } },
          { source: "GitHub", label: "taskboard/src/form", url: "https://github.com/aisyah-dev/taskboard/tree/main/src/form", snippet: "Client-side validation for every form field.", note: "Covers the form validation requirement.",
            static: { file: "taskboard/src/form/validate.ts", code: "export const title = z.string().trim().min(1, \"Add a title\");\nexport const due = z.string().date().optional();", reasoning: "Every form field has a validation rule and a user-facing error message." } }
        ] },
        { name: "React & state management", tier: 3, requirement: "Build reusable React components", coverage: "2 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "taskboard/src/components", url: "https://github.com/aisyah-dev/taskboard/tree/main/src/components", snippet: "Reusable components using hooks and composition.", note: "Matches the reusable component requirement.",
            static: { file: "taskboard/src/components/TaskList.tsx", code: "export function TaskList({ tasks }: Props) {\n  return <ul>{tasks.map((task) => <TaskRow key={task.id} task={task} />)}</ul>;\n}", reasoning: "Components are typed, reusable and composed from hooks." } },
          { source: "GitHub", label: "taskboard/src/state", url: "https://github.com/aisyah-dev/taskboard/tree/main/src/state", snippet: "Shared state via context with derived selectors.", note: "Covers the shared state requirement.",
            static: { file: "taskboard/src/state/TaskContext.tsx", code: "const TaskContext = createContext<TaskStore | null>(null);\nexport const useTasks = () => useContext(TaskContext);", reasoning: "Shared state is provided through context and read through a typed hook." } }
        ] },
        { name: "Responsive CSS", tier: 3, requirement: "Deliver responsive, mobile-first layouts", coverage: "2 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "taskboard/src/styles/tokens.css", url: "https://github.com/aisyah-dev/taskboard/blob/main/src/styles/tokens.css", snippet: "A spacing and color token system reused across screens.", note: "Shows the design system the posting asks for.",
            static: { file: "taskboard/src/styles/tokens.css", code: ":root {\n  --space-2: 8px;\n  --space-3: 12px;\n  --color-border: #d8dce2;\n}", reasoning: "A spacing and colour token system is reused across screens." } },
          { source: "GitHub", label: "taskboard/src/styles/responsive.css", url: "https://github.com/aisyah-dev/taskboard/blob/main/src/styles/responsive.css", snippet: "Breakpoint rules for mobile, tablet and desktop.", note: "Covers the mobile-first requirement.",
            static: { file: "taskboard/src/styles/responsive.css", code: "@media (max-width: 640px) {\n  .board { grid-template-columns: 1fr; }\n  .sidebar { display: none; }\n}", reasoning: "Breakpoint rules cover mobile, tablet and desktop layouts." } }
        ] },
        { name: "Accessibility", tier: 2, requirement: "Meet WCAG basics: labels, keyboard and focus", coverage: "1 of 3 requirements covered", evidence: [
          { source: "GitHub", label: "taskboard/src/form/Field.tsx", url: "https://github.com/aisyah-dev/taskboard/blob/main/src/form/Field.tsx", snippet: "Inputs are associated with labels and error text.", note: "Covers labels; keyboard and contrast checks are missing.",
            static: { file: "taskboard/src/form/Field.tsx", code: "<label htmlFor={id}>{label}</label>\n<input id={id} aria-describedby={errorId} aria-invalid={Boolean(error)} />", reasoning: "Labels and error text are wired up, but focus management is absent." } }
        ] },
        { name: "Automated testing", tier: 1, requirement: "Browser tests for core user journeys", coverage: "No matching evidence", evidence: [
          { source: "GitHub", label: "taskboard/src/__tests__", url: "https://github.com/aisyah-dev/taskboard/tree/main/src/__tests__", snippet: "Two component render tests.", note: "Component tests only; no user journey is tested end to end.",
            static: { file: "taskboard/src/__tests__/TaskList.test.tsx", code: "it(\"renders tasks\", () => {\n  render(<TaskList tasks={tasks} />);\n  expect(screen.getByText(\"Ship the board\")).toBeVisible();\n});", reasoning: "Two component render tests exist; no user journey is tested end to end." } }
        ] },
        { name: "Web performance", tier: 1, requirement: "Measure and improve Core Web Vitals", coverage: "No matching evidence", evidence: [] }
      ],
      projects: [
        { title: "Build an accessible community directory", tags: ["Accessibility", "Responsive CSS"], impact: { "Accessibility": 1 }, duration: "2 weeks", description: "A searchable, keyboard-friendly directory for local communities.", steps: ["Implement search, filtering and an accessible details dialog.", "Test with keyboard-only navigation and a screen reader.", "Publish an accessibility checklist with before-and-after results."],
          proof: "A keyboard-only walkthrough and an accessibility report with before-and-after results.",
          diff: "diff --git a/src/App.tsx b/src/App.tsx\n--- a/src/App.tsx\n+++ b/src/App.tsx\n@@ -24,3 +24,11 @@\n+<dialog aria-labelledby=\"community-title\" onKeyDown={closeOnEscape}>\n+  <h2 id=\"community-title\">{community.name}</h2>\n+  <p>{community.description}</p>\n+</dialog>",
          criteria: [
            staticCheck("Every interactive element is a native button, link or input, or has a role and tabindex"),
            staticCheck("The details dialog closes on Escape and returns focus to the element that opened it"),
            staticCheck("docs/screen-reader.md records before-and-after results"),
            runtimeCheck("An axe-core scan reports no critical issues"),
            runtimeCheck("A keyboard-only test can search, filter and open the dialog"),
            runtimeCheck("The page has no horizontal scroll at a 360 px viewport")
          ] },
        { title: "Build your own UI test harness", tags: ["Automated testing"], impact: { "Automated testing": 2 }, duration: "1 week", description: "Prove the happy path and the cases that usually break.", steps: ["Write browser tests for form validation and navigation.", "Cover mobile layouts and empty states.", "Run tests on every pull request."],
          proof: "A public CI run that executes the browser tests on every pull request.",
          diff: "diff --git a/tests/directory.spec.ts b/tests/directory.spec.ts\n--- /dev/null\n+++ b/tests/directory.spec.ts\n@@ -0,0 +1,6 @@\n+test(\"filters the directory with the keyboard\", async ({ page }) => {\n+  await page.goto(\"/\");\n+  await page.getByRole(\"searchbox\").focus();\n+  await page.keyboard.type(\"penang\");\n+  await expect(page.getByRole(\"listitem\")).toHaveCount(2);\n+});",
          criteria: [
            staticCheck("Tests cover form validation, navigation and an empty state"),
            staticCheck("The suite configures a mobile viewport"),
            staticCheck("A CI workflow runs the suite on every pull request"),
            runtimeCheck("The suite passes headless with one command from a clean checkout"),
            runtimeCheck("A deliberately broken test fails the CI run")
          ] },
        { title: "Build a performance budget for a content-heavy site", tags: ["Web performance"], impact: { "Web performance": 2 }, duration: "2 weeks", description: "Set budgets for size and Core Web Vitals and enforce them on every change.", steps: ["Measure a baseline with Lighthouse CI.", "Fix the biggest regressions (images, fonts, scripts).", "Fail the build when a budget is exceeded."],
          proof: "Lighthouse CI reports before and after, with budgets enforced in CI.",
          criteria: [
            staticCheck("A budget file sets limits for bundle size and LCP"),
            staticCheck("A CI workflow runs Lighthouse CI on pull requests"),
            staticCheck("README records before-and-after scores"),
            runtimeCheck("Lighthouse CI reports LCP under 2.5 s on the sample page"),
            runtimeCheck("A deliberately oversized image fails the budget check")
          ] },
        { title: "Build an accessible form builder", tags: ["Accessibility", "Automated testing"], impact: { "Accessibility": 1, "Automated testing": 1 }, duration: "2 weeks", description: "Let users compose forms whose fields, errors and focus order are accessible by default.", steps: ["Generate labelled fields with error messages.", "Manage focus on validation errors.", "Test the builder with keyboard-only browser tests."],
          proof: "Generated forms pass automated accessibility checks and keyboard tests.",
          criteria: [
            staticCheck("Every generated input has a label and an error message element"),
            staticCheck("Browser tests cover keyboard-only form completion"),
            runtimeCheck("An axe-core scan of a generated form reports no critical issues"),
            runtimeCheck("Focus moves to the first invalid field on submit")
          ] },
        { title: "Build a lazy-loading image gallery with a vitals report", tags: ["Web performance", "Responsive CSS"], impact: { "Web performance": 1 }, duration: "1 week", description: "A responsive gallery that loads fast on slow phones.", steps: ["Serve responsive images with srcset.", "Lazy-load below-the-fold images.", "Report LCP and CLS from real browsers."],
          proof: "A gallery with responsive images and a recorded vitals report.",
          criteria: [
            staticCheck("Images use srcset and sizes"),
            staticCheck("Below-the-fold images use loading=\"lazy\""),
            staticCheck("Every image has width and height set to prevent layout shift"),
            runtimeCheck("CLS is under 0.1 on the sample page")
          ] },
        { title: "Build a visual regression suite for a design system", tags: ["Automated testing"], impact: { "Automated testing": 1 }, duration: "1 week", description: "Catch unintended UI changes before they ship.", steps: ["Render each component state in isolation.", "Capture baseline screenshots.", "Fail CI on unexpected visual diffs."],
          proof: "Screenshot baselines and a CI job that fails on visual diffs.",
          criteria: [
            staticCheck("Each component has at least two captured states"),
            staticCheck("Baseline screenshots are committed"),
            staticCheck("A CI workflow runs the visual tests"),
            runtimeCheck("A deliberate style change fails the visual test")
          ] },
        { title: "Build a screen-reader-friendly data table component", tags: ["Accessibility"], impact: { "Accessibility": 1 }, duration: "1 week", description: "A sortable table that announces changes properly.", steps: ["Use semantic table markup with captions and headers.", "Announce sort changes with aria-sort.", "Document a screen-reader walkthrough."],
          proof: "A table component with semantic markup and a documented screen-reader test.",
          criteria: [
            staticCheck("The table uses caption, th and scope"),
            staticCheck("Sortable headers set aria-sort"),
            staticCheck("docs/screen-reader.md records a walkthrough"),
            runtimeCheck("A keyboard-only test can sort every column")
          ] }
      ],
      competitions: [],
      resources: [
        { title: "Web accessibility essentials", type: "Learning path", description: "Semantic HTML, focus, keyboard navigation and WCAG basics.", duration: "3 hours · Free" },
        { title: "Browser testing fundamentals", type: "Course", description: "User-focused testing, fixtures and reliable assertions.", duration: "4 hours · Free" },
        { title: "Core Web Vitals in depth", type: "Learning path", description: "LCP, CLS and INP: how to measure and fix each.", duration: "2 hours · Free" },
        { title: "Visual regression testing", type: "Course", description: "Screenshot testing and keeping baselines stable.", duration: "2 hours · Free" }
      ],
      jobs: [
        { title: "Frontend Intern", company: "Kita Labs", location: "Selangor · Hybrid", salary: "RM 1,500–2,000 / month", tier: 3, description: "Build responsive UI with React and CSS under mentorship; current components meet the core requirements." },
        { title: "Junior Web Developer", company: "Ruang Digital", location: "Penang · On-site", salary: "RM 3,000–4,200 / month", tier: 2, description: "JavaScript, responsive layouts and API integration; adding automated tests would strengthen the application." },
        { title: "Frontend Engineer (Graduate)", company: "Lestari Tech", location: "Kuala Lumpur · Hybrid", salary: "RM 3,800–5,000 / month", tier: 2, description: "React and TypeScript with a strong testing culture; performance work is part of the role." },
        { title: "UI Developer Intern", company: "Merak Studios", location: "Johor · On-site", salary: "RM 1,200–1,600 / month", tier: 3, description: "Build accessible marketing pages and components." },
        { title: "Web Accessibility Specialist (Junior)", company: "Hijau Software", location: "Remote", salary: "RM 3,500–4,500 / month", tier: 1, description: "Audit products against WCAG and fix issues across the codebase.", remote: true }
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
          { source: "CTFtime", label: "blue-team-ctf-2025 — Team result", url: "https://ctftime.org/team/1", snippet: "CTF placements and challenge categories.", note: "Shows applied practice beyond theory." }
        ] },
        { name: "Incident investigation", tier: 2, requirement: "Build incident timelines with evidence", coverage: "1 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "log-triage/triage.py", url: "https://github.com/aisyah-dev/log-triage", snippet: "Groups authentication failures by source IP.", note: "Shows analysis, but there is no full incident timeline or containment case.",
            static: { file: "log-triage/triage.py", code: "for line in auth_log:\n    match = FAILED_RE.match(line)\n    if match:\n        failures[match.group(\"ip\")].append(line)", reasoning: "The script groups authentication failures by source IP but stops before a timeline." } }
        ] },
        { name: "SIEM & detection", tier: 1, requirement: "Write and tune detection rules in a SIEM", coverage: "No matching evidence", evidence: [] },
        { name: "Technical reporting", tier: 1, requirement: "Report findings with business impact and remediation", coverage: "No matching evidence", evidence: [
          { source: "picoCTF", label: "Challenge notes", url: "https://play.picoctf.org/users/aisyah", snippet: "Brief notes on individual challenges.", note: "Does not connect findings to business impact or remediation." }
        ] },
        { name: "Scripting & automation", tier: 2, requirement: "Automate triage tasks with Python or Bash", coverage: "1 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "log-triage/triage.py", url: "https://github.com/aisyah-dev/log-triage/blob/main/triage.py", snippet: "Groups suspicious log lines by source IP and event type.", note: "Automates grouping, but has no tests and was uploaded in one commit.",
            static: { file: "log-triage/triage.py", code: "for line in read_lines(path):\n    key = (line.ip, line.event)\n    groups[key].append(line)", reasoning: "The script groups log lines by IP and event, the core of a triage task." } }
        ] }
      ],
      projects: [
        { title: "Build a defensive log-analysis lab", tags: ["SIEM & detection", "Incident investigation"], impact: { "SIEM & detection": 2, "Incident investigation": 1 }, duration: "2–3 weeks", description: "Investigate synthetic security events in your own isolated lab.", steps: ["Ingest synthetic authentication and network logs.", "Write rules that identify suspicious activity.", "Create a timeline with evidence and containment recommendations."],
          proof: "Synthetic logs, working detection rules and an incident timeline in a public repository.",
          diff: "diff --git a/rules/auth.yml b/rules/auth.yml\n--- /dev/null\n+++ b/rules/auth.yml\n@@ -0,0 +1,6 @@\n+title: Repeated authentication failures\n+detection:\n+  selection:\n+    event.action: login_failed\n+  threshold: 5\n+  timeframe: 2m",
          criteria: [
            staticCheck("Log fixtures are labelled synthetic and contain no real credentials or IP addresses"),
            staticCheck("Every detection rule has a false-positive note"),
            staticCheck("The timeline cites timestamps that exist in the synthetic logs"),
            staticCheck("The report has separate Evidence and Assumptions sections"),
            staticCheck("Containment and remediation steps are listed as numbered steps"),
            runtimeCheck("The detection rules flag every injected suspicious event")
          ] },
        { title: "Write a blue-team case study", tags: ["Technical reporting"], impact: { "Technical reporting": 1 }, duration: "1 week", description: "Turn a lab investigation into a readable incident report.", steps: ["Define scope and document the synthetic scenario.", "Separate observed evidence from assumptions.", "Prioritize remediation and explain the business impact."],
          proof: "A public incident report that separates evidence, business impact and remediation.",
          diff: "diff --git a/reports/incident-2026-11.md b/reports/incident-2026-11.md\n--- /dev/null\n+++ b/reports/incident-2026-11.md\n@@ -0,0 +1,5 @@\n+## Evidence\n+- 5 failed logins from 10.0.4.12 in 2 minutes\n+## Impact\n+- No account was accessed; MFA blocked the attempt.\n+## Remediation\n+- Block the source and require re-authentication.",
          criteria: [
            staticCheck("The report is public and linked from your bound profile"),
            staticCheck("It has Findings, Assumptions, Impact and Remediation sections"),
            staticCheck("It cites at least three synthetic log lines"),
            staticCheck("The executive summary is one paragraph of 120 words or fewer"),
            staticCheck("Every remediation item has an owner and a deadline"),
            staticCheck("At least one rule, query or script is committed with it")
          ] },
        { title: "Build a phishing email triage tool", tags: ["Scripting & automation", "Incident investigation"], impact: { "Scripting & automation": 1, "Incident investigation": 1 }, duration: "1–2 weeks", description: "Score synthetic suspicious emails and extract indicators for an analyst.", steps: ["Parse headers, links and attachments from .eml files.", "Score each email against documented rules.", "Export indicators and a triage summary."],
          proof: "A tested tool that scores synthetic emails and exports indicators.",
          criteria: [
            staticCheck("Sample emails are labelled synthetic"),
            staticCheck("Each scoring rule is documented with its weight"),
            staticCheck("Tests cover header, link and attachment parsing"),
            runtimeCheck("The test suite passes"),
            runtimeCheck("Scoring the sample set flags every known-bad email")
          ] },
        { title: "Build a detection-as-code repo with CI tests", tags: ["SIEM & detection", "Scripting & automation"], impact: { "SIEM & detection": 2, "Scripting & automation": 1 }, duration: "2 weeks", description: "Version detection rules like software, with tests for true and false positives.", steps: ["Write Sigma-style rules for five behaviours.", "Add positive and negative synthetic samples per rule.", "Run rule tests in CI on every change."],
          proof: "Detection rules with passing true/false-positive tests in CI.",
          criteria: [
            staticCheck("At least five rules are committed in a consistent format"),
            staticCheck("Each rule has a positive and a negative synthetic sample"),
            staticCheck("A CI workflow runs the rule tests"),
            runtimeCheck("Every rule fires on its positive sample and stays quiet on its negative")
          ] },
        { title: "Build a honeypot log analyzer on synthetic data", tags: ["SIEM & detection"], impact: { "SIEM & detection": 1 }, duration: "1 week", description: "Summarise attacker behaviour from synthetic honeypot logs.", steps: ["Generate synthetic SSH honeypot logs.", "Cluster sessions by commands used.", "Chart the top behaviours over time."],
          proof: "A summary of synthetic attacker sessions with clustered behaviours.",
          criteria: [
            staticCheck("Logs are generated by a committed script and labelled synthetic"),
            staticCheck("Sessions are grouped by command sequence"),
            staticCheck("README explains each cluster"),
            runtimeCheck("The analyzer runs on the sample logs and writes a report")
          ] },
        { title: "Build an incident report generator", tags: ["Technical reporting", "Scripting & automation"], impact: { "Technical reporting": 1, "Scripting & automation": 1 }, duration: "1 week", description: "Turn a structured timeline into a consistent incident report.", steps: ["Define a timeline format in YAML.", "Render a report with fixed sections.", "Validate that every finding cites evidence."],
          proof: "Reports generated from timelines, with validation that findings cite evidence.",
          criteria: [
            staticCheck("A timeline schema is committed"),
            staticCheck("The template has Findings, Impact and Remediation sections"),
            staticCheck("Validation rejects findings without an evidence reference"),
            runtimeCheck("Rendering the sample timeline produces a complete report")
          ] }
      ],
      competitions: [
        { platform: "CTFtime", title: "Blue-team forensics CTF — late submissions", impact: { "SIEM & detection": 1, "Incident investigation": 1 }, description: "A defensive CTF whose organizer keeps challenge submissions open. Solve a detection or forensics challenge and let the result stand on CTFtime.", duration: "1 weekend", difficulty: "Event weight 42.7", tags: ["SIEM & detection", "Incident investigation"],
          criteria: [
            resultCheck("Your team appears in the event results under your bound CTFtime account"),
            resultCheck("At least one detection or forensics challenge is marked solved")
          ] },
        { platform: "CTFtime", title: "Incident-response write-up challenge", impact: { "Technical reporting": 2 }, description: "A CTF with a report-style challenge, so the write-up is what proves the reporting gap is closed.", duration: "1 weekend", difficulty: "Event weight 31.4", tags: ["Technical reporting"],
          criteria: [
            resultCheck("Your team appears in the event results under your bound CTFtime account"),
            resultCheck("The report-style challenge is marked solved"),
            staticCheck("Your public write-up has Evidence, Impact and Remediation sections")
          ] },
        { platform: "CTFtime", title: "Memory forensics CTF — open archive", description: "A forensics event whose organizer keeps its challenges open. Solve a memory-analysis challenge and let the result stand.", duration: "1 weekend", difficulty: "Event weight 24.1", tags: ["Incident investigation"], impact: { "Incident investigation": 1 },
          criteria: [
            resultCheck("Your team appears in the event results under your bound CTFtime account"),
            resultCheck("At least one memory-forensics challenge is marked solved")
          ] }
      ],
      resources: [
        { title: "Security monitoring foundations", type: "Course", description: "Log sources, alert triage and investigation workflows.", duration: "6 hours · Free" },
        { title: "Incident report writing", type: "Learning path", description: "Evidence, timelines and actionable recommendations.", duration: "2 hours · Free" },
        { title: "Detection engineering basics", type: "Course", description: "Writing, testing and tuning detection rules.", duration: "4 hours · Free" },
        { title: "Python for security automation", type: "Learning path", description: "Parsing logs, calling APIs and automating triage.", duration: "5 hours · Free" }
      ],
      jobs: [
        { title: "SOC Analyst Intern", company: "Sentinel MY", location: "Kuala Lumpur · On-site", salary: "RM 1,800–2,300 / month", tier: 3, description: "Foundational networking, Linux and alert triage, supported by practical challenge write-ups." },
        { title: "IT Security Trainee", company: "Rimba Systems", location: "Johor · Hybrid", salary: "RM 2,800–3,500 / month", tier: 2, description: "Security fundamentals and communication skills with guided investigation training." },
        { title: "Junior Security Engineer", company: "Nusa Security", location: "Selangor · Hybrid", salary: "RM 3,800–5,000 / month", tier: 1, description: "Build detections and automate response playbooks; detection-as-code experience required." },
        { title: "Cyber Threat Intelligence Intern", company: "Pelita Systems", location: "Kuala Lumpur · Hybrid", salary: "RM 1,500–2,000 / month", tier: 2, description: "Collect and report indicators; strong writing matters." },
        { title: "GRC Analyst (Graduate)", company: "Tanjung Digital", location: "Penang · On-site", salary: "RM 3,200–4,000 / month", tier: 2, description: "Policy reviews, risk registers and audit evidence." }
      ]
    },
    backend: {
      title: "Backend Developer", niche: "Web development",
      skills: [
        { name: "API development", tier: 3, requirement: "Design REST endpoints with authentication", coverage: "3 of 3 requirements covered", evidence: [
          { source: "GitHub", label: "booking-api/src/routes", url: "https://github.com/aisyah-dev/booking-api/tree/main/src/routes", snippet: "RESTful routes for bookings, rooms and availability.", note: "Matches the REST endpoint requirement.",
            static: { file: "booking-api/src/routes/bookings.ts", code: "router.get(\"/bookings\", requireUser, async (req, res) => {\n  res.json(await listBookings(req.user.id));\n});", reasoning: "Static scan found REST routes for bookings, rooms and availability." } },
          { source: "GitHub", label: "booking-api/src/middleware/validate.ts", url: "https://github.com/aisyah-dev/booking-api/blob/main/src/middleware/validate.ts", snippet: "Schema validation on each request body.", note: "Covers the input validation requirement.",
            static: { file: "booking-api/src/middleware/validate.ts", code: "const schema = z.object({ roomId: z.string().uuid(), nights: z.number().int().positive() });\nexport const validate = (req, res, next) => schema.parse(req.body) && next();", reasoning: "Every request body is validated against a schema before the handler runs." } },
          { source: "GitHub", label: "booking-api/src/auth.ts", url: "https://github.com/aisyah-dev/booking-api/blob/main/src/auth.ts", snippet: "Signed session tokens with role checks.", note: "Covers the authentication requirement.",
            static: { file: "booking-api/src/auth.ts", code: "const token = jwt.sign({ sub: user.id, role: user.role }, SECRET, { expiresIn: \"2h\" });\nexport const requireUser = verifyToken(\"user\");", reasoning: "Signed session tokens carry a role and are checked by middleware." } }
        ] },
        { name: "SQL & data modeling", tier: 3, requirement: "Model relational data with migrations", coverage: "2 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "booking-api/migrations", url: "https://github.com/aisyah-dev/booking-api/tree/main/migrations", snippet: "Versioned migrations for rooms, bookings and invoices.", note: "Matches the migration requirement.",
            static: { file: "booking-api/migrations/004_invoices.sql", code: "CREATE TABLE invoices (\n  id uuid PRIMARY KEY,\n  booking_id uuid REFERENCES bookings(id),\n  total_cents integer NOT NULL\n);", reasoning: "Versioned SQL migrations define the relational model and foreign keys." } },
          { source: "GitHub", label: "booking-api/src/db.ts", url: "https://github.com/aisyah-dev/booking-api/blob/main/src/db.ts", snippet: "Parameterized queries and a shared connection pool.", note: "Covers the relational query requirement.",
            static: { file: "booking-api/src/db.ts", code: "export const pool = new Pool({ connectionString: env.DATABASE_URL });\nexport const query = (text, values) => pool.query(text, values);", reasoning: "Queries are parameterized and share one connection pool." } }
        ] },
        { name: "Testing", tier: 2, requirement: "Integration tests for transactions and errors", coverage: "1 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "booking-api/tests", url: "https://github.com/aisyah-dev/booking-api/tree/main/tests", snippet: "18 unit tests for services and helpers.", note: "Covers unit tests, but no database integration coverage.",
            static: { file: "booking-api/tests/bookings.test.ts", code: "it(\"rejects overlapping bookings\", async () => {\n  await expect(createBooking(overlap)).rejects.toMatchObject({ status: 409 });\n});", reasoning: "18 unit tests cover services and helpers; no database integration test is present." } }
        ] },
        { name: "Docker & CI", tier: 1, requirement: "Reproducible builds and staging deploys", coverage: "No matching evidence", evidence: [
          { source: "GitHub", label: "booking-api/Dockerfile", url: "https://github.com/aisyah-dev/booking-api/blob/main/Dockerfile", snippet: "A local image definition.", note: "No CI workflow or deployment pipeline accompanies it.",
            static: { file: "booking-api/Dockerfile", code: "FROM node:22-alpine\nWORKDIR /app\nCOPY package*.json ./\nRUN npm ci --omit=dev", reasoning: "A local image definition exists, but no CI workflow or deploy pipeline accompanies it." } }
        ] },
        { name: "System design", tier: 1, requirement: "Document design tradeoffs, scale and caching", coverage: "No matching evidence", evidence: [] },
        { name: "Authentication & security", tier: 2, requirement: "Implement authentication and protect APIs", coverage: "1 of 2 requirements covered", evidence: [
          { source: "GitHub", label: "booking-api/src/auth.ts", url: "https://github.com/aisyah-dev/booking-api/blob/main/src/auth.ts", snippet: "JWT login with hashed passwords and a protected-route middleware.", note: "Login works, but there's no rate limiting or refresh-token rotation.",
            static: { file: "booking-api/src/auth.ts", code: "export const requireUser = (req, res, next) => {\n  const token = req.headers.authorization?.split(\" \")[1];\n  req.user = verify(token, env.JWT_SECRET);\n  next();\n};", reasoning: "Protected routes verify a signed JWT before handling the request." } }
        ] }
      ],
      projects: [
        { title: "Build your own job queue", tags: ["System design", "Testing"], impact: { "System design": 1, "Testing": 1 }, duration: "2–3 weeks", description: "A small worker system with retries and observable behavior.", steps: ["Implement a persistent queue with idempotent workers.", "Test retries, duplicate jobs and worker failures.", "Benchmark throughput and document the tradeoffs."],
          proof: "A public benchmark and a test suite that covers the failure modes.",
          diff: "diff --git a/queue/worker.py b/queue/worker.py\n--- a/queue/worker.py\n+++ b/queue/worker.py\n@@ -10,4 +10,11 @@\n+def process(job_id):\n+    job = claim(job_id)\n+    try:\n+        run(job)\n+        complete(job_id)\n+    except Retryable:\n+        release(job_id, delay=backoff(job.attempts))",
          criteria: [
            staticCheck("Tests cover retries, duplicate jobs and worker failure"),
            staticCheck("A dead-letter queue is implemented and has its own test"),
            staticCheck("Queue depth and retry counts are exported as metrics"),
            staticCheck("README has Benchmarks and Trade-offs sections"),
            runtimeCheck("The test suite passes"),
            runtimeCheck("Killing a worker mid-job loses no jobs after restart")
          ] },
        { title: "Ship a containerized booking API", tags: ["Docker & CI"], impact: { "Docker & CI": 2 }, duration: "1–2 weeks", description: "Take an API from local-only to a repeatable deployment.", steps: ["Create containers for the API and database.", "Run integration tests in CI.", "Add health checks, structured logs and a deployment guide."],
          proof: "A one-command local deployment and a green CI pipeline.",
          diff: "diff --git a/Dockerfile b/Dockerfile\n--- /dev/null\n+++ b/Dockerfile\n@@ -0,0 +1,6 @@\n+FROM node:22-alpine\n+WORKDIR /app\n+COPY package*.json ./\n+RUN npm ci --omit=dev\n+COPY . .\n+CMD [\"node\", \"dist/server.js\"]",
          criteria: [
            staticCheck("A Dockerfile and a compose file defining the API and database are present"),
            staticCheck("The compose file defines a health check for the API"),
            staticCheck("A CI workflow runs the integration tests"),
            staticCheck("README has Deployment and Rollback sections"),
            runtimeCheck("docker compose up starts the API and database"),
            runtimeCheck("GET /health returns HTTP 200"),
            runtimeCheck("The integration tests pass")
          ] },
        { title: "Build a rate-limited auth service with refresh tokens", tags: ["Authentication & security", "Testing"], impact: { "Authentication & security": 1, "Testing": 1 }, duration: "2 weeks", description: "Harden login with rate limits, refresh-token rotation and revocation.", steps: ["Issue short-lived access tokens and rotating refresh tokens.", "Rate-limit login attempts per account and IP.", "Test reuse detection and revocation."],
          proof: "An auth service with rotation, revocation and rate limits covered by tests.",
          criteria: [
            staticCheck("Refresh tokens are rotated and stored hashed"),
            staticCheck("Login is rate-limited per account and per IP"),
            staticCheck("Tests cover token reuse, revocation and lockout"),
            runtimeCheck("The test suite passes"),
            runtimeCheck("The sixth failed login within a minute returns HTTP 429")
          ] },
        { title: "Build a URL shortener designed for scale", tags: ["System design"], impact: { "System design": 2 }, duration: "2–3 weeks", description: "Design, build and load-test a shortener with caching and analytics.", steps: ["Write a design doc with capacity estimates.", "Add a read-through cache and async click analytics.", "Load-test and record p95 latency."],
          proof: "A design doc, a cached service and load-test results.",
          criteria: [
            staticCheck("docs/design.md includes capacity estimates and trade-offs"),
            staticCheck("Reads go through a cache layer"),
            staticCheck("Click analytics are written asynchronously"),
            staticCheck("Load-test results are committed"),
            runtimeCheck("p95 latency stays under 50 ms at 200 requests per second")
          ] },
        { title: "Build a contract-tested payments mock", tags: ["Testing"], impact: { "Testing": 1 }, duration: "1 week", description: "Keep a client and a mock payment provider in sync with contract tests.", steps: ["Define the provider contract.", "Generate consumer tests from the contract.", "Fail CI when either side drifts."],
          proof: "Contract tests that fail when the client and provider disagree.",
          criteria: [
            staticCheck("A contract file is committed"),
            staticCheck("Consumer and provider tests reference the contract"),
            staticCheck("A CI workflow runs both sides"),
            runtimeCheck("Changing a response field breaks the contract test")
          ] },
        { title: "Build a blue-green deploy for a Node API", tags: ["Docker & CI", "System design"], impact: { "Docker & CI": 1, "System design": 1 }, duration: "1–2 weeks", description: "Ship without downtime by switching traffic between two versions.", steps: ["Run two API versions behind a proxy.", "Switch traffic after health checks pass.", "Document and rehearse a rollback."],
          proof: "A compose setup that switches traffic between versions without errors.",
          criteria: [
            staticCheck("The compose file defines blue and green services and a proxy"),
            staticCheck("A switch script checks health before moving traffic"),
            staticCheck("README has a Rollback section"),
            runtimeCheck("Switching versions during a load test returns no 5xx responses")
          ] },
        { title: "Build an event-sourced inventory service", tags: ["System design", "SQL & data modeling"], impact: { "System design": 2 }, duration: "3 weeks", description: "Model stock changes as events and rebuild state from them.", steps: ["Store stock changes as an append-only event log.", "Project current stock into a read model.", "Rebuild projections from the log and compare."],
          proof: "An event log, projections and a rebuild test that matches live state.",
          criteria: [
            staticCheck("Events are stored in an append-only table"),
            staticCheck("A projection builds current stock from events"),
            staticCheck("docs/design.md explains consistency trade-offs"),
            staticCheck("Tests rebuild the projection and compare it with live state"),
            runtimeCheck("The rebuild test passes")
          ] }
      ],
      competitions: [],
      resources: [
        { title: "Database performance basics", type: "Learning path", description: "Indexes, query plans and measuring before optimizing.", duration: "4 hours · Free" },
        { title: "Containers and continuous integration", type: "Course", description: "Build, test and deploy a small service reliably.", duration: "5 hours · Free" },
        { title: "Designing data-intensive services", type: "Learning path", description: "Caching, queues and consistency trade-offs with small examples.", duration: "6 hours · Free" },
        { title: "API security essentials", type: "Course", description: "Authentication, rate limiting and token handling.", duration: "3 hours · Free" }
      ],
      jobs: [
        { title: "Backend Engineering Intern", company: "Rimba Systems", location: "Kuala Lumpur · Hybrid", salary: "RM 1,800–2,500 / month", tier: 3, description: "REST APIs and SQL fundamentals, with a booking project that demonstrates the core requirements." },
        { title: "Junior API Developer", company: "Kita Labs", location: "Selangor · Remote", salary: "RM 3,300–4,500 / month", tier: 2, description: "Build and maintain small services; more integration tests would make the portfolio stronger." },
        { title: "Backend Engineer (Graduate)", company: "Teras Fintech", location: "Kuala Lumpur · Hybrid", salary: "RM 4,200–5,500 / month", tier: 2, description: "Node.js services with PostgreSQL; containers and CI are part of daily work." },
        { title: "Platform Engineer Intern", company: "Awan Cloudworks", location: "Selangor · On-site", salary: "RM 1,800–2,300 / month", tier: 1, description: "Docker, CI pipelines and infrastructure as code." },
        { title: "Software Engineer, APIs", company: "Bayu Interactive", location: "Remote", salary: "RM 3,500–4,800 / month", tier: 2, description: "Design and test public APIs used by game studios.", remote: true }
      ]
    }
  },
  // Supporting static-analysis cells per evidence row. A real project proves a requirement with more than one
  // component (implementation, tests, config, docs), so each evidence row expands into several checks.
  static_extra: {
    "ml-starter/src/features.py": [
      { file: "ml-starter/pyproject.toml", code: "[project]\ndependencies = [\"pandas>=2.2\", \"scikit-learn>=1.5\"]", reasoning: "The manifest confirms the pandas and scikit-learn stack the role asks for." },
      { file: "ml-starter/tests/test_features.py", code: "def test_build_features_keeps_row_count(df):\n    assert len(build_features(df)) == len(df)", reasoning: "A focused test exercises the transformation this evidence points at." }
    ],
    "ml-starter/tests": [
      { file: "ml-starter/pyproject.toml", code: "[tool.pytest.ini_options]\ntestpaths = [\"tests\"]\naddopts = \"-q --strict-markers\"", reasoning: "pytest is configured to collect the repository's tests consistently." },
      { file: ".github/workflows/ci.yml", code: "jobs:\n  test:\n    steps:\n      - uses: actions/checkout@v4\n      - run: pytest", reasoning: "CI runs the same test command on every push." }
    ],
    "retail-demand — Data prep": [
      { file: "retail-demand.ipynb · cell 9", code: "assert not df.duplicated().any()\nassert df[\"sales\"].notna().all()", reasoning: "Assertions check duplicates and missing sales before training." }
    ],
    "ml-starter/reproducibility": [
      { file: "ml-starter/Makefile", code: "train:\n\tpython -m src.train --config config/train.yaml", reasoning: "One command rebuilds the model from the pinned config." }
    ],
    "retail-demand — Evaluation": [
      { file: "reports/evaluation.md", code: "| model | mean ROC AUC | std |\n| baseline | 0.812 | 0.014 |\n| candidate | 0.846 | 0.011 |", reasoning: "The report records the same metrics and spread for each baseline." }
    ],
    "sentiment-playground": [
      { file: "sentiment-playground/requirements.txt", code: "gradio==5.9.1\ntransformers==4.47.0\ntorch==2.5.1", reasoning: "The manifest confirms the app is a demo, with no API or container setup." }
    ],
    "taskboard/src": [
      { file: "taskboard/package.json", code: "\"scripts\": { \"build\": \"tsc -b && vite build\", \"test\": \"vitest run\" },\n\"devDependencies\": { \"typescript\": \"^5.7.0\" }", reasoning: "The build and test scripts run the strict TypeScript compiler." }
    ],
    "taskboard/src/api.ts": [
      { file: "taskboard/src/hooks/useTasks.ts", code: "export function useTasks() {\n  const [state, setState] = useState({ loading: true, tasks: [], error: null });\n  useEffect(() => { loadTasks().then(...).catch(...); }, []);\n  return state;\n}", reasoning: "The hook exposes loading, data and error states to the UI." }
    ],
    "taskboard/src/form": [
      { file: "taskboard/src/form/Field.tsx", code: "<input id={id} aria-invalid={Boolean(error)} aria-describedby={errorId} />\n{error ? <p id={errorId}>{error}</p> : null}", reasoning: "The field component wires validation feedback into the accessibility tree." }
    ],
    "taskboard/src/components": [
      { file: "taskboard/src/components/TaskRow.tsx", code: "export function TaskRow({ task, onToggle }: TaskRowProps) {\n  return <li><label><input type=\"checkbox\" checked={task.done} onChange={() => onToggle(task.id)} /> {task.title}</label></li>;\n}", reasoning: "Rows are typed, reusable and keyboard-operable via native controls." }
    ],
    "taskboard/src/state": [
      { file: "taskboard/src/state/selectors.ts", code: "export const selectOpenCount = (state: TaskState) =>\n  state.tasks.filter((task) => !task.done).length;", reasoning: "Derived state is kept in pure selectors instead of duplicated in components." }
    ],
    "taskboard/src/styles/tokens.css": [
      { file: "taskboard/src/styles/theme.css", code: ":root {\n  --surface: #ffffff;\n  --text: #342d47;\n}\n@media (prefers-color-scheme: dark) { :root { --surface: #151b23; --text: #e6edf3; } }", reasoning: "The theme layer uses the same token names for light and dark modes." }
    ],
    "taskboard/src/styles/responsive.css": [
      { file: "taskboard/src/styles/layout.css", code: ".board {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));\n}", reasoning: "The layout collapses columns automatically before the mobile breakpoint." }
    ],
    "taskboard/src/form/Field.tsx": [
      { file: "taskboard/src/form/field.test.tsx", code: "it(\"links the error text to the input\", () => {\n  render(<Field id=\"title\" label=\"Title\" error=\"Required\" />);\n  expect(screen.getByRole(\"textbox\")).toHaveAccessibleDescription(\"Required\");\n});", reasoning: "A test checks the label and error association, but not keyboard focus." }
    ],
    "taskboard/src/__tests__": [
      { file: "taskboard/playwright.config.ts", code: "export default defineConfig({\n  webServer: { command: \"npm run dev\", port: 5173 },\n  use: { baseURL: \"http://localhost:5173\" },\n});", reasoning: "A browser test runner is configured, but no user-journey specs are checked in." }
    ],
    "Write-up: packet capture": [
      { file: "notes/packet-capture.md", code: "$ tshark -r capture.pcap -Y \"http.request\" -T fields -e http.host -e http.request.uri", reasoning: "The write-up includes the exact command used to extract HTTP hosts and paths." },
      { file: "notes/packet-capture.md · findings", code: "protocols: HTTP, TLS, DNS\nsuspicious host: update-checker.example\ndestination: 203.0.113.42:8443", reasoning: "The findings list the protocols and the anomalous destination." }
    ],
    "Write-up: permissions escalation": [
      { file: "notes/permissions.md", code: "$ find / -perm -4000 -type f 2>/dev/null\n/usr/bin/passwd\n/opt/backup/restore", reasoning: "The write-up shows the SUID search that found the vulnerable binary." },
      { file: "notes/permissions.md · remediation", code: "chmod u-s /opt/backup/restore\nchown root:root /opt/backup/restore", reasoning: "The remediation removes the SUID bit and restores ownership." }
    ],
    "Security Foundations badge": [
      { file: "credly/badge.json", code: "{ \"name\": \"Security Foundations\", \"issuer\": \"Credly\", \"issued\": \"2026-08-14\" }", reasoning: "The badge metadata confirms the issuer and issue date." },
      { file: "credly/badge.json · skills", code: "\"skills\": [\"access control\", \"risk\", \"incident response\"]", reasoning: "The badge lists the security domains it covers." }
    ],
    "blue-team-ctf-2025 — Team result": [
      { file: "ctftime/event-2814.json", code: "{ \"title\": \"Blue-team Forensics CTF\", \"weight\": 42.7, \"place\": 23, \"teams\": 180 }", reasoning: "The public event record confirms the placement and field size." },
      { file: "ctftime/event-2814.json · tasks", code: "\"tasks\": [\"memory forensics\", \"log timeline\", \"containment\"]", reasoning: "The event's tasks map to detection and incident investigation." }
    ],
    "Challenge notes": [
      { file: "notes/challenge-notes.md", code: "## challenge\nname: hidden route\ncategory: web\n## observation\nendpoint accepts an unsigned role cookie", reasoning: "The notes record the finding but not its business impact." },
      { file: "notes/challenge-notes.md · gaps", code: "- no timeline\n- no remediation owner\n- no reproducibility steps", reasoning: "The notes list what the reporting requirement still needs." }
    ],
    "log-triage/triage.py": [
      { file: "log-triage/tests/test_triage.py", code: "def test_groups_failures_by_ip(log):\n    assert triage(log)[\"10.0.4.12\"] == 5", reasoning: "A test confirms the grouping behaviour the evidence describes." }
    ],
    "booking-api/src/routes": [
      { file: "booking-api/src/routes/availability.ts", code: "router.get(\"/rooms/:id/availability\", async (req, res) => {\n  res.json(await availability(req.params.id, req.query.from, req.query.to));\n});", reasoning: "A second route shows the availability part of the REST surface." }
    ],
    "booking-api/src/middleware/validate.ts": [
      { file: "booking-api/src/schemas.ts", code: "export const bookingSchema = z.object({\n  roomId: z.string().uuid(),\n  nights: z.number().int().positive(),\n  email: z.string().email(),\n});", reasoning: "The schema module keeps the request contract next to its types." }
    ],
    "booking-api/src/auth.ts": [
      { file: "booking-api/tests/auth.test.ts", code: "it(\"rejects an expired token\", () => {\n  expect(() => verifyToken(expired)).toThrow(\"expired\");\n});", reasoning: "A test covers the token-expiry path the role requires." }
    ],
    "booking-api/migrations": [
      { file: "booking-api/migrations/003_bookings.sql", code: "CREATE TABLE bookings (\n  id uuid PRIMARY KEY,\n  room_id uuid NOT NULL REFERENCES rooms(id),\n  guest_email text NOT NULL\n);", reasoning: "The earlier migration defines the booking relationship the invoice migration extends." }
    ],
    "booking-api/src/db.ts": [
      { file: "booking-api/tests/db.test.ts", code: "it(\"uses a parameterized query\", async () => {\n  await query(\"select * from bookings where id = $1\", [id]);\n  expect(pool.query).toHaveBeenCalledWith(expect.stringContaining(\"$1\"), [id]);\n});", reasoning: "A test asserts the query path keeps parameters separate from SQL." }
    ],
    "booking-api/tests": [
      { file: "booking-api/tests/setup.ts", code: "beforeAll(async () => {\n  await migrate();\n  await seedRooms();\n});", reasoning: "The test setup prepares a database, but the suite does not open it." }
    ],
    "booking-api/Dockerfile": [
      { file: "booking-api/docker-compose.yml", code: "services:\n  api:\n    build: .\n    ports: [\"8000:8000\"]\n  db:\n    image: postgres:16", reasoning: "Compose describes the API and database, but there is no CI deploy job." }
    ]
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
