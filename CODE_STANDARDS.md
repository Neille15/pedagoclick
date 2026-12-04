# Pedagoclick code standards

## Naming and formatting

- Use camelCase for local variables, parameters, functions, and utilities. Use a verb and resource for actions, such as `loadRosterOptions`. Prefer `is`, `has`, or `can` for boolean names when they clarify the condition.
- Use PascalCase for React components and their files. Use the `use` prefix for React hooks. Use lowercase or kebab-case for folders.
- Use UPPER_SNAKE_CASE for fixed policy values, such as `MAX_YEAR_END_BATCH`. Keep ordinary `const` variables in camelCase.
- Use singular resource names and responsibility suffixes for Express modules, such as `student.routes.js`, `student.controller.js`, and `studentYearEnd.service.js`. Keep database helpers named for the operations they perform.
- Use two spaces, double quotes, semicolons, and multiline trailing commas. The root Prettier configuration sets a 100-column target. Apply it to files being worked on and review the diff. Leave SQL literals readable and preserve their contents when moving code.
- Retain database names and public JSON keys. Map a field locally with destructuring, for example `const { section_id: sectionId } = enrollment;`. Preserve intentional differences between zero, an empty string, and a missing value.

## Where code belongs

| Location | Responsibility |
|---|---|
| `client/src/App.jsx` | Route declarations, session boundary, and page wiring |
| `client/src/pages/` | Route-level screens |
| `client/src/components/` | Layout, drawers, and controls used by multiple features |
| `client/src/features/` | Forms, views, and helpers belonging to one feature |
| `client/src/hooks/` and `client/src/lib/` | React state or effects in hooks, with transport and plain JavaScript helpers in lib |
| `client/src/index.css` | Shared typography, theme tokens, components, responsive rules, and print styles in cascade order |
| `server/src/routes/` and `server/src/middleware/` | Method, path, access checks, and shared request processing |
| `server/src/controllers/` | Validate input, coordinate a request, and produce its existing response |
| `server/src/services/` | Grading and multi-step academic operations |
| `server/src/db/` | PostgreSQL pool, schema capability checks, transactions, and focused queries |

## Development and review

- Keep SQL parameters bound. Keep related writes and audit records in the caller's transaction. Preserve lock order when moving database code.
- Keep legacy and corrected database branches covered. Compare response fields, status codes, ordering, and authorization before reusing a helper across them.
- Reuse `api` for HTTP writes and `useApi` for reads. Keep cancellation and session expiry in their shared modules. Preserve local loading, success, empty, and error states.
- Use comments to explain constraints and choices. Use JSDoc when callers need to know an argument shape, return value, or side effect that the signature does not communicate.
- Run the client and server lint scripts from the repository root. Server lint reuses the ESLint installation in `client/` and applies a Node-specific configuration. Use disposable PostgreSQL fixtures for tests that write.
- Update the [refactoring log](REFACTORING_LOG.md) with the change, the behavior at risk, and the check that verified it. Keep fixture secrets, student records, and database backups out of test output and commits.
