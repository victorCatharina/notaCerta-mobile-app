import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "@supabase/supabase-js";
import { GeminiEnricher } from "./adapters/geminiEnricher.ts";
import { SefazHttpFetcher } from "./adapters/sefazHttpFetcher.ts";
import {
  SefazParserRegistry,
  SefazSpHtmlParser,
} from "./adapters/sefazSpHtmlParser.ts";
import { SupabaseCacheRepository } from "./adapters/supabaseCacheRepository.ts";
import { ExtractNfceUseCase } from "./application/extractNfceUseCase.ts";
import { NfceDomainError } from "./domain/types.ts";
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
    const geminiApiKey = Deno.env.get("GEMINI_API_KEY") ?? "";

    if (!supabaseUrl || !serviceRoleKey) {
      logger.error("missing_supabase_env");
      return jsonResponse(
        { error: "Supabase environment not configured.", requestId },
        500,
        requestId
      );
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    let userId: string | null = null;
    if (authHeader && publishableKey) {
      const authClient = createClient(supabaseUrl, publishableKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data, error: authError } = await authClient.auth.getUser();
      if (authError) {
        logger.warn("auth_get_user_failed", {
          error: authError.message,
        });
      }
      userId = data.user?.id ?? null;
    }

    const body = (await req.json().catch(() => null)) as {
      qrPayload?: string;
      forceRefresh?: boolean;
      cacheOnly?: boolean;
      clientHtml?: string;
    } | null;

    if (!body?.qrPayload || typeof body.qrPayload !== "string") {
      throw new NfceDomainError(
        "INVALID_QR_PAYLOAD",
        400,
        "O campo qrPayload é obrigatório."
      );
    }

    const hasClientHtml =
      typeof body.clientHtml === "string" && body.clientHtml.trim().length > 0;

    logger.info("request_started", {
      cacheOnly: Boolean(body.cacheOnly),
      forceRefresh: Boolean(body.forceRefresh),
      hasClientHtml,
      authenticated: Boolean(userId),
    });

    const parserRegistry = new SefazParserRegistry().register(
      new SefazSpHtmlParser()
    );
    const sefazFetcher = new SefazHttpFetcher(3, logger);
    const aiEnricher = new GeminiEnricher(geminiApiKey, logger);
    const cacheRepo = new SupabaseCacheRepository(
      supabaseUrl,
      serviceRoleKey,
      logger
    );

    const useCase = new ExtractNfceUseCase(
      sefazFetcher,
      parserRegistry,
      aiEnricher,
      cacheRepo,
      logger
    );

    if (body.cacheOnly && !body.forceRefresh) {
      const cached = await useCase.checkCache(body.qrPayload, requestId);
      logger.info("request_completed", {
        statusCode: 200,
        durationMs: Date.now() - startedAt,
        cacheOnly: true,
        cacheHit: Boolean(cached),
      });
      return jsonResponse(cached ?? { cacheHit: false }, 200, requestId);
    }

    const clientHtml = hasClientHtml ? body.clientHtml : undefined;

    if (clientHtml && !userId) {
      throw new NfceDomainError(
        "UNAUTHORIZED",
        401,
        "Autenticação obrigatória para enviar HTML capturado pelo cliente."
      );
    }

    const result = await useCase.execute({
      qrPayload: body.qrPayload,
      forceRefresh: Boolean(body.forceRefresh),
      userId,
      clientHtml,
      requestId,
    });

    logger.info("request_completed", {
      statusCode: 200,
      durationMs: Date.now() - startedAt,
      cacheHit: result.meta.cacheHit,
      extractionMode: result.meta.extractionMode,
      hasTotalMismatch: result.meta.hasTotalMismatch,
      itemsCount: result.draft.items.length,
    });

    return jsonResponse(result, 200, requestId);
  } catch (err) {
    if (err instanceof NfceDomainError) {
      logger.warn("request_failed", {
        statusCode: err.statusCode,
        durationMs: Date.now() - startedAt,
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
    const stack =
      err instanceof Error && err.stack ? err.stack.slice(0, 1200) : undefined;
    logger.error("request_failed", {
      statusCode: 500,
      durationMs: Date.now() - startedAt,
      errorCode: "AI_EXTRACTION_FAILED",
      message,
      stack,
    });
    return jsonResponse(
      { code: "AI_EXTRACTION_FAILED", error: message, requestId },
      500,
      requestId
    );
  }
});
