# BrightPath Legacy Wealth — Report & PDF Email API

Self-hosted Vercel serverless API that generates the 3-page **College Funding Showdown Report PDF** and emails it with the branded HTML template whenever GoHighLevel **WF1 - Report Delivery** runs.

## Setup Steps (Takes ~3 Minutes)

### 1. Get a Gmail App Password (once you have Gmail access)
1. Sign into `brightpathlegacywealth@gmail.com` at https://myaccount.google.com/security
2. Make sure **2-Step Verification** is turned **ON**.
3. Go to https://myaccount.google.com/apppasswords
4. Enter App name: `BrightPath Report API` and click **Create**.
5. Copy the **16-character password** (remove spaces when pasting).

### 2. Deploy `report-api` to Vercel (Free)
- Push `report-api` to GitHub and import into https://vercel.com/new (or run `npx vercel --prod` inside `D:\Wordpress\shop\GHL\report-api`).
- In your Vercel project → **Settings → Environment Variables**, add:
  - `GMAIL_USER` = `brightpathlegacywealth@gmail.com`
  - `GMAIL_APP_PASSWORD` = *(your 16-character App Password)*
  - `CALENDAR_LINK` = `https://api.leadconnectorhq.com/widget/booking/PzUH7nCMJVUjd8qqilJ6`
- Click **Redeploy** so the environment variables take effect.

### 3. Test PDF Preview in Browser
Visit:
```text
https://YOUR-VERCEL-DOMAIN.vercel.app/api/send-report?preview=pdf
```
It will instantly open a sample 3-page PDF in your browser.

### 4. Connect to GoHighLevel (WF1 - Report Delivery)
1. Open **Automation → Workflows → WF1 - Report Delivery**.
2. Click the **`Webhook`** action (just below `Create contact`).
3. Set **Method** to `POST`.
4. Replace the old URL with:
   ```text
   https://YOUR-VERCEL-DOMAIN.vercel.app/api/send-report
   ```
5. Click **Save Action** → **Save** (top right).
