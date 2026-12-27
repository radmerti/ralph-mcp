/** Errors whose message is written for the person using the tools. */
export class UserFacingError extends Error {}

export class SignInRequiredError extends UserFacingError {
  constructor(reason = "There is no valid portal session.") {
    super(`${reason} Ask the user to run "ralph-mcp login" in a terminal and sign in there. Do not ask for their password.`);
  }
}

export class PageFormatError extends UserFacingError {
  constructor(page: string, detail: string) {
    super(
      `The portal page "${page}" no longer has the expected format (${detail}). ` +
        `Ralph has probably changed the portal. Run "ralph-mcp doctor" for details. No partial data was returned.`,
    );
  }
}
