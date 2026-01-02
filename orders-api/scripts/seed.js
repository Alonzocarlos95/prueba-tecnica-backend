import fs from 'fs/promises';
import path from 'path';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

async function seedDatabase() {
  const seedPath = path.resolve(process.cwd(), '../db/seed.sql');
  const sql = await fs.readFile(seedPath, 'utf8');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    multipleStatements: true,
  });
  try {
    await connection.query(sql);
    console.log('Database seeded successfully.');
  } finally {
    await connection.end();
  }
}
seedDatabase().catch((err) => {
  console.error(err);
  process.exit(1);
});