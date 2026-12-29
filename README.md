# OpenRegulations.ai

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/python-3.11+-blue.svg)](https://www.python.org/downloads/)

The [website](website/README.md) searches our own Supabase archive of Mirrulations records. The public search and detail pages use no Regulations.gov API credentials. The optional analysis tools below have separate requirements.

## The Problem

Every year, federal agencies receive millions of public comments on proposed regulations. But:
- **90%+ are form letters** from organized campaigns
- **Dense legal language** makes rules incomprehensible to most citizens
- **Agencies struggle** to find substantive feedback in the noise
- **Citizens feel unheard** and disengage from the process

## What This Does

OpenRegulations.ai analyzes public comments on [Regulations.gov](https://www.regulations.gov) to:

- **Detect form letter campaigns** - Separate coordinated campaigns from original comments
- **Extract themes** - Identify the key arguments and concerns
- **Analyze sentiment** - Understand public support vs opposition
- **Surface notable quotes** - Find the most compelling arguments
- **Generate summaries** - Create executive briefings on any docket

## Quick Start

### Prerequisites

- Python 3.11+
- [uv](https://docs.astral.sh/uv/) for package management
- API Keys:
  - `REGULATIONS_API_KEY` for the legacy direct-sync CLI only
  - `ANTHROPIC_API_KEY` - [Get from Anthropic](https://console.anthropic.com/)

### Installation

```bash
# Clone the repository
git clone https://github.com/jxucoder/openregulations.ai.git
cd openregulations.ai

# Install dependencies with uv
uv sync

# Copy environment template
cp .env.example .env
# Edit .env with your API keys
```

### Run Analysis

```bash
# Activate virtual environment
source .venv/bin/activate

# Analyze a docket
python -m src.agents.comment_analyzer \
  --docket NHTSA-2025-0491 \
  --limit 100 \
  --output analysis.json
```

### Example Output

```
┌─────────────────────────────────────────────────────┐
│  DOCKET: NHTSA-2025-0491                            │
│  Fuel Efficiency Standards                          │
├─────────────────────────────────────────────────────┤
│  📊 4,957 comments analyzed                         │
│                                                     │
│  SENTIMENT          THEMES                          │
│  ██████░░ 62% oppose   1. Consumer choice (34%)    │
│  ███░░░░░ 28% support  2. Climate impact (29%)     │
│  █░░░░░░░ 10% neutral  3. Safety concerns (21%)    │
│                                                     │
│  ⚠️  Form letters: 54% of comments                 │
└─────────────────────────────────────────────────────┘
```

## Project Structure

```
openregulations.ai/
├── src/
│   ├── agents/           # Analysis agents
│   ├── autonomous/       # Autonomous agent system
│   ├── db/              # Database client
│   ├── jobs/            # Scheduled jobs (sync, analyze, embed)
│   └── orchestration/   # LangGraph orchestration
├── website/             # Static website (Vite + Tailwind)
└── supabase/            # Database migrations
```

## Running Jobs

```bash
# Optional legacy direct sync, separate from website search
uv run python -m src.jobs.sync --docket-id NHTSA-2025-0491

# Run AI analysis
uv run python -m src.jobs.analyze --docket-id NHTSA-2025-0491

# Generate embeddings for semantic search
uv run python -m src.jobs.embed --docket-id NHTSA-2025-0491
```

## Development

```bash
# Install dev dependencies
uv sync --extra dev

# Run linter
uv run ruff check .

# Format code
uv run ruff format .
```

## Deployment

### GitHub Actions

The repo includes workflows for:
- **Mirrulations Sync** runs at 05:37 and 17:37 UTC. Each run lists current S3 objects for tracked dockets and uses the [daily inventory](https://registry.opendata.aws/mirrulations/) to discover changed dockets across agencies. GitHub may delay scheduled runs.
- **Analysis** - Run AI analysis daily
- **Website** - Deploy to GitHub Pages on push

### Mirrulations history

Use the **history** checkbox on the Mirrulations Sync workflow for initial setup or a full reconciliation.
The importer downloads the [Spicy Regs](https://github.com/civictechdc/spicy-regs) bulk Parquet export
of Mirrulations, compares IDs to the S3 inventory, and fetches missing nonempty JSON records.
It checks every uploaded chunk with SHA-256 before publishing the manifest. The snapshot keeps
extra IDs when the bulk file is ahead of the inventory. The manifest lists empty source keys.
Coverage refers to distinct docket, document and comment records. It excludes raw binaries,
historical revisions of the same ID and physical deletions. The ID audit does not compare each field.

Postgres holds the docket directory and the existing live comment feed. The private Supabase
Storage bucket `mirrulations-history` holds all three historical tables and subsequent changes.
Every 12 hours, the job polls S3 for previously synced dockets. It also discovers changes
across all agencies and documents via each new daily inventory. The bulk import leaves existing
Postgres rows intact. An inactive docket may have to wait for the next inventory.
The website's 500-docket listing is independent of archive coverage.

To query the full dataset, run this from a trusted computer with SUPABASE_URL and
SUPABASE_SECRET_KEY set. Keep the service key server-side. The first download uses about
5 GB of egress. Later refreshes reuse files already present. Keep the Parquet files beside
the local catalog and rerun the command if the directory moves.

```bash
uv run --frozen --with duckdb==2.0.1 python -m src.jobs.archive
uv run --frozen --with duckdb==2.0.1 python -c "import duckdb; print(duckdb.connect('research/archive/history.duckdb').sql('select count(*) from comments'))"
```

The archive command overlays newer runs by record ID. Only the latest completed
`mirrulations:` entry in sync_log advances the scheduled import. Failed runs can be rerun.
The legacy sync.yml has no schedule.

See `.github/workflows/` for configuration.

## Contributing

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md) for details on:
- Setting up your development environment
- Our code style and standards
- The pull request process

## Code of Conduct

This project follows the [Contributor Covenant Code of Conduct](CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code.

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- Public [Regulations.gov](https://www.regulations.gov) records mirrored via Mirrulations and Spicy Regs
- AI models from [Anthropic](https://www.anthropic.com) and [OpenAI](https://openai.com)
- All prompts are open source and available in this repository
- This is a technical learning project for exploring AI/LLM applications

## Comment full-text search

The portal indexes comment metadata, public comment bodies and text extracted by Mirrulations from attachments. An absent or empty extraction has no searchable attachment text. Multiple matching files and different extractors for the same attachment produce a single result per comment. Text matching is case-insensitive and requires every query word. Search results keep the portal's date ordering.

### Rebuild from a new archive

1. Build the existing mirror metadata index first. Run **Mirror extracted text** once. Keep the S3 inventory timestamp from the job. The bootstrap reads nonempty comment extractions, verifies object ETags and lengths, and writes private compressed batches. Rerun failed jobs with the same inventory to reuse checkpoints.
2. Run **Build full text** twice with that inventory timestamp, once for each stage (`body` and `attachments`). The two stages share the baseline comment ID map. The optional `status` stage reports shard progress.
3. When both stages succeed, run **Merge full text** with the same timestamp. The 32 partitions retain exact UTF-8 words and separate posting lists for record and attachment hits.
4. Run **Build mirror search index** with `activate_text` set to that timestamp. The job checks all partition directories and builds corrections before publishing the comment manifest. Avoid replacing the metadata baseline in isolation after activation, as a new baseline needs matching postings.

### Routine updates

**Mirrulations Sync** runs twice daily. The indexer compares the latest inventory against the initial plans, downloads missing extraction versions, and replaces affected attachment postings. The cumulative comment overlay provides the current body text and IDs for revised comments. Unchanged generations reuse the published index. The previous generation remains readable during publication.

For local integration tests, compile `src/jobs/fts/tokenize.cpp` (link with `-lzstd`) and `src/jobs/fts/merge.cpp` with C++17. Set `TOKENIZER` and `MERGER` to the respective executables, use a UTF-8 locale, and run the test command in `.github/workflows/mirrulations.yml`.
