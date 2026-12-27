import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ invite: { ok: false } as { ok: boolean }, profiles: [] as { id: string }[] }));
vi.mock("@/lib/automations/admin-client", () => ({
  supabaseAdmin: () => ({
    rpc: async () => ({ data: db.invite, error: null }),
    from: () => ({ select: () => ({ limit: async () => ({ data: db.profiles, error: null }) }) }),
  }),
}));

import { POST } from "./route";

const signUp = (body: unknown) =>
  POST(new Request("http://crm.test/api/auth/signup", { method: "POST", body: JSON.stringify(body) }));
const upstream = vi.fn(async () => Response.json({ error_code: "user_already_exists" }, { status: 422 }));

beforeEach(() => {
  vi.stubEnv("AUTH_INTERNAL_URL", "http://auth:9999");
  vi.stubGlobal("fetch", upstream);
  upstream.mockClear();
  db.invite = { ok: false };
  db.profiles = [{ id: "dono" }];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/auth/signup", () => {
  it("gives a stranger one answer, whether or not the e-mail has an account", async () => {
    const answers = await Promise.all(
      [{ email: "tem@x.test" }, { email: "naotem@x.test" }, { email: "tem@x.test", data: { invite_hash: "f".repeat(64) } }].map(
        async (body) => {
          const res = await signUp(body);
          return [res.status, await res.text()];
        },
      ),
    );
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0][0]).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("lets the first owner and a valid invite through", async () => {
    db.profiles = [];
    expect((await signUp({ email: "dono@x.test" })).status).toBe(422);
    db.profiles = [{ id: "dono" }];
    db.invite = { ok: true };
    expect((await signUp({ email: "a@x.test", data: { invite_hash: "a".repeat(64) } })).status).toBe(422);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("does not exist outside the server package", async () => {
    vi.stubEnv("AUTH_INTERNAL_URL", "");
    expect((await signUp({ email: "a@x.test" })).status).toBe(404);
  });
});
