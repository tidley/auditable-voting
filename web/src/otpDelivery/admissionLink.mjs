// Only the outgoing message contains this bearer link. The exported voter URL
// and the sender's idempotency fingerprint remain independent of the fragment.
export function privateAdmissionLink(voterUrl, code) {
  const url = new URL(voterUrl);
  if (!["https:", "http:"].includes(url.protocol) || !url.searchParams.get("q") ||
      url.searchParams.has("invite_code") || url.searchParams.has("code") ||
      !/^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{10}$/.test(code)) {
    throw new Error("Invalid admission link or code.");
  }
  url.searchParams.delete("request_ballot");
  url.searchParams.delete("auto_request");
  url.searchParams.set("admission", "code");
  url.hash = "admission_code=" + code;
  return url.href;
}
