import { appUrl } from "./appurl";
import { getJSON, locked, setJSON } from "./store";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";

export const APP_URL = appUrl();

type Saved = { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier?: string };

/** Keeps each panel's OAuth client registration, tokens and PKCE verifier (in .oauth/<panel>.json, or Redis on Vercel) */
export class FileOAuthProvider implements OAuthClientProvider {
  authUrl: URL | null = null;
  constructor(private panel: string) {}

  private async read(): Promise<Saved> { return (await getJSON<Saved>(this.panel)) ?? {}; }
  private write(patch: Saved) {
    return locked(this.panel, async () => setJSON(this.panel, { ...(await this.read()), ...patch }));
  }

  get redirectUrl() { return `${APP_URL}/api/auth/callback`; }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Reversal dashboard",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  state() { return this.panel; }
  async clientInformation() {
    const client = (await this.read()).client as (OAuthClientInformationMixed & { redirect_uris?: string[] }) | undefined;
    // Registered for a different APP_URL earlier: forget it so the panel registers us again
    if (client?.redirect_uris && !client.redirect_uris.includes(this.redirectUrl)) return undefined;
    return client;
  }
  async saveClientInformation(client: OAuthClientInformationMixed) { await this.write({ client }); }
  async tokens() { return (await this.read()).tokens; }
  async saveTokens(tokens: OAuthTokens) { await this.write({ tokens }); }
  redirectToAuthorization(url: URL) { this.authUrl = url; }
  async saveCodeVerifier(verifier: string) { await this.write({ verifier }); }
  async codeVerifier() {
    const v = (await this.read()).verifier;
    if (!v) throw new Error("No sign-in in progress. Start again from the dashboard.");
    return v;
  }
  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all") await this.write({ client: undefined, tokens: undefined, verifier: undefined });
    if (scope === "client") await this.write({ client: undefined });
    if (scope === "tokens") await this.write({ tokens: undefined });
    if (scope === "verifier") await this.write({ verifier: undefined });
  }
}
