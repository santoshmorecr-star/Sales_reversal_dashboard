# Sales reversal dashboard (Next.js)

Runs on your own machine (`npm run dev` / `npm start`) or on Vercel (see **Deploy on Vercel** below).

## Run
```bash
cp .env.example .env.local     # then fill it in
npm install
npm run dev                    # http://localhost:3100
# production: npm run build && npm start
```

## First-time setup (3 steps)
1. Leave `CR_IND_TOKEN` / `CR_GLB_TOKEN` empty (browser login). Set `APP_URL` to the address you use
   to open the dashboard. Open the dashboard and click **Sign in to CR_IND** and **Sign in to CR_GLB**,
   log in with your admin account on each panel, and you land back on the dashboard.
   Tokens are saved in `.oauth/` (refreshed automatically). If a login expires, the Sign in button returns.
2. The dashboard tries to find the transactions tool and fill the dates itself. If it can't, the panel's
   notice lists the tool names: put the right one in `REVERSAL_TOOL` (and `REVERSAL_ARGS` if needed).
3. Restart, open the dashboard, tick "Show raw MCP responses" if rows look wrong.

If the script returned 0 rows while Claude/ChatGPT get data, compare the arguments here with what
they send: date format, timezone and the filter/type name are the usual causes.

## If a panel shows nothing but you expect reversals
Open **Advanced** at the bottom. It lists what the panel did send (click the right name to use it), lets you change the
reversal wording, pick the tool for each panel, and show the raw panel responses. Choices are saved in `.oauth/settings.json`.

## Reversed order types (Registration / Renewal / Transfer / SSL)
Each reversal is labelled by what was reversed, read from the panel's description, e.g. "(Registration of example.com for 1 years)":
- **Transfer**: "Transfer of … along with 1 Year Renewal"
- **Renewal**: "Renewal of …"
- **Registration**: "Registration of …"
- **SSL**: any SSL product (Commercial, PositiveSSL, Wildcard …), new or renewed, e.g. "Registration of Commercial SSL for 1 year against …"
- **Other** appears only if a description matches none of these.
The **Reversed order** buttons show the counts for the chosen period and filter both panels; each panel also shows its own breakdown
(click one to filter). The Type column and the CSV include the label. Domain names are ignored when classifying, so a domain such as
`myssl.com` is not mistaken for an SSL order. The rules are in `lib/category.ts`.

## Live updates
The dashboard refreshes itself every 30 seconds (the "Live" light is green), so new reversals appear on their
own, highlighted as **New** for 20 seconds. It also catches up the moment you return to the tab. Switch it off
with the **Live updates** checkbox. A period you picked yourself is fixed and does not refresh.

## Periods: 3, 6, 12, 24 hours and 7 days
The panel lists each reversal with its **date**, so the dashboard asks the panel itself for the days:
- **7 days** uses the panel's own `previous_7_days` plus `today`. The panel decides which dates those are, and the dates it used are
  printed under each panel's name (with a count for every date), so the numbers can be checked against any other report.
- **3, 6, 12 and 24 hours** use `today` and `yesterday`, then keep reversals whose time is within the period. The **Time** column shows:
  1. the panel's own time, when its single-transaction lookup (`admin_get_transaction`) includes one for the newest reversals;
  2. otherwise the moment this dashboard first **noticed** the reversal, marked with `*`. The server checks both panels every minute
     while it is running, even with no browser open;
  3. otherwise "no time". Those are hidden from the hour views; click **Show the N with no time** to include them.
- To see whether your panel gives a time, tick **Show raw panel responses** under **Advanced**: it prints the latest single-transaction lookup.
  If its time looks shifted by hours, set `CR_IND_TZ` / `CR_GLB_TZ` (the zone the panel uses) in `.env.local`.

## Live updates
The dashboard refreshes itself every 30 seconds (the "Live" light is green), so new reversals appear on their
own, highlighted as **New** for 20 seconds. It also catches up the moment you return to the tab. Switch it off
with the **Live updates** checkbox. A period you picked yourself is fixed and does not refresh.

## Periods: 3, 6, 12, 24 hours and 7 days
The panel records only the **date** of each reversal, never the time of day, so a time can't be read from it.
- **7 days** lists every reversal dated in the last 7 days (exact).
- **3, 6, 12 and 24 hours** place each reversal by the moment this dashboard first **noticed** it. The server checks both
  panels every minute while it is running (even with no browser open) and records that time, shown in the **Noticed** column.
- Reversals that were already there when the dashboard first started have no time. They are hidden in the hour views;
  click **Show the N with no time** to see them (marked "no time").
Leave the dashboard running (for example on your always-on machine) and the hour views stay accurate to about a minute.

## Live updates
The page refreshes itself every 30 seconds (every minute for 7 days) and highlights new rows as **New** for 20 seconds.
Switch it off with **Live updates**.

## If something looks wrong
Tick **Show raw MCP responses** at the bottom of the dashboard. For each panel it shows the tool used,
the arguments sent, the fields in each row, the raw response and the tool's input schema. Every panel also
gets a line under the totals saying how many transactions were read and how many were reversals.

## Time zone
`CR_IND_TZ`, `CR_GLB_TZ` and `DISPLAY_TZ` (all +05:30 by default) decide which calendar day counts as "today" and how
Detected times are shown.


## Notes
- Credentials stay on the server (API routes); the browser only gets the result rows.
- The dashboard has its own login page. The password is `DASHBOARD_PASSWORD` (default `CR-Support`).
- Results are cached for 60 seconds per range/panel; "Refresh" bypasses the cache.
- `.oauth/` holds the saved logins: keep it private and out of git. Delete a file in it to sign that panel out.
- Sign-in works on the machine/address in `APP_URL`. Moving the dashboard to another machine means signing in again there.


## Deploy on Vercel
Vercel has no permanent disk and no always-running process, so this project stores its data in a small Redis database
and uses a one-minute "check" URL instead of a background timer. Everything else is the same.

1. **Put the project on GitHub.** Unzip it, then `git init`, commit and push to a new private repository.
   (`.gitignore` already keeps `node_modules`, `.env.local` and `.oauth/` out.)
2. **Import it in Vercel:** Add New, Project, pick the repository. Framework is detected as Next.js. Do not deploy yet.
3. **Add storage:** in the project open **Storage**, choose **Upstash Redis** from the marketplace (the free plan is fine to start),
   create it and **connect it to this project** for Production. Vercel adds the connection variables for you (even under a custom prefix such as `STORAGE_`, which the app finds on its own).
4. **Add environment variables** (Settings, Environment Variables):
   - `DASHBOARD_PASSWORD`: the dashboard login. The default is `CR-Support`, which is easy to guess; the site is on the public internet and shows
     financial data, so use a long, private password.
   - `CRON_SECRET`: a long random string (for example 32 random characters).
   - `APP_URL`: only if you use your own domain, e.g. `https://reversals.yourcompany.com`. Otherwise Vercel's production address is used.
   - Leave `CR_IND_TOKEN` and `CR_GLB_TOKEN` empty (you sign in with the browser login). Change `CR_IND_TZ`, `CR_GLB_TZ`, `DISPLAY_TZ` only if needed.
5. **Deploy.** Open the site, log in with the dashboard password, and press **Sign in to CR_IND** and **Sign in to CR_GLB**.
   Log in with your admin account on each panel's page; you land back on the dashboard. The panel logins are saved in Redis and refresh themselves.
6. **Turn on the one-minute check** so "Noticed" times are recorded even when nobody has the page open:
   - *Free:* create a job on a pinger such as cron-job.org that opens `https://YOUR-SITE/api/cron?secret=YOUR_CRON_SECRET` every minute.
   - *Vercel Pro:* add a `vercel.json` containing `{ "crons": [{ "path": "/api/cron", "schedule": "* * * * *" }] }` and redeploy.
     Vercel then calls it for you and sends the secret automatically. (Vercel's free Hobby plan only allows daily cron jobs, so do not add this file on Hobby: the deploy would be rejected.)

Good to know
- The panel sign-in returns to one fixed address. If you change the domain, set `APP_URL` and press the sign-in buttons again.
- Pages and API calls are limited to 60 seconds on Vercel (already set). A 7-day Global view reads about 8 pages from the panel and finishes well inside that.
- Vercel's free Hobby plan is meant for personal, non-commercial use. For a company tool, check whether you need the Pro plan.
- Each refresh uses a few Redis commands. A tab left open all day plus the one-minute check adds up over a month, so watch the Upstash usage page
  and upgrade the database plan if you reach the free limit.
- To sign a panel out, delete its entry (`crd:CR_IND` or `crd:CR_GLB`) in the Upstash data browser, or use the Sign in button again.


## Making changes after it is live
Vercel redeploys automatically whenever you push to GitHub.
1. Work in the project folder: `npm install` once, then `npm run dev` and open http://localhost:3100 (uses `.env.local`).
2. Make a branch: `git checkout -b my-change`, edit, then `git add . && git commit -m "What I changed"` and `git push -u origin my-change`.
3. Vercel builds a **Preview** address for the branch (see the Deployments tab, or the pull request on GitHub). Try it there; production is untouched.
4. Happy? Merge the branch into `main` (pull request, then Merge). Vercel deploys it to the live address in about a minute.
5. Something wrong? Vercel, Deployments, open the last good deployment, **Instant Rollback** (or Promote to Production).
Environment variable changes need a redeploy (Deployments, three dots, Redeploy).
