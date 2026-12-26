'use strict';
/** An error with a stable code. The interface translates the code; raw messages are never shown. */
class AppError extends Error {
  constructor(code, detail) { super(code); this.name = 'AppError'; this.code = code; this.detail = detail; }
}
const codeOf = error => (error instanceof AppError ? error.code : 'generic');
module.exports = { AppError, codeOf };
