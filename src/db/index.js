const { AsyncLocalStorage } = require("async_hooks");
const { Pool } = require("pg");

function env(name, fallback) {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

const rawPool = new Pool({
  user: env("DB_USER", "postgres"),
  host: env("DB_HOST", "localhost"),
  database: env("DB_NAME", "medsecure"),
  password: env("DB_PASSWORD", ""),
  port: Number(env("DB_PORT", "5432")),
});

const requestStore = new AsyncLocalStorage();

function nullableSetting(value) {
  return value === undefined || value === null ? "" : String(value);
}

async function applySessionContext(client, context = {}) {
  await client.query(
    `
      SELECT
        set_config('app.current_user_id', $1, false),
        set_config('app.current_role', $2, false),
        set_config('app.current_patient_id', $3, false),
        set_config('app.current_doctor_id', $4, false)
    `,
    [
      nullableSetting(context.userId),
      nullableSetting(context.role),
      nullableSetting(context.patientId),
      nullableSetting(context.doctorId)
    ]
  );
}

async function resetSessionContext(client) {
  await applySessionContext(client, {});
}

function currentStore() {
  return requestStore.getStore() || null;
}

function currentClient() {
  return currentStore()?.client || null;
}

async function query(text, params) {
  const client = currentClient();
  return (client || rawPool).query(text, params);
}

async function connect() {
  const client = currentClient();

  if (!client) {
    return rawPool.connect();
  }

  return {
    query: client.query.bind(client),
    release() {},
    __scoped: true
  };
}

async function updateRequestContext(patch = {}) {
  const store = currentStore();
  if (!store?.client) return;

  store.context = {
    ...store.context,
    ...patch
  };

  await applySessionContext(store.client, store.context);
}

async function bindRequestContext(req, res, initialContext, next) {
  const client = await rawPool.connect();
  const store = {
    client,
    context: { ...initialContext }
  };
  let released = false;

  const cleanup = async () => {
    if (released) return;
    released = true;
    try {
      await resetSessionContext(client);
    } catch (err) {
      console.error("DB CONTEXT RESET ERROR:", err.message);
    } finally {
      client.release();
    }
  };

  res.once("finish", cleanup);
  res.once("close", cleanup);

  try {
    await applySessionContext(client, store.context);
    requestStore.run(store, next);
  } catch (err) {
    await cleanup();
    next(err);
  }
}

module.exports = {
  query,
  connect,
  end: rawPool.end.bind(rawPool),
  on: rawPool.on.bind(rawPool),
  rawPool,
  bindRequestContext,
  updateRequestContext,
  applySessionContext,
  currentClient,
  currentStore
};
