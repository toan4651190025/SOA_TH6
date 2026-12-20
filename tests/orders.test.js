const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { login, startTestServer } = require('./testServer');

test('order and order-item APIs check stock and maintain order totals', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'order-service-'));
  const authServer = await startTestServer();
  const productServer = await startTestServer({
    entryPoint: 'productService.js',
    env: { PRODUCT_DB_PATH: path.join(directory, 'products.sqlite') }
  });

  const orderServer = await startTestServer({
    entryPoint: 'orderService.js',
    env: {
      ORDER_DB_PATH: path.join(directory, 'orders.sqlite'),
      PRODUCT_SERVICE_URL: productServer.baseUrl
    }
  });

  try {
    const dashboard = await fetch(`${orderServer.baseUrl}/`);
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.headers.get('content-type'), /text\/html/);
    const authPreflight = await fetch(`${authServer.baseUrl}/`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:3002' }
    });
    assert.equal(authPreflight.status, 204);
    assert.equal(authPreflight.headers.get('access-control-allow-origin'), 'http://localhost:3002');

    const { body: loginBody } = await login(authServer.baseUrl);
    const headers = {
      Authorization: `Bearer ${loginBody.token}`,
      'Content-Type': 'application/json'
    };
    const productResponse = await fetch(`${productServer.baseUrl}/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Keyboard',
        description: 'Mechanical keyboard',
        price: 89.99,
        quantity: 5
      })
    });
    assert.equal(productResponse.status, 201);
    const product = await productResponse.json();

    const unauthorized = await fetch(`${orderServer.baseUrl}/orders`);
    assert.equal(unauthorized.status, 401);

    const invalidStock = await fetch(`${orderServer.baseUrl}/orders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customer_name: 'Ada Lovelace',
        customer_email: 'ada@example.com',
        items: [{ product_id: product.id, quantity: 6 }]
      })
    });
    assert.equal(invalidStock.status, 409);

    const createResponse = await fetch(`${orderServer.baseUrl}/orders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customer_name: 'Ada Lovelace',
        customer_email: 'ada@example.com',
        items: [
          { product_id: product.id, quantity: 2 },
          { product_id: product.id, quantity: 1 }
        ]
      })
    });
    assert.equal(createResponse.status, 201);
    const order = await createResponse.json();
    assert.equal(order.status, 'pending');
    assert.equal(order.total_amount, 269.97);
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].quantity, 3);
    assert.equal(order.items[0].product_name, 'Keyboard');

    const listResponse = await fetch(`${orderServer.baseUrl}/orders`, { headers });
    assert.equal(listResponse.status, 200);
    assert.deepEqual(await listResponse.json(), [order]);
    const orderResponse = await fetch(`${orderServer.baseUrl}/orders/${order.id}`, { headers });
    assert.deepEqual(await orderResponse.json(), order);

    const invalidStatus = await fetch(`${orderServer.baseUrl}/orders/${order.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ status: 'shipped' })
    });
    assert.equal(invalidStatus.status, 400);
    const statusResponse = await fetch(`${orderServer.baseUrl}/orders/${order.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ status: 'completed' })
    });
    assert.equal((await statusResponse.json()).status, 'completed');

    const createItemResponse = await fetch(`${orderServer.baseUrl}/order_items`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        order_id: order.id,
        product_id: product.id,
        quantity: 1
      })
    });
    assert.equal(createItemResponse.status, 201);
    const item = await createItemResponse.json();
    assert.equal(item.total_price, 89.99);
    const orderWithNewItem = await (await fetch(
      `${orderServer.baseUrl}/orders/${order.id}`,
      { headers }
    )).json();
    assert.equal(orderWithNewItem.total_amount, 359.96);

    const updateItemResponse = await fetch(`${orderServer.baseUrl}/order_items/${item.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        order_id: order.id,
        product_id: product.id,
        quantity: 2
      })
    });
    assert.equal((await updateItemResponse.json()).total_price, 179.98);
    const itemList = await fetch(`${orderServer.baseUrl}/order_items`, { headers });
    assert.equal((await itemList.json()).length, 2);
    const itemDetail = await fetch(`${orderServer.baseUrl}/order_items/${item.id}`, { headers });
    assert.equal((await itemDetail.json()).quantity, 2);

    const deleteItemResponse = await fetch(`${orderServer.baseUrl}/order_items/${item.id}`, {
      method: 'DELETE',
      headers
    });
    assert.equal(deleteItemResponse.status, 204);
    const orderAfterItemDelete = await (await fetch(
      `${orderServer.baseUrl}/orders/${order.id}`,
      { headers }
    )).json();
    assert.equal(orderAfterItemDelete.total_amount, 269.97);

    const deleteOrderResponse = await fetch(`${orderServer.baseUrl}/orders/${order.id}`, {
      method: 'DELETE',
      headers
    });
    assert.equal(deleteOrderResponse.status, 204);
    assert.deepEqual(await (await fetch(
      `${orderServer.baseUrl}/order_items`,
      { headers }
    )).json(), []);
  } finally {
    await orderServer.stop();
    await productServer.stop();
    await authServer.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('purchase workflow creates an order, adds an item, and updates stock', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'purchase-workflow-'));
  const authServer = await startTestServer();
  const productServer = await startTestServer({
    entryPoint: 'productService.js',
    env: { PRODUCT_DB_PATH: path.join(directory, 'products.sqlite') }
  });
  const orderServer = await startTestServer({
    entryPoint: 'orderService.js',
    env: {
      ORDER_DB_PATH: path.join(directory, 'orders.sqlite'),
      PRODUCT_SERVICE_URL: productServer.baseUrl
    }
  });

  try {
    const { body: loginBody } = await login(authServer.baseUrl);
    const headers = {
      Authorization: `Bearer ${loginBody.token}`,
      'Content-Type': 'application/json'
    };
    const productResponse = await fetch(`${productServer.baseUrl}/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Keyboard',
        description: 'Mechanical keyboard',
        price: 89.99,
        cost: 55,
        quantity: 5
      })
    });
    const product = await productResponse.json();

    const orderResponse = await fetch(`${orderServer.baseUrl}/orders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customer_name: 'Ada Lovelace',
        customer_email: 'ada@example.com'
      })
    });
    assert.equal(orderResponse.status, 201);
    const order = await orderResponse.json();
    assert.equal(order.total_amount, 0);
    assert.deepEqual(order.items, []);

    const itemResponse = await fetch(`${orderServer.baseUrl}/order_items`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        order_id: order.id,
        product_id: product.id,
        quantity: 2
      })
    });
    assert.equal(itemResponse.status, 201);

    const updateResponse = await fetch(`${productServer.baseUrl}/products/${product.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        name: product.name,
        description: product.description,
        price: product.price,
        cost: product.cost,
        quantity: product.quantity - 2
      })
    });
    assert.equal(updateResponse.status, 200);
    assert.equal((await updateResponse.json()).quantity, 3);

    const completedOrder = await (await fetch(
      `${orderServer.baseUrl}/orders/${order.id}`,
      { headers }
    )).json();
    assert.equal(completedOrder.total_amount, 179.98);
    assert.equal(completedOrder.items[0].quantity, 2);
  } finally {
    await orderServer.stop();
    await productServer.stop();
    await authServer.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
