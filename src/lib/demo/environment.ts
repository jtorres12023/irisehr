export type Env = Record<string, string | undefined>;
export const E2E_ORIGIN = "http://127.0.0.1:3001",
  E2E_DATABASE = "iris_e2e",
  DEMO_DATABASE = "iris_demo";
export function localDatabase(raw: string | undefined) {
  if (!raw) throw new Error("Local database configuration is missing.");
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("Invalid local database configuration.");
  }
  if (
    !["postgres:", "postgresql:"].includes(u.protocol) ||
    !["127.0.0.1", "localhost"].includes(u.hostname) ||
    u.search ||
    u.hash ||
    !/^\/[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(u.pathname)
  )
    throw new Error(
      "Only explicit local PostgreSQL URLs without query overrides are supported by demo/test tooling.",
    );
  return u;
}
export function databaseIdentity(raw: string | undefined) {
  const u = localDatabase(raw);
  return { host: u.hostname, port: u.port || "5432", database: u.pathname.slice(1) };
}
export function localPair(env: Env) {
  if (env.APP_MODE !== "synthetic") throw new Error("Demo/test tooling requires synthetic mode.");
  const app = localDatabase(env.DATABASE_URL),
    owner = localDatabase(env.DIRECT_DATABASE_URL);
  if (
    app.hostname !== owner.hostname ||
    app.port !== owner.port ||
    app.pathname !== owner.pathname ||
    decodeURIComponent(app.username) !== "iris_app" ||
    app.username === owner.username
  )
    throw new Error(
      "Runtime and owner must use the same local database with a separate iris_app runtime role.",
    );
  return { app, owner };
}
export function targetEnvironment(env: Env, kind: "demo" | "e2e"): Env {
  if (kind === "demo" && ["e2e", "test"].includes(env.IRIS_RUN_CONTEXT || ""))
    throw new Error("Automated test contexts cannot target the presentation demo database.");
  const { app, owner } = localPair(env),
    target = kind === "demo" ? DEMO_DATABASE : E2E_DATABASE;
  const source =
    env.IRIS_RUN_CONTEXT === "e2e" ? env.IRIS_PRESENTATION_DATABASE : app.pathname.slice(1);
  if (!source || [E2E_DATABASE, "iris_test"].includes(source))
    throw new Error("Presentation database identity must remain separate from test databases.");
  if (
    kind === "e2e" &&
    env.IRIS_RUN_CONTEXT !== "e2e" &&
    new URL(env.APP_ORIGIN || "http://127.0.0.1:3000").origin === E2E_ORIGIN
  )
    throw new Error("Port 3001 is reserved for the isolated browser-test server.");
  app.pathname = "/" + target;
  owner.pathname = "/" + target;
  return {
    ...env,
    APP_MODE: "synthetic",
    DATABASE_URL: app.toString(),
    DIRECT_DATABASE_URL: owner.toString(),
    IRIS_RUN_CONTEXT: kind,
    IRIS_PRESENTATION_DATABASE: source,
    ...(kind === "e2e" ? { APP_ORIGIN: E2E_ORIGIN } : {}),
  };
}
export function assertE2EEnvironment(env: Env) {
  const { app, owner } = localPair(env);
  if (
    env.IRIS_RUN_CONTEXT !== "e2e" ||
    app.pathname !== "/" + E2E_DATABASE ||
    owner.pathname !== "/" + E2E_DATABASE ||
    env.APP_ORIGIN !== E2E_ORIGIN ||
    !env.IRIS_E2E_RUN_ID ||
    !env.IRIS_E2E_KEY ||
    !env.IRIS_PRESENTATION_DATABASE ||
    [E2E_DATABASE, "iris_test"].includes(env.IRIS_PRESENTATION_DATABASE)
  )
    throw new Error(
      "Browser tests require the isolated iris_e2e database, port 3001 and a managed test-run identity. Use npm run test:e2e.",
    );
}
export function assertE2EConnection(raw: string | undefined, env: Env) {
  if (env.IRIS_RUN_CONTEXT === "demo") {
    const u = localDatabase(raw),
      configured = localDatabase(env.DATABASE_URL);
    if (
      u.pathname !== "/iris_demo" ||
      configured.pathname !== "/iris_demo" ||
      u.hostname !== configured.hostname ||
      u.port !== configured.port
    )
      throw new Error("A demo connection attempted to leave iris_demo.");
  }
  if (env.IRIS_RUN_CONTEXT === "e2e") {
    assertE2EEnvironment(env);
    const u = localDatabase(raw),
      configured = localDatabase(env.DATABASE_URL);
    if (
      u.pathname !== "/" + E2E_DATABASE ||
      u.hostname !== configured.hostname ||
      u.port !== configured.port
    )
      throw new Error("An E2E database connection attempted to leave iris_e2e.");
  }
}
export const marker = (kind: "demo" | "e2e") => `IRIS_MANAGED_LOCAL_V1:${kind}`;
export const DEMO_ORIGIN = "http://localhost:3002";
export function assertDemoEnvironment(env: Env) {
  const { app, owner } = localPair(env);
  if (
    env.IRIS_RUN_CONTEXT !== "demo" ||
    app.pathname !== "/iris_demo" ||
    owner.pathname !== "/iris_demo" ||
    env.APP_ORIGIN !== DEMO_ORIGIN
  )
    throw new Error("The demo preview requires iris_demo and http://localhost:3002.");
}
