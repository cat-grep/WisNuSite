# WisNuSite — AI-assisted nuclear siting screening for Wisconsin

Nuclear energy siting studies integrate numerous geospatial datasets, yet static screening maps make it difficult to explore how analytical assumptions influence spatial outcomes. WisNuSite is an interactive web GIS developed to make the screening model itself, rather than simply the resulting map, the object of exploration. The system integrates 55 geospatial datasets within a reproducible statewide screening framework using a 100-meter analysis grid. Users can explore source data, prepare spatial layers, define exclusion criteria, perform weighted overlays, inspect individual cell contributions, and compare alternative scenarios with documented inputs and data lineage. An optional conversational AI assistant translates natural-language requests into user-approved actions using the same analytical services as the manual interface. Built with PostGIS, FastAPI and a browser-based mapping interface, WisNuSite supports accessible, transparent and reproducible spatial screening while facilitating exploratory analysis rather than definitive site recommendations or regulatory determinations.

**Technologies:** HTML/CSS/JavaScript, nginx, Python/FastAPI, PostgreSQL/PostGIS, GDAL/NumPy,
LiteLLM, Geoapify, Docker Compose, pytest/Playwright.

## What it does

- **Map and catalog.** Browse the imported datasets and prepared layers, switch them on and off,
  style them, and read each layer's source, publisher, preprocessing and limitations.
- **Study area.** Analyze the whole state, or counties and municipalities chosen by name.
- **Preparation tools.** Threshold, Buffer, Rasterize and Polygon to point run as background jobs and
  add new layers named after their steps; identical earlier results are reused.
- **Overlay.** Exclude layers and weighted Add layers on the EPSG:3071, 100 m grid (about 14.5
  million cells statewide); click any cell to see why it scored as it did.
- **Scenarios and runs.** Save versions of a scenario, keep a history of runs, and export a run's
  GeoTIFF, summary CSV and results by county or municipality.
- **Compare.** Put two runs side by side or as a difference map, with a summary of what changed,
  where and why, and a printable comparison report.
- **AI assistant (optional).** Finds, adds and prepares layers, sets the study area, runs overlays
  and explains results through the same server operations as the interface.

## Data

**The datasets are not included in this repository.** WisNuSite was developed with 55 Wisconsin
datasets from public agencies (HIFLD, USGS, USDA, EPA, FEMA, U.S. Census, Wisconsin DNR, DATCP,
WisDOT and others), plus third-party sources including TomTom, Protected Planet, LandScan and
HydroLAKES. Their rights differ: public access is not blanket permission to redistribute data.
See [Dataset rights](docs/DATA_RIGHTS.md) and the [per-dataset review register](config/data_license_review.csv).
Each dataset remains under its publisher's terms. The import inventory has 56 rows; the documented
research catalog has 55 layers. Neither is a redistributable data package.

A separate **reviewed public-data package** now has a conservative policy covering every actual
source layer. The v3 candidate follows the owner's explicit decisions: 46 source layers and
three reference boundary datasets are selected; nine sources and municipal boundaries are omitted.
One additional inventory include has no distinct database layer. For 42 selected sources, publisher
license evidence remains unrecorded; owner selection is recorded separately from license clearance.
See [Public data installation](docs/PUBLIC_DATA.md) for
the exact scope, attribution and omissions; a local candidate exists, but release assets have
not been published by this change. The code's MIT license does not replace these data terms.
TIGER/Line® is a registered trademark of the U.S. Census Bureau; its boundaries are statistical,
not legal land descriptions. Census data are attributed to the U.S. Census Bureau.

- [config/DataDictionary_Import.csv](config/DataDictionary_Import.csv) lists the datasets used, their
  publishers, source links and the file names the importer expects.
- [config/catalog/layer_metadata.csv](config/catalog/layer_metadata.csv) holds the documentation shown
  in each layer's Information card.
- To use your own data, put the files in `data/`, describe them in a dictionary CSV (template:
  [CSV template in the import guide](docs/DATA_IMPORT.md#importing-your-own-datasets)) and run the importer;
  see [Data import](docs/DATA_IMPORT.md).

## Quick start

For the reviewed data package, follow [the public installation guide](docs/PUBLIC_DATA.md#user-installation).
Its isolated `compose.public.yaml` uses a separate database and **http://localhost:8088**. Once
code and the matching data package are downloaded and `.env` is configured, restore/start with:

```sh
docker compose -p wisnusite-public -f compose.public.yaml run --build --rm data python /release/public_data.py verify
docker compose -p wisnusite-public -f compose.public.yaml run --rm data python /release/public_data.py restore
docker compose -p wisnusite-public -f compose.public.yaml up -d --build --wait api frontend
```

The package is optional: the workflow below imports separately acquired research inputs.

Requirements: Docker Desktop (Windows or macOS) or Docker Engine with the Compose plugin (Linux).
The database image is amd64; Apple Silicon runs it under emulation, which is slower.

1. Copy the configuration template and set `POSTGRES_PASSWORD` to a long random value of letters
   and digits. Change `POSTGRES_PORT`, `API_PORT` or `FRONTEND_PORT` if the defaults are taken.

   ```sh
   cp .env.example .env            # PowerShell: Copy-Item .env.example .env
   ```

2. Start the database, API and interface:

   ```sh
   docker compose up -d --build --wait
   ```

3. Import administrative boundaries and your datasets
   ([Data import](docs/DATA_IMPORT.md)):

   ```sh
   docker compose --profile tools run --rm gis python3 /scripts/import_all.py --check
   docker compose --profile tools run --rm gis python3 /scripts/import_all.py --load
   docker compose up -d --force-recreate api
   ```

4. Open http://localhost:8080. API documentation is at http://localhost:8000/docs, and
   http://localhost:8000/health checks the database.

`docker compose down` stops the services and keeps the database volume; `docker compose down -v`
deletes it. Without an AI key the application runs fully manually.

### Optional services

- **Address search.** Create a free key at https://myprojects.geoapify.com/, add
  `GEOAPIFY_API_KEY=...` to `.env` and restart the API. Search text is sent to Geoapify; the key
  stays on the server.
- **AI assistant.** Copy `.env.ai.example` to `.env.ai`, add your own provider key and start the
  LiteLLM gateway; see [Model setup](docs/AI_MODEL_SETUP.md).
- **Imagery.** USGS Imagery Only tiles can be shown under the map (Reference → Imagery); no key is
  needed.

Never commit `.env` or `.env.ai`; both are ignored by Git. This Compose setup is for local use:
the API has no authentication and uses the database owner. A public repository does not make the
application ready for public hosting.

## Architecture

![WisNuSite system architecture](docs/SystemArchitecture.png)

| Component | Implementation |
| --- | --- |
| Frontend | HTML/CSS/JavaScript with an SVG map, served by nginx; Lucide icons bundled locally |
| Map images | Rendered by the backend per view in Web Mercator (EPSG:3857) |
| Backend | FastAPI with GDAL and NumPy: catalog, preparation jobs, overlay, rendering, cell queries, exports, comparison and the assistant controller |
| Storage | PostgreSQL 17 with PostGIS 3.5 and PostGIS Raster (in-database 256 × 256 tiles) |
| Analysis | EPSG:3071 (Wisconsin Transverse Mercator), shared 100 m reference grid |
| AI | Optional LiteLLM gateway to OpenAI, Anthropic Claude or Google Gemini models |
| Deployment | Docker Compose, local; tested on Windows 11 amd64 |

The maintained diagram is [docs/SystemArchitecture.png](docs/SystemArchitecture.png).
It shows the research import workflow and optional external services; the isolated public-data
installation uses the selected package and leaves AI and address-search services unconfigured.

## Documentation

| Document | Contents |
| --- | --- |
| [Frontend](frontend/README.md) | Map, layers, preparation, scenarios, runs and comparison in the interface |
| [Backend](docs/BACKEND.md) | API, storage, preparation tools, overlay rules, known data issues and tests |
| [Data import](docs/DATA_IMPORT.md) | Batch import, validation, boundaries and source exceptions |
| [Data layers](data/README.md) | What goes in `data/` and what to record for each dataset |
| [Dataset rights](docs/DATA_RIGHTS.md) | Source-specific licensing evidence, unresolved permissions and derived-data handling |
| [Public data installation](docs/PUBLIC_DATA.md) | Approved data package, Docker installation, first analysis, export/restore and omissions |
| [Development](docs/DEVELOPMENT.md) | Developer setup, tests, backup and restore, maintenance |
| [Feature specification](docs/SYSTEM_FEATURES.md) | Interface, shared UI and AI operations, analysis model and rules |
| [Comparing runs](docs/COMPARE_DESIGN.md) | Comparison engine, assistant on the Compare page, comparison report |
| [Model setup](docs/AI_MODEL_SETUP.md) | Optional LiteLLM gateway, credentials, request limits and model choice |
| [AI development and evaluation](docs/AI_EVALUATION_PLAN.md) | Evaluation design, scoring and acceptance |
| [AI evaluation cases](docs/AI_EVALUATION_CASES.md) | The 50-case evaluation bank; sources under `evals/assistant/` |
| [AI experiment record](docs/AI_EXPERIMENTS.md) | Evaluation rounds, results and scoring corrections |

## License

The code and documentation are released under the [MIT License](LICENSE). Lucide icons keep their
own license ([frontend/vendor/lucide/LICENSE](frontend/vendor/lucide/LICENSE)). The license does not
cover any dataset: each is subject to its publisher's terms.
