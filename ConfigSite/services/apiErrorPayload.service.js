/**
 * What an API caller is told about an error. File system and system errors carry paths and errno
 * detail, so those are logged and replaced with a plain message.
 */
function toSafeApiError(err) {
  const message = (err && err.message) || "Something went wrong.";
  if ((err && (err.code || err.errno || err.syscall)) || /[\\/](?:app|home|root|usr|var|data)[\\/]/.test(message)) {
    console.error("[featurelink]", err);
    return "Something went wrong on the server. Its log has the details.";
  }
  return message;
}

module.exports = { toSafeApiError };
