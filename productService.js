require('dotenv').config();

const express = require('express');
const productRoutes = require('./productRoutes');
const corsMiddleware = require('./corsMiddleware');

if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is not set. Configure it in .env before starting the service.');
  process.exit(1);
}

const app = express();
const port = Number(process.env.PRODUCT_PORT) || 3001;

app.use(express.json({ limit: '10kb' }));
app.use(corsMiddleware);
app.get('/', (req, res) => {
  return res.json({
    message: 'Product Management Service',
    endpoints: {
      list: 'GET /products',
      get: 'GET /products/:id',
      create: 'POST /products',
      update: 'PUT /products/:id',
      delete: 'DELETE /products/:id'
    }
  });
});
app.use('/products', productRoutes);

app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    return res.status(400).json({ message: 'Invalid JSON request body.' });
  }

  console.error(error);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
    ? error.status
    : 500;
  return res.status(status).json({
    message: status === 500 ? 'Internal server error.' : error.message
  });
});

app.listen(port, () => {
  console.log(`Product Management Service is listening at http://localhost:${port}`);
});
