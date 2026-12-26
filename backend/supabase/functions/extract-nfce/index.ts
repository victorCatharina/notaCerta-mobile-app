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

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
      Connection: "keep-alive",
    },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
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
      return jsonResponse(
        { error: "Supabase environment not configured." },
        500
      );
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    let userId: string | null = null;
    if (authHeader && publishableKey) {
      const authClient = createClient(supabaseUrl, publishableKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data } = await authClient.auth.getUser();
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

    const parserRegistry = new SefazParserRegistry().register(
      new SefazSpHtmlParser()
    );
    const sefazFetcher = new SefazHttpFetcher(3);
    const aiEnricher = new GeminiEnricher(geminiApiKey);
    const cacheRepo = new SupabaseCacheRepository(supabaseUrl, serviceRoleKey);

    const useCase = new ExtractNfceUseCase(
      sefazFetcher,
      parserRegistry,
      aiEnricher,
      cacheRepo
    );

    if (body.cacheOnly && !body.forceRefresh) {
      const cached = await useCase.checkCache(body.qrPayload);
      return jsonResponse(cached ?? { cacheHit: false }, 200);
    }

    const clientHtml =
      typeof body.clientHtml === "string" && body.clientHtml.trim().length > 0
        ? body.clientHtml
        : undefined;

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
    });

    return jsonResponse(result, 200);
  } catch (err) {
    if (err instanceof NfceDomainError) {
      return jsonResponse(
        { code: err.code, error: err.message },
        err.statusCode
      );
    }
    const message = err instanceof Error ? err.message : "Erro interno";
    return jsonResponse(
      { code: "AI_EXTRACTION_FAILED", error: message },
      500
    );
  }
});
