# OpenRegulations.ai

An independent browser for federal rulemaking records. The homepage links to dockets, documents, comments, the agency directory, and upcoming deadlines. Comment submission happens on Regulations.gov. Saved records stay in the current browser.

## Development

```sh
npm ci
npm run dev
node --test worker/records.test.js
npm run build
```

The frontend defaults to the production read-only Worker. Set `VITE_WORKER_URL` to select a local Worker during development. Never put API keys in client environment variables.

## Sources and limits

- The Worker uses the Regulations.gov v4 API for search and individual records. The server-side secret is `REGULATIONS_API_KEY`. It caches successful responses and only returns selected public fields. Search shows the first 20 pages of 25 results. Refine by agency, type, or date for large sets.
- Docket metadata can fall back to Supabase. The private historical Parquet archive is never served directly to browsers.
- The agency directory comes from the v4 agencies endpoint. The initial featured proposals come from high-comment dockets in the December 2026 mirror. Expired dates drop out. When the shortlist runs low the page switches to current proposals. Closing soon and Newest query the Worker directly.
- The Capitol background is an AI-generated illustration. This project is independent of the U.S. government.

GitHub Actions runs the Cloudflare deployment on changes under `website/` on main. Deep links use Cloudflare Pages SPA routing.
