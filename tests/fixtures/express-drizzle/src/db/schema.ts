import { pgTable, text } from "drizzle-orm/pg-core";

export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
});

export const projects = pgTable("projects", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  title: text("title").notNull(),
});

export const files = pgTable("files", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  objectKey: text("object_key").notNull(),
});
