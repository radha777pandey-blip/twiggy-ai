import crypto from "node:crypto";
import type { PrismaClient } from "@twiggy/database";
import {
  DietTypeSchema,
  EvalTokenInputSchema,
  getDefaultCoordinatesForCity,
  normalizeCity,
  type DietType,
  type EvalTokenInput,
} from "@twiggy/shared";
import { expandUserAllergens } from "@twiggy/guardrails";
import { z } from "zod";
import {
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  BadRequestError,
} from "../errors.js";
import { hashPassword, verifyPassword } from "../security/password.js";
import type { JwtService } from "../security/jwt.js";
import type { AppConfig } from "../config.js";

export const SignupInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(128),
  diet: DietTypeSchema.default("veg"),
  allergens: z.array(z.string().trim().min(1).max(64)).max(32).default([]),
  city: z.string().trim().min(2).max(80).default("Bengaluru"),
  defaultBudget: z.number().int().positive().max(100000).nullable().optional(),
  address: z
    .object({
      label: z.string().trim().min(1).max(40).default("Home"),
      line1: z.string().trim().min(3).max(200),
      line2: z.string().trim().max(200).optional(),
      pincode: z.string().trim().max(12).optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
    })
    .optional(),
});

export const LoginInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});

export const UpdateProfileInputSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  diet: DietTypeSchema.optional(),
  allergens: z.array(z.string().trim().min(1).max(64)).max(32).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  defaultBudget: z.number().int().positive().max(100000).nullable().optional(),
  defaultAddressId: z.string().min(1).nullable().optional(),
});

export const CreateAddressInputSchema = z.object({
  label: z.string().trim().min(1).max(40).default("Home"),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(80),
  pincode: z.string().trim().max(12).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  isDefault: z.boolean().default(false),
});

export interface SafeUserProfile {
  id: string;
  name: string;
  email: string;
  role: "USER" | "EVAL" | "ADMIN";
  diet: DietType;
  allergens: string[];
  city: string;
  defaultBudget: number | null;
  defaultAddressId: string | null;
  defaultAddress: {
    id: string;
    label: string;
    line1: string;
    line2: string | null;
    city: string;
    pincode: string | null;
    lat: number;
    lng: number;
    isDefault: boolean;
  } | null;
  addresses: Array<{
    id: string;
    label: string;
    line1: string;
    line2: string | null;
    city: string;
    pincode: string | null;
    lat: number;
    lng: number;
    isDefault: boolean;
  }>;
  isEvalUser: boolean;
}

const TX_OPTIONS = { maxWait: 10000, timeout: 20000 } as const;

export class AuthService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly jwtService: JwtService,
    private readonly config: AppConfig
  ) {}

  async signup(input: z.infer<typeof SignupInputSchema>): Promise<{
    token: string;
    user: SafeUserProfile;
  }> {
    const city = normalizeCity(input.city);
    const allergens = expandUserAllergens(input.allergens);
    const existing = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictError(
        "EMAIL_ALREADY_EXISTS",
        "An account with this email already exists."
      );
    }

    const passwordHash = await hashPassword(input.password);
    const coords =
      input.address?.lat != null && input.address?.lng != null
        ? { lat: input.address.lat, lng: input.address.lng }
        : getDefaultCoordinatesForCity(city);

    const userId = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: input.name,
          email: input.email,
          passwordHash,
          role: "USER",
        },
        select: { id: true },
      });

      const address = await tx.address.create({
        data: {
          userId: user.id,
          label: input.address?.label ?? "Home",
          line1: input.address?.line1 ?? `${city} Central`,
          line2: input.address?.line2 ?? null,
          city,
          pincode: input.address?.pincode ?? null,
          lat: coords.lat,
          lng: coords.lng,
          isDefault: true,
        },
        select: { id: true },
      });

      await tx.userProfile.create({
        data: {
          userId: user.id,
          diet: input.diet,
          allergens,
          defaultBudget: input.defaultBudget ?? null,
          defaultAddressId: address.id,
          city,
          isEvalUser: false,
        },
      });

      await tx.cart.create({
        data: { userId: user.id, version: 1 },
      });

      return user.id;
    }, TX_OPTIONS);

    const token = await this.jwtService.sign(
      { userId, role: "USER", isEval: false },
      this.config.jwtExpiresIn
    );
    const user = await this.getProfile(userId);
    return { token, user };
  }

  async login(input: z.infer<typeof LoginInputSchema>): Promise<{
    token: string;
    user: SafeUserProfile;
  }> {
    const record = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, passwordHash: true, role: true },
    });

    if (!record) {
      throw new UnauthorizedError("Invalid email or password.", "INVALID_CREDENTIALS");
    }

    const valid = await verifyPassword(record.passwordHash, input.password);
    if (!valid) {
      throw new UnauthorizedError("Invalid email or password.", "INVALID_CREDENTIALS");
    }

    const token = await this.jwtService.sign(
      {
        userId: record.id,
        role: record.role,
        isEval: record.role === "EVAL",
      },
      this.config.jwtExpiresIn
    );
    const user = await this.getProfile(record.id);
    return { token, user };
  }

  /**
   * Mandatory evaluation endpoint: creates a brand-new isolated user per call
   * and returns a bearer token usable for both REST and POST /mcp.
   */
  async createEvalToken(rawInput: EvalTokenInput): Promise<{ token: string }> {
    const input = EvalTokenInputSchema.parse(rawInput);
    const city = normalizeCity(input.city);
    const allergens = expandUserAllergens(input.allergens);
    const coords = getDefaultCoordinatesForCity(city);
    const nonce = crypto.randomBytes(12).toString("hex");
    const email = `eval-${nonce}@eval.twiggy.local`;
    const randomPassword = crypto.randomBytes(32).toString("base64url");
    const passwordHash = await hashPassword(randomPassword);

    const userId = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: `Eval User ${nonce.slice(0, 8)}`,
          email,
          passwordHash,
          role: "EVAL",
        },
        select: { id: true },
      });

      const address = await tx.address.create({
        data: {
          userId: user.id,
          label: "Eval Default",
          line1: `${city} City Center`,
          city,
          lat: coords.lat,
          lng: coords.lng,
          isDefault: true,
        },
        select: { id: true },
      });

      await tx.userProfile.create({
        data: {
          userId: user.id,
          diet: input.diet,
          allergens,
          defaultBudget: input.budget ?? null,
          defaultAddressId: address.id,
          city,
          isEvalUser: true,
        },
      });

      await tx.cart.create({
        data: { userId: user.id, version: 1 },
      });

      return user.id;
    }, TX_OPTIONS);

    const token = await this.jwtService.sign(
      { userId, role: "EVAL", isEval: true },
      this.config.evalTokenExpiresIn
    );
    return { token };
  }

  async getProfile(userId: string): Promise<SafeUserProfile> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        profile: {
          include: {
            defaultAddress: {
              select: {
                id: true,
                label: true,
                line1: true,
                line2: true,
                city: true,
                pincode: true,
                lat: true,
                lng: true,
                isDefault: true,
              },
            },
          },
        },
        addresses: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
          select: {
            id: true,
            label: true,
            line1: true,
            line2: true,
            city: true,
            pincode: true,
            lat: true,
            lng: true,
            isDefault: true,
          },
        },
      },
    });

    if (!user || !user.profile) {
      throw new NotFoundError("USER_NOT_FOUND", "User profile not found.");
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      diet: user.profile.diet,
      allergens: user.profile.allergens,
      city: user.profile.city,
      defaultBudget: user.profile.defaultBudget,
      defaultAddressId: user.profile.defaultAddressId,
      defaultAddress: user.profile.defaultAddress,
      addresses: user.addresses,
      isEvalUser: user.profile.isEvalUser,
    };
  }

  async updateProfile(
    userId: string,
    input: z.infer<typeof UpdateProfileInputSchema>
  ): Promise<SafeUserProfile> {
    await this.prisma.$transaction(async (tx) => {
      if (input.name !== undefined) {
        await tx.user.update({
          where: { id: userId },
          data: { name: input.name },
        });
      }

      if (input.defaultAddressId) {
        const owned = await tx.address.findFirst({
          where: { id: input.defaultAddressId, userId },
          select: { id: true },
        });
        if (!owned) {
          throw new BadRequestError(
            "INVALID_ADDRESS",
            "Selected address does not belong to this account."
          );
        }
        await tx.address.updateMany({
          where: { userId },
          data: { isDefault: false },
        });
        await tx.address.update({
          where: { id: owned.id },
          data: { isDefault: true },
        });
      }

      const profileData: {
        diet?: DietType;
        allergens?: string[];
        city?: string;
        defaultBudget?: number | null;
        defaultAddressId?: string | null;
      } = {};

      if (input.diet !== undefined) profileData.diet = input.diet;
      if (input.allergens !== undefined) {
        profileData.allergens = expandUserAllergens(input.allergens);
      }
      if (input.city !== undefined) profileData.city = normalizeCity(input.city);
      if (input.defaultBudget !== undefined) {
        profileData.defaultBudget = input.defaultBudget;
      }
      if (input.defaultAddressId !== undefined) {
        profileData.defaultAddressId = input.defaultAddressId;
      }

      if (Object.keys(profileData).length > 0) {
        await tx.userProfile.update({
          where: { userId },
          data: profileData,
        });
      }
    });

    return this.getProfile(userId);
  }

  async addAddress(
    userId: string,
    input: z.infer<typeof CreateAddressInputSchema>
  ) {
    const city = normalizeCity(input.city);
    const coords =
      input.lat != null && input.lng != null
        ? { lat: input.lat, lng: input.lng }
        : getDefaultCoordinatesForCity(city);

    return this.prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.address.updateMany({
          where: { userId },
          data: { isDefault: false },
        });
      }

      const created = await tx.address.create({
        data: {
          userId,
          label: input.label,
          line1: input.line1,
          line2: input.line2 ?? null,
          city,
          pincode: input.pincode ?? null,
          lat: coords.lat,
          lng: coords.lng,
          isDefault: input.isDefault,
        },
        select: {
          id: true,
          label: true,
          line1: true,
          line2: true,
          city: true,
          pincode: true,
          lat: true,
          lng: true,
          isDefault: true,
        },
      });

      if (input.isDefault) {
        await tx.userProfile.update({
          where: { userId },
          data: { defaultAddressId: created.id, city },
        });
      }

      return created;
    });
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    const existing = await this.prisma.address.findFirst({
      where: { id: addressId, userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundError("ADDRESS_NOT_FOUND", "Address not found.");
    }
    await this.prisma.address.delete({ where: { id: existing.id } });
  }
}
