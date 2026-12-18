export const COOKIE = "crd_session";
export const PASSWORD = process.env.DASHBOARD_PASSWORD || "CR-Support";

// Cookie value derived from the password, so changing the password signs everyone out.
export async function sessionToken() {
  const data = new TextEncoder().encode(`reversal-dashboard:${PASSWORD}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
