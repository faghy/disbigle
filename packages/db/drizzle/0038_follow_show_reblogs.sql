ALTER TABLE "follow_requests" ADD COLUMN "show_reblogs" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "follows" ADD COLUMN "show_reblogs" boolean DEFAULT true NOT NULL;