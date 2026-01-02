import { z } from 'zod';
import pool from '../config/database.js';

// Schema definitions using Zod for validation
const createCustomerSchema = z.object({
  name: z.string().min(1, { message: 'Name is required' }),
  email: z.string().email({ message: 'Invalid email format' }),
  phone: z.string().min(1, { message: 'Phone is required' }),
});

const updateCustomerSchema = z.object({
  name: z.string().optional(),
  email: z.string().email({ message: 'Invalid email format' }).optional(),
  phone: z.string().optional(),
});

/**
 * Creates a new customer in the database. Requires a valid JWT token.
 * Body must contain name, email, and phone fields. Returns the newly
 * created customer. If the email is already in use, returns 409.
 */
export async function createCustomer(req, res, next) {
  try {
    const parseResult = createCustomerSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ error: parseResult.error.errors.map(e => e.message).join(', ') });
    }
    const { name, email, phone } = parseResult.data;
    const connection = await pool.getConnection();
    try {
      const [result] = await connection.execute(
        'INSERT INTO customers (name, email, phone, created_at) VALUES (?, ?, ?, NOW())',
        [name, email, phone]
      );
      const [rows] = await connection.execute('SELECT id, name, email, phone, created_at FROM customers WHERE id = ?', [result.insertId]);
      res.status(201).json(rows[0]);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'Email already exists' });
      } else {
        next(err);
      }
    } finally {
      connection.release();
    }
  } catch (err) {
    next(err);
  }
}

/**
 * Retrieves a customer by ID. Requires a valid JWT token. Returns 404 if not found.
 */
export async function getCustomerById(req, res, next) {
  const { id } = req.params;
  try {
    const [rows] = await pool.execute('SELECT id, name, email, phone, created_at FROM customers WHERE id = ?', [id]);
    if (!rows.length) {
      return res.status(404).json({ error: 'Customer not found' });
    }
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
}

/**
 * Searches customers. Supports ?search= query to search by name or email. Supports
 * pagination via cursor (offset) and limit. Requires valid JWT.
 */
export async function searchCustomers(req, res, next) {
  const search = req.query.search || '';
  const limit = parseInt(req.query.limit, 10) || 10;
  const cursor = parseInt(req.query.cursor, 10) || 0;
  try {
    const [rows] = await pool.execute(
      `SELECT id, name, email, phone, created_at
       FROM customers
       WHERE name LIKE ? OR email LIKE ?
       ORDER BY id ASC
       LIMIT ? OFFSET ?`,
      [`%${search}%`, `%${search}%`, limit, cursor]
    );
    res.json({ data: rows, nextCursor: cursor + rows.length });
  } catch (err) {
    next(err);
  }
}

/**
 * Updates a customer by ID. Body may contain name, email, or phone. Requires valid JWT.
 */
export async function updateCustomer(req, res, next) {
  const { id } = req.params;
  try {
    const parseResult = updateCustomerSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ error: parseResult.error.errors.map(e => e.message).join(', ') });
    }
    const updates = parseResult.data;
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No fields provided for update' });
    }
    // Build query dynamically
    const fields = [];
    const values = [];
    for (const [key, value] of Object.entries(updates)) {
      fields.push(`${key} = ?`);
      values.push(value);
    }
    values.push(id);
    const connection = await pool.getConnection();
    try {
      const [result] = await connection.execute(
        `UPDATE customers SET ${fields.join(', ')} WHERE id = ?`,
        values
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({ error: 'Customer not found' });
      }
      const [rows] = await connection.execute('SELECT id, name, email, phone, created_at FROM customers WHERE id = ?', [id]);
      res.json(rows[0]);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'Email already exists' });
      } else {
        next(err);
      }
    } finally {
      connection.release();
    }
  } catch (err) {
    next(err);
  }
}

/**
 * Deletes a customer by ID. This implementation performs a hard delete. In a real
 * system you might want to soft-delete by setting a deleted_at column instead.
 */
export async function deleteCustomer(req, res, next) {
  const { id } = req.params;
  try {
    const [result] = await pool.execute('DELETE FROM customers WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Customer not found' });
    }
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}

/**
 * Internal endpoint to get a customer by ID without requiring JWT but requiring
 * a static service token. Used by other services. Returns 404 if not found.
 */
export async function getCustomerByIdInternal(req, res, next) {
  return getCustomerById(req, res, next);
}