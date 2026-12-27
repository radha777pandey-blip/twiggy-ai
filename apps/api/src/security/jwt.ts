import crypto from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import type { UserRole } from "@twiggy/shared";

const JWT_ISSUER = "twiggy-ai-api";
const JWT_AUDIENCE = "twiggy-ai-client";

export interface AuthTokenPayload {
  sub: string;
  role: UserRole;
  isEval: boolean;
  jti: string;
}

export class JwtService {
  private readonly key: Uint8Array;

  constructor(secret: string) {
    if (secret.length < 32) {
      throw new Error("JWT secret must be at least 32 characters.");
    }
    this.key = new TextEncoder().encode(secret);
  }

  async sign(
    claims: { userId: string; role: UserRole; isEval: boolean },
    expiresIn: string
  ): Promise<string> {
    const jti = crypto.randomBytes(16).toString("base64url");
    return new SignJWT({
      role: claims.role,
      isEval: claims.isEval,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(claims.userId)
      .setJti(jti)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(this.key);
  }

  async verify(token: string): Promise<AuthTokenPayload> {
    const { payload } = await jwtVerify(token, this.key, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ["HS256"],
    });

    if (typeof payload.sub !== "string" || !payload.sub) {
      throw new Error("Missing subject claim");
    }
    const role = payload.role;
    if (role !== "USER" && role !== "EVAL" && role !== "ADMIN") {
      throw new Error("Invalid role claim");
    }
    return {
      sub: payload.sub,
      role,
      isEval: Boolean(payload.isEval),
      jti: typeof payload.jti === "string" ? payload.jti : "",
    };
  }
}
