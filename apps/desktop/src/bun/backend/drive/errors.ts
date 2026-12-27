export type DriveErrorKind =
	/** The user has to sign in again. */
	| "auth"
	/** No connection, or Google is having trouble. Trying again later is enough. */
	| "offline"
	/** The whole folder cannot sync until something is fixed. */
	| "folder"
	/** One request was refused. */
	| "request";

export class DriveError extends Error {
	constructor(
		readonly kind: DriveErrorKind,
		message: string,
	) {
		super(message);
		this.name = "DriveError";
	}
}
