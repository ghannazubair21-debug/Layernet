# Deploying the FYP-I prototype to Vercel (instructions only)

**Nothing has been deployed.** No Vercel project has been created or changed. This
guide is for a deployment you choose to make yourself. It must be a **separate**
Vercel project from the main LayerNet production app, with its own **separate**
demo database. It must never use the main project's database or secrets.

Both services below have free plans. Check the current plan limits before you start.

## Why a hosted database is needed

Locally the app uses embedded PostgreSQL (PGlite), which writes to the `.data/`
folder on disk. Vercel functions have no lasting disk, so a hosted deployment
needs a Postgres database. These steps use Neon. On Vercel the app reads only
`LAYERNET_DATABASE_URL` and **refuses the database owner login** (`neondb_owner`).

## 1. Create a new demo database (Neon)

1. Create a **new** Neon project, for example `layernet-fyp1-demo`. Do not reuse
   the main LayerNet database.
2. Copy its owner connection string. Put it in `layernet0.2_folder/.env.local`
   **on your own machine only**:

   ```
   DATABASE_URL=postgresql://neondb_owner:...@...neon.tech/neondb?sslmode=require
   ```

3. Create the tables:

   ```powershell
   npm run db:migrate
   ```

   This creates the tables, the append-only triggers and the role
   `layernet_fyp1_app`. It prints only the host name.

4. In the Neon SQL editor, create a restricted runtime login. Choose your own
   strong password; do not reuse one.

   ```sql
   CREATE ROLE layernet_fyp1_runtime LOGIN PASSWORD 'choose-a-long-random-password';
   GRANT layernet_fyp1_app TO layernet_fyp1_runtime;
   ```

   This login can read and insert records. It cannot alter or delete transaction
   history, drop tables or disable the triggers.

## 2. Create a separate Vercel project

In the Vercel dashboard choose **Add New → Project** and import
`ghannazubair21-debug/Layernet`. Then set:

| Setting | Value |
|---|---|
| Project name | e.g. `layernet-fyp1-demo` (not the existing LayerNet project) |
| Production branch | `fyp-40-percent-demo` (Settings → Git, after creation) |
| **Root Directory** | `layernet0.2_folder` |
| Framework preset | Next.js |
| Install command | `npm install` (default) |
| Build command | `npm run build` (default) |
| Node.js version | 22.x or newer |

Environment variables (Production and Preview):

| Name | Value |
|---|---|
| `LAYERNET_PSEUDONYM_KEY` | A **new** random string of at least 32 characters (for example, run `npm run setup` in an empty copy and use the generated value). Do not reuse the main project's key |
| `LAYERNET_DATABASE_URL` | The **runtime** login from step 1.4: `postgresql://layernet_fyp1_runtime:...@...neon.tech/neondb?sslmode=require` |

Do **not** add `DATABASE_URL` (the owner login) to Vercel.

## 3. Check it

- Open `https://<your-deployment>/api/health`. It should report
  `"mode":"postgres","reachable":true`.
- Create an account, analyse a transaction, and check History.

Session cookies are marked `Secure` on Vercel automatically. Write requests are
accepted only from the deployment's own hostnames; add any custom domain to
`LAYERNET_ALLOWED_HOSTS`.

## Undo

Delete the separate Vercel project and the separate Neon project. Nothing in the
main LayerNet deployment is affected.
