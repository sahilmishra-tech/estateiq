# EstateIQ React frontend

A JavaScript-only React application for the EstateIQ FastAPI backend. It includes account registration and sign-in, a structured research brief, saved session history, clarification and resume flows, report rendering, editable saved preferences, Markdown/PDF exports, and light/dark themes.

## Run locally

1. Install Node.js 18 or later.
2. Copy `.env.example` to `.env` and set `VITE_API_BASE_URL` to your backend origin.
3. Install packages and start the dev server:

   ```powershell
   npm install
   npm run dev
   ```

Vite prints the local frontend URL (normally `http://localhost:5173`). The API URL defaults to `http://localhost:8000`.

## Deploy

Set `VITE_API_BASE_URL` in the frontend hosting provider to the deployed FastAPI origin, without a trailing slash, for example `https://your-service.onrender.com`. Rebuild/redeploy after changing the value. Add the exact frontend origin (scheme and host) to the backend's `CORS_ORIGINS`.

This value is public browser configuration; never put API keys, database credentials, JWT signing keys, or other backend secrets in a `VITE_` variable.

### Render Web Service

Configure the frontend service with:

- **Build command:** `npm install && npm run build`
- **Start command:** `npm start`
- **Environment variable:** `VITE_API_BASE_URL=https://property-research-agent.onrender.com`

The start script serves the production build on `0.0.0.0` and uses Render's `PORT`. Set the environment variable before the build because Vite embeds it in the browser bundle. Do not use `npm run dev` as the deployed start command.

On the backend service, set `CORS_ORIGINS` to the frontend's deployed origin (for example, `https://your-frontend.onrender.com`). This is the frontend URL, not the backend API URL.

## Backend integration

The app uses the authenticated `/api/v1/auth/*`, `/api/v1/research/sessions/*`, and `/api/v1/preferences/me` routes described in `API_GUIDE.md`. Saved preferences are loaded with `GET`, created with `POST`, and replaced with `PUT`; mutation requests send the six preference fields directly as JSON. Before starting research, the form saves the current brief preferences so an old locality cannot leak into a new request. The structured research form requires a property type, one city and state, budget, horizon, risk tolerance, and an explicit choice to specify a locality or request suggestions. The generated research prompt constrains results to the selected city and requests price evidence and source links.

Use **Markdown** to download the research result as a `.md` file. **Save as PDF** opens the browser print dialog; choose **Save as PDF** as the destination. For research requests that exceed the two-minute browser wait, the app checks the session detail endpoint before suggesting a retry. API errors are displayed in the workspace.

## Production build

```powershell
npm run build
npm run preview
```
