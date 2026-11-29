// Writer's `AppError`. The frontend receives `message` as a plain string, the
// same text Rust's `Display` produced ("Not found: /x", ...).

export type AppErrorKind = "io" | "notFound" | "alreadyExists" | "invalidPath" | "noWorkspace";

export class AppError extends Error {
  private constructor(
    readonly kind: AppErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }

  static io(detail: string) {
    return new AppError("io", `IO error: ${detail}`);
  }
  static notFound(path: string) {
    return new AppError("notFound", `Not found: ${path}`);
  }
  static alreadyExists(path: string) {
    return new AppError("alreadyExists", `Already exists: ${path}`);
  }
  static invalidPath(detail: string) {
    return new AppError("invalidPath", `Invalid path: ${detail}`);
  }
  static noWorkspace() {
    return new AppError("noWorkspace", "No workspace is open");
  }
}

/** Map any thrown value to an AppError (io errors keep their message). */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  return AppError.io(error instanceof Error ? error.message : String(error));
}
