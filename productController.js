const products = require('./productRepository');

function parseProductId(value) {
  if (!/^[1-9]\d*$/.test(value)) {
    return null;
  }

  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function validateProduct(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return 'A product object is required.';
  }

  const { name, description, price, quantity } = body;
  const cost = body.cost;
  if (
    typeof name !== 'string'
    || name.trim().length === 0
    || name.trim().length > 255
  ) {
    return 'name must be a non-empty string with at most 255 characters.';
  }
  if (typeof description !== 'string') {
    return 'description must be a string.';
  }
  if (
    typeof price !== 'number'
    || !Number.isFinite(price)
    || price < 0
    || price > 99999999.99
    || Math.abs(price * 100 - Math.round(price * 100)) > 1e-8
  ) {
    return 'price must be a number between 0 and 99999999.99 with at most 2 decimal places.';
  }
  if (
    cost !== undefined
    && (
      typeof cost !== 'number'
      || !Number.isFinite(cost)
      || cost < 0
      || cost > 99999999.99
      || Math.abs(cost * 100 - Math.round(cost * 100)) > 1e-8
    )
  ) {
    return 'cost must be a number between 0 and 99999999.99 with at most 2 decimal places.';
  }
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 2147483647) {
    return 'quantity must be a non-negative 32-bit integer.';
  }

  return {
    name: name.trim(),
    description,
    price,
    cost,
    quantity
  };
}

function list(req, res) {
  return res.json(products.getAll());
}

function get(req, res) {
  const id = parseProductId(req.params.id);
  if (id === null) {
    return res.status(400).json({ message: 'Product id must be a positive integer.' });
  }

  const product = products.getById(id);
  if (!product) {
    return res.status(404).json({ message: 'Product not found.' });
  }

  return res.json(product);
}

function create(req, res) {
  const product = validateProduct(req.body);
  if (typeof product === 'string') {
    return res.status(400).json({ message: product });
  }

  return res.status(201).json(products.create(product));
}

function update(req, res) {
  const id = parseProductId(req.params.id);
  if (id === null) {
    return res.status(400).json({ message: 'Product id must be a positive integer.' });
  }

  const existingProduct = products.getById(id);
  if (!existingProduct) {
    return res.status(404).json({ message: 'Product not found.' });
  }

  const product = validateProduct(req.body);
  if (typeof product === 'string') {
    return res.status(400).json({ message: product });
  }

  if (product.cost === undefined) {
    product.cost = existingProduct.cost;
  }
  const updatedProduct = products.update(id, product);
  return res.json(updatedProduct);
}

function remove(req, res) {
  const id = parseProductId(req.params.id);
  if (id === null) {
    return res.status(400).json({ message: 'Product id must be a positive integer.' });
  }

  if (!products.remove(id)) {
    return res.status(404).json({ message: 'Product not found.' });
  }

  return res.status(204).end();
}

module.exports = { create, get, list, remove, update };
