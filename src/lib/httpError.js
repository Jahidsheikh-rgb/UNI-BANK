/** Throw from any handler; the error middleware turns it into a JSON response. */
export class HttpError extends Error {
  /** @param code optional machine-readable code the web app reacts to (e.g. OTP_REQUIRED) */
  constructor(status, message, errors = undefined, code = undefined) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.errors = errors // optional { field: message }
    this.code = code
  }
}
