/**
 * Candidate Apps Script guard. Call after existing-order lookup and before saving
 * a new order. Keep secrets in Script Properties and enable only after QA.
 */
function requireWoodelaTurnstile_(token) {
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty('TURNSTILE_SECRET');
  const expectedHost = props.getProperty('TURNSTILE_HOSTNAME');
  const supplied = String(token || '');
  if (!secret || !expectedHost || !supplied || supplied.length > 2048) {
    throw new Error('تعذر التحقق. حدّث الصفحة وحاول مرة تانية.');
  }
  let result;
  try {
    const response = UrlFetchApp.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'post',
      contentType: 'application/x-www-form-urlencoded',
      payload: 'secret=' + encodeURIComponent(secret) + '&response=' + encodeURIComponent(supplied),
      muteHttpExceptions: true,
    });
    if (response.getResponseCode() === 200) result = JSON.parse(response.getContentText());
  } catch (_) {
    // Return a generic failure without recording tokens, credentials or PII.
  }
  if (!result || result.success !== true ||
      result.hostname !== expectedHost || result.action !== 'checkout') {
    throw new Error('تعذر التحقق. حدّث الصفحة وحاول مرة تانية.');
  }
}
