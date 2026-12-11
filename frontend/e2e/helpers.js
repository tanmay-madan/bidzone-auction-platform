export const API = process.env.E2E_API_URL || "http://localhost:5000/api";

export async function apiCall(request, method, path, { token, data } = {}) {
  const res = await request.fetch(`${API}${path}`, {
    method,
    data,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status(), body: await res.json().catch(() => ({})) };
}

export async function loginToken(request, email, password = "password123") {
  const { body } = await apiCall(request, "POST", "/auth/login", { data: { email, password } });
  return body.token;
}

export async function newUser(request, tag) {
  const email = `e2e-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@test.com`;
  const { body } = await apiCall(request, "POST", "/auth/register", { data: { name: `E2E ${tag}`, email, password: "password123" } });
  return { ...body, email };
}

// Signs the browser in by storing the token, like the app does after login.
export async function signIn(page, token) {
  await page.addInitScript((t) => window.localStorage.setItem("bidzone_token", t), token);
}

export const inSeconds = (s) => new Date(Date.now() + s * 1000).toISOString();
