import { getRepository } from "@/server/context";
import { handler, json } from "@/server/security/http";

export const GET = handler(async () => {
  await getRepository();
  return json({ status: "ok", protocol_version: "1.0.0", database: "sqlite" });
});
