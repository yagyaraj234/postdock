const variable = /(?<!\S)\{\{(name|profile)\|([^{}|\r\n]+)\}\}(?=[.,!?:;]?(?:\s|$))/g;

export function personalize(text: string, profile: string, name?: string) {
  return text.replace(variable, (_, field, fallback) =>
    (field === "name" ? name : /^@[a-z0-9._]{1,30}$/i.test(profile) && profile) || fallback.trim());
}

export function invalidVariable(text: string) {
  return /\{\{|\}\}/.test(text.replace(variable, (token, _, fallback: string) =>
    /^[\p{L}\p{M}\p{N} _-]{1,60}$/u.test(fallback.trim()) ? "" : token));
}

export function longestText(text: string) {
  return text.replace(variable, (_, field, fallback) =>
    fallback.trim().padEnd(field === "profile" ? 31 : 30));
}
