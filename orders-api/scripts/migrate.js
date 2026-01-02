import fs from 'fs/promises';
import path from 'path';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

async function runMigrations() {
  const schemaPath = path.resolve(process.cwd(), '../db/schema.sql');
  const sql = await fs.readFile(schemaPath, 'utf8');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    multipleStatements: true,
  });
  try {
    await connection.query(sql);
    console.log('Database schema applied successfully.');
  } finally {
    await connection.end();
  }
}
runMigrations().catch((err) => {
  console.error(err);
  process.exit(1);
});