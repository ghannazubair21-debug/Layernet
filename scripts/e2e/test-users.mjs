// @ts-check
/**
 * The five signed-in test users, in the separate test Clerk app only. They have
 * no passwords; `+clerk_test` addresses never receive real email. Idempotent.
 */
export const TEST_ROLES = ["viewer", "analyst", "lead", "admin", "outsider"];

/** @param {string} role */
export const testEmail = (role) => `layernet-e2e-${role}+clerk_test@example.com`;
/** @param {string} role */
export const testName = (role) => `E2E ${role[0].toUpperCase()}${role.slice(1)}`;

/**
 * Refuses unless the key belongs to a development instance whose frontend host
 * matches and that holds no user other than these five.
 *
 * @param {{ secretKey: string; frontendHost: string }} input
 * @returns {Promise<{ ids: Record<string, string>; created: number }>} Clerk user id per role
 */
export async function ensureTestUsers({ secretKey, frontendHost }) {
  if (!secretKey.startsWith("sk_test_")) throw new Error("Refusing: not a Clerk test key.");

  /**
   * @param {string} path
   * @param {unknown} [body]
   */
  const call = async (path, body) => {
    const response = await fetch(`https://api.clerk.com/v1${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${secretKey}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      /** @type {Array<{ code?: string; meta?: { param_name?: string } }>} */
      const errors = data?.errors ?? [];
      const codes = errors.map((e) => `${e.code}${e.meta?.param_name ? ` (${e.meta.param_name})` : ""}`).join(", ");
      throw new Error(`Clerk ${path.split("?")[0]} failed: ${response.status} ${codes}`);
    }
    return data;
  };

  if ((await call("/instance"))?.environment_type !== "development") throw new Error("Refusing: not a Clerk development instance.");
  /** @type {Array<{ frontend_api_url?: string }>} */
  const domains = (await call("/domains"))?.data ?? [];
  if (!domains.some((domain) => domain.frontend_api_url === `https://${frontendHost}`)) {
    throw new Error("Refusing: the two test Clerk keys belong to different apps.");
  }

  /** @type {Array<{ id: string; email_addresses: Array<{ email_address: string }> }>} */
  const existing = await call("/users?limit=100");
  const known = new Map(TEST_ROLES.map((role) => [testEmail(role), role]));
  /** @type {Record<string, string>} */
  const ids = {};
  for (const user of existing) {
    const role = user.email_addresses.map((entry) => known.get(entry.email_address)).find(Boolean);
    if (!role) throw new Error("Refusing: this Clerk app has a user that is not a LayerNet test user.");
    ids[role] = user.id;
  }
  let created = 0;
  for (const role of TEST_ROLES) {
    if (ids[role]) continue;
    const user = await call("/users", {
      email_address: [testEmail(role)],
      first_name: "E2E",
      last_name: testName(role).slice(4),
      skip_password_requirement: true,
    });
    ids[role] = user.id;
    created += 1;
  }
  return { ids, created };
}
