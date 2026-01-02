import { z } from 'zod';
import pool from '../config/database.js';

// Validation schemas
const createProductSchema = z.object({
  sku: z.string().min(1, { message: 'SKU is required' }),
  name: z.string().min(1, { message: 'Name is required' }),
  price_cents: z.number().int().nonnegative({ message: 'Price must be a non-negative integer' }),
  stock: z.number().int().nonnegative({ message: 'Stock must be a non-negative integer' }),
});

const updateProductSchema = z.object({
  price_cents: z.number().int().nonnegative().optional(),
  stock: z.number().int().nonnegative().optional(),
});

export async function createProduct(req, res, next) {
  try {
    const parseResult = createProductSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ error: parseResult.error.errors.map(e => e.message).join(', ') });
    }
    const { sku, name, price_cents, stock } = parseResult.data;
    const conn = await pool.getConnection();
    try {
      const [result] = await conn.execute(
        'INSERT INTO products (sku, name, price_cents, stock, created_at) VALUES (?, ?, ?, ?, NOW())',
        [sku, name, price_cents, stock]
      );
      const [rows] = await conn.execute('SELECT id, sku, name, price_cents, stock, created_at FROM products WHERE id = ?', [result.insertId]);
      res.status(201).json(rows[0]);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'SKU already exists' });
      } else {
        next(err);
      }
    } finally {
      conn.release();
    }
  } catch (err) {
    next(err);
  }
}

export async function updateProduct(req, res, next) {
  const { id } = req.params;
  try {
    const parseResult = updateProductSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ error: parseResult.error.errors.map(e => e.message).join(', ') });
    }
    const updates = parseResult.data;
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No fields provided for update' });
    }
    const fields = [];
    const values = [];
    for (const [key, value] of Object.entries(updates)) {
      fields.push(`${key} = ?`);
      values.push(value);
    }
    values.push(id);
    const conn = await pool.getConnection();
    try {
      const [result] = await conn.execute(
        `UPDATE products SET ${fields.join(', ')} WHERE id = ?`,
        values
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({ error: 'Product not found' });
      }
      const [rows] = await conn.execute('SELECT id, sku, name, price_cents, stock, created_at FROM products WHERE id = ?', [id]);
      res.json(rows[0]);
    } catch (err) {
      next(err);
    } finally {
      conn.release();
    }
  } catch (err) {
    next(err);
  }
}

export async function getProductById(req, res, next) {
  const { id } = req.params;
  try {
    const [rows] = await pool.execute('SELECT id, sku, name, price_cents, stock, created_at FROM products WHERE id = ?', [id]);
    if (!rows.length) {
      return res.status(404).json({ error: 'Product not found' });
    }
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
}

export async function searchProducts(req, res, next) {
  const search = req.query.search || '';
  const limit = parseInt(req.query.limit, 10) || 10;
  const cursor = parseInt(req.query.cursor, 10) || 0;
  try {
    const [rows] = await pool.execute(
      `SELECT id, sku, name, price_cents, stock, created_at
       FROM products
       WHERE name LIKE ? OR sku LIKE ?
       ORDER BY id ASC
       LIMIT ? OFFSET ?`,
      [`%${search}%`, `%${search}%`, limit, cursor]
    );
    res.json({ data: rows, nextCursor: cursor + rows.length });
  } catch (err) {
    next(err);
  }
}