// Only the outgoing message contains this bearer link. The exported voter URL
// and the sender's idempotency fingerprint remain independent of the fragment.
function privateAdmissionLink(voterUrl, code) {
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

export const emailLanguages = ["en", "fr", "ta"];

export function selectedLanguages(languages = ["en"]) {
  if (!Array.isArray(languages) || !languages.length || languages.some(lang => !emailLanguages.includes(lang))) {
    throw Object.assign(new Error("Select at least one of en, fr, ta."), { httpStatus: 400 });
  }
  return [...new Set(languages)];
}

const translation = {
  en: {
    label: "English",
    subject: "Voting access code for ",
    hello: "Hello",
    invitation: title => `You are invited to take part in "${title}".`,
    link: "Open the voter page",
    action: "Open this link on your device and select Request ballot.",
    steps: "Wait for your ballot, answer the questions and submit. Keep your vote reference.",
    expiry: time => `This link expires at ${time} UTC.`,
    warning: "This link is single-use and only grants access. It is not included in your anonymous ballot. Do not forward this email.",
    help: "If the link has expired or does not work, contact the organiser.",
  },
  fr: {
    label: "Français",
    subject: "Accès au vote pour ",
    hello: "Bonjour",
    invitation: title => `Nous vous invitons à participer à « ${title} ».`,
    link: "Ouvrir la page de vote",
    action: "Ouvrez ce lien sur votre appareil et choisissez « Demander un bulletin ».",
    steps: "Attendez votre bulletin, répondez aux questions et envoyez vos réponses. Conservez votre référence de vote.",
    expiry: time => `Ce lien expire le ${time} UTC.`,
    warning: "Ce lien à usage unique sert uniquement à vous donner accès au vote. Il ne figure pas sur votre bulletin anonyme. Ne transférez pas ce courriel.",
    help: "Si le lien a expiré ou ne fonctionne pas, contactez l’organisateur.",
  },
  ta: {
    label: "தமிழ்",
    subject: "வாக்களிப்பதற்கான இணைப்பு – ",
    hello: "வணக்கம்",
    invitation: title => `“${title}” வாக்கெடுப்பில் பங்கேற்க உங்களை அழைக்கிறோம்.`,
    link: "வாக்களிக்கும் பக்கத்தைத் திறக்கவும்",
    action: "உங்கள் சாதனத்தில் இந்த இணைப்பைத் திறந்து “வாக்குச்சீட்டு கோரு” என்பதைத் தேர்வுசெய்யவும்.",
    steps: "வாக்குச்சீட்டு வந்ததும் கேள்விகளுக்குப் பதிலளித்துச் சமர்ப்பிக்கவும். வாக்குக் குறிப்பைப் பாதுகாத்து வைக்கவும்.",
    expiry: time => `இணைப்பு காலாவதியாகும் நேரம் ${time} UTC.`,
    warning: "இந்த இணைப்பு ஒருமுறை அனுமதி பெற மட்டுமே. இது அடையாளமற்ற வாக்குச்சீட்டில் இடம்பெறாது. இந்த மின்னஞ்சலை யாருக்கும் அனுப்ப வேண்டாம்.",
    help: "இணைப்பு காலாவதியானால் அல்லது வேலை செய்யாவிட்டால் ஒருங்கிணைப்பாளரைத் தொடர்புகொள்ளவும்.",
  },
};

function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

// Keep delivery and manual copying on the same text, link and language order.
export function buildAdmissionEmail(row, subjectOverride = "", languages) {
  const selected = selectedLanguages(languages);
  const subject = subjectOverride || translation[selected[0]].subject + row.questionnaireTitle;
  if (/[\r\n]/.test(subject)) throw new Error("The email subject cannot contain line breaks.");
  const link = privateAdmissionLink(row.voteUrl, row.code);
  const sections = selected.map(lang => {
    const t = translation[lang];
    const time = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang, {
      dateStyle: "full", timeStyle: "short", timeZone: "UTC",
    }).format(new Date(row.expiresAt));
    const heading = selected.length > 1 ? t.label : "";
    const greeting = t.hello + (row.name ? " " + row.name : "") + ",";
    const invitation = t.invitation(row.questionnaireTitle);
    const expiry = t.expiry(time);
    const text = [heading, greeting, invitation, t.action + "\n" + link, t.steps, expiry, t.warning, t.help]
      .filter(Boolean).join("\n\n");
    const html = [
      `<section lang="${lang}">`,
      heading && `<h2>${heading}</h2>`,
      `<p>${escapeHtml(greeting)}</p><p>${escapeHtml(invitation)}</p>`,
      `<p>${t.action}</p><p><a href="${escapeHtml(link)}">${t.link}</a></p>`,
      `<p>${t.steps}</p><p>${expiry}</p><p><strong>${t.warning}</strong></p><p>${t.help}</p></section>`,
    ].join("");
    return { text, html };
  });
  return {
    to: row.email,
    subject,
    text: sections.map(section => section.text).join("\n\n—\n\n"),
    html: '<!doctype html><html><body style="max-width:620px;margin:auto;padding:24px;font-family:Arial,sans-serif;line-height:1.6">' +
      sections.map(section => section.html).join("<hr>") + "</body></html>",
  };
}
