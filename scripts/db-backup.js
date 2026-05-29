require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function run(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let stderr = "";

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve();
      reject(new Error(stderr || `${command} exited with ${code}`));
    });
  });
}

async function main() {
  const root = path.join(__dirname, "..");
  const backupDir = path.join(root, "backups");
  fs.mkdirSync(backupDir, { recursive: true });

  const dbName = process.env.DB_NAME || "medsecure";
  const filePath = path.join(backupDir, `${dbName}-${timestamp()}.sql`);
  const output = fs.openSync(filePath, "w");

  const env = {
    ...process.env,
    PGPASSWORD: process.env.DB_ADMIN_PASSWORD || process.env.DB_PASSWORD || ""
  };

  const args = [
    "-h", process.env.DB_HOST || "localhost",
    "-p", String(process.env.DB_PORT || "5432"),
    "-U", process.env.DB_ADMIN_USER || process.env.DB_USER || "postgres",
    "-d", dbName,
    "--format=plain",
    "--clean",
    "--if-exists",
    "--no-owner"
  ];

  try {
    await run("pg_dump", args, { env, stdio: ["ignore", output, "pipe"] });
  } finally {
    fs.closeSync(output);
  }

  const stats = fs.statSync(filePath);
  if (stats.size === 0) {
    throw new Error("Backup file is empty");
  }

  console.log(`Backup created: ${filePath}`);
  console.log(`Size: ${stats.size} bytes`);
}

main().catch((err) => {
  console.error("Backup failed:", err.message);
  process.exit(1);
});
