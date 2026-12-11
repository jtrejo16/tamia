CREATE TABLE "store_product_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"mime_type" text NOT NULL,
	"data" text NOT NULL,
	"bytes" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_product_images_mime_valid" CHECK ("store_product_images"."mime_type" in ('image/jpeg', 'image/png'))
);
--> statement-breakpoint
CREATE TABLE "store_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"category" text,
	"price_cents" integer NOT NULL,
	"option_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_products_price_nonneg" CHECK ("store_products"."price_cents" >= 0),
	CONSTRAINT "store_products_options_max" CHECK (cardinality("store_products"."option_names") <= 3)
);
--> statement-breakpoint
CREATE TABLE "store_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"option_values" text[] DEFAULT '{}'::text[] NOT NULL,
	"sku" text,
	"price_cents" integer,
	"stock" integer,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_variants_price_nonneg" CHECK ("store_variants"."price_cents" is null or "store_variants"."price_cents" >= 0),
	CONSTRAINT "store_variants_stock_nonneg" CHECK ("store_variants"."stock" is null or "store_variants"."stock" >= 0)
);
--> statement-breakpoint
ALTER TABLE "store_product_images" ADD CONSTRAINT "store_product_images_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_product_images" ADD CONSTRAINT "store_product_images_product_id_store_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."store_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_product_images" ADD CONSTRAINT "store_product_images_variant_id_store_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."store_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_products" ADD CONSTRAINT "store_products_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_variants" ADD CONSTRAINT "store_variants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_variants" ADD CONSTRAINT "store_variants_product_id_store_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."store_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_product_images_product_idx" ON "store_product_images" USING btree ("tenant_id","product_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "store_products_tenant_name_uq" ON "store_products" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE INDEX "store_products_tenant_category_idx" ON "store_products" USING btree ("tenant_id","category");--> statement-breakpoint
CREATE UNIQUE INDEX "store_variants_product_values_uq" ON "store_variants" USING btree ("product_id","option_values");--> statement-breakpoint
CREATE INDEX "store_variants_tenant_product_idx" ON "store_variants" USING btree ("tenant_id","product_id");
-- Aislamiento por negocio (igual que el resto de las tablas con tenant_id).
ALTER TABLE store_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_products FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON store_products
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
ALTER TABLE store_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_variants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON store_variants
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
ALTER TABLE store_product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_product_images FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON store_product_images
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON store_products, store_variants, store_product_images TO empleado_app;
