const orders = require('./orderRepository');

const MAX_AMOUNT = 99999999.99;

function parseId(value, label) {
  if (!/^[1-9]\d*$/.test(value)) {
    return { error: `${label} must be a positive integer.` };
  }
  const id = Number(value);
  return Number.isSafeInteger(id) ? { id } : { error: `${label} must be a positive integer.` };
}

function validateQuantity(value) {
  return Number.isInteger(value) && value > 0 && value <= 2147483647;
}

function validateProduct(product) {
  return product
    && Number.isSafeInteger(product.id)
    && product.id > 0
    && typeof product.name === 'string'
    && product.name.length > 0
    && typeof product.price === 'number'
    && Number.isFinite(product.price)
    && product.price >= 0
    && product.price <= MAX_AMOUNT
    && Math.abs(product.price * 100 - Math.round(product.price * 100)) <= 1e-8
    && typeof product.cost === 'number'
    && Number.isFinite(product.cost)
    && product.cost >= 0
    && product.cost <= MAX_AMOUNT
    && Math.abs(product.cost * 100 - Math.round(product.cost * 100)) <= 1e-8
    && Number.isInteger(product.quantity)
    && product.quantity >= 0;
}

async function getProduct(req, productId) {
  const baseUrl = process.env.PRODUCT_SERVICE_URL || 'http://localhost:3001';
  let response;
  try {
    response = await fetch(`${baseUrl.replace(/\/+$/, '')}/products/${productId}`, {
      headers: { Authorization: req.get('Authorization') },
      signal: AbortSignal.timeout(5000)
    });
  } catch (error) {
    throw Object.assign(new Error('Product service is unavailable.'), { status: 502 });
  }

  if (response.status === 404) {
    throw Object.assign(new Error(`Product ${productId} was not found.`), { status: 404 });
  }
  if (!response.ok) {
    throw Object.assign(new Error('Product service rejected the inventory request.'), { status: 502 });
  }

  let product;
  try {
    product = await response.json();
  } catch (error) {
    throw Object.assign(new Error('Product service returned an invalid response.'), { status: 502 });
  }
  if (!validateProduct(product)) {
    throw Object.assign(new Error('Product service returned invalid product data.'), { status: 502 });
  }
  return product;
}

async function prepareItem(req, productId, quantity) {
  const product = await getProduct(req, productId);
  if (quantity > product.quantity) {
    throw Object.assign(
      new Error(`Insufficient stock for product ${productId}. Available quantity: ${product.quantity}.`),
      { status: 409 }
    );
  }
  return {
    product_id: product.id,
    product_name: product.name,
    quantity,
    unit_price: product.price,
    unit_cost: product.cost
  };
}

function validateCustomer(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return 'An order object is required.';
  }
  if (
    typeof body.customer_name !== 'string'
    || body.customer_name.trim().length === 0
    || body.customer_name.trim().length > 255
  ) {
    return 'customer_name must be a non-empty string with at most 255 characters.';
  }
  if (
    typeof body.customer_email !== 'string'
    || body.customer_email.trim().length === 0
    || body.customer_email.trim().length > 255
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.customer_email.trim())
  ) {
    return 'customer_email must be a valid email address with at most 255 characters.';
  }
  return null;
}

function validateItems(items) {
  if (items === undefined) {
    return null;
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
    return 'items must contain between 1 and 100 products.';
  }
  if (items.some((item) => (
    !item
    || typeof item !== 'object'
    || !Number.isSafeInteger(item.product_id)
    || item.product_id <= 0
    || !validateQuantity(item.quantity)
  ))) {
    return 'Each item must contain a positive integer product_id and quantity.';
  }
  return null;
}

function list(req, res) {
  return res.json(orders.getAll());
}

function get(req, res) {
  const parsed = parseId(req.params.id, 'Order id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  const order = orders.getById(parsed.id);
  if (!order) {
    return res.status(404).json({ message: 'Order not found.' });
  }
  return res.json(order);
}

async function create(req, res) {
  const customerError = validateCustomer(req.body);
  if (customerError) {
    return res.status(400).json({ message: customerError });
  }
  const itemsError = validateItems(req.body.items);
  if (itemsError) {
    return res.status(400).json({ message: itemsError });
  }

  const quantities = new Map();
  const requestedItems = req.body.items || [];
  for (const item of requestedItems) {
    const quantity = (quantities.get(item.product_id) || 0) + item.quantity;
    if (!validateQuantity(quantity)) {
      return res.status(400).json({ message: 'Combined product quantity exceeds the supported limit.' });
    }
    quantities.set(item.product_id, quantity);
  }

  const items = await Promise.all(
    [...quantities].map(([productId, quantity]) => prepareItem(req, productId, quantity))
  );
  return res.status(201).json(orders.create({
    customer_name: req.body.customer_name.trim(),
    customer_email: req.body.customer_email.trim(),
    items
  }));
}

function update(req, res) {
  const parsed = parseId(req.params.id, 'Order id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  const { status } = req.body || {};
  if (!['pending', 'completed', 'cancelled'].includes(status)) {
    return res.status(400).json({ message: 'status must be pending, completed, or cancelled.' });
  }
  const order = orders.updateStatus(parsed.id, status);
  if (!order) {
    return res.status(404).json({ message: 'Order not found.' });
  }
  return res.json(order);
}

function remove(req, res) {
  const parsed = parseId(req.params.id, 'Order id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  if (!orders.remove(parsed.id)) {
    return res.status(404).json({ message: 'Order not found.' });
  }
  return res.status(204).end();
}

function listItems(req, res) {
  return res.json(orders.getAllItems());
}

function getItem(req, res) {
  const parsed = parseId(req.params.id, 'Order item id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  const item = orders.getItemById(parsed.id);
  if (!item) {
    return res.status(404).json({ message: 'Order item not found.' });
  }
  return res.json(item);
}

async function createItem(req, res) {
  const { order_id: orderId, product_id: productId, quantity } = req.body || {};
  if (
    !Number.isSafeInteger(orderId)
    || orderId <= 0
    || !Number.isSafeInteger(productId)
    || productId <= 0
    || !validateQuantity(quantity)
  ) {
    return res.status(400).json({
      message: 'order_id, product_id, and quantity must be positive integers.'
    });
  }
  if (!orders.getById(orderId)) {
    return res.status(404).json({ message: 'Order not found.' });
  }
  const item = await prepareItem(req, productId, quantity);
  return res.status(201).json(orders.createItem({ ...item, order_id: orderId }));
}

async function updateItem(req, res) {
  const parsed = parseId(req.params.id, 'Order item id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  const { order_id: orderId, product_id: productId, quantity } = req.body || {};
  if (
    !Number.isSafeInteger(orderId)
    || orderId <= 0
    || !Number.isSafeInteger(productId)
    || productId <= 0
    || !validateQuantity(quantity)
  ) {
    return res.status(400).json({
      message: 'order_id, product_id, and quantity must be positive integers.'
    });
  }
  if (!orders.getItemById(parsed.id)) {
    return res.status(404).json({ message: 'Order item not found.' });
  }
  if (!orders.getById(orderId)) {
    return res.status(404).json({ message: 'Order not found.' });
  }
  const item = await prepareItem(req, productId, quantity);
  const updatedItem = orders.updateItem(parsed.id, { ...item, order_id: orderId });
  return res.json(updatedItem);
}

function removeItem(req, res) {
  const parsed = parseId(req.params.id, 'Order item id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  if (!orders.removeItem(parsed.id)) {
    return res.status(404).json({ message: 'Order item not found.' });
  }
  return res.status(204).end();
}

module.exports = {
  create,
  createItem,
  get,
  getItem,
  list,
  listItems,
  remove,
  removeItem,
  update,
  updateItem
};
