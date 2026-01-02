# Backend Technical Test – Node.js, MySQL, Docker & Serverless

This repository contains a minimal backend system composed of two REST APIs (**Customers API** and **Orders API**) and a **Lambda Orchestrator**. The services are written in Node.js (JavaScript/ES Modules) with Express, run against a MySQL database, are documented using OpenAPI and can be started together via Docker Compose. The Lambda orchestrator is built with the Serverless Framework and exposes a single HTTP endpoint that orchestrates the creation and confirmation of an order.

## Repository structure

```
prueba-tecnica-backend/
├── customers-api/          # Express API for managing customers
│   ├── src/
│   │   ├── config/
│   │   ├── controllers/
│   │   ├── middleware/
│   │   └── routes/
│   ├── scripts/            # Migration and seed scripts
│   ├── openapi.yaml        # OpenAPI 3.0 specification
│   ├── Dockerfile
│   └── .env.example
├── orders-api/             # Express API for managing products and orders
│   ├── src/
│   │   ├── config/
│   │   ├── controllers/
│   │   ├── middleware/
│   │   └── routes/
│   ├── scripts/
│   ├── openapi.yaml
│   ├── Dockerfile
│   └── .env.example
├── lambda-orchestrator/    # Serverless function for order orchestration
│   ├── handler.js
│   ├── serverless.yml
│   ├── package.json
│   └── .env.example
├── db/
│   ├── schema.sql          # MySQL schema definition
│   └── seed.sql            # Sample data to populate the database
├── docker-compose.yml      # Compose file to run MySQL and APIs
└── README.md               # This guide
```

## Getting started locally

### Prerequisites

- **Docker** and **Docker Compose** installed (tested with Docker 20.x and Compose 1.29+).
- Node.js 20+ and npm if you intend to run the services outside of Docker.

### Clone and set up environment variables

```bash
git clone <your-fork-url> prueba-tecnica-backend
cd prueba-tecnica-backend

# Copy environment examples for each service
cp customers-api/.env.example customers-api/.env
cp orders-api/.env.example orders-api/.env
cp lambda-orchestrator/.env.example lambda-orchestrator/.env

# (Optional) adjust values such as DB credentials, JWT secrets or service tokens
```

### Start MySQL and APIs with Docker Compose

```bash
# Build images and start containers in detached mode
docker-compose build
docker-compose up -d

# Verify that services are running
curl http://localhost:3001/health   # → {"status":"ok"}
curl http://localhost:3002/health   # → {"status":"ok"}
```

The first time you run the services you need to prepare the database:

```bash
# Run database migrations to create tables
docker-compose exec customers-api npm run migrate

# Seed initial data (customers, products)
docker-compose exec customers-api npm run seed
```

> **Note:** Both APIs share the same database. Running the migrate/seed scripts from either API is sufficient.

### Installing dependencies for local development (without Docker)

If you prefer to run the services directly on your machine without Docker, make sure to install the Node.js dependencies before starting each API. From the project root run:

```bash
# Install dependencies for the Customers API
cd customers-api && npm install && cd ..

# Install dependencies for the Orders API
cd orders-api && npm install && cd ..

# Install dependencies for the Lambda orchestrator
cd lambda-orchestrator && npm install && cd ..

# Now you can start the services individually
cd customers-api && npm start
# In another terminal
cd orders-api && npm start
```

The error `Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'express'` typically means that dependencies have not been installed. Running `npm install` in each service directory resolves this issue.

### API authentication

All public endpoints require a JWT passed in the `Authorization` header as `Bearer <token>`. For simplicity this project does not implement a login endpoint—the token can be generated manually using the secret defined in the `.env` files. Internal service calls between APIs use a static service token defined by `SERVICE_TOKEN`.

### Using the Customers API (port `3001`)

**Create a customer**

```bash
curl -X POST http://localhost:3001/customers \
  -H "Authorization: Bearer <your-jwt>" \
  -H "Content-Type: application/json" \
  -d '{"name":"ACME","email":"ops@acme.com","phone":"+593-555-1234"}'
```

**Search customers**

```bash
curl -H "Authorization: Bearer <your-jwt>" http://localhost:3001/customers?search=acme&limit=5
```

**Get, update or delete a customer**

```bash
curl -H "Authorization: Bearer <your-jwt>" http://localhost:3001/customers/1
curl -X PUT -H "Authorization: Bearer <your-jwt>" -H "Content-Type: application/json" \
  -d '{"phone":"+593-123-9999"}' http://localhost:3001/customers/1
curl -X DELETE -H "Authorization: Bearer <your-jwt>" http://localhost:3001/customers/1
```

Internal access (used by Orders API) is provided via `/internal/customers/{id}` and requires the service token.

### Using the Orders API (port `3002`)

**Create a product**

```bash
curl -X POST http://localhost:3002/products \
  -H "Authorization: Bearer <your-jwt>" \
  -H "Content-Type: application/json" \
  -d '{"sku":"PROD-XYZ","name":"Gadget","price_cents":9900,"stock":100}'
```

**Create an order**

```bash
curl -X POST http://localhost:3002/orders \
  -H "Authorization: Bearer <your-jwt>" \
  -H "Content-Type: application/json" \
  -d '{"customer_id":1,"items":[{"product_id":2,"qty":3}]}'
```

**Confirm an order** (idempotent)

```bash
curl -X POST http://localhost:3002/orders/1/confirm \
  -H "Authorization: Bearer <your-jwt>" \
  -H "X-Idempotency-Key: abc-123"
```

If the same `X-Idempotency-Key` is sent again the API returns the previously stored response.

**Cancel an order**

```bash
curl -X POST http://localhost:3002/orders/1/cancel \
  -H "Authorization: Bearer <your-jwt>"
```

Cancelling a `CREATED` order restores the stock. Cancelling a `CONFIRMED` order is only allowed within 10 minutes of creation.

### Running the Lambda Orchestrator locally

The Lambda orchestrator uses the Serverless Framework. It exposes a single HTTP endpoint that validates the customer, creates an order and immediately confirms it. You can run it locally using `serverless-offline`.

```bash
cd lambda-orchestrator
npm install
npm run start

# In a separate terminal invoke the orchestrator
curl -X POST http://localhost:3000/orchestrator/create-and-confirm-order \
  -H "Content-Type: application/json" \
  -d '{
    "customer_id": 1,
    "items": [ { "product_id": 2, "qty": 3 } ],
    "idempotency_key": "abc-123",
    "correlation_id": "req-789"
  }'
```

The response has the shape:

```json
{
  "success": true,
  "correlationId": "req-789",
  "data": {
    "customer": { "id": 1, "name": "ACME Corp", "email": "ops@acme.com", "phone": "+593-123-456-789", "created_at": "..." },
    "order": { "id": 1, "customer_id": 1, "status": "CONFIRMED", "total_cents": 389700, "items": [ { "product_id": 2, "qty": 3, "unit_price_cents": 129900, "subtotal_cents": 389700 } ] }
  }
}
```

### Deploying the Lambda to AWS

To deploy the orchestrator to AWS you need an AWS account and have your credentials configured locally. Update the environment variables in `lambda-orchestrator/.env` to point to publicly reachable URLs of your Customers and Orders APIs (e.g. using ngrok or an API gateway). Then run:

```bash
cd lambda-orchestrator
npm install
npm run deploy
```

After deployment the Serverless Framework will output an HTTPS URL for the function. You can call it with the same JSON payload as shown above.

## Contributing and testing

- The APIs include basic validation using [Zod](https://github.com/colinhacks/zod) and use parameterised SQL queries to avoid injection.
- Error handling is centralised via Express middleware. HTTP status codes are returned according to the error encountered.
- The repository can be extended with unit/integration tests by adding scripts under a `test` folder and updating the `test` scripts in the package.json files.

## License

This project is provided for technical evaluation purposes and has no specific license.