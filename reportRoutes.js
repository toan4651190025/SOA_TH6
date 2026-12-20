const express = require('express');
const verifyToken = require('./authMiddleware');
const reportController = require('./reportController');

const router = express.Router();

router.use(verifyToken);
router.get('/products', reportController.listProducts);
router.get('/products/:id', reportController.getProduct);
router.post('/products', reportController.createProducts);
router.delete('/products/:id', reportController.removeProduct);
router.get('/orders', reportController.listOrders);
router.get('/orders/:id', reportController.getOrder);
router.post('/orders', reportController.createOrders);
router.delete('/orders/:id', reportController.removeOrder);

module.exports = router;
