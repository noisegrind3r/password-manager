const REMEMBER_KEY = "pm.rememberEmail";
const EMAIL_KEY = "pm.lastEmail";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function loadRememberedEmail(): { remember: boolean; email: string } {
  const remember = read(REMEMBER_KEY) === "1";
  return { remember, email: remember ? (read(EMAIL_KEY) ?? "") : "" };
}

export function saveRememberedEmail(remember: boolean, email: string): void {
  try {
    if (remember) {
      window.localStorage.setItem(REMEMBER_KEY, "1");
      window.localStorage.setItem(EMAIL_KEY, email);
    } else {
      window.localStorage.removeItem(REMEMBER_KEY);
      window.localStorage.removeItem(EMAIL_KEY);
    }
  } catch {
    // storage unavailable: nothing to remember
  }
}
