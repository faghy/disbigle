ALTER TYPE "public"."notification_type" ADD VALUE 'hug' BEFORE 'poll';--> statement-breakpoint
ALTER TABLE "likes" ADD COLUMN "hug" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "likes_hug_idx" ON "likes" USING btree ("post_id") WHERE "likes"."hug";