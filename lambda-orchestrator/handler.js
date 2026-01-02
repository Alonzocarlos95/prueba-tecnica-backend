import axios from 'axios';
import dotenv from 'dotenv';

// Load environment variables. In AWS the environment will already be loaded.
dotenv.config();

const customersApiBase = process.env.CUSTOMERS_API_BASE;
const ordersApiBase = process.env.ORDERS_API_BASE;
const serviceToken = process.env.SERVICE_TOKEN;

/**
 * Orchestrates the creation and confirmation of an order. This function is
 * triggered by an HTTP POST request. It performs the following steps:
 * 1. Validate the input body (customer_id, items, idempotency_key).
 * 2. Fetch the customer details from the Customers API (internal endpoint).
 * 3. Create the order via the Orders API.
 * 4. Confirm the order via the Orders API with the provided idempotency key.
 * 5. Return a consolidated response containing the customer and confirmed order.
 */
export const createAndConfirmOrder = async (event) => {
  try {
    const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
    const { customer_id, items, idempotency_key, correlation_id } = body || {};
    if (!customer_id || !items || !Array.isArray(items) || !items.length || !idempotency_key) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: 'Missing required fields: customer_id, items, idempotency_key' }),
      };
    }
    // Fetch customer from Customers API internal endpoint
    let customer;
    try {
      const customerRes = await axios.get(`${customersApiBase}/internal/customers/${customer_id}`, {
        headers: { Authorization: `Bearer ${serviceToken}` },
      });
      customer = customerRes.data;
    } catch (err) {
      if (err.response && err.response.status === 404) {
        return { statusCode: 400, body: JSON.stringify({ error: 'Invalid customer' }) };
      }
      throw err;
    }
    // Create order via Orders API
    let order;
    try {
      const createRes = await axios.post(`${ordersApiBase}/orders`, { customer_id, items }, {
        headers: { Authorization: `Bearer dummy-token-for-lambda` },
      });
      order = createRes.data;
    } catch (err) {
      if (err.response) {
        return { statusCode: err.response.status, body: JSON.stringify(err.response.data) };
      }
      throw err;
    }
    // Confirm order via Orders API using idempotency key
    let confirmedOrder;
    try {
      const confirmRes = await axios.post(`${ordersApiBase}/orders/${order.id}/confirm`, {}, {
        headers: {
          Authorization: `Bearer dummy-token-for-lambda`,
          'X-Idempotency-Key': idempotency_key,
        },
      });
      confirmedOrder = confirmRes.data;
    } catch (err) {
      if (err.response) {
        return { statusCode: err.response.status, body: JSON.stringify(err.response.data) };
      }
      throw err;
    }
    const response = {
      success: true,
      correlationId: correlation_id || null,
      data: {
        customer,
        order: confirmedOrder,
      },
    };
    return { statusCode: 201, body: JSON.stringify(response) };
  } catch (err) {
    console.error('Error orchestrating order:', err);
    return { statusCode: 500, body: JSON.stringify({ error: 'Internal Server Error' }) };
  }
};