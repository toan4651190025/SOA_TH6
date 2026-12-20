const express = require('express');
const verifyToken = require('./authMiddleware');
const orderController = require('./orderController');

const router = express.Router();

router.use(verifyToken);
router.get('/order_items', orderController.listItems);
router.get('/order_items/:id', orderController.getItem);
router.post('/order_items', orderController.createItem);
router.put('/order_items/:id', orderController.updateItem);
router.delete('/order_items/:id', orderController.removeItem);
router.get('/orders', orderController.list);
router.get('/orders/:id', orderController.get);
router.post('/orders', orderController.create);
router.put('/orders/:id', orderController.update);
router.delete('/orders/:id', orderController.remove);

module.exports = router;
