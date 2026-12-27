import type { FastifyReply, FastifyRequest } from "fastify";
import type { PrismaClient } from "@twiggy/database";
import type { UserRole } from "@twiggy/shared";
import { UnauthorizedError } from "../errors.js";
import type { JwtService } from "../security/jwt.js";

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  isEval: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    authUser: AuthenticatedUser | null;
  }
}

export function extractBearerToken(headerValue?: string): string | null {
  if (!headerValue) return null;
  const parts = headerValue.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  if (parts[0]!.toLowerCase() !== "bearer") return null;
  return parts[1] || null;
}

export function createAuthMiddleware(
  jwtService: JwtService,
  prisma: PrismaClient
) {
  return async function requireAuth(
    request: FastifyRequest,
    _reply: FastifyReply
  ): Promise<void> {
    const token = extractBearerToken(request.headers.authorization);
    if (!token) {
      throw new UnauthorizedError("Missing or malformed Bearer token.");
    }

    let claims;
    try {
      claims = await jwtService.verify(token);
    } catch {
      throw new UnauthorizedError("Invalid or expired authentication token.");
    }

    // Confirm user still exists in PostgreSQL (prevents stale tokens after deletion)
    const user = await prisma.user.findUnique({
      where: { id: claims.sub },
      select: { id: true, role: true },
    });
    if (!user) {
      throw new UnauthorizedError("User associated with token no longer exists.");
    }

    request.authUser = {
      id: user.id,
      role: user.role,
      isEval: claims.isEval,
    };
  };
}
