import { z } from 'zod';
import axios from 'axios';
import pool from '../config/database.js';
import dotenv from 'dotenv';
import { v4 as uuidv4 } from 'uuid';

dotenv.config();

const createOrderSchema = z.object({
  customer_id: z.number().int().positive(),
  items: z.array(
    z.object({
      product_id: z.number().int().positive(),
      qty: z.number().int().positive(),
    })
  ).min(1),
});

const customersApiBase = process.env.CUSTOMERS_API_BASE || 'http://localhost:3001';
const serviceToken = process.env.SERVICE_TOKEN;

async function fetchCustomer(customerId) {
  try {
    const response = await axios.get(`${customersApiBase}/internal/customers/${customerId}`, {
      headers: { Authorization: `Bearer ${serviceToken}` },
    });
    return response.data;
  } catch (err) {
    if (err.response && err.response.status === 404) {
      return null;
    }
    throw err;
  }
}

/**
 * Creates a new order. Validates the customer via Customers API, checks product stock,
 * computes totals and inserts order and order items in a single transaction. Updates
 * product stock accordingly.
 */
export async function createOrder(req, res, next) {
  try {
    const parseResult = createOrderSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ error: parseResult.error.errors.map(e => e.message).join(', ') });
    }
    const { customer_id, items } = parseResult.data;
    // Validate customer
    const customer = await fetchCustomer(customer_id);
    if (!customer) {
      return res.status(400).json({ error: 'Invalid customer' });
    }
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      // Fetch product data with FOR UPDATE to lock rows
      const productIds = items.map(i => i.product_id);
      const placeholders = productIds.map(() => '?').join(',');
      const [productRows] = await conn.query(
        `SELECT id, price_cents, stock FROM products WHERE id IN (${placeholders}) FOR UPDATE`,
        productIds
      );
      // Map product id to product
      const productMap = {};
      for (const row of productRows) {
        productMap[row.id] = row;
      }
      // Check each item
      let total = 0;
      const itemRows = [];
      for (const item of items) {
        const product = productMap[item.product_id];
        if (!product) {
          await conn.rollback();
          return res.status(400).json({ error: `Product ${item.product_id} not found` });
        }
        if (product.stock < item.qty) {
          await conn.rollback();
          return res.status(400).json({ error: `Insufficient stock for product ${item.product_id}` });
        }
        const unitPrice = product.price_cents;
        const subtotal = unitPrice * item.qty;
        total += subtotal;
        itemRows.push({
          product_id: item.product_id,
          qty: item.qty,
          unit_price_cents: unitPrice,
          subtotal_cents: subtotal,
        });
      }
      // Insert order
      const [orderResult] = await conn.query(
        'INSERT INTO orders (customer_id, status, total_cents, created_at) VALUES (?, ?, ?, NOW())',
        [customer_id, 'CREATED', total]
      );
      const orderId = orderResult.insertId;
      // Insert order items
      for (const row of itemRows) {
        await conn.query(
          'INSERT INTO order_items (order_id, product_id, qty, unit_price_cents, subtotal_cents) VALUES (?, ?, ?, ?, ?)',
          [orderId, row.product_id, row.qty, row.unit_price_cents, row.subtotal_cents]
        );
        // Update stock
        await conn.query(
          'UPDATE products SET stock = stock - ? WHERE id = ?',
          [row.qty, row.product_id]
        );
      }
      await conn.commit();
      // Retrieve the newly created order with items
      const [orderRows] = await conn.query(
        'SELECT id, customer_id, status, total_cents, created_at FROM orders WHERE id = ?',
        [orderId]
      );
      const [itemResult] = await conn.query(
        'SELECT product_id, qty, unit_price_cents, subtotal_cents FROM order_items WHERE order_id = ?',
        [orderId]
      );
      const responseBody = {
        id: orderRows[0].id,
        customer_id: orderRows[0].customer_id,
        status: orderRows[0].status,
        total_cents: orderRows[0].total_cents,
        items: itemResult,
      };
      res.status(201).json(responseBody);
    } catch (err) {
      await conn.rollback();
      next(err);
    } finally {
      conn.release();
    }
  } catch (err) {
    next(err);
  }
}

/**
 * Retrieves an order by ID, including its items.
 */
export async function getOrderById(req, res, next) {
  const { id } = req.params;
  try {
    const [orderRows] = await pool.query(
      'SELECT id, customer_id, status, total_cents, created_at FROM orders WHERE id = ?',
      [id]
    );
    if (!orderRows.length) {
      return res.status(404).json({ error: 'Order not found' });
    }
    const [itemsRows] = await pool.query(
      'SELECT product_id, qty, unit_price_cents, subtotal_cents FROM order_items WHERE order_id = ?',
      [id]
    );
    const order = orderRows[0];
    order.items = itemsRows;
    res.json(order);
  } catch (err) {
    next(err);
  }
}

/**
 * Lists orders filtered by status and date range with pagination.
 */
export async function listOrders(req, res, next) {
  const status = req.query.status;
  const from = req.query.from;
  const to = req.query.to;
  const limit = parseInt(req.query.limit, 10) || 10;
  const cursor = parseInt(req.query.cursor, 10) || 0;
  const conditions = [];
  const values = [];
  if (status) {
    conditions.push('status = ?');
    values.push(status);
  }
  if (from) {
    conditions.push('created_at >= ?');
    values.push(from);
  }
  if (to) {
    conditions.push('created_at <= ?');
    values.push(to);
  }
  let whereClause = '';
  if (conditions.length) {
    whereClause = 'WHERE ' + conditions.join(' AND ');
  }
  try {
    const [rows] = await pool.query(
      `SELECT id, customer_id, status, total_cents, created_at FROM orders
       ${whereClause}
       ORDER BY id ASC
       LIMIT ? OFFSET ?`,
      [...values, limit, cursor]
    );
    res.json({ data: rows, nextCursor: cursor + rows.length });
  } catch (err) {
    next(err);
  }
}

/**
 * Confirms an order idempotently. Uses X-Idempotency-Key header to ensure multiple
 * requests with the same key return the same response. If the order is
 * already confirmed the existing response is returned. If the order is in
 * CREATED state, it is updated to CONFIRMED and an idempotency record is
 * stored.
 */
export async function confirmOrder(req, res, next) {
  const { id } = req.params;
  const idempotencyKey = req.headers['x-idempotency-key'];
  if (!idempotencyKey) {
    return res.status(400).json({ error: 'X-Idempotency-Key header is required' });
  }
  try {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      // Check for existing idempotency record
      const [existingKeyRows] = await conn.query(
        'SELECT status, response_body FROM idempotency_keys WHERE `key` = ? AND target_type = ? AND target_id = ?',
        [idempotencyKey, 'order_confirm', id]
      );
      if (existingKeyRows.length) {
        const existing = existingKeyRows[0];
        // If response_body exists, return it
        if (existing.response_body) {
          await conn.commit();
          return res.status(200).json(JSON.parse(existing.response_body));
        }
      } else {
        // Insert placeholder idempotency record
        await conn.query(
          'INSERT INTO idempotency_keys (`key`, target_type, target_id, status, created_at) VALUES (?, ?, ?, ?, NOW())',
          [idempotencyKey, 'order_confirm', id, 'IN_PROGRESS']
        );
      }
      // Fetch order
      const [orderRows] = await conn.query('SELECT id, status, total_cents, customer_id FROM orders WHERE id = ?', [id]);
      if (!orderRows.length) {
        await conn.rollback();
        return res.status(404).json({ error: 'Order not found' });
      }
      const order = orderRows[0];
      if (order.status === 'CONFIRMED') {
        // Already confirmed but no idempotency record; store and return
        const [itemsRows] = await conn.query('SELECT product_id, qty, unit_price_cents, subtotal_cents FROM order_items WHERE order_id = ?', [id]);
        const responseObj = {
          id: order.id,
          customer_id: order.customer_id,
          status: order.status,
          total_cents: order.total_cents,
          items: itemsRows,
        };
        const respStr = JSON.stringify(responseObj);
        await conn.query(
          'UPDATE idempotency_keys SET status = ?, response_body = ? WHERE `key` = ? AND target_type = ? AND target_id = ?',
          ['COMPLETED', respStr, idempotencyKey, 'order_confirm', id]
        );
        await conn.commit();
        return res.status(200).json(responseObj);
      }
      if (order.status !== 'CREATED') {
        await conn.rollback();
        return res.status(400).json({ error: `Order cannot be confirmed in status ${order.status}` });
      }
      // Update order to confirmed
      await conn.query('UPDATE orders SET status = ? WHERE id = ?', ['CONFIRMED', id]);
      // Retrieve items
      const [itemsRows] = await conn.query('SELECT product_id, qty, unit_price_cents, subtotal_cents FROM order_items WHERE order_id = ?', [id]);
      const responseObj = {
        id: order.id,
        customer_id: order.customer_id,
        status: 'CONFIRMED',
        total_cents: order.total_cents,
        items: itemsRows,
      };
      const responseStr = JSON.stringify(responseObj);
      // Update idempotency record
      await conn.query(
        'UPDATE idempotency_keys SET status = ?, response_body = ? WHERE `key` = ? AND target_type = ? AND target_id = ?',
        ['COMPLETED', responseStr, idempotencyKey, 'order_confirm', id]
      );
      await conn.commit();
      res.status(200).json(responseObj);
    } catch (err) {
      await conn.rollback();
      next(err);
    } finally {
      conn.release();
    }
  } catch (err) {
    next(err);
  }
}

/**
 * Cancels an order. For CREATED orders, cancels and restores stock. For
 * CONFIRMED orders, allows cancellation only if less than 10 minutes have
 * passed since the order's creation. Returns the updated order.
 */
export async function cancelOrder(req, res, next) {
  const { id } = req.params;
  try {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [orderRows] = await conn.query('SELECT id, status, total_cents, created_at FROM orders WHERE id = ?', [id]);
      if (!orderRows.length) {
        await conn.rollback();
        return res.status(404).json({ error: 'Order not found' });
      }
      const order = orderRows[0];
      if (order.status === 'CANCELED') {
        await conn.commit();
        const [itemsRows] = await conn.query('SELECT product_id, qty, unit_price_cents, subtotal_cents FROM order_items WHERE order_id = ?', [id]);
        return res.json({ ...order, items: itemsRows });
      }
      if (order.status === 'CREATED') {
        // Restore stock
        const [itemsRows] = await conn.query('SELECT product_id, qty FROM order_items WHERE order_id = ?', [id]);
        for (const item of itemsRows) {
          await conn.query('UPDATE products SET stock = stock + ? WHERE id = ?', [item.qty, item.product_id]);
        }
        // Update order status
        await conn.query('UPDATE orders SET status = ? WHERE id = ?', ['CANCELED', id]);
        const updatedOrder = { ...order, status: 'CANCELED' };
        await conn.commit();
        return res.json({ ...updatedOrder, items: itemsRows });
      }
      if (order.status === 'CONFIRMED') {
        // Check if within 10 minutes of creation
        const createdAt = new Date(order.created_at);
        const now = new Date();
        const diffMs = now.getTime() - createdAt.getTime();
        if (diffMs > 10 * 60 * 1000) {
          await conn.rollback();
          return res.status(400).json({ error: 'Confirmed orders can only be canceled within 10 minutes of creation' });
        }
        // Restore stock
        const [itemsRows] = await conn.query('SELECT product_id, qty FROM order_items WHERE order_id = ?', [id]);
        for (const item of itemsRows) {
          await conn.query('UPDATE products SET stock = stock + ? WHERE id = ?', [item.qty, item.product_id]);
        }
        await conn.query('UPDATE orders SET status = ? WHERE id = ?', ['CANCELED', id]);
        const updatedOrder = { ...order, status: 'CANCELED' };
        await conn.commit();
        return res.json({ ...updatedOrder, items: itemsRows });
      }
      await conn.rollback();
      return res.status(400).json({ error: `Cannot cancel order in status ${order.status}` });
    } catch (err) {
      await conn.rollback();
      next(err);
    } finally {
      conn.release();
    }
  } catch (err) {
    next(err);
  }
}