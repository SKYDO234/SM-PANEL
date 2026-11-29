import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import { db } from "../db.js";

export const JWT_SECRET = process.env.JWT_SECRET || "sm_panel_enterprise_secret_key_2026";

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  role: "owner" | "admin" | "user";
  status: string;
  ram_limit_mb: number;
  cpu_limit: number;
  disk_limit_gb: number;
  max_servers: number;
}

export function signUserToken(user: { id: string; username: string; role: string; password_version?: number }) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role,
      pv: user.password_version || 0,
    },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

export function verifyTokenString(token: string): AuthUser | null {
  try {
    // Check if API key (smp_...)
    if (token.startsWith("smp_")) {
      const hash = crypto.createHash("sha256").update(token).digest("hex");
      const keyRow = db
        .prepare("SELECT * FROM api_keys WHERE key_hash = ? AND revoked = 0")
        .get(hash) as any;
      if (!keyRow) return null;
      if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() < Date.now()) {
        return null;
      }
      db.prepare("UPDATE api_keys SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?").run(keyRow.id);
      const user = db.prepare("SELECT * FROM users WHERE id = ?").get(keyRow.user_id) as any;
      if (!user || user.status === "suspended") return null;
      return user as AuthUser;
    }

    const decoded = jwt.verify(token, JWT_SECRET) as any;
    if (!decoded?.id) return null;
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(decoded.id) as any;
    if (!user || user.status === "suspended") return null;
    return user as AuthUser;
  } catch {
    return null;
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || "";
  let token = "";
  if (authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  } else if (typeof req.query.token === "string") {
    token = req.query.token;
  }

  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const user = verifyTokenString(token);
  if (!user) {
    return res.status(401).json({ error: "Invalid, expired, or suspended credentials" });
  }

  (req as any).user = user;
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    const user = (req as any).user as AuthUser;
    if (user.role !== "admin" && user.role !== "owner") {
      return res.status(403).json({ error: "Administrator privileges required" });
    }
    next();
  });
}

export function canAccessTarget(
  user: AuthUser,
  targetType: "mc" | "vm",
  targetOwnerId: string,
  targetId: string,
  requiredPermission = "console"
): boolean {
  if (user.role === "owner" || user.role === "admin") return true;
  if (user.id === targetOwnerId) return true;

  const sub = db
    .prepare("SELECT permissions FROM subusers WHERE target_type = ? AND target_id = ? AND user_id = ?")
    .get(targetType, targetId, user.id) as any;
  if (!sub) return false;

  try {
    const perms = JSON.parse(sub.permissions || "[]") as string[];
    return perms.includes("all") || perms.includes("*") || perms.includes(requiredPermission);
  } catch {
    return false;
  }
}
