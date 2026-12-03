# XQIL — deploy on Vercel (Hobby plan compatible)

1. Push this folder to GitHub, import into Vercel. Preset: Other. No build command. (Vercel installs `web-push` from package.json.)
2. **Upstash Redis**: Vercel → Storage / Marketplace → Upstash Redis → connect to the project (adds KV_REST_API_URL and KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN — both are supported). All courses, posts, comments, users, notifications and certificates are stored here, so every device sees the same content.
3. **Environment variables** (Settings → Environment Variables):
   - JWT_SECRET — long random string (required)
   - ADMIN_EMAIL, ADMIN_PASSWORD — your CEO login, created on first request. Change the password later in Account → Change password.
   - PAYSTACK_SECRET_KEY — and set the Paystack webhook to https://YOUR-DOMAIN/api/pay/webhook
   - GOOGLE_CLIENT_ID — Google Cloud → APIs & Services → Credentials → OAuth client ID (Web). Add your Vercel domain under Authorised JavaScript origins.
   - RESEND_API_KEY — password-reset emails
   - APP_URL — https://YOUR-DOMAIN
   - CRON_SECRET — any random string (daily payout retry)
   - Push notifications when the app is closed: run `npx web-push generate-vapid-keys` once, then set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (and optionally VAPID_SUBJECT=mailto:learnaxqil@gmail.com).
4. Redeploy after adding variables. Log in with ADMIN_EMAIL on the normal login page → Account → Open CEO Dashboard.

Notes
- Videos (lessons and My Dreams) are added as links: YouTube (unlisted works well), Vimeo, or direct .mp4. Photos, cover images and profile pictures are uploaded and compressed automatically.
- Payouts: each sale triggers a Paystack Transfer immediately (needs Transfers enabled and the seller's `recipient`/`subaccount` on their user record); a daily cron retries failures.

Troubleshooting: open https://YOUR-DOMAIN/api/health — it must show {"ok":true,"db":true,"jwt":true,"admin":true,...}. Any `false` is an environment variable still missing (redeploy after adding it).


Update v3
- Fonts: Plus Jakarta Sans (headings) + Inter (text) from Google Fonts.
- Jobs: Apply buttons on each field and on the Jobberman GH banner.
- My Dreams: official badge on team posts, branded banner on text-only posts, quick comment box on every post (the full comments sheet still works).
- Support email corrected to learnaxqil@gmail.com everywhere.
- Maskable app icon added for Android.

Update v4
- The backend now lives at api/index.js and vercel.json rewrites /api/* to it (no brackets in file names, so it deploys reliably from GitHub uploads).
- If you still see 'Backend not found (HTTP 404)', the api folder is not at the same level as vercel.json in your repo (or Root Directory is wrong).
