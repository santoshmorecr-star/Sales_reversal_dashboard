// Public address of the dashboard (the panel login sends you back here).
// On Vercel it defaults to the project's production domain; set APP_URL to use your own domain.
export function appUrl(): string {
  const v = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return (process.env.APP_URL || (v ? `https://${v}` : "http://localhost:3100")).replace(/\/$/, "");
}
