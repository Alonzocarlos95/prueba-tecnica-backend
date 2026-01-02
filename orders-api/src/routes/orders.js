import express from 'express';
import { authenticate } from '../middleware/auth.js';
import * as ordersController from '../controllers/ordersController.js';

const router = express.Router();

// Create order
router.post('/orders', authenticate, ordersController.createOrder);
// Get order details
router.get('/orders/:id', authenticate, ordersController.getOrderById);
// List orders
router.get('/orders', authenticate, ordersController.listOrders);
// Confirm order idempotently
router.post('/orders/:id/confirm', authenticate, ordersController.confirmOrder);
// Cancel order
router.post('/orders/:id/cancel', authenticate, ordersController.cancelOrder);

export default router;