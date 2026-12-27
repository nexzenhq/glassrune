// Google sign-in for a desktop app: the system browser, a one-shot loopback
// server and PKCE. Only the refresh token is kept, in the system keychain.

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import { DriveError } from "./errors";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
/** Only the files Glassrune creates. The rest of the Drive stays out of reach. */
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 30_000;

export interface GoogleClient {
	id: string;
	/** Google issues one for desktop apps too, and does not treat it as secret. */
	secret: string | undefined;
}

/** Where the refresh token lives. */
export interface TokenVault {
	get(): Promise<string | null>;
	set(token: string): Promise<void>;
	delete(): Promise<unknown>;
}

const tokenSchema = z.object({
	access_token: z.string(),
	expires_in: z.number(),
	refresh_token: z.string().optional(),
	scope: z.string().optional(),
});
const tokenErrorSchema = z.object({ error: z.string() });

export class GoogleAuth {
	private access: { token: string; expiresAt: number } | null = null;

	constructor(
		private readonly client: GoogleClient,
		private readonly vault: TokenVault,
		private readonly openBrowser: (url: string) => void,
	) {}

	async signIn(signal: AbortSignal) {
		const verifier = randomBytes(32).toString("base64url");
		const { code, redirectUri } = await this.askInBrowser(verifier, signal);
		const tokens = await this.requestTokens({
			grant_type: "authorization_code",
			code,
			code_verifier: verifier,
			redirect_uri: redirectUri,
		});
		// Google lets people untick a permission and still finish signing in.
		if (!tokens.refresh_token || !tokens.scope?.split(" ").includes(SCOPE))
			throw new DriveError("auth", "Glassrune was not given access to Google Drive.");
		await this.vault.set(tokens.refresh_token);
	}

	/** Forget the account here, and tell Google to drop the access too. */
	async signOut() {
		const token = await this.vault.get();
		this.access = null;
		await this.vault.delete();
		if (!token) return;
		await fetch(REVOKE_URL, {
			method: "POST",
			body: new URLSearchParams({ token }),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		}).catch((error) => console.warn("[drive] could not revoke access:", error));
	}

	async accessToken({ isRejected = false } = {}): Promise<string> {
		if (!isRejected && this.access && Date.now() < this.access.expiresAt)
			return this.access.token;
		const refreshToken = await this.vault.get();
		if (!refreshToken) throw new DriveError("auth", "Sign in to Google Drive again.");
		const { access_token } = await this.requestTokens({
			grant_type: "refresh_token",
			refresh_token: refreshToken,
		});
		return access_token;
	}

	private async requestTokens(params: Record<string, string>) {
		const response = await fetch(TOKEN_URL, {
			method: "POST",
			body: new URLSearchParams({
				client_id: this.client.id,
				...(this.client.secret ? { client_secret: this.client.secret } : {}),
				...params,
			}),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		}).catch(() => {
			throw new DriveError("offline", "Google Drive could not be reached.");
		});
		const body: unknown = await response.json().catch(() => null);
		if (!response.ok) {
			const reason = tokenErrorSchema.safeParse(body).data?.error;
			if (reason === "invalid_grant")
				throw new DriveError("auth", "Sign in to Google Drive again.");
			throw new DriveError(
				response.status >= 500 ? "offline" : "auth",
				`Google sign-in failed (${reason ?? response.status}).`,
			);
		}
		const tokens = tokenSchema.parse(body);
		this.access = {
			token: tokens.access_token,
			// A minute early, so a token never runs out mid-request.
			expiresAt: Date.now() + (tokens.expires_in - 60) * 1000,
		};
		return tokens;
	}

	private askInBrowser(verifier: string, signal: AbortSignal) {
		const state = randomBytes(16).toString("base64url");
		const { promise, resolve, reject } = Promise.withResolvers<{
			code: string;
			redirectUri: string;
		}>();
		let redirectUri = "";

		const server = createServer((request, response) => {
			const url = new URL(request.url ?? "/", redirectUri);
			// Browsers also ask for a favicon, and other local pages can guess the port.
			if (url.pathname !== "/" || url.searchParams.get("state") !== state) {
				response.writeHead(404).end();
				return;
			}
			const code = url.searchParams.get("code");
			response
				.writeHead(200, {
					"Content-Type": "text/html; charset=utf-8",
					Connection: "close",
				})
				.end(
					`<!doctype html><title>Glassrune</title><p style="font:16px system-ui;margin:4rem">${
						code ? "You are signed in." : "Sign-in was cancelled."
					} You can close this tab and go back to Glassrune.</p>`,
				);
			if (code) resolve({ code, redirectUri });
			else reject(new DriveError("auth", "Sign-in was cancelled."));
		});
		server.on("error", reject);
		server.listen(0, "127.0.0.1", () => {
			redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
			const url = new URL(AUTH_URL);
			url.search = new URLSearchParams({
				client_id: this.client.id,
				redirect_uri: redirectUri,
				response_type: "code",
				scope: SCOPE,
				state,
				code_challenge: createHash("sha256").update(verifier).digest("base64url"),
				code_challenge_method: "S256",
				access_type: "offline",
				prompt: "select_account consent",
			}).toString();
			this.openBrowser(url.href);
		});

		const cancel = () => reject(new DriveError("auth", "Sign-in was cancelled."));
		const timer = setTimeout(cancel, SIGN_IN_TIMEOUT_MS);
		signal.addEventListener("abort", cancel, { once: true });
		return promise.finally(() => {
			clearTimeout(timer);
			signal.removeEventListener("abort", cancel);
			server.close();
		});
	}
}
