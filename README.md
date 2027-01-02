# Comuniway

**Comuniway** is a full-stack platform for forums and online communities. It includes built-in analytics for tracking visits and user activity.

[Comuniway](https://comuniway.com) · [Contact us on Telegram](https://t.me/Mohatma)

> **Status** — Comuniway is under active development. The features below are available today. The final section outlines planned changes to the data model.

You can read and study the source code. Under the [Comuniway Read-Only License](LICENSE), you need written permission from the copyright holders to run, modify, or distribute the code. Material previously released under the [MIT License](LICENSE-MIT) remains subject to its terms.

---

## Features

- Account registration, sign-in, sign-out, and server-side sessions
- User and profile management
- Forum topics, posts, and tags
- Markdown rendering with syntax highlighting and HTML sanitization
- Media uploads with SHA-256 deduplication
- Batch collection of visit and user activity metrics
- A shared, type-safe API contract for the frontend and backend
- Integration and end-to-end API tests with an isolated PostgreSQL instance
- Automated checks, builds, and production deployments

---

## Architecture

```mermaid
flowchart TD
  Contract[OpenAPI 3.1.2]

  subgraph Frontend
    Next[Next.js App Router]
    Query[TanStack Query]
    ApiClient[Generated Fetch client]
  end

  subgraph Backend
    Ogen[ogen server]
    Service[Service layer]
    Repository[Repository + sqlc]
  end

  Database[(PostgreSQL)]

  Contract --> ApiClient
  Contract --> Ogen
  Next --> Query --> ApiClient
  ApiClient -->|REST + HttpOnly cookie| Ogen
  Ogen --> Service --> Repository --> Database
```

Comuniway is a modular monolith. The monorepo has three main directories.

```text
comuniway/
├── frontend/                 # Next.js application
├── backend/                  # Go API and business logic
└── config/                   # OpenAPI specification and configuration for development and deployment
```

### Contract-first API

The **OpenAPI 3.1.2** specification defines the API contract for both the frontend and backend.

```text
config/comuniway-api.yaml
```

| Component | Generator | Generated code |
| --- | --- | --- |
| Backend | `ogen` | HTTP server, routing, models, validation, and security handlers |
| Frontend | `@hey-api/openapi-ts` | Fetch client, TypeScript types, and TanStack Query integration |

To change the API, update the specification first and regenerate the code. Avoid editing generated files by hand.

---

## Technology stack

### Frontend

The frontend follows **Feature-Sliced Design**.

```text
app → widgets → features → entities → shared
```

`eslint-plugin-fsd-lint` enforces architectural boundaries. Imports across layers and slices go through public APIs. Business logic stays separate from the UI.

| Area | Technologies | Purpose |
| --- | --- | --- |
| Core | `Next.js 16.1.x`, `React 19`, `TypeScript 5` | App Router, component-based UI, and strict typing |
| Build | Static export (`output: 'export'`) | Generate static files in `frontend/out/` |
| Server state | `TanStack Query v5` | Fetch, cache, and synchronize server data |
| Client state | `Zustand`, `Immer` | Manage session and local UI state |
| API | `@hey-api/openapi-ts`, Fetch API | Generate a type-safe client that uses Fetch directly |
| Forms | `react-hook-form`, `Zod v4` | Manage forms and validate user input |
| Styling | `Tailwind CSS v4`, `PostCSS` | Apply utility classes and a custom theme |
| Content | `markdown-it`, `highlight.js`, `isomorphic-dompurify` | Render Markdown, highlight code, and sanitize HTML to prevent XSS |
| Mock API | `MSW 2.x` | Develop the frontend independently of the backend |
| Code quality | `ESLint 9`, `Prettier`, `Stylelint`, `Husky` | Run static checks and pre-commit hooks |

> Zod handles form-specific validation. The OpenAPI generator supplies request and response types, so there is no need to define them twice.

### Backend

The backend uses Go’s standard library for HTTP, without frameworks such as Gin, Echo, or Fiber. Each request passes through the following layers.

```text
HTTP → Handler → Service → Repository → PostgreSQL
```

| Area | Technologies | Purpose |
| --- | --- | --- |
| Core | `Go 1.27`, `net/http` | Serve HTTP requests and manage the application lifecycle |
| API | `ogen` | Generate the server, models, validation logic, and security handlers |
| Database | `PostgreSQL 18`, `pgx/v5`, `sqlc` | Run type-safe SQL queries and pool connections |
| Migrations | `golang-migrate` | Run migrations through a separate Go application that shares the API’s TOML configuration |
| Configuration | TOML, CLI flags, environment variables | Resolve settings in order of precedence (CLI → environment → TOML) |
| Security | `Argon2id`, HttpOnly cookies | Hash passwords and manage UUID-based server-side sessions without JWTs |
| Media | SHA-256 file storage | Deduplicate uploaded files |
| Automation | `just` | Build, test, lint, and generate code |
| Testing | `testcontainers-go`, `httpexpect`, `testify` | Run integration and end-to-end API tests |

#### Backend directory structure

```text
backend/
├── cmd/
│   ├── comuniway/           # API entry point
│   └── migrate/              # Migration runner
└── internal/
    ├── handler/              # HTTP adapters and ogen handlers
    ├── service/              # Business logic
    ├── repository/           # sqlc queries and pgx
    ├── apperror/             # Typed domain errors
    ├── lib/                  # Configuration and shared utilities
    └── tests/e2e/            # End-to-end API tests
```

---

## Local development

### Prerequisites

- Node.js 22
- Go 1.27
- PostgreSQL 18
- Docker for the development environment and Testcontainers
- `just`
- `sqlc`

### 1. Configure the backend

The backend reads settings in descending order of precedence.

```text
CLI flags > environment variables > TOML file
```

Run the following command from the repository root to see the available options.

```bash
cd backend
go run ./cmd/comuniway --help
```

Before starting the API, configure the PostgreSQL connection, HTTP server address, allowed CORS origin, cookie settings, and media storage.

### 2. Apply migrations and start the API

From the repository root, run the following commands.

```bash
cd backend
go mod download
go run ./cmd/migrate
go run ./cmd/comuniway
```

To list available automation tasks, run this command in `backend/`.

```bash
just --list
```

### 3. Start the frontend

Open a second terminal at the repository root.

```bash
cd frontend
npm ci
npm run dev
```

### 4. Build the frontend for production

Run the build from the repository root.

```bash
cd frontend
npm run build
```

Next.js writes the static export to `frontend/out/`.

---

## Code generation

Whenever you change `config/comuniway-api.yaml`, follow these steps.

1. Validate the OpenAPI schema.
2. Regenerate the backend code with `ogen`.
3. Regenerate the frontend API client.
4. Format the code, check types, and run the tests.
5. Include the specification and generated code changes in the same pull request.

After changing SQL queries or the database schema, regenerate the Go code with `sqlc`.

```bash
cd backend
sqlc generate
```

See `backend/justfile` and `frontend/package.json` for the full list of project commands.

---

## Testing

### Backend

```bash
cd backend
go test ./...
```

The end-to-end tests in `backend/internal/tests/e2e/` require a running Docker daemon. Testcontainers starts an isolated PostgreSQL instance, and `httpexpect` checks the HTTP API.

### Frontend

```bash
cd frontend
npm run lint
npm run build
```

In development, MSW mocks API requests so you can work on the UI while the backend is offline. Before each commit, Husky and lint-staged run checks on staged files.

---

## CI/CD and production

```mermaid
flowchart LR
  Commit[Push / Pull Request]
  CI[GitHub Actions]
  Checks[Lint + Build + Tests]
  Security[CodeQL]
  Deploy[Tar + SSH deploy]

  Commit --> CI --> Checks --> Security --> Deploy
```

GitHub Actions uses Node.js 22 and Go 1.26 to build the frontend and backend, run checks, and analyze the code with CodeQL.

Production runs on **Ubuntu 26.04 LTS** without Docker.

- Nginx serves the static frontend from `frontend/out/` and proxies `/api/*` requests to the Go API.
- systemd manages the backend process.
- The deployment script applies migrations before starting the new version.
- On `SIGINT` or `SIGTERM`, the backend initiates a graceful shutdown with a 10-second timeout.

CI builds the Go binary, so the production server does not need the Go toolchain.

---

## Data model

| Tables | Purpose |
| --- | --- |
| `users`, `auth_passwords`, `sessions` | User accounts and authentication |
| `posts`, `comments`, `post_tags` | Forum content |
| `analytics_visit_batches` | Aggregated visit metrics |

### Planned changes

Plans for communities include separate entities for privacy settings, community rules, and member roles. The team is also considering SQL queries with `WITH RECURSIVE` to retrieve deeply nested comment threads efficiently.
