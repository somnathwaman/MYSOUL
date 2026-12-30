# Multi-Account Google Gmail Setup (`MYSOUL` MCP v1.4.0)

`MYSOUL` exposes **19 full Gmail API v1 tools** directly inside `https://<YOUR_VPS_DOMAIN>/mcp` and `/api/tools/*`, with **unlimited connected Gmail accounts** (AES-256-GCM encrypted in Docker volume `/data/gmail-accounts.json`). Works even when your spare Android phone is asleep or stopped!

## 1. Create a Free Google Cloud OAuth Client (Once, ~3 Minutes)
1. Go to https://console.cloud.google.com/ and create (or select) a project.
2. **APIs & Services → Library** → search **Gmail API** → click **Enable**.
3. **APIs & Services → OAuth consent screen**:
   * User Type: **External** (Testing mode is fine for personal accounts!).
   * Fill App name (`MYSOUL`) and your email.
   * Under **Test users**, add **every Gmail address** you plan to connect *(important — otherwise Google blocks sign-in in Testing mode!)*.
   * *(Tip: In Testing mode, Google refresh tokens expire after 7 days unless you click **Publish app** on the consent screen — for your own personal accounts you can keep it unpublished or publish without submitting sensitive scopes to public users.)*
4. **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   * Application type: **Web application**
   * Name: `MYSOUL Relay`
   * **Authorized redirect URIs** → Add:
     ```text
     https://137.23.45.234.sslip.io/oauth/gmail/callback
     ```
5. Copy the **Client ID** and **Client secret**.

## 2. Add Credentials to Your Oracle VPS
SSH into your Oracle VPS and append to `~/MYSOUL/mcp-relay/.env`:
```env
GOOGLE_CLIENT_ID=<your-client-id>.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=<your-client-secret>
```
Then pull & rebuild:
```bash
cd ~/MYSOUL && git pull && cd mcp-relay && sudo docker compose up -d --build
```

## 3. Connect as Many Gmail Accounts as You Want
1. Open **https://137.23.45.234.sslip.io/dashboard** and unlock with your `API_KEY`.
2. In the **Gmail Accounts** card:
   * Type an optional alias (e.g., `personal`, `work`, `business`).
   * Click **`+ Connect Gmail`**, pick a Google account, and approve access.
   * Repeat for each additional Gmail account!
3. Click **`Default`** on whichever account should be used when AI tools omit `"account"`.

## 4. Example Tool Calls (Any AI / MCP / REST Client)
* List connected accounts: `gmail_accounts {}`
* Search unread in `work`: `gmail_search { "account": "work", "q": "is:unread newer_than:7d", "maxResults": 10 }`
* Read message: `gmail_read { "account": "work", "id": "<msgId>" }`
* Archive + mark read in bulk: `gmail_modify { "account": "work", "ids": ["..."], "removeLabelIds": ["UNREAD", "INBOX"] }`
* Send reply in thread: `gmail_reply { "account": "personal", "messageId": "<msgId>", "body": "Got it, thanks!" }`
* Preview delete (safe `dryRun` default): `gmail_trash { "account": "work", "ids": ["..."], "dryRun": true }`
* Create auto-label filter: `gmail_filter_create { "account": "work", "criteria": { "from": "noreply@github.com" }, "action": { "addLabelIds": ["Label_1"], "removeLabelIds": ["INBOX"] } }`
