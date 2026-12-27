import { createGoogleGenerativeAI } from "@ai-sdk/google";
import {
  generateText,
  stepCountIs,
  streamText,
  type ModelMessage,
} from "ai";
import type { DietType } from "@twiggy/shared";
import { buildGenieSystemPrompt } from "./prompt.js";
import { openMcpBridge } from "./mcp-bridge.js";
import {
  extractTurnConstraints,
  hasExplicitOrderConfirmation,
  type GenieState,
  type ToolExecutionTrace,
} from "./state.js";

export interface GenieUserProfile {
  name: string;
  city: string;
  diet: DietType;
  allergens: string[];
  defaultBudget: number | null;
}

export interface GenieChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface GenieRunInput {
  mcpUrl: string;
  bearerToken: string;
  userProfile: GenieUserProfile;
  state: GenieState;
  history: GenieChatMessage[];
  userMessage: string;
  currentCartSummary?: string;
  maxSteps?: number;
}

export interface GenieTurnResult {
  text: string;
  toolTraces: ToolExecutionTrace[];
  discoveredTools: string[];
  state: GenieState;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
  };
  latencyMs: number;
}

export type GenieStreamEvent =
  | { type: "status"; label: string }
  | { type: "text-delta"; delta: string }
  | { type: "tool-trace"; trace: ToolExecutionTrace }
  | { type: "state"; state: GenieState }
  | {
      type: "done";
      text: string;
      toolTraces: ToolExecutionTrace[];
      discoveredTools: string[];
      state: GenieState;
      usage: GenieTurnResult["usage"];
      latencyMs: number;
    }
  | { type: "error"; message: string };

const TOOL_STATUS_LABELS: Record<string, string> = {
  search_restaurants: "Searching safe restaurants...",
  get_menu: "Checking menu & allergens...",
  add_to_cart: "Updating your cart...",
  view_cart: "Checking your cart...",
  preview_order: "Calculating final total & ETA...",
  place_order: "Placing your confirmed order...",
  track_order: "Checking live order status...",
  cancel_order: "Cancelling order...",
};

export class GenieAgent {
  private readonly google;
  public readonly modelId: string;

  constructor(options: { apiKey: string; model?: string }) {
    if (!options.apiKey) {
      throw new Error("GOOGLE_GENERATIVE_AI_API_KEY is required for Genie.");
    }
    this.google = createGoogleGenerativeAI({ apiKey: options.apiKey });
    this.modelId = (options.model || "gemini-3.5-flash-lite").trim();
  }

  private static readonly DIET_STRICTNESS: Record<DietType, number> = {
    nonveg: 0,
    eggetarian: 1,
    veg: 2,
    jain: 3,
  };

  private prepareState(
    baseState: GenieState,
    userMessage: string,
    profile: GenieUserProfile
  ): { nextState: GenieState; userExplicitlyConfirmed: boolean } {
    const constraints = extractTurnConstraints(userMessage);
    const currentEffective = baseState.dietOverride ?? profile.diet;
    let nextDietOverride = baseState.dietOverride;
    if (
      constraints.dietTighten &&
      GenieAgent.DIET_STRICTNESS[constraints.dietTighten] >
        GenieAgent.DIET_STRICTNESS[currentEffective]
    ) {
      nextDietOverride = constraints.dietTighten;
    }

    const mergedExtraAllergens = constraints.extraAllergens
      ? [...new Set([...baseState.extraAllergens, ...constraints.extraAllergens])]
      : baseState.extraAllergens;

    const nextState: GenieState = {
      ...baseState,
      currentIntent: userMessage.slice(0, 200),
      dietOverride: nextDietOverride,
      extraAllergens: mergedExtraAllergens,
      dietaryRestrictions: {
        diet: profile.diet,
        allergens: [...profile.allergens],
      },
      ...(constraints.budget !== undefined
        ? { budgetConstraint: constraints.budget }
        : {}),
      ...(constraints.maxEta !== undefined
        ? { maxEtaMinutes: constraints.maxEta }
        : {}),
      ...(constraints.spice !== undefined
        ? { spicePreference: constraints.spice }
        : {}),
    };
    const userExplicitlyConfirmed = hasExplicitOrderConfirmation(userMessage);
    return { nextState, userExplicitlyConfirmed };
  }

  private finalizeStateAfterTurn(
    state: GenieState,
    hadPendingHighValueBefore: boolean,
    assistantText: string
  ): GenieState {
    const next: GenieState = { ...state };
    // Once a preview with highValueRequiresExtraConfirm=true has been delivered
    // to the user in an assistant response, allow the NEXT explicit user yes to pass.
    if (
      next.pendingConfirmationId &&
      next.pendingHighValueConfirm &&
      !next.highValueConfirmPrompted &&
      !hadPendingHighValueBefore
    ) {
      next.highValueConfirmPrompted = true;
    } else if (
      next.pendingConfirmationId &&
      next.pendingHighValueConfirm &&
      !next.highValueConfirmPrompted &&
      /2,?000|high[\s-]?value|confirm.*again|second confirmation/i.test(
        assistantText
      )
    ) {
      next.highValueConfirmPrompted = true;
    }
    return next;
  }

  async runTurn(input: GenieRunInput): Promise<GenieTurnResult> {
    const started = Date.now();
    const { nextState, userExplicitlyConfirmed } = this.prepareState(
      input.state,
      input.userMessage,
      input.userProfile
    );
    const hadPendingHighValueBefore = nextState.pendingHighValueConfirm;

    const bridge = await openMcpBridge({
      mcpUrl: input.mcpUrl,
      bearerToken: input.bearerToken,
      state: nextState,
      userExplicitlyConfirmed,
    });

    try {
      const system = buildGenieSystemPrompt({
        userName: input.userProfile.name,
        city: input.userProfile.city,
        diet: input.userProfile.diet,
        allergens: input.userProfile.allergens,
        defaultBudget: input.userProfile.defaultBudget,
        state: bridge.state,
        currentCartSummary: input.currentCartSummary,
      });

      const messages: ModelMessage[] = [
        ...input.history.map((m) => ({ role: m.role, content: m.content })),
        { role: "user", content: input.userMessage },
      ];

      const result = await generateText({
        model: this.google(this.modelId),
        system,
        messages,
        tools: bridge.tools,
        stopWhen: stepCountIs(input.maxSteps ?? 8),
        temperature: 0.2,
      });

      const finalState = this.finalizeStateAfterTurn(
        bridge.state,
        hadPendingHighValueBefore,
        result.text
      );

      const u = result.totalUsage ?? result.usage;
      return {
        text: result.text,
        toolTraces: bridge.traces,
        discoveredTools: bridge.discoveredToolNames,
        state: finalState,
        usage: {
          inputTokens: u?.inputTokens ?? null,
          outputTokens: u?.outputTokens ?? null,
          totalTokens: u?.totalTokens ?? null,
        },
        latencyMs: Date.now() - started,
      };
    } finally {
      await bridge.close();
    }
  }

  async *streamTurn(input: GenieRunInput): AsyncGenerator<GenieStreamEvent> {
    const started = Date.now();
    const { nextState, userExplicitlyConfirmed } = this.prepareState(
      input.state,
      input.userMessage,
      input.userProfile
    );
    const hadPendingHighValueBefore = nextState.pendingHighValueConfirm;

    yield { type: "status", label: "Connecting to MCP tools..." };

    const emittedTraces: ToolExecutionTrace[] = [];
    const bridge = await openMcpBridge({
      mcpUrl: input.mcpUrl,
      bearerToken: input.bearerToken,
      state: nextState,
      userExplicitlyConfirmed,
      onToolTrace: (trace) => {
        emittedTraces.push(trace);
      },
    });

    try {
      yield { type: "status", label: "Thinking..." };

      const system = buildGenieSystemPrompt({
        userName: input.userProfile.name,
        city: input.userProfile.city,
        diet: input.userProfile.diet,
        allergens: input.userProfile.allergens,
        defaultBudget: input.userProfile.defaultBudget,
        state: bridge.state,
        currentCartSummary: input.currentCartSummary,
      });

      const messages: ModelMessage[] = [
        ...input.history.map((m) => ({ role: m.role, content: m.content })),
        { role: "user", content: input.userMessage },
      ];

      const streamResult = streamText({
        model: this.google(this.modelId),
        system,
        messages,
        tools: bridge.tools,
        stopWhen: stepCountIs(input.maxSteps ?? 8),
        temperature: 0.2,
      });

      let fullText = "";
      let flushedTraceCount = 0;

      for await (const part of streamResult.fullStream) {
        while (flushedTraceCount < emittedTraces.length) {
          yield { type: "tool-trace", trace: emittedTraces[flushedTraceCount++]! };
        }
        if (part.type === "tool-call") {
          const toolName = (part as { toolName?: string }).toolName ?? "";
          yield {
            type: "status",
            label: TOOL_STATUS_LABELS[toolName] ?? `Running ${toolName}...`,
          };
        } else if (part.type === "tool-result" || part.type === "tool-error") {
          while (flushedTraceCount < emittedTraces.length) {
            yield { type: "tool-trace", trace: emittedTraces[flushedTraceCount++]! };
          }
          yield { type: "status", label: "Preparing reply..." };
        } else if (part.type === "text-delta") {
          const delta =
            (part as { text?: string; textDelta?: string }).text ??
            (part as { textDelta?: string }).textDelta ??
            "";
          if (delta) {
            fullText += delta;
            yield { type: "text-delta", delta };
          }
        }
      }

      while (flushedTraceCount < emittedTraces.length) {
        yield { type: "tool-trace", trace: emittedTraces[flushedTraceCount++]! };
      }

      const finalState = this.finalizeStateAfterTurn(
        bridge.state,
        hadPendingHighValueBefore,
        fullText
      );
      let totalUsage: {
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
      } | null = null;
      try {
        totalUsage = await streamResult.totalUsage;
      } catch {
        totalUsage = null;
      }

      yield { type: "state", state: finalState };
      yield {
        type: "done",
        text: fullText,
        toolTraces: bridge.traces,
        discoveredTools: bridge.discoveredToolNames,
        state: finalState,
        usage: {
          inputTokens: totalUsage?.inputTokens ?? null,
          outputTokens: totalUsage?.outputTokens ?? null,
          totalTokens: totalUsage?.totalTokens ?? null,
        },
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      yield {
        type: "error",
        message: err instanceof Error ? err.message : "Streaming error occurred",
      };
    } finally {
      await bridge.close();
    }
  }
}
