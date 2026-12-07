/**
 * Class A application-service inventory (Spec §6.6 scope, V2.4.2).
 * The Groq endpoint is operator-configured trusted traffic: exact
 * configured origin + destination classification, no source-derived URLs.
 */
import { GROQ_BASE_URL, GROQ_MODEL } from "../../config.js";
import { assertClassAHostPublic, validateClassAEndpoint } from "./security.js";

export type ClassAInventory = {
  groqBaseUrlOrigin: string;
  groqModel: string;
  tls: "required-https";
  hostClassification: string;
  error: string | null;
};

export async function assessClassAInventory(
  opts: { baseUrl?: string; model?: string; allowLocalException?: boolean } = {}
): Promise<ClassAInventory> {
  const baseUrl = opts.baseUrl ?? GROQ_BASE_URL;
  const model = opts.model ?? GROQ_MODEL;
  try {
    const u = validateClassAEndpoint(baseUrl, { allowLocalException: opts.allowLocalException });
    if (!opts.allowLocalException) {
      await assertClassAHostPublic(u.hostname);
    }
    return {
      groqBaseUrlOrigin: u.origin,
      groqModel: model,
      tls: "required-https",
      hostClassification: opts.allowLocalException ? "local_exception_recorded" : "public_verified",
      error: null,
    };
  } catch (e) {
    return {
      groqBaseUrlOrigin: "(invalid)",
      groqModel: model,
      tls: "required-https",
      hostClassification: "invalid",
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
