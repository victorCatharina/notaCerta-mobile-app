import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "@supabase/supabase-js";
import { GeminiLabelOcrAdapter } from "./adapters/geminiLabelOcrAdapter.ts";
import { SupabaseReportRepository } from "./adapters/supabaseReportRepository.ts";
import { ReportCommunityPriceUseCase } from "./application/reportCommunityPriceUseCase.ts";
import {
  OcrLabelRequest,
  ReportDomainError,
  SubmitCommunityReportRequest,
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

    if (!supabaseUrl || !serviceRoleKey || !publishableKey) {
      return jsonResponse(
        { error: "Supabase environment not configured.", requestId },
        500,
        requestId
      );
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader) {
      throw new ReportDomainError(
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
      throw new ReportDomainError(
        "UNAUTHORIZED",
        401,
        "Sessão inválida ou expirada."
      );
    }

    const body = (await req.json().catch(() => null)) as
      | OcrLabelRequest
      | SubmitCommunityReportRequest
      | null;
    if (!body || !("mode" in body)) {
      throw new ReportDomainError(
        "INVALID_PAYLOAD",
        400,
        "Informe mode ('ocr_label' ou 'submit')."
      );
    }

    const repo = new SupabaseReportRepository(
      supabaseUrl,
      serviceRoleKey,
      logger
    );
    const ocr = new GeminiLabelOcrAdapter(geminiApiKey, logger);
    const useCase = new ReportCommunityPriceUseCase(repo, ocr, logger);

    if (body.mode === "ocr_label") {
      const result = await useCase.executeOcr({
        userId: userData.user.id,
        payload: body,
      });
      return jsonResponse(result, 200, requestId);
    }

    if (body.mode === "submit") {
      const result = await useCase.executeSubmit({
        userId: userData.user.id,
        payload: body,
      });
      return jsonResponse(result, 200, requestId);
    }

    throw new ReportDomainError(
      "INVALID_PAYLOAD",
      400,
      "Modo inválido. Use 'ocr_label' ou 'submit'."
    );
  } catch (err) {
    if (err instanceof ReportDomainError) {
      return jsonResponse(
        {
          code: err.code,
          error: err.message,
          ...(err.details ?? {}),
          requestId,
        },
        err.statusCode,
        requestId
      );
    }

    const message = err instanceof Error ? err.message : "Erro interno";
    logger.error("request_failed", { message });
    return jsonResponse(
      { code: "OCR_FAILED", error: message, requestId },
      500,
      requestId
    );
  }
});
