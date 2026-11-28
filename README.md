# NSE AG

A just-for-fun live assembly for the group chat. People table motions, vote with green, red and white cards, and shout "Point of order!" from the floor. Everything updates live on every phone.

## Features

- Table motions (Motion, Amendment, Point of Order, Very Serious Proposal), up to 3 per person
- Vote For / Against / Abstain. Tap the same card again to take your vote back.
- Live results with a quorum of 3 and statuses: Passing, Rejected, Tied, Adopted by acclamation
- Live reactions and an "in the hall" counter
- Feels like a mobile app: bottom tabs (Floor, Propose, You), smooth transitions
- Installable as a web app (Add to Home Screen) with its own icon, works offline for the shell
- Every motion has its own share link (`?m=<id>`) plus WhatsApp, Telegram, copy link and a QR code
- Light and dark mode, no build step

## Privacy (GDPR)

- Nobody signs up. A random anonymous ID is created only after the person agrees in the consent screen.
- Stored: that ID, the optional nickname, motions, votes and the consent time. No names, emails or phone numbers.
- Ballots are private: the database lets each person read only their own votes. Everyone sees totals.
- Reactions and the online counter are live only and never stored.
- "Delete all my data" erases the person's ID, motions, votes and consent (right to erasure).
- Run `supabase/wipe.sql` after the event to delete everything.
- Pick an EU region when creating the Supabase project.

## Setup (about 10 minutes)

1. **Create a Supabase project** at supabase.com. Choose an EU region, for example Frankfurt.
2. **Turn on anonymous sign-ins:** Authentication → Sign In / Providers → enable "Allow anonymous sign-ins".
3. **Create the database:** SQL Editor → New query → paste `supabase/schema.sql` → Run.
4. **Connect the page:** Project Settings → API. Copy the Project URL and the `anon` public key into `config.js`. Never use the `service_role` key.
5. **Publish the site**, for example with GitHub Pages: Settings → Pages → Deploy from a branch → `main` / root. On a free GitHub account, Pages needs a public repository. Netlify or Vercel also work with private repos: just point them at this folder, no build command.

## Running the assembly

- **Moderating:** to remove an unwanted motion, delete its row in Supabase → Table Editor → `proposals`.
- **After the event:** run `supabase/wipe.sql`.

## Local preview

Serve the folder with any static server, for example `python3 -m http.server`, then open http://localhost:8000.

## Credits

Developed by Moses Osabutey.
