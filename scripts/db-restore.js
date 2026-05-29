require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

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
  const backupPath = process.argv[2];
  const confirmed = process.argv.includes("--yes") || process.env.CONFIRM_RESTORE === "YES";

  if (!backupPath) {
    throw new Error("Usage: npm run db:restore -- /path/to/backup.sql --yes");
  }

  const absoluteBackupPath = path.resolve(backupPath);
  if (!fs.existsSync(absoluteBackupPath)) {
    throw new Error(`Backup file not found: ${absoluteBackupPath}`);
  }

  if (!confirmed) {
    console.error("Restore is destructive for the target database.");
    console.error("Run again with --yes after creating a fresh backup.");
    process.exit(2);
  }

  const env = {
    ...process.env,
    PGPASSWORD: process.env.DB_ADMIN_PASSWORD || process.env.DB_PASSWORD || ""
  };

  const args = [
    "-h", process.env.DB_HOST || "localhost",
    "-p", String(process.env.DB_PORT || "5432"),
    "-U", process.env.DB_ADMIN_USER || process.env.DB_USER || "postgres",
    "-d", process.env.DB_NAME || "medsecure",
    "-v", "ON_ERROR_STOP=1",
    "-f", absoluteBackupPath
  ];

  await run("psql", args, { env, stdio: ["ignore", "inherit", "pipe"] });
  console.log("Restore completed.");
}

main().catch((err) => {
  console.error("Restore failed:", err.message);
  process.exit(1);
});
