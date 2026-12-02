# Matrix landing page

A responsive React, Vite, and Tailwind landing page for Matrix. The product preview, billing switch, FAQ, mobile navigation, and early-access dialog are interactive.

## Run locally

```sh
npm install
npm run dev
```

Build the production site with `npm run build`.

## Connect early access

Copy `.env.example` to `.env` and set `VITE_WAITLIST_ENDPOINT` to an HTTPS endpoint that accepts a JSON `POST` with `email` and `interest` fields. The endpoint should respond with a 2xx status on success. Restart the development server or rebuild after changing the variable.

Without an endpoint, form submissions are saved only in the visitor's browser for preview purposes. No email is sent. The sample perspectives and launch-preview pricing are illustrative and should be replaced with approved customer quotes and final plan details before publishing.