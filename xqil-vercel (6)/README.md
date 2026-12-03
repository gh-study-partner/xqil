# XQIL – deploy on Vercel

This is a no-build project: nothing to install, nothing to compile, so it cannot fail a build.

## Deploy
1. Upload these files to your GitHub repo (keep the folder structure: `public/`, `api/`, `vercel.json`).
2. In Vercel: Add New > Project > import the repo. Framework Preset: **Other**. Leave Build Command and Output Directory empty (vercel.json sets them). Deploy.
3. Open `https://YOUR-SITE.vercel.app/api/health` – you should see `{"ok":true,...}`.
   `"redis":"connected"` means Upstash is linked (Storage tab > connect your Upstash database to this project, then Redeploy).

## Sign in as admin (placeholder)
Log in with the business email learnaxqil@gmail.com and any password to open the admin portal.
This is a placeholder for the preview: the real app needs server-side accounts before launch.

## Status
Front end: complete and responsive. Data (accounts, posts, payments, emails) is still simulated in the browser
and resets on refresh. Connecting real Google login, Paystack, Upstash storage and email is the next step.

## Security
Never put the Paystack secret key in any file. Add it only as an environment variable in Vercel.
