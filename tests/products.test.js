const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { login, startTestServer } = require('./testServer');

test('product CRUD is persistent and requires a valid JWT', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'product-service-'));
  const authServer = await startTestServer();
  const server = await startTestServer({
    entryPoint: 'productService.js',
    env: { PRODUCT_DB_PATH: path.join(directory, 'products.sqlite') }
  });

  try {
    const { body: loginBody } = await login(authServer.baseUrl);
    const headers = {
      Authorization: `Bearer ${loginBody.token}`,
      'Content-Type': 'application/json'
    };
    const productInput = {
      name: 'Keyboard',
      description: 'Mechanical keyboard',
      price: 89.99,
      cost: 50,
      quantity: 12
    };

    const unauthorized = await fetch(`${server.baseUrl}/products`);
    assert.equal(unauthorized.status, 401);

    const createResponse = await fetch(`${server.baseUrl}/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify(productInput)
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    assert.equal(created.name, productInput.name);
    assert.equal(created.price, productInput.price);
    assert.equal(created.cost, productInput.cost);
    assert.equal(created.quantity, productInput.quantity);
    assert.ok(created.id > 0);
    assert.ok(created.created_at);
    assert.ok(created.updated_at);

    const listResponse = await fetch(`${server.baseUrl}/products`, { headers });
    assert.equal(listResponse.status, 200);
    assert.deepEqual(await listResponse.json(), [created]);

    const getResponse = await fetch(`${server.baseUrl}/products/${created.id}`, { headers });
    assert.equal(getResponse.status, 200);
    assert.deepEqual(await getResponse.json(), created);

    const updatedInput = { ...productInput, name: 'Updated keyboard', quantity: 8 };
    const updateResponse = await fetch(`${server.baseUrl}/products/${created.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(updatedInput)
    });
    assert.equal(updateResponse.status, 200);
    const updated = await updateResponse.json();
    assert.equal(updated.name, updatedInput.name);
    assert.equal(updated.quantity, updatedInput.quantity);

    const legacyUpdateInput = { ...updatedInput };
    delete legacyUpdateInput.cost;
    const legacyUpdateResponse = await fetch(`${server.baseUrl}/products/${created.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(legacyUpdateInput)
    });
    assert.equal(legacyUpdateResponse.status, 200);
    assert.equal((await legacyUpdateResponse.json()).cost, productInput.cost);

    const missingResponse = await fetch(`${server.baseUrl}/products/999999`, { headers });
    assert.equal(missingResponse.status, 404);

    const deleteResponse = await fetch(`${server.baseUrl}/products/${created.id}`, {
      method: 'DELETE',
      headers
    });
    assert.equal(deleteResponse.status, 204);

    const deletedResponse = await fetch(`${server.baseUrl}/products/${created.id}`, { headers });
    assert.equal(deletedResponse.status, 404);
  } finally {
    await server.stop();
    await authServer.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('product creation rejects invalid fields', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'product-service-'));
  const authServer = await startTestServer();
  const server = await startTestServer({
    entryPoint: 'productService.js',
    env: { PRODUCT_DB_PATH: path.join(directory, 'products.sqlite') }
  });

  try {
    const { body: loginBody } = await login(authServer.baseUrl);
    const response = await fetch(`${server.baseUrl}/products`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${loginBody.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name: ' ',
        description: 'Invalid product',
        price: -1,
        quantity: -2
      })
    });

    assert.equal(response.status, 400);
  } finally {
    await server.stop();
    await authServer.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
