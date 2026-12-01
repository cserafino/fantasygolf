# Fantasy Golf League

A live fantasy golf site for a 12-team, 10-golfer, $5M-salary-cap league. It runs free on Netlify.

## What it does
- **Live**: league standings that update every minute during a tournament. Each team's prize money is projected from its golfers' current positions using the standard PGA Tour payout table, with ties split. Once ESPN posts official earnings, those replace the projections. The page also shows weekly League $ (+$6 down to −$6) and the full tournament leaderboard with who owns each golfer.
- **Standings**: season, Half 1 and Half 2 totals, plus a week-by-week grid.
- **My Team**: each guy signs in with a PIN, builds his 10-man roster under the cap, and makes up to 4 trades per half. Trades take effect at the next tournament, and he can undo his latest trade until then.
- **Commissioner** (link in the footer): add teams and PINs, generate salaries, set where Half 2 starts, choose which events count, and fix rosters or trades.

## Deploy (about 10 minutes)
Netlify's drag-and-drop upload can't run the server code this site needs, so deploy it through GitHub:

1. On GitHub, create a new repository (private is fine), for example `golf-league`. Choose **Add file → Upload files** and drag in everything from this folder: `public/`, `netlify/`, `lib/`, `package.json`, `netlify.toml` and `README.md`.
2. In Netlify, choose **Add new site → Import an existing project → GitHub** and pick the repo. Leave the build settings as they are, because `netlify.toml` handles them, and deploy.
3. In Netlify, go to **Site configuration → Environment variables → Add variable** and add `ADMIN_PASSWORD` with the commissioner password you want. Then go to **Deploys → Trigger deploy** to redeploy.
4. Open `https://<your-site>.netlify.app/admin.html` and sign in. Then:
   - **Salaries** → *Generate from money list* (2026). Check the list, then click **Lock salaries**.
   - **Schedule & halves** → choose the first tournament of Half 2 and click **Save**. Every official event from The American Express through the TOUR Championship is already checked. In two-event weeks only the main event is checked; the opposite-field event is left out.
   - **Teams** → add all 12 guys with a starting PIN for each.
5. Send the guys the link. They go to **My Team**, sign in and build their rosters before The American Express begins (Jan 21).

Storage uses Netlify Blobs, which is built in, so there's no database to set up. To change the site name, edit `LEAGUE_NAME` at the top of `public/app.js`.

## Rules the site enforces
- Exactly 10 golfers, with total salary of $5,000,000 or less.
- Salary is based on the prior-year money-list rank: #1 = $1.5M, dropping in equal steps to #150 = $100K (rounded to the nearest $1K). Everyone else costs $100K. Rookies in an upcoming field show up automatically at $100K.
- Rosters can be changed freely until the half's first tournament starts. After that, each team gets 4 trades per half.
- Rosters and trades lock at each tournament's ESPN start time (early Thursday morning ET).
- Missed cut, WD or DNP = $0. Tied teams split the payouts for the places they cover.
- A live week counts toward the standings once ESPN posts official money.
