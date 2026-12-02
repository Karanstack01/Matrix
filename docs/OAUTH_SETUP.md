# MATRIX Google OAuth & Permissions Setup Guide

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable the specific APIs your workspace needs:
   - **Gmail API** (`gmail.readonly`, optional `gmail.compose`)
   - **Google Calendar API** (`calendar.readonly`, optional `calendar.events`)
   - **Google Drive API** (optional `drive.readonly`)
3. Configure the **OAuth Consent Screen** (External or Internal) and add your test/workspace user emails and non-sensitive/sensitive scopes matching those enabled above.
4. Create an **OAuth 2.0 Client ID** (Application type: **Web Application**) and add the exact authorized redirect URI:
   - Local: `http://localhost:3000/api/integrations/google/callback`
   - Production: `https://your-domain.com/api/integrations/google/callback`
5. Configure the client credentials either:
   - **Via UI**: Open `/workspace/integrations` -> **OAuth App Keys**, enter your Client ID & Client Secret (encrypted with AES-256-GCM server-side per workspace), OR
   - **Via `.env`**: Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and optional `GOOGLE_OAUTH_SCOPES`.
6. Click **Connect Google OAuth** inside `/workspace/integrations` and check only the least-privilege scopes required. Send (`gmail_send`) and calendar write (`calendar_create`) always remain confirmation-gated on the server.
