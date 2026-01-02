-- Seed data for the order management system

-- Insert customers
INSERT INTO customers (name, email, phone) VALUES
('ACME Corp', 'ops@acme.com', '+593-123-456-789'),
('Globex Inc', 'contact@globex.com', '+593-987-654-321');

-- Insert products
INSERT INTO products (sku, name, price_cents, stock) VALUES
('PROD-001', 'Laptop Pro 15"', 129900, 10),
('PROD-002', 'Wireless Mouse', 19900, 50),
('PROD-003', 'Mechanical Keyboard', 74900, 30);

