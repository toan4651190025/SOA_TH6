const reports = require('./reportRepository');

const MAX_AMOUNT_CENTS = 9999999999;

function parseId(value, label) {
  if (!/^[1-9]\d*$/.test(value)) {
    return { error: `${label} must be a positive integer.` };
  }
  const id = Number(value);
  return Number.isSafeInteger(id) ? { id } : { error: `${label} must be a positive integer.` };
}

function toCents(value, label) {
  if (
    typeof value !== 'number'
    || !Number.isFinite(value)
    || value < 0
    || value > 99999999.99
    || Math.abs(value * 100 - Math.round(value * 100)) > 1e-8
  ) {
    throw Object.assign(new Error(`Source service returned an invalid ${label}.`), { status: 502 });
  }
  return Math.round(value * 100);
}

async function fetchServiceData(url, authorization, entity) {
  let response;
  try {
    response = await fetch(url, {
      headers: { Authorization: authorization },
      signal: AbortSignal.timeout(5000)
    });
  } catch (error) {
    throw Object.assign(new Error(`${entity} service is unavailable.`), { status: 502 });
  }
  if (!response.ok) {
    throw Object.assign(new Error(`${entity} service returned HTTP ${response.status}.`), { status: 502 });
  }
  try {
    return await response.json();
  } catch (error) {
    throw Object.assign(new Error(`${entity} service returned invalid JSON.`), { status: 502 });
  }
}

async function getSourceData(req, includeProducts = true) {
  const productBase = (process.env.PRODUCT_SERVICE_URL || 'http://localhost:3001').replace(/\/+$/, '');
  const orderBase = (process.env.ORDER_SERVICE_URL || 'http://localhost:3002').replace(/\/+$/, '');
  const authorization = req.get('Authorization');
  const [products, orders] = await Promise.all([
    includeProducts
      ? fetchServiceData(`${productBase}/products`, authorization, 'Product')
      : Promise.resolve([]),
    fetchServiceData(`${orderBase}/orders`, authorization, 'Order')
  ]);
  if (!Array.isArray(products) || !Array.isArray(orders)) {
    throw Object.assign(new Error('Source services returned an invalid report dataset.'), { status: 502 });
  }

  for (const product of products) {
    if (
      !product
      || !Number.isSafeInteger(product.id)
      || product.id <= 0
      || typeof product.name !== 'string'
      || !Number.isInteger(product.quantity)
      || product.quantity < 0
    ) {
      throw Object.assign(new Error('Product service returned invalid product data.'), { status: 502 });
    }
    toCents(product.cost, 'product cost');
  }

  const orderIds = new Set();
  const normalizedOrders = orders.map((order) => {
    if (
      !order
      || !Number.isSafeInteger(order.id)
      || order.id <= 0
      || orderIds.has(order.id)
      || !['pending', 'completed', 'cancelled'].includes(order.status)
      || typeof order.created_at !== 'string'
      || !Array.isArray(order.items)
    ) {
      throw Object.assign(new Error('Order service returned invalid order data.'), { status: 502 });
    }
    orderIds.add(order.id);
    const revenueCents = toCents(order.total_amount, 'order total');
    const productItems = new Map();
    for (const item of order.items) {
      if (
        !item
        || !Number.isSafeInteger(item.product_id)
        || item.product_id <= 0
        || typeof item.product_name !== 'string'
        || item.product_name.length === 0
        || !Number.isInteger(item.quantity)
        || item.quantity <= 0
      ) {
        throw Object.assign(new Error('Order service returned invalid order item data.'), { status: 502 });
      }
      const unitCostCents = toCents(item.unit_cost, 'order item cost');
      const existing = productItems.get(item.product_id) || { quantity: 0, costCents: 0, revenueCents: 0 };
      existing.quantity += item.quantity;
      existing.costCents += unitCostCents * item.quantity;
      existing.revenueCents += toCents(item.unit_price, 'order item price') * item.quantity;
      if (
        !Number.isSafeInteger(existing.quantity)
        || existing.costCents > MAX_AMOUNT_CENTS
        || existing.revenueCents > MAX_AMOUNT_CENTS
      ) {
        throw Object.assign(new Error(`Order ${order.id} exceeds report limits.`), { status: 502 });
      }
      productItems.set(item.product_id, existing);
    }

    const itemRevenueCents = [...productItems.values()]
      .reduce((sum, item) => sum + item.revenueCents, 0);
    if (order.status === 'completed' && itemRevenueCents !== revenueCents) {
      throw Object.assign(
        new Error(`Order ${order.id} total does not match its saved order items.`),
        { status: 502 }
      );
    }
    const costCents = order.status === 'completed'
      ? [...productItems.values()].reduce((sum, item) => sum + item.costCents, 0)
      : 0;
    if (costCents > MAX_AMOUNT_CENTS) {
      throw Object.assign(new Error(`Order ${order.id} exceeds report limits.`), { status: 502 });
    }
    const items = [...productItems].map(([productId, item]) => ({
      product_id: productId,
      product_name: order.items.find((orderItem) => orderItem.product_id === productId).product_name,
      quantity: order.status === 'completed' ? item.quantity : 0,
      revenue: order.status === 'completed' ? item.revenueCents / 100 : 0,
      cost: order.status === 'completed' ? item.costCents / 100 : 0
    }));

    return {
      id: order.id,
      status: order.status,
      created_at: order.created_at,
      total_revenue: order.status === 'completed' ? revenueCents / 100 : 0,
      total_cost: costCents / 100,
      items
    };
  });

  const productsById = new Map(products.map((product) => [product.id, product]));
  for (const order of normalizedOrders) {
    for (const item of order.items) {
      if (!productsById.has(item.product_id)) {
        productsById.set(item.product_id, {
          id: item.product_id,
          name: item.product_name,
          quantity: 0,
          cost: 0
        });
      }
    }
  }

  return { products: [...productsById.values()], orders: normalizedOrders };
}

function listProducts(req, res) {
  return res.json(reports.getAllProducts());
}

function getProduct(req, res) {
  const parsed = parseId(req.params.id, 'Product id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  const report = reports.getProductById(parsed.id);
  if (!report) {
    return res.status(404).json({ message: 'Product report not found. Generate product reports first.' });
  }
  return res.json(report);
}

async function createProducts(req, res) {
  const { products, orders } = await getSourceData(req);
  const result = reports.syncProducts(products, orders);
  return res.status(201).json({
    message: 'Product reports generated.',
    count: result.length,
    reports: result
  });
}

function removeProduct(req, res) {
  const parsed = parseId(req.params.id, 'Product id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  if (!reports.removeProduct(parsed.id)) {
    return res.status(404).json({ message: 'Product report not found.' });
  }
  return res.status(204).end();
}

function listOrders(req, res) {
  return res.json(reports.getAllOrders());
}

function getOrder(req, res) {
  const parsed = parseId(req.params.id, 'Order id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  const report = reports.getOrderById(parsed.id);
  if (!report) {
    return res.status(404).json({ message: 'Order report not found. Generate order reports first.' });
  }
  return res.json(report);
}

async function createOrders(req, res) {
  const { orders } = await getSourceData(req, false);
  const result = reports.syncOrders(orders);
  return res.status(201).json({
    message: 'Order reports generated.',
    count: result.length,
    reports: result
  });
}

function removeOrder(req, res) {
  const parsed = parseId(req.params.id, 'Order id');
  if (parsed.error) {
    return res.status(400).json({ message: parsed.error });
  }
  if (!reports.removeOrder(parsed.id)) {
    return res.status(404).json({ message: 'Order report not found.' });
  }
  return res.status(204).end();
}

module.exports = {
  createOrders,
  createProducts,
  getOrder,
  getProduct,
  listOrders,
  listProducts,
  removeOrder,
  removeProduct
};
