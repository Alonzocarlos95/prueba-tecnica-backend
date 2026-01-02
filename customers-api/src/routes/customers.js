import express from 'express';
import { authenticate, authenticateInternal } from '../middleware/auth.js';
import * as customersController from '../controllers/customersController.js';

const router = express.Router();

// Public endpoints requiring JWT authentication
router.post('/customers', authenticate, customersController.createCustomer);
router.get('/customers/:id', authenticate, customersController.getCustomerById);
router.get('/customers', authenticate, customersController.searchCustomers);
router.put('/customers/:id', authenticate, customersController.updateCustomer);
router.delete('/customers/:id', authenticate, customersController.deleteCustomer);

// Internal endpoint requiring service token
router.get('/internal/customers/:id', authenticateInternal, customersController.getCustomerByIdInternal);

export default router;