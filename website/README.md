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

- The public portal uses the read-only Worker route `GET /records`. Homepage lists, search, and details come from our private Supabase mirror. Comment detail pages use a separate Supabase file index generated from the Mirrulations inventory. Links open the corresponding Mirrulations files. The Comments tab also searches the available extracted text from Mirrulations. Attachments without a usable extraction can still be opened. The agency directory is a local reference file. Official links open the original record or comment form.
- Search matches exact record IDs and all supplied words in indexed fields (titles, agency codes, organizations, docket RINs, and Federal Register numbers). For comments, the default query covers both the comment record and its attachment text. Set `scope=comments` to search the record alone or `scope=attachments` to search only attachment text. Matches are grouped by comment ID. A result with `attachmentMatch` contains at least one of the search words in an attachment. Comment bodies and docket abstracts load on detail pages. The interface exposes up to 20 pages of 25 matches. Document pages link to comments across their parent docket.
- The Capitol background is an AI-generated illustration. This project is independent of the U.S. government.

## Publishing the index

Run **Build mirror search index** after seeding the archive. It verifies the baseline chunks, sorts record metadata by Eastern date, and writes compressed blocks and inverted lists under `mirrulations-history/search/`. The index stores short posting lists as row numbers and frequent terms as bitmaps. The Worker uses byte ranges to read the selected blocks. Each collection manifest is published after its blocks are uploaded.

The scheduled **Mirrulations Sync** job indexes incremental files every 12 hours. It combines the newest revision of each changed ID with a list of superseded baseline rows. An unchanged collection reuses its previous overlay. Rebuilds can reuse completed baseline indexes. To change the binary layout, bump the version in `src/jobs/search_index.py` and update the Worker reader.

Set `SUPABASE_URL` and `INDEX_STORAGE_KEY` as Worker secrets. The deployment uses the repository's Supabase service key for authenticated private object reads. Keep it out of client builds. Search does not require a Regulations.gov key.

GitHub Actions runs the Cloudflare deployment on changes under `website/` on main. Deep links use Cloudflare Pages SPA routing.

## Reading a match

A result can request up to three short excerpts via `GET /records?type=comments&id=…&preview=1&q=…`. Full-text search uses the private index. For a PDF preview only, the Worker fetches up to 768 KiB per file from the public Mirrulations text mirror for the first ten PDFs. It never forwards the query, cookies or Supabase credentials. Page hints use PDFMiner form feeds when present. An unavailable excerpt does not mean a record failed to match.

Notes live in the browser with saved records. CSV export includes user notes, record metadata, and original source links. Neither notes nor export contents are sent to the Worker.
