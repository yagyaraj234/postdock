import type { Post } from "../schema";
export type Grant = { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
export type OAuthInput = { clientId: string; clientSecret: string; redirectUri: string; state: string; verifier: string };
export interface SocialProvider {
  authorize?(input: OAuthInput): Promise<string> | string;
  exchange?(input: OAuthInput, code: string): Promise<Grant>;
  refresh?(token: string): Promise<Grant>;
  identify(token: string): Promise<{ externalId: string; name: string }>;
  publish(post: Post, account: {externalId: string; token: string}): Promise<{id: string; url: string}>;
}
