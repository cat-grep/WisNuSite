# Development and maintenance

## What belongs in Git

| Path | Purpose |
| --- | --- |
| `backend/` | FastAPI, analysis services, migrations and unit tests |
| `frontend/` | English web interface, Nginx configuration and licensed Lucide assets |
| `scripts/` | GIS import and verification commands |
| `config/` | Import settings, data inventory, catalog metadata, consolidated rights review and release policies; see [configuration guide](../config/README.md) |
| `database/init/` | Fresh-database PostGIS extension setup |
| `docs/` | Architecture, feature specification, operation guides and the AI evaluation record |
| `config/DataDictionary_Import.csv` | Import inventory with file names only ([CSV template](DATA_IMPORT.md#importing-your-own-datasets)); a git-ignored `DataDictionary_Import.local.csv` beside it, if present, is used instead |
| `compose.yaml`, `.env.example` | Reproducible local service configuration without credentials |
| `package.json`, `package-lock.json` | Development-only browser test dependencies; not needed to run Docker services |

Do not commit `.env`, API keys, data files, `data/processed`, database dumps, Docker
volumes, screenshots/test artifacts or `node_modules`. The project is under the MIT License
([LICENSE](../LICENSE)); Lucide's original license remains under `frontend/vendor`. Datasets keep
their publishers' terms and are never committed.

## Local setup

See [README](../README.md) for startup and optional credentials, and
[Data import](DATA_IMPORT.md) for research data and administrative boundaries.
A clone does not contain a populated database; import your own data, or restore a backup (below).

The API image installs `backend/requirements.txt` with `backend/constraints.txt`, which pins every
pip-installed package including transitive ones; regenerate it after changing requirements (the
command is in the file). GDAL and numpy come from the pinned base image.

Research inputs and the reference raster must be acquired separately; the inventory
is not an automatic download pipeline. Without imported boundaries the map reports
unavailable data.

The importer fingerprints each dataset from its dictionary row, including the path cells. Keep
your working dictionary as `config/DataDictionary_Import.local.csv` (ignored by Git): when it
exists, `import_all.py` reads it instead of the shared file, so publishing a cleaned shared
dictionary does not make every dataset look changed.

## Backup and restore

With the stack running, `sh scripts/handoff_export.sh` (add `--with-evals` for assistant
evaluation evidence) writes `data/processed/handoff-<date>/`, ignored by Git: a `pg_dump` of the
database, the import reports, checksums and the current commit. `sh scripts/handoff_import.sh
<folder>` verifies the checksums and restores the package into a new install; it refuses a
database that already holds data. A dump contains copies of the datasets and your own scenarios,
runs and notes, so check each source's redistribution terms before sharing one.
The full research database is not a public demo seed. See [Dataset rights](DATA_RIGHTS.md)
for restrictions that can also apply to prepared layers and stored results.

Without a shell, the same restore by hand:

```sh
docker compose up -d --wait db
docker compose cp <package>/wisnusite.dump db:/tmp/wisnusite.dump
docker compose exec db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges --exit-on-error /tmp/wisnusite.dump'
mkdir data/processed
tar -xzf <package>/reports.tar.gz -C data/processed
docker compose up -d --build --wait
```

On the development machine (Windows 11, 22 CPUs, 32 GB) a restore took about 3 minutes and a
statewide overlay of 14.5 million cells 5 to 10 seconds; `python scripts/benchmark_overlay.py`
measures yours and deletes the runs it makes.

## Verification

Backend tests do not require imported research data:

```sh
docker compose run --rm --no-deps api python -m pytest tests -q -p no:cacheprovider
```

Development browser checks:

```sh
npm ci
npx playwright install chromium
npm run check:syntax
npm run check:icons
npm run check:map
npm run check:activity
npm run check:layer-info
npm run check:redo
npm run check:exports
npm run check:comparison
```

`check:exports` makes one statewide fixture run and deletes it; `check:comparison` makes two and
deletes them. The export contents are checked
inside the API image, which has GDAL: `docker compose run --rm --no-deps -v ./scripts:/scripts api
python /scripts/check_exports.py http://api:8000` (one Dane County run, deleted afterwards).

With the API in fixture mode (`ASSISTANT_INTERPRETER=fixture docker compose up -d --build api`),
`npm run check:assistant-prepare` makes the same threshold → buffer → grid chain by hand and through
the assistant and requires identical rasters, then repeats the buffer and asks for a description;
it deletes every layer it made. After changing `intent_contract.json`, run
`node scripts/regenerate_interpreter_bodies.cjs` so the Python interpreter test checks the new request,
then rerun the offline suite (`npm run eval:staged-offline`) and, with an approved budget, a live batch.

Browser checks require the local app at port 8080 and the imported research
catalog/boundaries. `check:map` saves a test scenario and runs workflows against the
local database; use a development copy. Screenshots go to ignored `data/processed`.
Set `BROWSER_CHANNEL=msedge` to use installed Edge instead of Playwright Chromium.

`check:layer-info` opens Layer menu → Information for a prepared layer and an imported raster
from the live catalog, including notes. It mocks workspace drafts and note saves, so it writes nothing.

`check:redo` runs real preparation jobs: it makes a threshold → buffer → rasterize chain on
Transmission Network, prepares steps again from the Information card (a chain, a single step,
the re-import warning, Cancel) and deletes every layer it made. Workspace drafts are mocked.

`check:activity` reads the local catalog but mocks job submission, status and cancellation,
so it makes no database changes. It checks progress, minimize/reopen, cancellation
acknowledgment/retry, stable submission keys, connection recovery, stopping dependent
preparation, stale workspace protection and mobile fit. Backend job retry tests use
a fake connection. `scripts/check_scenarios.cjs` exercises a real overlay lifecycle
on a development database and cleans up its own test scenarios/runs.
`node scripts/check_activity_live.cjs` exercises the real Run button, cancellation,
and rerun completion using an imported polygon mask. It creates a uniquely named
test scenario and removes its scenario/runs afterwards. It does not create prepared
layers. Use a development database for both live checks.
`npm run check:workspace` checks workspace draft sync against the running stack: edits and
Undo reach the server draft with increasing revisions, a stale write gets 409 and a
duplicated tab forks its own draft. It leaves unsaved drafts that are pruned after 14 days.
Browser checks that inject catalog entries (`check:activity`) answer `/api/workspaces`
locally so fixture layers never reach the database.

The assistant panel is tested end to end against the running stack in fixture mode, where a
request is read as intent JSON and no model is called:

```powershell
$env:ASSISTANT_INTERPRETER="fixture"; docker compose up -d api
npm run check:assistant-ui          # approve/undo, reject, save-first stops, one small overlay
npm run check:staged-extensions     # v2 browser cases SA-016/023/024/026
npm run check:assistant-parity      # same changes by hand and by the assistant
npm run check:assistant-compare     # the assistant on the Compare page: runs, answers, view, report
Remove-Item Env:ASSISTANT_INTERPRETER; docker compose up -d api   # back to normal
```

`check:assistant-ui` creates one test scenario and run and deletes them.
`check:assistant-parity` makes the same changes by hand in one tab (catalog, layer settings,
analysis area dialog, Run button) and through the assistant in another. It requires equal
workspace drafts, byte-identical overlay rasters (MD5 of the PostGIS tiles) and exactly one
overlay job per run with no preparation jobs. It creates and removes two test scenarios. Without a
fixture-mode API, `check:assistant-ui` exits with code 2 and the browser cases are reported
as skipped (`blocked_harness` in `eval:staged-offline`).
The assistant evaluation scripts run the production Python controller through a stdio
bridge, so they need Python 3.12 on `PATH` (no packages; set `ASSISTANT_PYTHON` to use a
different interpreter). `npm run eval:staged-offline` is the controller regression run.


## Assistant evaluation assets

Assistant evaluation assets are checked independently of Docker or an API key:

```sh
node scripts/check_assistant_evals.cjs
node scripts/check_assistant_evals.cjs --write
```

Edit the versioned JSON in `evals/assistant/v1/`; use `--write` to regenerate the
Markdown review copy. The checker validates 50 cases, splits, setup paths, fixture
references and synthetic arithmetic. It does not call or score any model. See the
[evaluation plan](AI_EVALUATION_PLAN.md) for provider/harness testing and
[model setup (OpenAI, Claude, Gemini)](AI_MODEL_SETUP.md) for the optional LiteLLM gateway. Run
`npm run check:eval-adapter` to test its transport without paid requests.

The offline simulator/scorer can be verified without Docker or credentials:

```sh
npm run check:eval-harness
npm run eval:controls
```

These run control agents against synthetic data, not real models. Reports/traces and
review packets go under ignored `data/processed/assistant-evals/`. See the
[harness guide](../evals/assistant/harness/README.md) for negative controls, adapter
boundaries, limits and independent review. Do not equate automatic checks with the
three human-reviewed task criteria or with numerical PostGIS integration tests.

## Git workflow

Keep changes focused, run relevant checks, and review `git diff` before committing.
Never commit local data, credentials or files with local drive paths. The repository is
https://github.com/cat-grep/WisNuSite. GitHub is not a database backup. Keep upstream third-party
licenses.

Before changing repository visibility, inspect all branches/tags and GitHub-hosted artifacts; reviewing only the current checkout is
insufficient. Keep historical backup/development branches private and avoid `push --all`/`--mirror`.

## Known gaps

The API connects as the database owner and has no authentication, so it is for local use only;
public hosting needs a restricted database role, authentication and its own secret handling. There
is no CI yet, no redistributable sample dataset, and macOS and Linux have not been verified.
