const express = require('express');
const verifyToken = require('./authMiddleware');
const productController = require('./productController');

const router = express.Router();

router.use(verifyToken);
router.get('/', productController.list);
router.get('/:id', productController.get);
router.post('/', productController.create);
router.put('/:id', productController.update);
router.delete('/:id', productController.remove);

module.exports = router;
