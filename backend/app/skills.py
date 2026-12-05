"""Skill taxonomy and keyword extraction.

Deterministic on purpose: it's fast, free, testable, and explains itself. An LLM
extractor can be added later behind the same `extract_skills` interface.
"""

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class SkillDef:
    name: str
    category: str
    aliases: tuple[str, ...]  # matched case-insensitively
    cs_aliases: tuple[str, ...]  # matched case-sensitively (ambiguous words: Go, R, React)
    implies: tuple[str, ...]


def S(name, category, aliases=None, cs=(), implies=()):
    if aliases is None:
        aliases = [] if cs else [name]
    return SkillDef(name, category, tuple(aliases), tuple(cs), tuple(implies))


ML = "Machine Learning"
DL = "Deep Learning"
QC = "Quantum Computing"

SKILLS: list[SkillDef] = [
    # --- languages ---
    S("Python", "language", ["python"]),
    S("JavaScript", "language", ["javascript", "js", "ecmascript"]),
    S("TypeScript", "language", ["typescript"], implies=["JavaScript"]),
    S("Java", "language", ["java"]),
    S("C", "language", ["c/c++", "ansi c", "embedded c", "c99", "c11", "c programming"], cs=["C"]),
    S("C++", "language", ["c++", "cpp", "c/c++"]),
    S("C#", "language", ["c#", "csharp"]),
    S("Go", "language", ["golang"], cs=["Go"]),
    S("Rust", "language", ["rust"]),
    S("Ruby", "language", ["ruby"]),
    S("PHP", "language", ["php"]),
    S("Swift", "language", [], cs=["Swift"]),
    S("Kotlin", "language", ["kotlin"]),
    S("Scala", "language", ["scala"]),
    S("R", "language", ["rstudio", "tidyverse", "r programming"], cs=["R"]),
    S("Julia", "language", ["julia lang", "julialang", "julia programming"]),
    S("MATLAB", "language", ["matlab", "simulink"]),
    S("Haskell", "language", ["haskell"]),
    S("OCaml", "language", ["ocaml"]),
    S("Elixir", "language", ["elixir"]),
    S("Dart", "language", ["dart"]),
    S("Lua", "language", ["lua"]),
    S("Zig", "language", ["ziglang", "zig lang"]),
    S("Bash", "language", ["bash", "shell scripting", "shell", "zsh"]),
    S("SQL", "language", ["sql", "plpgsql", "t-sql", "tsql"]),
    S("Assembly", "language", ["assembly", "x86 assembly", "arm assembly", "asm"]),
    S("Solidity", "language", ["solidity"]),
    # --- web ---
    S("React", "web", ["reactjs", "react.js"], cs=["React"], implies=["JavaScript"]),
    S("Next.js", "web", ["next.js", "nextjs"], implies=["React"]),
    S("Vue", "web", ["vue", "vue.js", "vuejs", "nuxt"], implies=["JavaScript"]),
    S("Angular", "web", ["angularjs", "angular.js"], cs=["Angular"], implies=["TypeScript"]),
    S("Svelte", "web", ["svelte", "sveltekit"], implies=["JavaScript"]),
    S("HTML", "web", ["html", "html5"]),
    S("CSS", "web", ["css", "css3", "scss", "sass"]),
    S("Tailwind CSS", "web", ["tailwind", "tailwindcss"], implies=["CSS"]),
    S("Node.js", "web", ["node.js", "nodejs"], implies=["JavaScript"]),
    S("Express", "web", ["express.js", "expressjs"], implies=["Node.js"]),
    S("Django", "web", ["django"], implies=["Python"]),
    S("Flask", "web", ["flask"], implies=["Python"]),
    S("FastAPI", "web", ["fastapi"], implies=["Python", "REST APIs"]),
    S("Spring", "web", ["spring boot", "springboot", "spring framework"], implies=["Java"]),
    S("Ruby on Rails", "web", ["ruby on rails", "rails"], implies=["Ruby"]),
    S("GraphQL", "web", ["graphql"]),
    S("REST APIs", "web", ["rest api", "rest apis", "restful"], cs=["REST"]),
    S("gRPC", "web", ["grpc", "protobuf", "protocol buffers"]),
    S("WebSockets", "web", ["websocket", "websockets"]),
    S("WebAssembly", "web", ["webassembly", "wasm"]),
    # --- data & ML ---
    S("AI", "ml", ["artificial intelligence", "a.i."], cs=["AI"]),
    S(ML, "ml", ["machine learning", "machine-learning"], cs=["ML"], implies=["AI"]),
    S(DL, "ml", ["deep learning", "neural network", "neural networks"], implies=[ML]),
    S("NLP", "ml", ["nlp", "natural language processing"], implies=[ML]),
    S("Computer Vision", "ml", ["computer vision", "opencv", "image segmentation", "object detection"], implies=[ML]),
    S("LLMs", "ml", ["llm", "llms", "large language model", "large language models", "prompt engineering"], implies=["NLP"]),
    S("RAG", "ml", ["retrieval-augmented generation", "retrieval augmented generation"], cs=["RAG"], implies=["LLMs"]),
    S("Reinforcement Learning", "ml", ["reinforcement learning"], implies=[ML]),
    S("PyTorch", "ml", ["pytorch", "torch"], implies=[DL, "Python"]),
    S("TensorFlow", "ml", ["tensorflow", "tf2"], implies=[DL, "Python"]),
    S("Keras", "ml", ["keras"], implies=[DL, "Python"]),
    S("JAX", "ml", ["jax", "flax"], implies=[DL, "Python"]),
    S("scikit-learn", "ml", ["scikit-learn", "sklearn", "scikit learn"], implies=[ML, "Python"]),
    S("Gradient Boosting", "ml", ["xgboost", "lightgbm", "catboost", "gradient boosting"], implies=[ML]),
    S("Hugging Face", "ml", ["hugging face", "huggingface", "transformers library", "transformers"], implies=[DL]),
    S("MLOps", "ml", ["mlops", "mlflow", "kubeflow", "model serving", "weights & biases", "wandb"]),
    S("Pandas", "data", ["pandas"], implies=["Python"]),
    S("NumPy", "data", ["numpy"], implies=["Python"]),
    S("SciPy", "data", ["scipy"], implies=["Python"]),
    S("Jupyter", "data", ["jupyter", "jupyter notebook", "ipython"], implies=["Python"]),
    S("Spark", "data", ["apache spark", "pyspark", "spark sql"], cs=["Spark"]),
    S("Hadoop", "data", ["hadoop", "hdfs", "mapreduce"]),
    S("Airflow", "data", ["airflow", "apache airflow"]),
    S("Kafka", "data", ["kafka", "apache kafka"]),
    S("dbt", "data", ["dbt"]),
    S("Tableau", "data", ["tableau"]),
    S("Excel", "data", ["excel", "microsoft excel", "spreadsheets", "vlookup", "pivot tables", "google sheets"]),
    S("Web Scraping", "data", ["web scraping", "web scraper", "web scrapers", "scraping", "scrapy", "beautifulsoup",
                               "beautiful soup", "selenium", "playwright", "puppeteer", "web crawling", "crawler"]),
    S("Power BI", "data", ["power bi", "powerbi"]),
    S("Statistics", "math", ["statistics", "statistical", "hypothesis testing", "a/b testing", "regression analysis"]),
    # --- databases ---
    S("PostgreSQL", "database", ["postgresql", "postgres", "psql", "pgvector"], implies=["SQL"]),
    S("MySQL", "database", ["mysql", "mariadb"], implies=["SQL"]),
    S("SQLite", "database", ["sqlite"], implies=["SQL"]),
    S("MongoDB", "database", ["mongodb", "mongo"]),
    S("Redis", "database", ["redis"]),
    S("Elasticsearch", "database", ["elasticsearch", "opensearch"]),
    S("DynamoDB", "database", ["dynamodb"]),
    S("Cassandra", "database", ["cassandra", "scylladb"]),
    S("Vector Databases", "database", ["vector database", "vector databases", "pinecone", "weaviate", "faiss", "chromadb", "qdrant", "milvus"]),
    # --- cloud & devops ---
    S("AWS", "cloud", ["aws", "amazon web services", "ec2", "aws lambda", "cloudformation"]),
    S("GCP", "cloud", ["gcp", "google cloud", "bigquery"]),
    S("Azure", "cloud", ["azure"]),
    S("Docker", "devops", ["docker", "dockerfile", "containers", "containerization"]),
    S("Kubernetes", "devops", ["kubernetes", "k8s", "helm"]),
    S("Terraform", "devops", ["terraform", "hcl", "infrastructure as code"]),
    S("Ansible", "devops", ["ansible"]),
    S("CI/CD", "devops", ["ci/cd", "continuous integration", "github actions", "gitlab ci", "jenkins", "circleci"]),
    S("Linux", "devops", ["linux", "unix", "ubuntu", "debian"]),
    S("Git", "devops", ["git"]),
    S("Observability", "devops", ["prometheus", "grafana", "opentelemetry", "datadog", "observability"]),
    # --- systems ---
    S("Distributed Systems", "systems", ["distributed systems", "distributed system", "distributed computing", "consensus algorithms", "raft", "paxos"]),
    S("Operating Systems", "systems", ["operating systems", "operating system", "kernel", "linux kernel"]),
    S("Compilers", "systems", ["compiler", "compilers", "llvm", "interpreter", "parsers"]),
    S("Networking", "systems", ["networking", "tcp/ip", "tcp", "network protocols"]),
    S("Concurrency", "systems", ["concurrency", "multithreading", "multi-threading", "parallel programming", "async programming"]),
    S("CUDA", "systems", ["cuda", "gpu programming", "triton kernels"]),
    S("Algorithms", "algorithms", ["algorithms", "data structures", "data structures and algorithms", "dsa",
                                   "competitive programming", "dynamic programming", "graph algorithms",
                                   "leetcode", "codeforces", "hackerrank", "icpc"]),
    S("Microservices", "systems", ["microservices", "microservice", "service-oriented architecture"]),
    S("System Design", "systems", ["system design", "scalability", "high availability"]),
    S("Databases Internals", "systems", ["storage engine", "query optimizer", "b-tree", "lsm tree", "database internals"]),
    # --- mobile ---
    S("iOS", "mobile", ["ios development"], cs=["iOS"]),
    S("Android", "mobile", ["android"]),
    S("SwiftUI", "mobile", ["swiftui"], implies=["Swift", "iOS"]),
    S("React Native", "mobile", ["react native", "react-native"], implies=["React"]),
    S("Flutter", "mobile", ["flutter"], implies=["Dart"]),
    # --- security ---
    S("Security", "security", ["cybersecurity", "information security", "infosec", "application security", "appsec", "security engineering"]),
    S("Penetration Testing", "security", ["penetration testing", "pentesting", "pentest", "ctf", "capture the flag"], implies=["Security"]),
    S("Cryptography", "security", ["cryptography", "cryptographic", "zero-knowledge", "zk proofs"]),
    S("Reverse Engineering", "security", ["reverse engineering", "ghidra", "ida pro", "binary exploitation"], implies=["Security"]),
    # --- quantum ---
    S(QC, "quantum", ["quantum computing", "quantum computation", "quantum algorithms", "quantum information", "quantum circuits", "qubit", "qubits"]),
    S("Qiskit", "quantum", ["qiskit"], implies=[QC, "Python"]),
    S("Cirq", "quantum", ["cirq"], implies=[QC, "Python"]),
    S("Q#", "quantum", ["q#"], implies=[QC]),
    S("PennyLane", "quantum", ["pennylane"], implies=[QC, "Python"]),
    S("Quantum Error Correction", "quantum", ["quantum error correction", "surface code", "stabilizer codes"], implies=[QC]),
    # --- hardware & robotics ---
    S("Embedded Systems", "hardware", ["embedded systems", "embedded software", "embedded linux", "firmware", "microcontroller", "microcontrollers", "rtos", "freertos", "stm32", "esp32", "zephyr"]),
    S("Arduino", "hardware", ["arduino"], implies=["Embedded Systems"]),
    S("Raspberry Pi", "hardware", ["raspberry pi"], implies=["Linux"]),
    S("FPGA", "hardware", ["fpga", "fpgas", "xilinx", "vivado", "quartus"]),
    S("Verilog", "hardware", ["verilog"]),
    S("SystemVerilog", "hardware", ["systemverilog", "uvm"]),
    S("VHDL", "hardware", ["vhdl"]),
    S("PCB Design", "hardware", ["pcb", "pcb design", "kicad", "altium", "eagle cad"]),
    S("Computer Architecture", "hardware", ["computer architecture", "risc-v", "riscv", "microarchitecture", "cpu design"]),
    S("Robotics", "robotics", ["robotics", "robot", "robots", "manipulator", "autonomous vehicles"]),
    S("ROS", "robotics", ["ros2", "robot operating system"], cs=["ROS"], implies=["Robotics"]),
    S("SLAM", "robotics", ["slam", "localization and mapping"], implies=["Robotics"]),
    S("Control Systems", "robotics", ["control systems", "control theory", "pid control", "pid controller", "model predictive control", "mpc"]),
    # --- research & math ---
    # Bare "research" is too common in job ads ("research new technologies"); require research-specific wording.
    S("Research", "research", ["research experience", "research assistant", "research scientist", "research paper",
                               "research papers", "publication", "publications", "published", "peer-reviewed", "arxiv",
                               "conference paper", "thesis", "dissertation", "neurips", "icml", "iclr", "cvpr"]),
    S("LaTeX", "research", ["latex"]),
    S("Linear Algebra", "math", ["linear algebra"]),
    S("Probability", "math", ["probability", "stochastic processes", "bayesian"]),
    S("Optimization", "math", ["convex optimization", "mathematical optimization", "combinatorial optimization", "linear programming", "operations research"]),
    S("Numerical Methods", "math", ["numerical methods", "numerical analysis", "scientific computing", "finite element", "simulation"]),
    S("Quantitative Finance", "math", ["quantitative finance", "derivatives pricing", "algorithmic trading", "market making", "options pricing"]),
    # --- practices ---
    S("Testing", "practice", ["unit testing", "unit tests", "pytest", "jest", "tdd", "test-driven", "integration testing",
                              "quality assurance", "user acceptance testing", "uat", "test automation", "selenium"],
      cs=["QA"]),
    S("Automation (RPA)", "automation", ["rpa", "robotic process automation", "power automate", "uipath",
                                         "automation anywhere", "blue prism", "process automation", "workflow automation",
                                         "automation", "zapier", "n8n"]),
    S("Agile", "practice", ["agile", "scrum", "kanban"]),
]

BY_NAME: dict[str, SkillDef] = {s.name: s for s in SKILLS}
_BY_LOWER: dict[str, SkillDef] = {s.name.lower(): s for s in SKILLS}

# Loose boundaries for normal aliases; strict ones for short ambiguous tokens like "R".
_L = r"(?<![\w#+.])"
_R = r"(?![\w#+])"
_LS = r"(?<![\w#+&\-/'.])(?<!Series )(?<!Grade )(?<!Type )(?<!Plan )(?<!Vitamin )"
_RS = r"(?![\w#+&\-'/])"


def _compile(s: SkillDef) -> tuple[re.Pattern | None, re.Pattern | None]:
    ci = cs = None
    if s.aliases:
        alts = "|".join(re.escape(a) for a in sorted(s.aliases, key=len, reverse=True))
        ci = re.compile(f"{_L}(?:{alts}){_R}", re.IGNORECASE)
    if s.cs_aliases:
        alts = "|".join(re.escape(a) for a in sorted(s.cs_aliases, key=len, reverse=True))
        cs = re.compile(f"{_LS}(?:{alts}){_RS}")
    return ci, cs


_PATTERNS = [(s, *_compile(s)) for s in SKILLS]


def extract_skills(text: str) -> dict[str, int]:
    """Return {canonical skill name: number of mentions} found in `text`."""
    found: dict[str, int] = {}
    if not text:
        return found
    for skill, ci, cs in _PATTERNS:
        # Count distinct start positions so "REST APIs" isn't counted by both patterns.
        starts = {m.start() for p in (ci, cs) if p for m in p.finditer(text)}
        if starts:
            found[skill.name] = len(starts)
    return found


def canonical(name: str) -> str | None:
    """Map an exact skill/language name (e.g. GitHub's "C", "Jupyter Notebook") to a skill."""
    if not name:
        return None
    if s := _BY_LOWER.get(name.strip().lower()):
        return s.name
    hits = extract_skills(name)
    return max(hits, key=hits.get) if hits else None


# The analyzer looks at coding shortcomings only. Everything in the taxonomy is technical, but these
# aren't coding: office/BI tools, maths, research and ways of working.
NON_CODING_CATEGORIES = {"math", "research"}
NON_CODING_SKILLS = {"Excel", "Power BI", "Tableau", "Agile", "PCB Design"}


def is_coding(name: str) -> bool | None:
    """True/False for skills in the taxonomy; None for names it doesn't know (the AI decides those)."""
    s = BY_NAME.get(name)
    if s is None:
        return None
    return s.category not in NON_CODING_CATEGORIES and s.name not in NON_CODING_SKILLS


def category(name: str) -> str:
    s = BY_NAME.get(name)
    return s.category if s else "other"


def implied_by(name: str, decay: float = 0.5, max_depth: int = 3) -> dict[str, float]:
    """Skills implied by `name`, with a multiplier that decays per hop (Next.js → React → JavaScript)."""
    out: dict[str, float] = {}
    frontier = [(name, 1.0)]
    for _ in range(max_depth):
        nxt = []
        for cur, mult in frontier:
            s = BY_NAME.get(cur)
            if not s:
                continue
            for target in s.implies:
                m = mult * decay
                if target != name and m > out.get(target, 0):
                    out[target] = m
                    nxt.append((target, m))
        frontier = nxt
    return out
