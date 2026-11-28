import {
  BatchCreateItemsQuery,
  BatchCreateItemsRequest,
  type BatchCreateItemsResponse,
  CreateFolderRequest,
  CreateItemRequest,
  DeleteItemQuery,
  IdParams,
  IfMatch,
  SyncQuery,
  UpdateFolderRequest,
  UpdateItemRequest,
} from "@pm/api";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { assertRecentReauth, getAuth } from "../auth/sessions";
import type { Ctx } from "../context";
import { requestMeta } from "../events";
import { parse } from "../http/validate";
import { VaultRepo } from "./repo";

function ifMatch(req: FastifyRequest): number {
  const raw = req.headers["if-match"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return parse(IfMatch, value?.replaceAll('"', ""));
}

export function vaultRoutes(app: FastifyInstance, ctx: Ctx): void {
  const repo = (req: FastifyRequest) => new VaultRepo(ctx.db, getAuth(req).userId, ctx.now);

  app.get("/sync", async (req) => {
    const { since } = parse(SyncQuery, req.query);
    return repo(req).sync(since);
  });

  app.post("/items", async (req, reply) => {
    const body = parse(CreateItemRequest, req.body);
    const [record] = await repo(req).createItems([body]);
    return reply.status(201).send(record);
  });

  app.post("/items/batch", { bodyLimit: 20 * 1024 * 1024 }, async (req, reply) => {
    const { import: isImport } = parse(BatchCreateItemsQuery, req.query);
    if (isImport) assertRecentReauth(req, ctx.now());
    const { items } = parse(BatchCreateItemsRequest, req.body);
    const created = await repo(req).createItems(items, isImport ? requestMeta(req) : undefined);
    const response: BatchCreateItemsResponse = { items: created };
    return reply.status(201).send(response);
  });

  app.put("/items/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const expected = ifMatch(req);
    return repo(req).updateItem(id, expected, parse(UpdateItemRequest, req.body));
  });

  app.delete("/items/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const { permanent } = parse(DeleteItemQuery, req.query);
    if (!permanent) return repo(req).trashItem(id);
    await repo(req).purgeItem(id);
    return reply.status(204).send();
  });

  app.post("/items/:id/restore", async (req) => {
    const { id } = parse(IdParams, req.params);
    return repo(req).restoreItem(id);
  });

  app.post("/folders", async (req, reply) => {
    const body = parse(CreateFolderRequest, req.body);
    return reply.status(201).send(await repo(req).createFolder(body));
  });

  app.put("/folders/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const expected = ifMatch(req);
    return repo(req).updateFolder(id, expected, parse(UpdateFolderRequest, req.body));
  });

  app.delete("/folders/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    await repo(req).deleteFolder(id);
    return reply.status(204).send();
  });
}
