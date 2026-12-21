# Art Fold

**Art Fold** is a small web app to discover open-access and public-domain museum art, browse works from museum APIs, and curate a **six-work digital exhibition** with a shareable public URL.

Live site: [https://www.artfold.xyz](https://www.artfold.xyz)

The npm package name is **`art-fold`**; your local clone folder can be named however you like.

## Stack

- [Next.js](https://nextjs.org/) 15 (App Router), React 19, TypeScript
- [Prisma](https://www.prisma.io/) + PostgreSQL
- [Tailwind CSS](https://tailwindcss.com/)
- [Vercel](https://vercel.com/) for hosting; [`vercel.json`](vercel.json) uses `npm run build:vercel` (which applies production migrations before the app build)

## Repository layout

```
app/           Next.js routes, API handlers, layouts
components/    UI
lib/           App logic and lib/art-sources/ museum API clients
prisma/        schema.prisma and migrations
public/        Static assets; see note on llms.txt below
scripts/       CLI tools for the art pool (see scripts/README.md)
```

## Quick start

Prerequisites: **Node.js 20.9+** and **PostgreSQL** (hosted, e.g. [Neon](https://neon.tech), or local via Docker below).

```bash
cd /path/to/your-clone
cp .env.example .env
# Edit .env: set DATABASE_URL to your Postgres connection string

npm install
npx prisma migrate deploy
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Environment

Copy [.env.example](.env.example) to `.env` and set at least:

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | Postgres connection string (required) |
| `NEXT_PUBLIC_APP_URL` | Public site URL for Open Graph / canonical links in production (optional locally) |
| `HARVARD_ART_API_KEY` | Optional; includes Harvard Art Museums in the random card mix ([API info](https://harvardartmuseums.org/collections/api)) |

Other optional keys and pool-tuning variables are documented in `.env.example`.

**Approximate pool sizes** (sanity-check museum coverage):

```bash
npm run art-pools
```

Set `HARVARD_ART_API_KEY` in the environment if you want Harvard included in that output.

## Deploy (Vercel)

1. Import this repo in Vercel and set **Environment variables** (at minimum `DATABASE_URL`, and `NEXT_PUBLIC_APP_URL` to your live URL once you know it).
2. **Schema migrations** run as part of the production Vercel build. Configure `DATABASE_URL` for the intended production database with permissions to apply migrations. A migration or production sitemap query failure stops the build before release. Preview builds leave the database schema alone. Apply pending migrations to a separate preview database if the preview needs them:

   ```bash
   DATABASE_URL="postgresql://…preview…" npx prisma migrate deploy
   ```

3. After the first deploy, set `NEXT_PUBLIC_APP_URL` to the deployed URL (including `https://`) and redeploy so share previews use the correct domain.

Optional: add `HARVARD_ART_API_KEY` in Vercel if you use Harvard in production. Never commit real secrets to git.

## Database with Docker (optional)

If you use [Docker](https://www.docker.com/products/docker-desktop/):

```bash
docker compose up -d
```

Set `DATABASE_URL` in `.env` to match [`.env.example`](.env.example) (local `postgres` / `digital_exhibit`), then `npx prisma migrate deploy` and `npm run dev`.

## Art pool (optional)

The random deck and exhibits use `ArtPoolEntry` rows filled from museum APIs. npm scripts are prefixed with `art-pool:`; entry point is typically `npm run art-pool:build`. See [scripts/README.md](scripts/README.md) and [.env.example](.env.example).

## Moderation and abuse limits

Exhibit names, descriptions and curator names are public, so publishing rejects text containing links (`lib/exhibit-text.ts`). To review and take down exhibits against the production database:

```bash
npm run exhibits:recent                # newest 20 exhibits with their text (--limit N for more)
npm run exhibit:hide -- <id or /e/ URL>
npm run exhibit:unhide -- <id or /e/ URL>
```

Hiding removes an exhibit from the home page and All Exhibits immediately and makes its URL return 404; the static sitemap drops it on the next deploy. Nothing is deleted.

The card deck and publishing are rate-limited per client address (`lib/rate-limit.ts`; counters in the `RateLimitBucket` table, addresses stored only as keyed hashes): 200 deck requests a minute and 6,000 an hour, 40 publishes per 10 minutes and 150 a day. These are sized for a whole classroom sharing one address. Over the limit the API answers 429 with `Retry-After`. If the counter query fails, or a request carries no client address, it is allowed rather than blocked.

## Architecture (high level)

```mermaid
flowchart LR
  browser[Browser]
  next[Next_app]
  api[API_routes]
  prisma[Prisma]
  db[(PostgreSQL)]
  scripts[CLI_scripts]
  browser --> next
  next --> api
  api --> prisma
  prisma --> db
  scripts --> prisma
```

## Other files

| File | Purpose |
|------|---------|
| [public/llms.txt](public/llms.txt) | Short site summary and URLs for LLM crawlers (common convention; not required to run the app) |

## Contributing

This is a personal project; contributions are not expected. See [CONTRIBUTING.md](CONTRIBUTING.md).
