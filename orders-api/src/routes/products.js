import express from 'express';
import { authenticate } from '../middleware/auth.js';
import * as productsController from '../controllers/productsController.js';

const router = express.Router();

router.post('/products', authenticate, productsController.createProduct);
router.patch('/products/:id', authenticate, productsController.updateProduct);
router.get('/products/:id', authenticate, productsController.getProductById);
router.get('/products', authenticate, productsController.searchProducts);

export default router;