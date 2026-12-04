# Pedagoclick frontend

Use the [project setup guide](../README.md) to configure Express and Vite. Run `npm run dev` from this folder for development. Run `npm run lint` and `npm run build` before handing off a change.

Route screens are in `src/pages/`. Shared interface components are in `src/components/`. Forms and views specific to students, grading, reports, and administration are in `src/features/`. Fetch requests use `src/lib/httpClient.js`, and React reads use `src/hooks/useApi.js`.

The browser characterization test uses mock API responses for the enrollment drawer, request cancellation, session expiry, and the report print view. It requires Playwright and a Chromium browser in the test environment. The app has no Playwright runtime dependency.

1. Build the client and start `npm run preview -- --host 127.0.0.1 --port 55537`.
2. Run `npm run test:browser`. Set `TEST_WEB_URL` if the preview uses a different URL. Set `PLAYWRIGHT_MODULE` or `BROWSER_EXECUTABLE` if Playwright or the browser is installed outside the client package.
3. Set `TEST_SCREENSHOTS_DIR` to an existing folder to collect the mobile and desktop drawer screenshots. Without it, the test uses a temporary directory.

See [Code standards](../CODE_STANDARDS.md) for formatting and folder conventions.
