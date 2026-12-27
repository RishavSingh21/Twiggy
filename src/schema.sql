CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
  description text NOT NULL,  -- untrusted text: never send to a model
  lat double precision NOT NULL, lng double precision NOT NULL, rating real NOT NULL,
  open_hours text NOT NULL, is_open boolean NOT NULL, price_band int NOT NULL);
CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants,
  name text NOT NULL, veg_type text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly boolean NOT NULL, spice_level int NOT NULL, allergens text[] NOT NULL,
  price int NOT NULL CHECK (price > 0), prep_minutes int NOT NULL, rating real NOT NULL);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes (restaurant_id);
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY, email text UNIQUE, password_hash text,
  diet text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens text[] NOT NULL DEFAULT '{}', city text NOT NULL, address text NOT NULL DEFAULT '',
  lat double precision NOT NULL, lng double precision NOT NULL,
  budget int CHECK (budget > 0), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tokens (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL);
-- One cart per user, one restaurant per cart. version changes on every edit.
CREATE TABLE IF NOT EXISTS carts (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  restaurant_id text REFERENCES restaurants, version int NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id uuid NOT NULL REFERENCES carts ON DELETE CASCADE, dish_id text NOT NULL REFERENCES dishes,
  qty int NOT NULL CHECK (qty BETWEEN 1 AND 50), PRIMARY KEY (user_id, dish_id));
CREATE TABLE IF NOT EXISTS confirmations (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  cart_version int NOT NULL, total int NOT NULL, expires_at timestamptz NOT NULL, used_at timestamptz);
ALTER TABLE confirmations ADD COLUMN IF NOT EXISTS first_approved_at timestamptz;
CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants,
  confirmation_id uuid NOT NULL UNIQUE REFERENCES confirmations,
  items jsonb NOT NULL, total int NOT NULL, status text NOT NULL DEFAULT 'PLACED'
    CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  placed_at timestamptz NOT NULL DEFAULT now());
