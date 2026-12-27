import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "@supabase/supabase-js";
import { NominatimGeocoder } from "./adapters/geocoderAdapter.ts";
import { SupabaseCommunityRepository } from "./adapters/supabaseCommunityRepository.ts";
import { IngestCommunityPricesUseCase } from "./application/ingestCommunityPricesUseCase.ts";
import {
  IngestCommunityPricesRequest,
  IngestDomainError,
} from "./domain/types.ts";
import { JsonLogger } from "./infrastructure/logger.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Expose-Headers": "x-request-id",
};

function jsonResponse(body: unknown, status = 200, requestId?: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      ...(requestId ? { "x-request-id": requestId } : {}),
      "Content-Type": "application/json",
      Connection: "keep-alive",
    },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  const requestId =
    req.headers.get("x-request-id")?.trim() || crypto.randomUUID();
  const logger = new JsonLogger(requestId);
  const startedAt = Date.now();

  if (req.method !== "POST") {
    return jsonResponse(
      { error: "Method not allowed", requestId },
      405,
      requestId
    );
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const publishableKey =
      Deno.env.get("SUPABASE_ANON_KEY") ??
      Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ??
      "";
    const configuredPepper = Deno.env.get("INGEST_HASH_PEPPER") ?? "";

    if (!supabaseUrl || !serviceRoleKey || !publishableKey) {
      logger.error("missing_supabase_env");
      return jsonResponse(
        { error: "Supabase environment not configured.", requestId },
        500,
        requestId
      );
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader) {
      throw new IngestDomainError(
        "UNAUTHORIZED",
        401,
        "Token de autenticação ausente."
      );
    }

    const authClient = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: authError } = await authClient.auth.getUser();
    if (authError || !userData.user) {
      throw new IngestDomainError(
        "UNAUTHORIZED",
        401,
        "Sessão inválida ou expirada."
      );
    }

    const hashPepper = configuredPepper || serviceRoleKey;
    if (!configuredPepper) {
      logger.warn("ingest_hash_pepper_fallback");
    }

    const body = (await req.json().catch(() => null)) as IngestCommunityPricesRequest | null;
    if (!body) {
      throw new IngestDomainError(
        "INVALID_PAYLOAD",
        400,
        "Corpo JSON inválido."
      );
    }

    const repo = new SupabaseCommunityRepository(
      supabaseUrl,
      serviceRoleKey,
      logger
    );
    const geocoder = new NominatimGeocoder(undefined, logger);
    const useCase = new IngestCommunityPricesUseCase(
      repo,
      geocoder,
      hashPepper,
      logger
    );

    const result = await useCase.execute({
      userId: userData.user.id,
      payload: body,
    });

    logger.info("request_completed", {
      statusCode: 200,
      durationMs: Date.now() - startedAt,
      status: result.status,
      observationsCreated: result.observationsCreated,
      promosDetected: result.promosDetected,
    });

    return jsonResponse(result, 200, requestId);
  } catch (err) {
    if (err instanceof IngestDomainError) {
      logger.warn("request_failed", {
        statusCode: err.statusCode,
        errorCode: err.code,
        message: err.message,
      });
      return jsonResponse(
        { code: err.code, error: err.message, requestId },
        err.statusCode,
        requestId
      );
    }

    const message = err instanceof Error ? err.message : "Erro interno";
    logger.error("request_failed", {
      statusCode: 500,
      errorCode: "INGESTION_FAILED",
      message,
    });
    return jsonResponse(
      { code: "INGESTION_FAILED", error: message, requestId },
      500,
      requestId
    );
  }
});
