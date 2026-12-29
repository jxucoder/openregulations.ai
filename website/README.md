# OpenRegulations.ai

An independent browser for federal rulemaking records. The homepage links to dockets, documents, comments, the agency directory, and upcoming deadlines. Comment submission happens on Regulations.gov. Guests save records in this browser. Signed-in readers sync bookmarks, notes, comment order, grouping, trending sort and column widths across devices.

## Development

```sh
npm ci
npm run dev
node --test worker/records.test.js
npm run build
```

The frontend defaults to the production read-only Worker. Set `VITE_WORKER_URL` to select a local Worker during development. Only the Supabase publishable key belongs in the frontend. Keep service keys and OAuth secrets out of the build.

## Optional sign-in

Use Node 22 or later. Production uses `VITE_ENABLE_SIGN_IN=auto` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`. The sign-in control appears when the Supabase provider settings report that Google is enabled. Google sign-in uses PKCE. Email codes are separately opt-in with `VITE_ENABLE_EMAIL_SIGN_IN=true`. For local development put the project URL and publishable key in `website/.env.local`. Cloudflare CI uses the GitHub secrets `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`.

Before enabling sign-in on the hosted project, complete these steps.

1. Apply [the saved records migration](../supabase/migrations/20261229000000_saved_records.sql). The owner policy restricts each account to its own records. Guest records stay separate on shared devices.
2. Set the Supabase Site URL to `https://openregulations.ai` and allow `https://openregulations.ai/auth/callback`. Allow `http://localhost:3000/auth/callback` for local tests.
3. Only for optional email sign-in, enable signups, email confirmations and the email provider. Use [the code template](../supabase/templates/code.html) for both **Confirm signup** and **Magic link or OTP**. Configure production SMTP for delivery to public users. See [Supabase email OTP](https://supabase.com/docs/guides/auth/auth-email-passwordless).
4. Create a Google web client. Use the site origin as an authorized JavaScript origin and the callback URL shown by Supabase as the authorized redirect URI. Enter the client ID and secret in the [Supabase Google provider](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) and enable it.
5. Check the hosted configuration with the Check hosted account configuration workflow. Verify Google sign-in with a new and a returning account. The only onboarding prompt asks “How can OpenRegulations.ai help you?” The answer lives in editable user metadata under `site_purpose`. Skipping saves an empty string. Never use this field for authorization.

Run `npm run test:auth` with Chrome installed for the isolated browser test. It starts Vite with mock credentials and intercepts Supabase calls. It sends no email.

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

Reading preferences live in editable profile metadata under openregs_reading, openregs_trending and openregs_columns. Never use these for authorization. The client refreshes on sign-in, focus and every minute when visible, pausing during edits. Guest notes stay in the browser. Account notes go directly to Supabase. CSV export includes user notes, record metadata, and original source links. Neither notes nor export contents are sent to the Worker.

## Privacy removal requests

Before opening the site, confirm that support@openregulations.ai receives mail and is monitored. The public /removal page prepares a draft locally with the record ID and location. Visitors send it through their own email provider. Run `node tests/removal.mjs` with Chrome installed to test the form without sending mail.

Review requests privately. For approved changes, check the record, attachment excerpts, search index, cached results and published analysis. Verify that subsequent syncs do not restore the information. The form itself does not remove content or change Regulations.gov.
