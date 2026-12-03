# MATRIX Google OAuth & Permissions Setup Guide

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable the specific APIs your workspace needs:
   - **Gmail API** (`https://www.googleapis.com/auth/gmail.modify`, or `gmail.readonly` baseline)
   - **Google Calendar API** (`https://www.googleapis.com/auth/calendar.events`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly`, or `calendar.readonly` baseline)
   - **Google Drive API** (Recommended start: `https://www.googleapis.com/auth/drive.file` for app-permitted file create/upload/read/manage; `https://www.googleapis.com/auth/drive.readonly` only after restricted-scope verification if org-wide read search is required)
3. Configure the **OAuth Consent Screen** (External or Internal) and add your test/workspace user emails and non-sensitive/sensitive scopes matching those enabled above.
4. Create an **OAuth 2.0 Client ID** (Application type: **Web Application**) and add the exact authorized redirect URI:
   - Local: `http://localhost:3000/api/integrations/google/callback`
   - Production: `https://your-domain.com/api/integrations/google/callback`
5. Configure the Google OAuth credentials **once** in backend `.env`:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REDIRECT_URI` (optional override; defaults to `APP_URL/api/integrations/google/callback`)
   - `GOOGLE_OAUTH_SCOPES` (optional override)
   Multi-tenant SaaS clients never enter OAuth client keys; they click **Connect Google Account**, choose their Google account (`prompt=select_account consent`), and authorize via PKCE S256 with AES-256-GCM encrypted token storage.
6. Use `/workspace/integrations` -> **Sync Now** or **Verify Live Scopes** to test live token validity. External writes (`gmail_send`, `calendar_create`, `calendar_update`, `calendar_cancel`, `drive_delete_file`) always remain confirmation-gated on the server under `/workspace/tasks`.
