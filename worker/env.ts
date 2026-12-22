export interface Env {
  ASSETS: Fetcher;
  /** "owner/name" of this repository. Set in wrangler.jsonc. */
  GITHUB_REPO: string;
  /** Branch the editor commits to. Pushing to it deploys the site. */
  GITHUB_BRANCH: string;
  /** Secret. Fine-grained GitHub token with Contents: read and write on this repo. */
  GITHUB_TOKEN?: string;
  /** Secret. Your Zero Trust team domain, e.g. "myteam.cloudflareaccess.com". */
  ACCESS_TEAM_DOMAIN?: string;
  /** Secret. The Access application's Audience (AUD) tag. */
  ACCESS_AUD?: string;
  /** Secret, optional. Comma-separated emails allowed in, checked on top of Access. */
  OWNER_EMAIL?: string;
  /** Local development only (.dev.vars). Skips the Access check on localhost. */
  DEV_SKIP_AUTH?: string;

  // ---------- Newsletter (see README → "Newsletter") ----------
  /** The live site's address, used for links inside emails. */
  SITE_URL?: string;
  /** Address emails come from. Its domain must be onboarded in Email Sending. */
  NEWSLETTER_FROM_EMAIL?: string;
  /** Name shown next to the from address. */
  NEWSLETTER_FROM_NAME?: string;
  /** Optional. Where replies go, if not the from address. */
  NEWSLETTER_REPLY_TO?: string;
  /** Subscribers, issues and deliveries. Missing on previews. */
  NEWSLETTER_DB?: D1Database;
  /** Sends go through this queue in small batches. Missing on previews. */
  NEWSLETTER_QUEUE?: Queue<SendJob>;
  /** Cloudflare Email Sending. Missing on previews. */
  EMAIL?: SendEmail;
}

/** One queue message: send issue `issue` to these subscriber ids. */
export type SendJob = { issue: number; ids: number[] };
